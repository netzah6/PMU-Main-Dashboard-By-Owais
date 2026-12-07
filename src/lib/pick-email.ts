import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { INTERNAL_FUNNELS } from "@/lib/funnel-freeze-server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { getSurveyFieldMap, liveAppointmentsOnCalendar, locationTimezone, parseReservedTime, wallToIso } from "@/lib/onebox";
import { closedByTag } from "@/lib/ai-handoff";
import { areaOf } from "@/lib/treated-area";

type Svc = ReturnType<typeof createServiceClient>;

/* "Finish your deposit" email (owner, 11/03/2026). A lead who picked a time
   on the booking page but didn't pay gets two emails from her artist's GHL
   sub-account: about an hour after the pick, then a day later — each only if
   she still hasn't paid. 50/50 by a salted hash of the phone (independent of
   the deposit-ask test's last-digit split), so the hold side shows what the
   emails add. Off until the owner approves the two emails (planned 11/25);
   switching it on starts counting picks from that moment.

   Sender = the sub-account's own email sender (artist's name, LC Email domain
   booking.pmu-care.com since 11/03) — no forced header, so a reply still
   reaches the artist. The service named in the email is the one the lead
   chose on the page (owner, 11/06/2026: a scalp-only artist must never read
   "permanent makeup"); brows / lips / eyeliner name the area plus "permanent
   makeup" in full (owner: leads don't all know what PMU means); an unknown answer names no
   service at all. */

export const PICK_EMAIL_KEY = "pick_email";
export const PICK_EMAIL_PLANNED = "2026-11-25";
const GHL = "https://services.leadconnectorhq.com";
const PAID = new Set(["booked", "paid", "paid-not-booked", "paid-followup"]);
const PAID_TAGS = ["fanbasis buyer", "deposit collected"];
const FIRST_AFTER_MS = 60 * 60_000;        // email 1: an hour after the pick
const SECOND_AFTER_MS = 24 * 3600_000;     // email 2: a day after the pick
const ENROLL_LOOKBACK_MS = 3 * 86400_000;  // picks older than this aren't enrolled late
export const SLOT_MARGIN_MS = 3 * 3600_000; // no email (or text) when the picked time is this close or gone
const SEND_FROM_HOUR = 8, SEND_TO_HOUR = 21, RESUME_HOUR = 9; // lead's local clock
const MAX_ATTEMPTS = 3;
const MAX_SENDS_PER_RUN = 40;
const DEFAULT_TZ = "America/New_York";

export type PickEmailSettings = { enabled: boolean; startAt: string | null; updatedBy?: string | null };
const DEFAULTS: PickEmailSettings = { enabled: false, startAt: null };

export async function getPickEmailSettings(svc: Svc): Promise<PickEmailSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", PICK_EMAIL_KEY).maybeSingle();
  return { ...DEFAULTS, ...((data?.value as Partial<PickEmailSettings> | null) ?? {}) };
}

/** On → counting starts now (picks before this moment are never emailed). */
export async function setPickEmailEnabled(svc: Svc, enabled: boolean, by: string): Promise<PickEmailSettings> {
  const prev = await getPickEmailSettings(svc);
  const next: PickEmailSettings = { ...prev, enabled, updatedBy: by };
  if (enabled && !prev.enabled) {
    next.startAt = new Date().toISOString();
    // Back on after a pause: whoever was mid-way from the earlier period is closed, never emailed days late.
    const { error: pe } = await svc.from("pick_email_people").update({ stopped_reason: "paused", next_due_at: null, updated_at: next.startAt })
      .is("stopped_reason", null).lt("picked_at", next.startAt);
    if (pe) throw new Error(pe.message);
  }
  const { error } = await svc.from("app_settings").upsert({ key: PICK_EMAIL_KEY, value: next, updated_by: by, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return next;
}

// ─── The two emails ─────────────────────────────────────────────────────────
export type EmailVars = { first: string; biz: string; when: string | null; deposit: string; link: string; service?: string | null };

/** The lead's "which area" answer → the words the email uses for the service.
    "" when the answer is missing or isn't a service we know (some funnels store
    a city there) — the email then just says "your appointment". */
export function serviceWords(area: string | null | undefined): string {
  // A brow style saved before 12/01/2026 ("Microshading", "Nano Brows") still means eyebrows.
  const a = areaOf(String(area ?? "")).toLowerCase();
  if (/scalp|\bsmp\b/.test(a)) return "scalp micropigmentation";
  if (/removal/.test(a)) return "tattoo removal";
  if (/fine\s*line/.test(a)) return "fine line tattoo";
  if (/dark\s*circle/.test(a)) return "dark circle neutralization";
  if (/stretch/.test(a)) return "stretch mark camouflage";
  if (/scar/.test(a)) return "scar camouflage";
  // Owner, 11/06/2026: name the exact area she asked for — it converts better than the general words.
  if (/brow/.test(a)) return "eyebrow permanent makeup";
  if (/lip/.test(a)) return "lip permanent makeup";
  if (/liner/.test(a)) return "eyeliner permanent makeup";
  if (/permanent\s*make/.test(a)) return "permanent makeup";
  return "";
}
/** The lead's newest PICK (her time): latest pick first, then the newest
    survey. Picking a time stamps the same pick time on every row of her
    phone, so the second key breaks the tie; rows without a pick come last. */
export function newestRow<T extends { picked_time_at: string | null; created_at: string | null }>(rows: T[]): T {
  return [...rows].sort((a, b) =>
    String(b.picked_time_at ?? "").localeCompare(String(a.picked_time_at ?? "")) ||
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0];
}

/** The service she asked for LAST: the "which area" answer of her newest
    survey row that has one — the same answer GHL shows on her contact (each
    survey overwrites it). A later survey without a new pick still counts.
    Owner, 11/17/2026: a lead who chose scalp, then eyebrows two minutes
    later, got two emails naming "scalp micropigmentation" — the pick time is
    stamped on every row of her phone, so "latest pick" could not tell her
    two answers apart. */
export function lastArea(rows: { created_at: string | null; answers: Record<string, unknown> | null }[]): string {
  const withArea = rows.filter((r) => String(r.answers?.area ?? "").trim());
  if (!withArea.length) return "";
  return String([...withArea].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0].answers?.area ?? "");
}
export type Email = { subject: string; html: string };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] ?? c));
const button = (link: string) =>
  `<p style="margin:22px 0"><a href="${esc(link)}" style="background:#15B7AE;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px;display:inline-block">Finish my booking</a></p>`;
const wrap = (inner: string) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1c2b3a;max-width:520px">${inner}</div>`;

/** Step 1 or 2, filled in for one lead. `when` null → the copy skips the time. */
export function pickEmail(step: 1 | 2, v: EmailVars): Email {
  const first = esc(v.first), biz = esc(v.biz), dep = esc(v.deposit), when = v.when ? esc(v.when) : null;
  const appt = v.service ? `${v.service} appointment` : "appointment"; // fixed words from serviceWords — nothing to escape
  if (step === 1) {
    return {
      subject: when ? `Finish booking your ${appt} — ${v.when}` : `Finish booking your ${appt}`,
      html: wrap(
        `<p>Hi ${first},</p>` +
        `<p>You picked ${when ? `<b>${when}</b>` : "a time"} for your ${appt} with <b>${biz}</b> — you're one step away.</p>` +
        `<p>The last step is your ${dep} deposit. It's 100% refundable: after your free consultation it goes toward your service, or you get it back in full.</p>` +
        button(v.link) +
        `<p>Until the deposit is in, that time is still open to other clients.</p>` +
        `<p>Questions? Just reply to this email.</p>` +
        `<p>${biz}</p>`,
      ),
    };
  }
  return {
    subject: when ? `Still want ${v.when}? Your ${appt} isn't booked yet` : `Your ${appt} isn't booked yet`,
    html: wrap(
      `<p>Hi ${first},</p>` +
      `<p>Just checking in — your ${appt} with <b>${biz}</b>${when ? ` on <b>${when}</b>` : ""} isn't booked yet.</p>` +
      `<p>If you still want it, it takes about a minute. Your ${dep} deposit is 100% refundable.</p>` +
      button(v.link) +
      `<p>If that time doesn't work anymore, the same link lets you choose a different time.</p>` +
      `<p>${biz}</p>`,
    ),
  };
}

/** "Saturday, November 28 at 1:00 PM" from the studio wall-clock ISO the funnel stores. */
export function fmtWhen(slotIso: string | null | undefined): string | null {
  const m = String(slotIso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  const day = d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
  return `${day} at ${time}`;
}

/* `via: "email"` marks the deposit-reminder email's link: the middleware
   routes it through /api/onebox/pick-email/click, which notes the open and
   sends her on to the clean confirm page — the only way the test can tell a
   payment that followed the email from one that would have come anyway.
   "sms" = the pick-time text, "rebook" = the "your time has passed" text
   (src/lib/rebook-sms.ts), "still" = the next-day "Still want …?" text
   (src/lib/still-sms.ts), each counted on its own table. */
export type ConfirmVia = "email" | "sms" | "rebook" | "still";
export const confirmLink = (slug: string, contactId: string, via?: ConfirmVia) =>
  `https://book.pmu-care.com/${slug}/${contactId}/confirm${via ? `?via=${via}` : ""}`;

/* "TAYLOR" / "carolina" → "Taylor" / "Carolina"; "McKenna" stays. */
const tidyName = (s: string) => (s === s.toUpperCase() || s === s.toLowerCase())
  ? s.replace(/[a-zÀ-ɏ]+/gi, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
  : s;
export function firstName(contactFirst: string | null | undefined, fullName: string | null | undefined): string {
  const pick = String(contactFirst ?? "").trim() || String(fullName ?? "").trim().split(/\s+/)[0] || "";
  return /^[a-zÀ-ɏ'’-]{2,}$/i.test(pick) ? tidyName(pick) : "there";
}

/** Same side for every row and re-pick of one person; unrelated to the last-digit split. */
export function pickEmailArm(phone: string): "email" | "hold" {
  const last10 = String(phone ?? "").replace(/\D/g, "").slice(-10);
  return createHash("sha256").update(`pick-email-v1:${last10}`).digest()[0] & 1 ? "email" : "hold";
}

// ─── Clock ──────────────────────────────────────────────────────────────────
function localHour(at: Date, tz: string): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(at));
}
/** `at` if it's daytime for the lead, else the next 9:00 her time (15-minute steps; DST-safe).
    The email's day is 8 AM–9 PM; the pick-time text passes its own (9 AM–8 PM). */
export function nextDaytime(at: Date, tz: string, day: { from: number; to: number; resume: number } = { from: SEND_FROM_HOUR, to: SEND_TO_HOUR, resume: RESUME_HOUR }): Date {
  const h = localHour(at, tz);
  if (h >= day.from && h < day.to) return at;
  let t = new Date(Math.ceil(at.getTime() / 900_000) * 900_000);
  for (let i = 0; i < 4 * 30 && localHour(t, tz) !== day.resume; i++) t = new Date(t.getTime() + 900_000);
  return t;
}
const validTz = (tz: string) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } };
/** The lead's clock: her contact's timezone, else the studio's, else New York. */
export function leadTimezone(c: Record<string, unknown>, locTz: string): string {
  const contactTz = String(c.timezone ?? "");
  return validTz(contactTz) ? contactTz : locTz && validTz(locTz) ? locTz : DEFAULT_TZ;
}

// ─── Who counts (shared with the pick-time text, src/lib/pick-sms.ts) ───────
/* Both reminders run the same eligibility, paid and slot checks — one copy
   here, so a fix to "who is a quiet, unpaid picker" reaches both tests. */
export type PickLead = {
  id: number; slug: string; location_id: string; ghl_contact_id: string | null; ghl_status: string | null; full_name: string | null;
  phone: string | null; picked_time_at: string | null; slot_iso: string | null; paid_at: string | null; created_at: string;
  ghl_appointment_id: string | null; answers: Record<string, unknown> | null;
};
type Lead = PickLead;
export type PickFunnel = { slug: string; location_id: string; client_name: string | null; status: string | null; config: Record<string, unknown> | null; extras: Record<string, unknown> | null };
type Funnel = PickFunnel;
type Person = {
  contact_id: string; location_id: string; slug: string; arm: "email" | "hold"; picked_at: string; slot_iso: string | null; phone: string | null;
  step: number; next_due_at: string | null; attempts: number; stopped_reason: string | null;
};

const LEAD_COLS = "id, slug, location_id, ghl_contact_id, ghl_status, full_name, phone, picked_time_at, slot_iso, paid_at, created_at, ghl_appointment_id, answers";
const PERSON_COLS = "contact_id, location_id, slug, arm, picked_at, slot_iso, phone, step, next_due_at, attempts, stopped_reason";
// The team's own test picks ("Nicolas Test002", "Nicolas tst") and phones.
const TEAM_PHONES = new Set(["2067364980", "2064296368"]);
export const last10 = (phone: string | null | undefined) => String(phone ?? "").replace(/\D/g, "").slice(-10);
export const isTest = (l: Pick<Lead, "full_name" | "phone">) => /test|\btst/i.test(String(l.full_name ?? "")) || TEAM_PHONES.has(last10(l.phone));
const isPaidLead = (l: Lead) => PAID.has(String(l.ghl_status ?? "")) || !!l.paid_at;
/* A paid row belongs to THIS pick when its payment time is from the pick on
   (an hour of slack), or — no payment time (older rows, admin follow-ups) —
   when the row itself was created within 2 days before the pick. Anything
   older is an earlier visit's deposit: she can't pay again, so she is neither
   "open" nor a conversion. The send loop and the readout share this rule. */
const paidForThisPick = (l: Lead, pickMs: number) =>
  l.paid_at ? Date.parse(l.paid_at) >= pickMs - 3600_000 : Date.parse(l.created_at) >= pickMs - 2 * 86400_000;
const STEP_MAX_AGE_MS = { 1: 24 * 3600_000, 2: 72 * 3600_000 } as const; // never "an hour ago" days later

/** Funnels whose picks get the reminder: live, a deposit to finish, not the agency's B2B pages
    or its own internal funnels (the Demo template, the agency's booking page, PPS), and none of
    the given per-funnel off switches set (extras.noPickEmail for the email). */
export async function eligibleFunnels(svc: Svc, offSwitches: string[] = ["noPickEmail"]): Promise<Map<string, Funnel>> {
  const { data, error } = await svc.from("onebox_clients").select("slug, location_id, client_name, status, config, extras");
  if (error) throw new Error(error.message);
  const out = new Map<string, Funnel>();
  for (const f of (data ?? []) as Funnel[]) {
    const x = f.extras ?? {};
    // extras.formOnly: no time pick on the page; the AI asks for the deposit in chat, so none of our after-pick emails/texts (Alluring PMU, 12/07/2026).
    // extras.noPickEmail: the artist asked for no deposit email (Beauty Marked PMU, 11/21/2026).
    if (f.status !== "live" || x.template === "b2b" || INTERNAL_FUNNELS.has(f.slug) || x.freeBooking || x.formOnly || offSwitches.some((k) => x[k])) continue;
    out.set(f.slug, f);
  }
  return out;
}

/** Everyone who picked a time since `since` on these funnels, by GHL contact — the team's test picks and disqualified leads left out. */
export async function freshPickers(svc: Svc, since: string, funnels: Map<string, Funnel>): Promise<Map<string, Lead[]>> {
  const fresh: Lead[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("onebox_leads").select(LEAD_COLS)
      .gte("picked_time_at", since).not("ghl_contact_id", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    fresh.push(...((data ?? []) as Lead[]));
    if (!data || data.length < 1000) break;
  }
  const byContact = new Map<string, Lead[]>();
  const disqualified = new Set<string>();
  for (const l of fresh) {
    if (!funnels.has(l.slug) || isTest(l)) continue;
    /* The funnel judges "disqualified" from the latest row, but a re-pick
       stamps the pick time on every row of the same phone — one clean older
       row must not sneak a disqualified lead in (audit, 11/07/2026). */
    if ((l.answers ?? {}).disqualified) { disqualified.add(l.ghl_contact_id as string); continue; }
    byContact.set(l.ghl_contact_id as string, [...(byContact.get(l.ghl_contact_id as string) ?? []), l]);
  }
  for (const id of disqualified) byContact.delete(id);
  return byContact;
}

/** The moment this visit's pick counts from: her first pick, never before the switch-on. */
export function pickMoment(rows: Lead[], startAt: string): Date {
  const firstPick = rows.map((r) => Date.parse(String(r.picked_time_at))).filter(Number.isFinite).reduce((a, b) => Math.min(a, b));
  return new Date(Math.max(firstPick, Date.parse(startAt)));
}

export type PaidState =
  | { kind: "error"; why: string }
  | { kind: "no_lead_row" }
  | { kind: "open" | "paid" | "paid_earlier"; rows: Lead[] };
/** Paid on any of her rows for this funnel (by contact, or the same phone)? "paid" = for this
    pick; "paid_earlier" = an older visit's deposit. Unreadable → "error": decide later, never send blind. */
export async function leadPaidState(svc: Svc, slug: string, contactId: string, phone: string | null, pickedAt: string): Promise<PaidState> {
  const { data: rowsData, error: re } = await svc.from("onebox_leads").select(LEAD_COLS).eq("slug", slug).eq("ghl_contact_id", contactId);
  if (re) return { kind: "error", why: `lead rows: ${re.message}` };
  const rows = (rowsData ?? []) as Lead[];
  if (!rows.length) return { kind: "no_lead_row" };
  const phone10 = last10(phone ?? rows[0].phone);
  let samePhone: Lead[] = [];
  if (phone10.length === 10) {
    const { data, error } = await svc.from("onebox_leads").select(LEAD_COLS).eq("slug", slug).ilike("phone", `%${phone10.slice(-4)}%`)
      .gte("created_at", new Date(Date.parse(pickedAt) - 30 * 86400_000).toISOString());
    if (error) return { kind: "error", why: `same-phone rows: ${error.message}` };
    samePhone = ((data ?? []) as Lead[]).filter((l) => last10(l.phone) === phone10);
  }
  const paidRows = [...rows, ...samePhone].filter(isPaidLead);
  if (!paidRows.length) return { kind: "open", rows };
  return { kind: paidRows.some((r) => paidForThisPick(r, Date.parse(pickedAt))) ? "paid" : "paid_earlier", rows };
}

export type ContactRead = { kind: "gone" } | { kind: "error"; why: string } | { kind: "ok"; c: Record<string, unknown> };
/** Her live GHL contact. GHL answers a deleted or merged contact with 400 as well as 404. */
export async function readContact(tok: string, contactId: string): Promise<ContactRead> {
  const cr = await fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}`, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" } });
  if (cr.status === 404 || cr.status === 400) return { kind: "gone" };
  if (!cr.ok) return { kind: "error", why: `contact read ${cr.status}` };
  return { kind: "ok", c: ((await cr.json()) as { contact?: Record<string, unknown> }).contact ?? {} };
}
/** GHL already tagged her as a payer. */
export const hasPaidTag = (c: Record<string, unknown>) =>
  ((c.tags as string[] | undefined) ?? []).map((t) => String(t).toLowerCase()).some((t) => PAID_TAGS.includes(t));

/* Her live contact says "no email" (checked before every send): a payer's
   tag, a chat the AI already closed — handed to the artist ("ai handoff",
   owner 11/30/2026) or said goodbye to ("goodbye sent") — no address, or
   email Do Not Disturb. The value is the stop reason; null = go on. */
export function emailStopFor(c: Record<string, unknown>): string | null {
  if (hasPaidTag(c)) return "paid";
  const closed = closedByTag(((c.tags as unknown[] | undefined) ?? []).map(String));
  if (closed) return closed;
  if (!String(c.email ?? "").trim()) return "no_email";
  const dnd = (c.dndSettings ?? {}) as Record<string, { status?: string } | undefined>;
  const emailDndStatus = String(dnd.Email?.status ?? "").toLowerCase();
  if (c.dnd === true || (emailDndStatus && emailDndStatus !== "inactive")) return "email_dnd";
  return null;
}

/** Paid with this email on the funnel's checkout since the pick (before GHL tags her)? */
export async function paidOnCheckout(svc: Svc, email: string, productId: string, pickedAt: string): Promise<{ ok: true; paid: boolean } | { ok: false; why: string }> {
  if (!productId || !email) return { ok: true, paid: false };
  // "_" and "%" are wildcards to ilike — escaped so it's a case-blind exact match.
  const { data: deps, error: de } = await svc.from("deposits").select("data").ilike("data->>Email", email.replace(/[\\%_]/g, (ch) => `\\${ch}`)).limit(50);
  if (de) return { ok: false, why: `deposits: ${de.message}` };
  const pickDay = Date.parse(pickedAt.slice(0, 10)) - 86400_000;
  const paid = (deps ?? []).some((d) => {
    const row = (d.data ?? {}) as Record<string, unknown>;
    if (String(row["Product ID"] ?? "").trim() !== productId) return false;
    const m = String(row.Date ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // DD/MM/YYYY
    return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) >= pickDay : false;
  });
  return { ok: true, paid };
}

export type SlotRead = { kind: "error"; why: string } | { kind: "booked" } | { kind: "ok"; slotIso: string; locTz: string };
/* The time the link will open — worked out exactly as /api/onebox/paylead
   does (an appointment already booked in chat, then the reserved-time
   field, then her funnel pick while it's ahead), so the reminder never
   names a different time than the page offers (Alma Tejeda, 09/30). A
   confirmed booking from the last 3 weeks = she's booked; no reminder.
   slotIso "" = no time ahead. */
export async function resolveSlot(o: {
  contactId: string; locationId: string; tok: string; cfg: Record<string, unknown>; rows: Lead[];
  contact: Record<string, unknown>; fallbackSlot: string | null; now: Date;
}): Promise<SlotRead> {
  const { contactId, locationId, tok, cfg, rows, contact: c, now } = o;
  const locTz = await locationTimezone(locationId, tok);
  const calendarId = String(cfg.calendarId ?? "");
  const recent = now.getTime() - 21 * 86400_000;
  const paidIds = new Set(rows.map((r) => String(r.ghl_appointment_id ?? "")).filter(Boolean));
  let booked = "";
  if (calendarId) {
    const appts = await liveAppointmentsOnCalendar(contactId, calendarId, locationId, tok);
    if (!appts.ok) return { kind: "error", why: `appointments: ${appts.error ?? "unreadable"}` };
    const live = appts.appts.filter((a) => (a.addedMs || 0) >= recent);
    if (live.some((a) => a.status === "confirmed" && (a.addedMs || 0) < now.getTime() - 15 * 60_000)) return { kind: "booked" };
    booked = live.find((a) => !paidIds.has(a.id))?.startIso ?? "";
  }
  let reserved = "";
  const fieldMap = await getSurveyFieldMap(locationId, tok);
  const rf = fieldMap.reserved_time ? ((c.customFields as { id?: string; value?: unknown }[] | undefined) ?? []).find((x) => x.id === fieldMap.reserved_time) : undefined;
  if (rf?.value) {
    const wall = parseReservedTime(String(rf.value));
    reserved = wall && locTz ? wallToIso(wall, locTz) : wall;
  }
  const ahead = (iso: string) => (iso && Date.parse(iso) > now.getTime() ? iso : "");
  const latest = newestRow(rows);
  return { kind: "ok", slotIso: booked || ahead(reserved) || ahead(String(latest.slot_iso ?? o.fallbackSlot ?? "")), locTz };
}

// ─── The run ────────────────────────────────────────────────────────────────

export type PickEmailRun = {
  enabled: boolean; dryRun: boolean; enrolled: { email: number; hold: number }; sent: number; stopped: Record<string, number>;
  errors: string[]; partial: boolean; preview?: { contactId: string; slug: string; step: number; to: string; dueAt: string; subject: string }[];
};

/* Enrol new pickers (both sides), then send what's due on the email side.
   dryRun: nothing is written or sent — returns what WOULD happen (sinceIso
   stands in for the switch-on moment so it can be tried while off). */
export async function runPickEmail(svc: Svc, opts: { dryRun?: boolean; sinceIso?: string; now?: Date; budgetMs?: number } = {}): Promise<PickEmailRun> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 240_000;
  const now = opts.now ?? new Date();
  const dryRun = !!opts.dryRun;
  const settings = await getPickEmailSettings(svc);
  const res: PickEmailRun = { enabled: settings.enabled, dryRun, enrolled: { email: 0, hold: 0 }, sent: 0, stopped: {}, errors: [], partial: false };
  const startAt = dryRun ? (opts.sinceIso ?? settings.startAt) : settings.enabled ? settings.startAt : null;
  if (!startAt) return res;
  const funnels = await eligibleFunnels(svc);

  // 1. Enrol: new contacts who picked a time since the switch-on (and in the last 3 days).
  const since = new Date(Math.max(Date.parse(startAt), now.getTime() - ENROLL_LOOKBACK_MS)).toISOString();
  const byContact = await freshPickers(svc, since, funnels);
  const ids = [...byContact.keys()];
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await svc.from("pick_email_people").select("contact_id").in("contact_id", ids.slice(i, i + 300));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) known.add(r.contact_id as string);
  }
  const queue: Person[] = [];
  for (const [contactId, rows] of byContact) {
    if (known.has(contactId)) continue;
    const latest = newestRow(rows);
    const pickedAt = pickMoment(rows, startAt);
    const arm = pickEmailArm(latest.phone ?? "");
    const person: Person = {
      contact_id: contactId, location_id: latest.location_id, slug: latest.slug, arm, picked_at: pickedAt.toISOString(),
      slot_iso: latest.slot_iso, phone: latest.phone, step: 0, attempts: 0,
      next_due_at: arm === "email" ? new Date(pickedAt.getTime() + FIRST_AFTER_MS).toISOString() : null,
      stopped_reason: arm === "email" ? null : "hold",
    };
    res.enrolled[arm]++;
    if (dryRun) { if (arm === "email") queue.push(person); continue; }
    const { error } = await svc.from("pick_email_people").insert(person);
    if (error && !/duplicate key/i.test(error.message)) res.errors.push(`enrol ${contactId}: ${error.message}`);
  }

  // 2. Send what's due (the email side only; picks from an earlier switched-on period never resume).
  let due: Person[] = queue.filter((p) => Date.parse(p.next_due_at as string) <= now.getTime());
  if (!dryRun) {
    const { data, error } = await svc.from("pick_email_people").select(PERSON_COLS)
      .eq("arm", "email").is("stopped_reason", null).lt("step", 2).lte("next_due_at", now.toISOString()).gte("picked_at", startAt)
      .order("next_due_at").limit(MAX_SENDS_PER_RUN);
    if (error) throw new Error(error.message);
    due = (data ?? []) as Person[];
  }
  if (dryRun) res.preview = [];

  const toks = new Map<string, string | null>();
  const tokenFor = async (loc: string) => {
    if (!toks.has(loc)) toks.set(loc, (await getAppLocationToken(loc)).token ?? null);
    return toks.get(loc) ?? null;
  };
  const stamp = () => new Date().toISOString();
  const stop = async (p: Person, reason: string) => {
    res.stopped[reason] = (res.stopped[reason] ?? 0) + 1;
    if (dryRun) return;
    await svc.from("pick_email_people").update({ stopped_reason: reason, next_due_at: null, updated_at: stamp() }).eq("contact_id", p.contact_id);
  };
  /* Couldn't decide this run (GHL or the database unreachable): try again in
     30 minutes, give up after 3 tries — a stuck row never blocks the queue. */
  const later = async (p: Person, why: string) => {
    res.errors.push(`${p.slug}: ${why}`);
    if (dryRun) return;
    const attempts = p.attempts + 1;
    await svc.from("pick_email_people").update({
      attempts, send_error: why.slice(0, 300), updated_at: stamp(),
      next_due_at: attempts >= MAX_ATTEMPTS ? null : new Date(now.getTime() + 30 * 60_000).toISOString(),
      stopped_reason: attempts >= MAX_ATTEMPTS ? "failed" : null,
    }).eq("contact_id", p.contact_id);
  };

  for (const p of due.slice(0, MAX_SENDS_PER_RUN)) {
    if (Date.now() - started > budget) { res.partial = true; break; }
    try {
      const step = (p.step + 1) as 1 | 2;
      // The client may have been paused / switched to free booking since the pick.
      const funnel = funnels.get(p.slug);
      if (!funnel) { await stop(p, "funnel_off"); continue; }
      if (now.getTime() - Date.parse(p.picked_at) > STEP_MAX_AGE_MS[step]) { await stop(p, "too_late"); continue; }

      // Paid on any of her rows for this funnel (by contact, or the same phone)? Unreadable → decide later, never send blind.
      const ps = await leadPaidState(svc, p.slug, p.contact_id, p.phone, p.picked_at);
      if (ps.kind === "error") { await later(p, ps.why); continue; }
      if (ps.kind === "no_lead_row") { await stop(p, "no_lead_row"); continue; }
      // "paid" = for this pick; "paid_earlier" = an older visit's deposit (the readout leaves her out of both sides).
      if (ps.kind !== "open") { await stop(p, ps.kind); continue; }
      const rows = ps.rows;

      const tok = await tokenFor(p.location_id);
      if (!tok) { await later(p, "no GHL token for the sub-account"); continue; }
      const cr = await readContact(tok, p.contact_id);
      if (cr.kind === "gone") { await stop(p, "contact_gone"); continue; }
      if (cr.kind === "error") { await later(p, cr.why); continue; }
      const c = cr.c;
      const contactStop = emailStopFor(c);
      if (contactStop) { await stop(p, contactStop); continue; }
      const email = String(c.email ?? "").trim();

      // Paid with this email on the funnel's checkout since the pick (before GHL tags her)?
      const cfg = funnel.config ?? {};
      const co = await paidOnCheckout(svc, email, String(cfg.fanbasisProductId ?? "").trim(), p.picked_at);
      if (!co.ok) { await later(p, co.why); continue; }
      if (co.paid) { await stop(p, "paid"); continue; }

      const sr0 = await resolveSlot({ contactId: p.contact_id, locationId: p.location_id, tok, cfg, rows, contact: c, fallbackSlot: p.slot_iso, now });
      if (sr0.kind === "error") { await later(p, sr0.why); continue; }
      if (sr0.kind === "booked") { await stop(p, "booked"); continue; }
      const { slotIso, locTz } = sr0;
      const latest = newestRow(rows);
      // No time ahead, or it's about to start → nothing left to finish.
      if (!slotIso || Date.parse(slotIso) - now.getTime() < SLOT_MARGIN_MS) { await stop(p, "slot_passed"); continue; }

      // Night for the lead → wait for her morning.
      const tz = leadTimezone(c, locTz);
      const sendAt = nextDaytime(now, tz);
      if (sendAt.getTime() > now.getTime() + 60_000 && !dryRun) {
        await svc.from("pick_email_people").update({ next_due_at: sendAt.toISOString(), updated_at: stamp() }).eq("contact_id", p.contact_id);
        continue;
      }

      const msg = pickEmail(step, {
        first: firstName(String(c.firstName ?? ""), latest.full_name),
        biz: String(cfg.biz ?? "").trim() || String(funnel.client_name ?? "").trim() || "your artist",
        when: fmtWhen(slotIso),
        deposit: String(cfg.deposit ?? "").trim() || "$50",
        link: confirmLink(p.slug, p.contact_id, "email"),
        service: serviceWords(lastArea(rows)),
      });
      if (dryRun) {
        res.preview!.push({ contactId: p.contact_id, slug: p.slug, step, to: email.replace(/^(.).*(@.*)$/, "$1…$2"), dueAt: sendAt.toISOString(), subject: msg.subject });
        continue;
      }

      // Claim the step before sending — a crash can lose one email, never send it twice.
      const nextDue = step === 1 ? new Date(Math.max(Date.parse(p.picked_at) + SECOND_AFTER_MS, now.getTime() + 12 * 3600_000)).toISOString() : null;
      const { data: claimed } = await svc.from("pick_email_people")
        .update({ step, [`sent${step}_at`]: now.toISOString(), next_due_at: nextDue, stopped_reason: step === 2 ? "finished" : null, slot_iso: slotIso, link_v: 1, updated_at: stamp() })
        .eq("contact_id", p.contact_id).eq("step", p.step).is("stopped_reason", null).select("contact_id");
      if (!claimed?.length) continue;
      const sr = await fetch(`${GHL}/conversations/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ type: "Email", contactId: p.contact_id, subject: msg.subject, html: msg.html }),
      });
      if (sr.ok) {
        res.sent++;
        await svc.from("pick_email_people").update({ attempts: 0, send_error: null }).eq("contact_id", p.contact_id);
        continue;
      }
      const err = `HTTP ${sr.status}: ${(await sr.text().catch(() => "")).slice(0, 180)}`;
      res.errors.push(`${p.slug}: ${err}`);
      /* A 5xx may have gone out anyway (GHL's gateway can time out after
         queueing it) — keep the claim: one possibly-missed email beats a
         double. Only a clear refusal hands the step back for a retry. */
      if (sr.status >= 500) {
        await svc.from("pick_email_people").update({ send_error: err, updated_at: stamp() }).eq("contact_id", p.contact_id);
        continue;
      }
      const attempts = p.attempts + 1;
      /* GHL refuses a malformed address outright ("gmail.con"-style typos) —
         retrying can't change that, so stop now instead of three 30-min tries. */
      if (/e-?mail is invalid|invalid e-?mail|INVALID_EMAIL/i.test(err)) {
        await svc.from("pick_email_people").update({
          step: p.step, [`sent${step}_at`]: null, attempts, send_error: err, next_due_at: null, stopped_reason: "invalid_email", updated_at: stamp(),
        }).eq("contact_id", p.contact_id);
        continue;
      }
      const optOut = /\bdnd\b|do not disturb|opt(ed)?[\s-]?out|unsubscrib/i.test(err);
      await svc.from("pick_email_people").update({
        step: p.step, [`sent${step}_at`]: null, attempts, send_error: err,
        next_due_at: optOut || attempts >= MAX_ATTEMPTS ? null : new Date(now.getTime() + 30 * 60_000).toISOString(),
        stopped_reason: optOut ? "email_dnd" : attempts >= MAX_ATTEMPTS ? "failed" : null, updated_at: stamp(),
      }).eq("contact_id", p.contact_id);
    } catch (e) {
      await later(p, e instanceof Error ? e.message : String(e)).catch(() => {});
    }
  }
  return res;
}

// ─── Readout (Funnels card) ─────────────────────────────────────────────────
export type PickEmailSide = {
  people: number; open: number; paid: number;
  /* The rate uses only people whose pick is 7+ days old — they have had their
     whole window. Null until someone has. */
  paidPct: number | null; matured: { open: number; paid: number };
  earlier: number;                          // paid on an earlier visit: can't pay again, left out of both sides
  /* Email side: people emailed with the tracked link (link_v = 1, from
     11/08/2026 — earlier sends carried the plain link and can't register an
     open), how many opened it, how many paid after opening. */
  emailedTracked: number; clicked: number; paidAfterClick: number;
};
export type PickEmailSummary = {
  settings: PickEmailSettings; planned: string;
  sides: { email: PickEmailSide; hold: PickEmailSide };
  sent: { first: number; second: number }; stopped: Record<string, number>; errors: number; lastError: string | null;
};

/** Per contact: the earliest payment tied to this pick (null = paid, time unknown), and who
    only has a deposit from an earlier visit. Both readouts (email and text) count paid this way. */
export async function paidByPick(svc: Svc, people: { contact_id: string; picked_at: string }[]): Promise<{ paidAt: Map<string, number | null>; paidBefore: Set<string> }> {
  const pickOf = new Map(people.map((p) => [p.contact_id, Date.parse(p.picked_at)]));
  const paidAt = new Map<string, number | null>();
  const paidBefore = new Set<string>(); // has a deposit from an earlier visit (and maybe none for this pick)
  const ids = people.map((p) => p.contact_id);
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await svc.from("onebox_leads").select("ghl_contact_id, ghl_status, paid_at, created_at").in("ghl_contact_id", ids.slice(i, i + 300));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      const id = r.ghl_contact_id as string, pick = pickOf.get(id) ?? 0;
      if (!PAID.has(String(r.ghl_status ?? "")) && !r.paid_at) continue;
      const t = r.paid_at ? Date.parse(r.paid_at as string) : null;
      if (t != null ? t < pick - 3600_000 : Date.parse(r.created_at as string) < pick - 2 * 86400_000) { paidBefore.add(id); continue; } // an earlier visit's deposit
      const prev = paidAt.get(id);
      paidAt.set(id, prev === undefined ? t : prev == null ? t : t == null ? prev : Math.min(prev, t));
    }
  }
  return { paidAt, paidBefore };
}

/* Both sides measured the same way: paid = one of her funnel rows paid within
   7 days of the pick. "Open" = hadn't paid in the first hour (the moment the
   first email goes out) — the fair base for the comparison. A paid row with
   no payment time (older rows, admin follow-ups) only counts when the row
   itself belongs to this pick — never an earlier visit's deposit. */
export async function pickEmailSummary(svc: Svc): Promise<PickEmailSummary> {
  const settings = await getPickEmailSettings(svc);
  type Row = Person & { sent1_at: string | null; sent2_at: string | null; clicked_at: string | null; link_v: number | null; send_error: string | null; updated_at: string };
  const people: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("pick_email_people").select(`${PERSON_COLS}, sent1_at, sent2_at, clicked_at, link_v, send_error, updated_at`).order("contact_id").range(from, from + 999);
    if (error) throw new Error(error.message);
    people.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  const { paidAt, paidBefore } = await paidByPick(svc, people);
  const MATURE_MS = 7 * 86400_000, nowMs = Date.now();
  const side = (arm: "email" | "hold"): PickEmailSide => {
    const ps = people.filter((p) => p.arm === arm);
    let open = 0, paid = 0, mOpen = 0, mPaid = 0, earlier = 0, emailedTracked = 0, clicked = 0, paidAfterClick = 0;
    for (const p of ps) {
      const pick = Date.parse(p.picked_at);
      const at = paidAt.get(p.contact_id); // undefined = not paid for this pick
      if (at === undefined && paidBefore.has(p.contact_id)) { earlier++; continue; } // already a client — can't pay again
      if (at != null && at <= pick + FIRST_AFTER_MS) continue; // paid on the page right away
      open++;
      const won = at === null || (at !== undefined && at <= pick + MATURE_MS);
      if (won) paid++;
      if (nowMs - pick >= MATURE_MS) { mOpen++; if (won) mPaid++; }
      if (p.link_v) emailedTracked++;
      if (p.clicked_at) {
        clicked++;
        if (won && at != null && at >= Date.parse(p.clicked_at)) paidAfterClick++;
      }
    }
    return {
      people: ps.length, open, paid,
      paidPct: mOpen ? Math.round((mPaid / mOpen) * 1000) / 10 : null, matured: { open: mOpen, paid: mPaid },
      earlier, emailedTracked, clicked, paidAfterClick,
    };
  };
  const stopped: Record<string, number> = {};
  for (const p of people) {
    if (p.arm !== "email" || !p.stopped_reason) continue;
    // Rows stopped as "paid" before 11/08/2026 may be an earlier visit's deposit — label them the way the sides count them.
    const reason = p.stopped_reason === "paid" && paidBefore.has(p.contact_id) && !paidAt.has(p.contact_id) ? "paid_earlier" : p.stopped_reason;
    stopped[reason] = (stopped[reason] ?? 0) + 1;
  }
  const errs = people.filter((p) => p.send_error).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return {
    settings, planned: PICK_EMAIL_PLANNED,
    sides: { email: side("email"), hold: side("hold") },
    sent: { first: people.filter((p) => p.sent1_at).length, second: people.filter((p) => p.sent2_at).length },
    stopped, errors: errs.length, lastError: errs[0]?.send_error ?? null,
  };
}
