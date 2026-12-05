import { createHash, randomUUID } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { getSurveyFieldMap, locationTimezone, parseReservedTime, wallToIso } from "@/lib/onebox";
import {
  confirmLink, eligibleFunnels, firstName, hasPaidTag, isTest, last10, lastArea, leadPaidState, leadTimezone, newestRow,
  paidOnCheckout, readContact, serviceWords, type PickFunnel, type PickLead,
} from "@/lib/pick-email";
import { keepAiOn, lowerTags, smsSegments, smsWhen, studioClock, type AiRestore } from "@/lib/pick-sms";
import { byPerson, history, type Msg } from "@/lib/ai-back-on";
import { CLIENTS_KEY, loadDirectory, type CbClients } from "@/lib/closebot-coverage";
import { AGENCY_LOCATION } from "@/lib/ask-conversations";
import { goodbyeKind, hasGoodbyeTag } from "@/lib/goodbye-detect";
import { fileAlert } from "@/lib/alerts";
import { AI_HANDOFF_TAG } from "@/lib/ai-handoff";

type Svc = ReturnType<typeof createServiceClient>;

/* "Your time has passed" re-book text (leak 3, "Missed booking, no
   follow-up"; owner approved the words 11/29/2026).

   THE LEAK: a lead picks a time on the booking page, doesn't pay, and the
   time goes by. Nothing reacts to that: the deposit emails and the pick
   text run on timers from the PICK and stop before the time; GHL can't
   react (the picked time is only a text field, no appointment). So nobody
   ever offers her a new time.

   THE FIX: ONE text, once per person ever, from the studio's own number,
   the day after her time passed up to 3 days after, Mon–Sat 10 AM–6 PM her
   time (no holidays). The link opens her booking page on the calendar
   (?via=rebook marks the click). Half the people get nothing and are only
   recorded (salted phone hash "rebook-sms-v1", independent of the email
   and pick-text tests), so "Y paid after the text" can be compared with
   "Y paid anyway".

   Who (every check live, right before the decision, the same for both
   sides — see decideOne for the full list): a funnel picker whose NEWEST
   time has passed and who is still unpaid and not booked anywhere; not in
   a stop stage or tag (win back included); no goodbye already sent; no
   artist text or call since the visit began (a person's text through our
   own app counts too); no inbound call since the pick; her last message
   not left unanswered (no AI or person answer → only a plain "ok / thanks /
   hi" or an emoji may pass); no text from anyone in the last 24 h (CloseBot:
   48 h) — then she waits a day, inside the 3 days. Studios: Live on
   Clients Master in the versions the owner picked (V3 + V2.3 to start),
   never the do-not-change list (app_settings address_check_skip), never
   this text's own skip list (app_settings rebook_sms_skip), never the
   agency's or internal funnels, never a funnel with extras.noRebookSms,
   noPickEmail or noPickSms (a studio kept out of our reminders).

   AI: only where CloseBot is ON (daily check, app_settings
   closebot_clients). Our text makes CloseBot switch itself off; keepAiOn
   (pick-sms.ts) puts the AI back on before she can reply. Safer than the
   pick text: if she has "ai off" AND has ever replied, the "ai off" may be
   the artist, a handoff or a stage stop — then no text at all. Only the
   survey's own "ai off" (she never replied) is taken off.

   Ships OFF (app_settings "rebook_sms"); only times that pass after the
   switch-on count. ?dry=1 on /api/cron/rebook-sms writes and sends
   nothing and lists who WOULD get the text. */

export const REBOOK_SMS_KEY = "rebook_sms";
export const REBOOK_SKIP_KEY = "rebook_sms_skip";      // app_settings: [locationId] — this text only, until the owner says
const SHARED_SKIP_KEY = "address_check_skip";          // app_settings: [locationId] — studios we never change
const TABLE = "rebook_sms_people";
const LOCK_KEY = "rebook_sms_lock";
const GHL = "https://services.leadconnectorhq.com";

const DAY = 86400_000;
const WINDOW_DAYS = 3;                     // the day after the time, up to 3 days after
const SEND_HOURS = { from: 10, to: 18 };   // her clock, Mon–Sat
const ENROL_LOOKBACK_MS = 4.5 * DAY;       // a time older than this has no window left
const VISIT_MS = 30 * DAY;                 // "the visit": from 30 days before her newest pick
const HISTORY_MS = 90 * DAY;               // how far back her messages are read ("has she ever replied?")
const QUIET_ANY_MS = 24 * 3600_000;        // any text to her in the last 24 h → wait
const QUIET_CLOSEBOT_MS = 48 * 3600_000;   // a CloseBot text in the last 48 h → wait
const FUTURE_FAR_MS = 60 * DAY;            // a new time further out than this is not waited for
const MAX_ATTEMPTS = 3;
const MAX_SENDS_PER_RUN = 12;
const PER_STUDIO_DAY = 10;
const CONCURRENCY = 3;
const ROUTE_LIMIT_MS = 300_000;            // the route's maxDuration
const RESTORE_MS = 135_000;                // keepAiOn: 80 s watch + 45 s hard stop + the last read
const SEND_DEADLINE_MS = ROUTE_LIMIT_MS - RESTORE_MS - 20_000; // no text (or decision) starts after this
const CB_FRESH_MS = 3 * DAY;               // the daily CloseBot check must be this fresh
const LOCK_MS = ROUTE_LIMIT_MS + 10_000;
const PAID_STATUS = new Set(["booked", "paid", "paid-not-booked", "paid-followup"]);

/* THE TEXT — approved by the owner 11/29/2026 (Draft A, exact words).
   {first} = her clean first name ("there" when junk/empty); {day} = "Mon, Nov 23",
   the day of the time she picked, as the booking page showed it; {service} =
   the area she asked for, "appointment" when unknown; {link} = her confirm
   link with ?via=rebook. */
export const REBOOK_SMS_TEXT = "Hi {first}! Your {day} time for your {service} has passed, no problem. Want a new time? Pick one here: {link}";
const REBOOK_SENT = /time for your .{1,60} has passed, no problem/i; // our text already in her thread

export function rebookSmsText(v: { first: string; slotIso: string | null; service: string; link: string }): string | null {
  const w = smsWhen(v.slotIso);
  if (!w) return null;
  return REBOOK_SMS_TEXT
    .replace("{first}", v.first || "there")
    .replace("{day}", w.day)
    .replace("{service}", v.service || "appointment")
    .replace("{link}", v.link);
}

/** Same side for every contact of one phone; unrelated to the email's, the pick text's and the deposit-ask coins. */
export function rebookSmsArm(phone: string | null | undefined): Arm {
  return createHash("sha256").update(`rebook-sms-v1:${last10(phone)}`).digest()[0] & 1 ? "sms" : "hold";
}

// ─── Switch ─────────────────────────────────────────────────────────────────
export type RebookSmsSettings = {
  enabled: boolean; startAt: string | null; updatedBy?: string | null;
  versions?: string[];   // Clients Master versions that get it, normalised ("v3", "v2.3", "v1"). Default V3 + V2.3.
  holidays?: string[];   // extra "YYYY-MM-DD" days with no text (US holidays are built in)
};
const DEFAULTS: RebookSmsSettings = { enabled: false, startAt: null, versions: ["v3", "v2.3"] };

const isMissingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(String(e.message ?? "")));

export async function getRebookSmsSettings(svc: Svc): Promise<RebookSmsSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", REBOOK_SMS_KEY).maybeSingle();
  return { ...DEFAULTS, ...((data?.value as Partial<RebookSmsSettings> | null) ?? {}) };
}

/** On → only times that pass from now on count. Refuses while the table is missing. */
export async function setRebookSmsEnabled(svc: Svc, enabled: boolean, by: string): Promise<RebookSmsSettings> {
  const prev = await getRebookSmsSettings(svc);
  const next: RebookSmsSettings = { ...prev, enabled, updatedBy: by };
  if (enabled && !prev.enabled) {
    const probe = await svc.from(TABLE).select("contact_id").limit(1);
    if (isMissingTable(probe.error)) throw new Error(`The ${TABLE} table isn't created yet (supabase/rebook-sms.sql) — it stays off.`);
    if (probe.error) throw new Error(probe.error.message);
    next.startAt = new Date().toISOString();
    // Back on after a pause: whoever was still waiting is closed, never texted late.
    const { error: pe } = await svc.from(TABLE).update({ status: "paused", due_at: null, updated_at: next.startAt })
      .eq("status", "pending").lt("slot_at", next.startAt);
    if (pe) throw new Error(pe.message);
  }
  const { error } = await svc.from("app_settings").upsert({ key: REBOOK_SMS_KEY, value: next, updated_by: by, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return next;
}

// ─── Her clock: the window ──────────────────────────────────────────────────
const fmtCache = new Map<string, Intl.DateTimeFormat>();
export function localParts(ms: number, tz: string): { ymd: string; hour: number; weekday: number } {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short" });
    fmtCache.set(tz, f);
  }
  const parts = f.formatToParts(new Date(ms));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday"));
  return { ymd: `${g("year")}-${g("month")}-${g("day")}`, hour: Number(g("hour")) % 24, weekday: wd };
}
export const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const nthWeekday = (y: number, month: number, weekday: number, n: number) => { // n-th weekday of a month (n = -1: the last)
  if (n > 0) { const first = new Date(Date.UTC(y, month, 1)).getUTCDay(); return Date.UTC(y, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7); }
  const lastDay = new Date(Date.UTC(y, month + 1, 0)); return Date.UTC(y, month, lastDay.getUTCDate() - ((lastDay.getUTCDay() - weekday + 7) % 7));
};
/** US days with no text: New Year's Day and Eve, Memorial Day, July 4, Labor Day, Thanksgiving, Christmas Eve and Day. */
export function noTextDays(year: number): Set<string> {
  const d = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return new Set([
    `${year}-01-01`, d(nthWeekday(year, 4, 1, -1)), `${year}-07-04`, d(nthWeekday(year, 8, 1, 1)),
    d(nthWeekday(year, 10, 4, 4)), `${year}-12-24`, `${year}-12-25`, `${year}-12-31`,
  ]);
}
/* May a text go at `ms`? Her local day is one of the 3 days after the time's
   day, not a Sunday or a holiday, and her clock reads 10:00–17:59. */
function allowedAt(ms: number, slotMs: number, tz: string, extra: Set<string>): boolean {
  const slotDay = localParts(slotMs, tz).ymd;
  const p = localParts(ms, tz);
  if (p.ymd <= slotDay || p.ymd > addDays(slotDay, WINDOW_DAYS)) return false;
  if (p.weekday === 0 || p.weekday < 0) return false;
  if (extra.has(p.ymd) || noTextDays(Number(p.ymd.slice(0, 4))).has(p.ymd)) return false;
  return p.hour >= SEND_HOURS.from && p.hour < SEND_HOURS.to;
}
/** The first moment from `fromMs` on when the text may go (quarter-hour steps), or null when her window is over. */
export function nextSendAt(fromMs: number, slotMs: number, tz: string, extra: Set<string> = new Set()): number | null {
  if (allowedAt(fromMs, slotMs, tz, extra)) return fromMs;
  const end = slotMs + (WINDOW_DAYS + 2) * DAY;
  for (let t = Math.ceil(Math.max(fromMs, slotMs) / 900_000) * 900_000; t <= end; t += 900_000) {
    if (allowedAt(t, slotMs, tz, extra)) return t;
  }
  return null;
}

// ─── Small GHL readers ──────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** GET that waits and retries on 429 / 5xx / network errors. Null = no answer. */
async function ghlGet(url: string, tok: string, version = "2021-07-28"): Promise<Response | null> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${tok}`, Version: version, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r && r.status !== 429 && r.status < 500) return r;
    if (i < 3) await sleep(1_500 * (i + 1) + Math.floor(Math.random() * 1_000));
    else return r;
  }
  return null;
}
export async function contactNow(tok: string, contactId: string) {
  let cr: Awaited<ReturnType<typeof readContact>> = { kind: "error", why: "not read" };
  for (let i = 0; i < 3; i++) {
    cr = await readContact(tok, contactId).catch((e) => ({ kind: "error" as const, why: e instanceof Error ? e.message : String(e) }));
    if (cr.kind !== "error" || !/ 429| 5\d\d|fetch failed|timeout|aborted/i.test(cr.why)) break;
    await sleep(1_500 * (i + 1));
  }
  return cr;
}

export type Appt = { id: string; status: string; startIso: string; startMs: number; addedMs: number };
/** Every appointment of hers, on any calendar (GHL gives the studio's wall clock; `tz` puts it on a real time). Null = unreadable. */
export async function appointmentsOf(tok: string, contactId: string, tz: string): Promise<Appt[] | null> {
  const r = await ghlGet(`${GHL}/contacts/${encodeURIComponent(contactId)}/appointments`, tok);
  if (!r || !r.ok) return null;
  const ev = (((await r.json().catch(() => ({}))) as { events?: Record<string, unknown>[] }).events ?? []);
  return ev.filter((e) => e.id && e.deleted !== true).map((e) => {
    const startIso = wallToIso(String(e.startTime ?? ""), tz);
    return {
      id: String(e.id), status: String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase(),
      startIso, startMs: Date.parse(startIso), addedMs: Date.parse(wallToIso(String(e.dateAdded ?? ""), tz)),
    };
  });
}
export const DEAD_APPT = new Set(["cancelled", "canceled"]);
export const AI_HOLD = "invalid"; // the AI's unpaid hold (src/lib/onebox.ts AI_HOLD_STATUS)

/* Stages where she is handled, finished, booked, paused or out (names read
   across all 153 live studios' pipelines 11/29/2026). The plan's list —
   Call Later, Declining, Deposit Reminder (sends its own texts), Deposit
   Collected, Session Done, 5 Stars, Reactivation (its own texts) — plus
   every booked / consultation / hold / pause / do-not-contact variant.
   Normal ones pass: Very Hot-Lead (Filled Survey), Text, 2nd/3rd Attempt,
   Warm / Hot / New Leads, Follow-Up, Contacted, Requested Info. */
const STOP_STAGE = /later|declin|dnd|do not|deposit|session|complete|closed|star|book|appointment|confirm|show|reactiv|touch|retention|annual|training|student|course|cancel|contract|lost|not interested|\bwon\b|won.?t contact|paid|payment|consult|video|hold|pause|calendar|candidate|removal|returning|\bcall\b|tried|service done|disqualif|interview|registration/i;
export type Pipes = Map<string, Map<string, string>>;
export async function stageCheck(tok: string, locationId: string, contactId: string, pipes: Pipes): Promise<{ ok: true; stop: string | null } | { ok: false; why: string }> {
  const r = await ghlGet(`${GHL}/opportunities/search?location_id=${encodeURIComponent(locationId)}&contact_id=${encodeURIComponent(contactId)}`, tok);
  if (!r || !r.ok) return { ok: false, why: `opportunities HTTP ${r?.status ?? 0}` };
  const opps = (((await r.json().catch(() => ({}))) as { opportunities?: { pipelineStageId?: string; status?: string }[] }).opportunities ?? []);
  if (!opps.length) return { ok: true, stop: null };
  let names = pipes.get(locationId);
  if (!names) {
    const pr = await ghlGet(`${GHL}/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`, tok);
    if (!pr || !pr.ok) return { ok: false, why: `pipelines HTTP ${pr?.status ?? 0}` };
    names = new Map();
    for (const pl of (((await pr.json().catch(() => ({}))) as { pipelines?: { stages?: { id: string; name: string }[] }[] }).pipelines ?? [])) for (const s of pl.stages ?? []) names.set(s.id, s.name);
    pipes.set(locationId, names);
  }
  for (const o of opps) {
    const status = String(o.status ?? "open").toLowerCase();
    if (status !== "open") return { ok: true, stop: `opportunity ${status}` };
    const stage = names.get(String(o.pipelineStageId ?? "")) ?? "";
    if (STOP_STAGE.test(stage)) return { ok: true, stop: stage };
  }
  return { ok: true, stop: null };
}

/* Tags that mean "leave her alone": the AI's goodbye, declining, the
   artist's stop, a paid booking, win-back, the 100-day plan's
   Reactivation pause, opt-outs. Paid tags are checked on their own.
   "win back" = the studio-lead win-back texts (the 11/2026 senders and the
   Black Friday run add it; the campaign began in 11/2026, so every such tag
   is recent). "win-back-2026" is the agency's own B2B tag (winback.ts) —
   kept, but it never sits on a studio lead. AI_HANDOFF_TAG ("ai handoff")
   = the AI handed her to the artist after a firm cancel / refund ask
   (owner 11/30/2026): no text, her "ai off" stays. */
export const STOP_TAGS = ["declining", "stop nurturing", "onebox-booked", "win back", "win-back-2026", "reactivation running", AI_HANDOFF_TAG, "opted out", "opt out", "opt-out", "dnd", "do not contact", "wrong number", "not interested", "unsubscribed"];

/* Another GHL contact with her phone in this studio (duplicates exist; some
   paid on the twin — "orphan payers"): paid or booked there → she is too. */
export async function twinCheck(tok: string, locationId: string, contactId: string, phone10: string, tz: string): Promise<{ ok: true; why: string | null } | { ok: false; why: string }> {
  if (phone10.length !== 10) return { ok: true, why: null };
  const r = await ghlGet(`${GHL}/contacts/?locationId=${encodeURIComponent(locationId)}&query=${phone10}&limit=10`, tok);
  if (!r || !r.ok) return { ok: false, why: `twin search HTTP ${r?.status ?? 0}` };
  const twins = ((((await r.json().catch(() => ({}))) as { contacts?: { id?: string; phone?: string }[] }).contacts ?? []))
    .filter((t) => t.id && t.id !== contactId && last10(t.phone) === phone10).slice(0, 3);
  for (const t of twins) {
    const cr = await contactNow(tok, String(t.id));
    if (cr.kind === "gone") continue;
    if (cr.kind === "error") return { ok: false, why: `twin read: ${cr.why}` };
    const tags = lowerTags(cr.c);
    if (hasPaidTag(cr.c)) return { ok: true, why: "twin_paid" };
    if (tags.includes("onebox-booked") || tags.includes("booked")) return { ok: true, why: "twin_booked" };
    const ap = await appointmentsOf(tok, String(t.id), tz);
    if (!ap) return { ok: false, why: "twin appointments unreadable" };
    if (ap.some((a) => !DEAD_APPT.has(a.status) && a.status !== AI_HOLD)) return { ok: true, why: "twin_booked" };
    if (ap.some((a) => a.status === AI_HOLD && a.startMs > Date.now())) return { ok: true, why: "twin_future_hold" };
  }
  return { ok: true, why: null };
}

/** Paid on any funnel of this studio with her phone (180 days), whatever contact it sits on. */
export async function paidSamePhone(svc: Svc, locationId: string, phone10: string, nowMs: number): Promise<{ ok: true; paid: boolean } | { ok: false; why: string }> {
  if (phone10.length !== 10) return { ok: true, paid: false };
  const { data, error } = await svc.from("onebox_leads").select("phone, ghl_status, paid_at").eq("location_id", locationId)
    .ilike("phone", `%${phone10.slice(-4)}%`).gte("created_at", new Date(nowMs - 180 * DAY).toISOString()).limit(200);
  if (error) return { ok: false, why: `same-phone rows: ${error.message}` };
  return { ok: true, paid: (data ?? []).some((r) => last10(r.phone as string) === phone10 && (PAID_STATUS.has(String(r.ghl_status ?? "")) || !!r.paid_at)) };
}

export const isCall = (m: Msg) => /CALL/i.test(m.type);
export const isEmail = (m: Msg) => /EMAIL/i.test(m.type);
export const byCloseBot = (m: Msg) => m.dir === "outbound" && /closebot/i.test(m.app);
/* A text a person approved and sent through our own app ("New PMU Dashboard
   Connector": win-back replies, the Blast tab, the AI Reply tab). byPerson
   can't see these (they carry an app name). Our own automatic texts from
   that app — the pick text, this text, the AI-back-on check-in — are not a
   person. */
const OUR_APP = /dashboard connector/i;
/* Our own automatic texts. still-sms.ts (the next-day "Still want …? It isn't booked yet" text) has its own copy of its pattern (STILL_SENT). */
export const OUR_AUTO_TEXT = /You picked .{1,80} for your .{1,60}Finish your booking here|time for your .{1,60} has passed, no problem|still thinking about your .{1,60}Happy to answer any questions|Still want .{1,80} for your .{1,60}\? It isn't booked yet/i;
export const byOurAppPerson = (m: Msg) => m.dir === "outbound" && !isEmail(m) && !isCall(m) && OUR_APP.test(m.app) && !OUR_AUTO_TEXT.test(m.body);
export const handledBy = (m: Msg) => byPerson(m) || byOurAppPerson(m);
/* Her last message, when neither the AI nor a person answered it: only a
   plain "yes / ok / hi / thanks" or emoji alone may pass. Anything else — a
   question in any language, a price ask, a doubt, a "not right now", a
   complaint, a photo — is left for a person (problem B). A "?" never passes. */
const PLAIN_WORDS = /^(?:(?:yes|yess|yeah|yep|yup|ok|okay|okk|kk|k|hi|hii|hello|hey|thanks|thank ?you|thank u|thx|ty|so much)\s*)+$/;
export function plainReply(body: string): boolean {
  const raw = String(body ?? "").trim();
  if (!raw || raw.includes("?")) return false; // a photo / empty message, or a question
  const words = raw.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!words) return /\p{Extended_Pictographic}/u.test(raw) && !/[0-9]/.test(raw); // emoji alone
  return words.length <= 40 && PLAIN_WORDS.test(words);
}

// ─── Deciding one person ────────────────────────────────────────────────────
type Arm = "sms" | "hold";
type Person = {
  contact_id: string; location_id: string; slug: string; lead_id: number | null; phone: string | null; phone10: string | null; arm: Arm;
  picked_at: string; slot_at: string; status: string; due_at: string | null; attempts: number; decided_at: string | null;
};
const PERSON_COLS = "contact_id, location_id, slug, lead_id, phone, phone10, arm, picked_at, slot_at, status, due_at, attempts, decided_at";
const LEAD_COLS = "id, slug, location_id, ghl_contact_id, ghl_status, full_name, phone, picked_time_at, slot_iso, paid_at, created_at, ghl_appointment_id, answers";

type Decision =
  | { kind: "skip"; why: string; detail?: string }
  | { kind: "later"; why: string }                                  // couldn't read something: try again (max 3)
  | { kind: "defer"; at: number; why: string }                      // not now: look again at `at`
  | { kind: "go"; text: string; slotIso: string; tz: string; sendAt: number; ai: boolean; first: string; service: string; version: string; tagsBefore: string[] };

type Studio = { version: string; live: boolean } | null;
type Ctx = {
  svc: Svc; now: number; startAtMs: number; dryRun: boolean; anyHour: boolean;
  funnels: Map<string, PickFunnel>; testSlugs: Set<string>; skipLocs: Set<string>; versions: Set<string>; holidays: Set<string>;
  studio: (loc: string) => Studio; aiOn: (loc: string) => boolean;
  token: (loc: string) => Promise<string | null>; tz: (loc: string) => Promise<string>;
  pipes: Pipes;
};
export const normVersion = (v: string) => v.toLowerCase().replace(/[^a-z0-9.]/g, "");

async function decideOne(ctx: Ctx, p: Person): Promise<Decision> {
  const { svc, now } = ctx;
  const skip = (why: string, detail?: string): Decision => ({ kind: "skip", why, detail });

  // 1. The studio and the funnel (cheap, from our own lists).
  const funnel = ctx.funnels.get(p.slug);
  if (!funnel) return skip("funnel_off");
  if (ctx.skipLocs.has(p.location_id)) return skip("skip_list");
  if (p.location_id === AGENCY_LOCATION) return skip("agency");
  const cfg = funnel.config ?? {};
  // No calendar → the confirm page can't tell a passed reserved time from a new one (paylead), so no link to send.
  if (!String(cfg.calendarId ?? "")) return skip("no_calendar");
  const test = ctx.testSlugs.has(p.slug);
  let version = "test";
  if (!test) {
    const st = ctx.studio(p.location_id);
    if (!st) return skip("studio_not_on_clients_list");
    if (!st.live) return skip("studio_not_live");
    if (!ctx.versions.has(st.version)) return skip("version_off", st.version);
    version = st.version;
  }

  // 2. Her funnel rows: still unpaid, her newest time is the passed one.
  const { data: rowData, error: re } = await svc.from("onebox_leads").select(LEAD_COLS).eq("ghl_contact_id", p.contact_id).eq("location_id", p.location_id);
  if (re) return { kind: "later", why: `lead rows: ${re.message}` };
  const all = (rowData ?? []) as PickLead[];
  if (!all.length) return skip("no_lead_row");
  if (all.some((r) => (r.answers ?? {}).disqualified)) return skip("disqualified");
  if (!test && all.some((r) => isTest(r))) return skip("test_lead");
  const rows = all.filter((r) => r.slug === p.slug).length ? all.filter((r) => r.slug === p.slug) : all;
  const newest = newestRow(rows.filter((r) => r.picked_time_at).length ? rows.filter((r) => r.picked_time_at) : rows);
  const pickedAt = String(newest.picked_time_at ?? p.picked_at);
  const pickMs = Date.parse(pickedAt);
  const unpaid = (r: PickLead) => !r.paid_at && !PAID_STATUS.has(String(r.ghl_status ?? ""));
  const aheadMs = all.filter(unpaid).map((r) => Date.parse(String(r.slot_iso ?? ""))).filter((ms) => Number.isFinite(ms) && ms > now);
  const waitFor = (ms: number, why: string): Decision => (ms - now > FUTURE_FAR_MS ? skip(`${why}_far`) : { kind: "defer", at: ms + 3600_000, why });
  if (aheadMs.length) return waitFor(Math.max(...aheadMs), "future_time"); // she picked a new time: wait for it to pass
  const ps = await leadPaidState(svc, p.slug, p.contact_id, p.phone, pickedAt);
  if (ps.kind === "error") return { kind: "later", why: ps.why };
  if (ps.kind === "no_lead_row") return skip("no_lead_row");
  if (ps.kind !== "open") return skip(ps.kind); // paid | paid_earlier
  const phone10 = last10(p.phone ?? newest.phone);
  const sp = await paidSamePhone(svc, p.location_id, phone10, now);
  if (!sp.ok) return { kind: "later", why: sp.why };
  if (sp.paid) return skip("paid_same_phone");

  // 3. Her live contact.
  const tok = await ctx.token(p.location_id);
  if (!tok) return { kind: "later", why: "no GHL token for the sub-account" };
  const locTz = await ctx.tz(p.location_id);
  if (!locTz) return { kind: "later", why: "studio time zone unreadable" };
  const cr = await contactNow(tok, p.contact_id);
  if (cr.kind === "gone") return skip("contact_gone");
  if (cr.kind === "error") return { kind: "later", why: cr.why };
  const c = cr.c;
  if (c.locationId && String(c.locationId) !== p.location_id) return skip("other_location");
  const tags = lowerTags(c);
  if (hasPaidTag(c)) return skip("paid_tag");
  if (hasGoodbyeTag(tags)) return skip("goodbye_tag");
  const stopTag = tags.find((t) => STOP_TAGS.includes(t));
  if (stopTag) return skip("stop_tag", stopTag);
  if (!String(c.phone ?? "").trim()) return skip("no_phone");
  // SMS do-not-disturb ("permanent" = she texted STOP), or the contact-wide DND switch.
  const smsDnd = String(((c.dndSettings ?? {}) as Record<string, { status?: string } | undefined>).SMS?.status ?? "").toLowerCase();
  if (c.dnd === true || smsDnd === "active" || smsDnd === "permanent") return skip("sms_dnd");
  const co = await paidOnCheckout(svc, String(c.email ?? "").trim(), String(cfg.fanbasisProductId ?? "").trim(), pickedAt);
  if (!co.ok) return { kind: "later", why: co.why };
  if (co.paid) return skip("paid_checkout");

  // 4. Booked anywhere? Any real appointment (any calendar, any time) = booked. AI holds ("invalid") only count while ahead.
  const ap = await appointmentsOf(tok, p.contact_id, locTz);
  if (!ap) return { kind: "later", why: "appointments unreadable" };
  const real = ap.filter((a) => !DEAD_APPT.has(a.status) && a.status !== AI_HOLD);
  if (real.length) return skip("booked", real[0].status);
  const holds = ap.filter((a) => a.status === AI_HOLD && Number.isFinite(a.startMs));
  const futureHold = holds.filter((a) => a.startMs > now);
  if (futureHold.length) return waitFor(Math.max(...futureHold.map((a) => a.startMs)), "future_hold");
  if (tags.includes("booked") && !holds.length) return skip("booked_tag"); // the AI booked her, but nothing on a calendar explains it
  // The reserved-time field (the funnel writes it; the team or the AI may too).
  let reservedIso = "";
  const fm = await getSurveyFieldMap(p.location_id, tok);
  const rf = fm.reserved_time ? ((c.customFields as { id?: string; value?: unknown }[] | undefined) ?? []).find((x) => x.id === fm.reserved_time) : undefined;
  if (rf?.value) {
    const wall = parseReservedTime(String(rf.value));
    if (wall) reservedIso = wallToIso(wall, locTz);
    if (reservedIso && Date.parse(reservedIso) > now) return waitFor(Date.parse(reservedIso), "future_time");
  }

  // 5. The time the text names: the latest of her funnel time, the reserved time and the AI holds of this visit — all passed.
  const visitStart = pickMs - VISIT_MS;
  const times = [String(newest.slot_iso ?? ""), reservedIso, ...holds.filter((a) => a.addedMs >= visitStart).map((a) => a.startIso)]
    .filter((iso) => iso && Number.isFinite(Date.parse(iso)));
  if (!times.length) return skip("no_time");
  const slotIso = times.sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const slotMs = Date.parse(slotIso);
  if (slotMs < ctx.startAtMs) return skip("before_switch_on");

  // 6. Her window: the 3 days after, Mon–Sat 10–6 her time. Not yet → look again then (both sides alike).
  const tz = leadTimezone(c, locTz);
  const first = nextSendAt(now, slotMs, tz, ctx.holidays);
  if (first === null) return skip("too_late");
  if (first > now + 60_000 && !ctx.dryRun && !ctx.anyHour) return { kind: "defer", at: first, why: "not_yet" };

  // 7. A twin contact with her phone that paid or booked.
  const tw = await twinCheck(tok, p.location_id, p.contact_id, phone10, locTz);
  if (!tw.ok) return { kind: "later", why: tw.why };
  if (tw.why) return skip(tw.why);

  // 8. Stage.
  const sc = await stageCheck(tok, p.location_id, p.contact_id, ctx.pipes);
  if (!sc.ok) return { kind: "later", why: sc.why };
  if (sc.stop) return skip("stage", sc.stop);

  // 9. Her messages (every channel).
  const h = await history(tok, p.location_id, p.contact_id, pickMs - HISTORY_MS);
  if (!h) return { kind: "later", why: "messages unreadable" };
  if (!h.complete) return skip("history_too_long");
  const msgs = h.msgs; // newest first
  const bye = msgs.find((m) => m.dir === "outbound" && m.at >= visitStart && goodbyeKind(m.body));
  if (bye) return skip("goodbye_text", goodbyeKind(bye.body) ?? "");
  if (msgs.some((m) => m.dir === "outbound" && REBOOK_SENT.test(m.body))) return skip("already_texted");
  const person = msgs.find((m) => m.at >= visitStart && byPerson(m));
  if (person) return skip(isCall(person) ? "artist_call" : "artist_text");
  if (msgs.some((m) => m.at >= visitStart && byOurAppPerson(m))) return skip("team_text"); // a person texted her through our app
  if (msgs.some((m) => m.dir === "inbound" && isCall(m) && m.at >= pickMs)) return skip("inbound_call");
  const replied = msgs.some((m) => m.dir === "inbound");
  const lastIn = msgs.find((m) => m.dir === "inbound" && !isCall(m));
  if (lastIn) {
    const after = msgs.filter((m) => m.dir === "outbound" && m.at > lastIn.at);
    const answered = after.some((m) => byCloseBot(m) || handledBy(m));
    /* Not answered by the AI or a person → leave it for a person (problem B):
       nothing at all came after her message, or only automations did and it
       is more than a plain "ok / thanks / hi" or an emoji. */
    if (!answered && (!after.length || !plainReply(lastIn.body))) return skip("her_message_unanswered");
  }
  // "ai off" after she has written to us may be the artist, a handoff or a stage stop: never undo it, never talk over it.
  if (tags.includes("ai off") && replied) return skip("ai_off_after_reply");

  // 10. Nobody texted her in the last 24 h (CloseBot: 48 h) — else wait, inside her window.
  const lastText = msgs.find((m) => m.dir === "outbound" && !isEmail(m) && !isCall(m));
  const lastCb = msgs.find(byCloseBot);
  const quietAt = Math.max(lastText ? lastText.at + QUIET_ANY_MS : 0, lastCb ? lastCb.at + QUIET_CLOSEBOT_MS : 0);
  const sendAt = nextSendAt(Math.max(now, quietAt), slotMs, tz, ctx.holidays);
  if (sendAt === null) return skip(quietAt > now ? "recent_texts" : "too_late");
  if (sendAt > now + 60_000 && !ctx.dryRun && !ctx.anyHour) return { kind: "defer", at: sendAt, why: quietAt > now ? "recent_texts" : "not_yet" };

  // 11. The text.
  const fname = firstName(String(c.firstName ?? ""), newest.full_name);
  const service = serviceWords(lastArea(rows));
  const text = rebookSmsText({ first: fname, slotIso: studioClock(slotIso, locTz), service, link: confirmLink(p.slug, p.contact_id, "rebook") });
  if (!text) return skip("no_time");
  return { kind: "go", text, slotIso, tz, sendAt, ai: test || ctx.aiOn(p.location_id), first: fname, service, version, tagsBefore: tags };
}

// ─── Sending ────────────────────────────────────────────────────────────────
export type SendResult = { ok: boolean; status: number; messageId: string | null; error: string | null; unknown: boolean };
/** One SMS from the sub-account. Never throws; a timeout / network error = "unknown" (it may have gone out). */
export async function sendSms(tok: string, contactId: string, message: string): Promise<SendResult> {
  try {
    const r = await fetch(`${GHL}/conversations/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ type: "SMS", contactId, message }),
      signal: AbortSignal.timeout(25_000),
    });
    if (r.ok) {
      const j = (await r.json().catch(() => ({}))) as { messageId?: string; id?: string };
      return { ok: true, status: r.status, messageId: String(j.messageId ?? j.id ?? "") || null, error: null, unknown: false };
    }
    return { ok: false, status: r.status, messageId: null, error: `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 180)}`, unknown: false };
  } catch (e) {
    return { ok: false, status: 0, messageId: null, error: e instanceof Error ? e.message : String(e), unknown: true };
  }
}

/* One run at a time: a lease row in app_settings, taken with a conditional
   update (only when the last lease has run out). Null = another run holds it. */
export async function takeLock(svc: Svc, lockKey = LOCK_KEY): Promise<string | null> {
  const nowIso = new Date().toISOString();
  await svc.from("app_settings").upsert({ key: lockKey, value: { until: "1970-01-01T00:00:00.000Z", run: null }, updated_at: nowIso }, { onConflict: "key", ignoreDuplicates: true });
  const run = randomUUID();
  const { data, error } = await svc.from("app_settings")
    .update({ value: { until: new Date(Date.now() + LOCK_MS).toISOString(), run }, updated_at: nowIso })
    .eq("key", lockKey).lt("value->>until", nowIso).select("key");
  return !error && data?.length ? run : null;
}
export async function dropLock(svc: Svc, run: string, lockKey = LOCK_KEY) {
  await svc.from("app_settings").update({ value: { until: new Date().toISOString(), run: null }, updated_at: new Date().toISOString() })
    .eq("key", lockKey).eq("value->>run", run);
}

/* Both skip lists, fail closed: unreadable or missing → throw (nothing goes
   out this run). A dry run may stand in for a list not created yet
   (`assume`), and says so. */
export async function skipLocations(svc: Svc, dryRun: boolean, assume: string[] | undefined, notes: string[], ownKey = REBOOK_SKIP_KEY, sqlFile = "supabase/rebook-sms.sql"): Promise<Set<string>> {
  const { data, error } = await svc.from("app_settings").select("key, value").in("key", [SHARED_SKIP_KEY, ownKey]);
  if (error) throw new Error(`skip lists unreadable: ${error.message}`);
  const rows = (data ?? []) as { key: string; value: unknown }[];
  const out = new Set<string>();
  for (const key of [SHARED_SKIP_KEY, ownKey]) {
    const row = rows.find((r) => r.key === key);
    if (row && Array.isArray(row.value)) { for (const v of row.value) out.add(String(v)); continue; }
    if (dryRun && key === ownKey) { for (const v of assume ?? []) out.add(String(v)); notes.push(`app_settings ${key} is missing — dry run used ${assume?.length ?? 0} assumed ids`); continue; }
    throw new Error(`app_settings ${key} is missing or not a list — nothing goes out (${sqlFile})`);
  }
  return out;
}

// ─── The run ────────────────────────────────────────────────────────────────
export type RebookPreview = { contactId: string; slug: string; locationId: string; arm: Arm; version: string; ai: boolean; slotIso: string; dueAt: string; text: string; segments: number };
export type RebookSmsRun = {
  enabled: boolean; dryRun: boolean; tableMissing?: boolean; locked?: boolean;
  window: { from: string; to: string } | null;
  enrolled: { sms: number; hold: number };
  checked: number; unchecked: number; sent: number; held: number; deferred: Record<string, number>;
  aiRestored: Record<string, number>; alerts: number;
  skipped: { sms: Record<string, number>; hold: Record<string, number> };
  errors: string[]; partial: boolean;
  // Dry run only:
  page?: { offset: number; size: number; total: number; nextOffset: number | null }; // nextOffset: run again with &offset= to check the rest
  wouldSend?: RebookPreview[];   // the text side: who WOULD get the text (now, or at dueAt)
  wouldHold?: RebookPreview[];   // the held-back side: passed every check, would be recorded, gets nothing
  skippedList?: { contactId: string; slug: string; arm: Arm; reason: string; detail?: string }[];
};

/* Enrol people whose newest time has passed (both sides, "pending"), then
   decide what's due: every check, both sides, at the same moment — text
   side → send, held-back side → "held".
   dryRun: nothing is written or sent; everyone whose time passed since
   `sinceIso` (default: the last 4 days) is checked now and listed, with the
   moment the text would go (her window, her quiet hours). 568 people took
   ~8 min on 11/29/2026 (3 at a time), so a few hundred don't fit one 300 s
   route call: `offset` + `limit` check one page, and `page.nextOffset` says where
   the next page starts (null = all checked). The order is by row id, so
   pages line up when the calls follow each other (a time that passes in
   between can shift a page by one person).
   Test runs only (scripts, never the cron): `onlyContacts` limits the run to
   those contacts; `extraSlugs` adds internal funnels such as the Demo one
   (with the switch off, ONLY those funnels — a test can never text a real
   lead); `testAnyHour` skips the clock gate. */
export async function runRebookSms(svc: Svc, opts: {
  dryRun?: boolean; sinceIso?: string; now?: Date; budgetMs?: number; limit?: number; offset?: number; listSkips?: boolean;
  extraSlugs?: string[]; onlyContacts?: string[]; testAnyHour?: boolean;
  assumeSkip?: string[]; // dry run only: stands in for app_settings rebook_sms_skip before it exists
} = {}): Promise<RebookSmsRun> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const now = (opts.now ?? new Date()).getTime();
  const dryRun = !!opts.dryRun;
  const only = opts.onlyContacts?.length ? new Set(opts.onlyContacts) : null;
  const budget = dryRun ? (opts.budgetMs ?? 240_000) : Math.min(opts.budgetMs ?? SEND_DEADLINE_MS, SEND_DEADLINE_MS);
  let settings = await getRebookSmsSettings(svc);
  const res: RebookSmsRun = {
    enabled: settings.enabled, dryRun, window: null, enrolled: { sms: 0, hold: 0 }, checked: 0, unchecked: 0, sent: 0, held: 0, deferred: {},
    aiRestored: {}, alerts: 0, skipped: { sms: {}, hold: {} }, errors: [], partial: false,
    ...(dryRun ? { wouldSend: [], wouldHold: [] } : {}), ...(opts.listSkips || dryRun ? { skippedList: [] } : {}),
  };
  // Off → nothing. A dry run brings its own start; a test run (named contacts) only reaches the internal test funnels.
  const testOnly = !dryRun && !settings.enabled && !!only && !!opts.extraSlugs?.length;
  const startAt = dryRun ? (opts.sinceIso ?? settings.startAt ?? new Date(now - 4 * DAY).toISOString()) : settings.enabled ? settings.startAt : testOnly ? new Date(now - 4 * DAY).toISOString() : null;
  if (!startAt) return res;
  const startAtMs = Date.parse(startAt);

  let lock: string | null = null;
  if (!dryRun) {
    lock = await takeLock(svc);
    if (!lock) { res.locked = true; return res; }
  }
  try {
    await inner();
  } finally {
    if (lock) await dropLock(svc, lock).catch(() => undefined);
  }
  return res;

  async function inner() {
    // ── Studios ──
    /* The off-switches REPLACE eligibleFunnels' default: a studio that asked
       for no deposit email or no pick text (Beauty Marked PMU: noPickEmail,
       Alluring: noPickSms) gets no re-book text either, until the owner says. */
    let funnels = await eligibleFunnels(svc, ["noRebookSms", "noPickEmail", "noPickSms"]);
    const testSlugs = new Set<string>();
    if (opts.extraSlugs?.length) {
      const { data: extra } = await svc.from("onebox_clients").select("slug, location_id, client_name, status, config, extras").in("slug", opts.extraSlugs);
      if (testOnly) funnels = new Map();
      for (const f of (extra ?? []) as PickFunnel[]) { funnels.set(f.slug, f); testSlugs.add(f.slug); }
    }
    const skipLocs = await skipLocations(svc, dryRun, opts.assumeSkip, res.errors);
    const dir = await loadDirectory(svc);
    const studio = (loc: string): Studio => {
      const c = dir.byLocation.get(loc)?.client;
      return c ? { version: normVersion(c.version), live: c.status.toLowerCase() === "live" } : null;
    };
    const { data: cbRow } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
    const cb = (cbRow?.value ?? null) as CbClients | null;
    const cbFresh = !!cb?.at && now - Date.parse(cb.at) < CB_FRESH_MS;
    if (!cbFresh) {
      res.errors.push(`the daily CloseBot check is missing or older than 3 days (${cb?.at ?? "none"}) — can't tell whose AI answers`);
      if (!dryRun && !testOnly) return; // send nothing blind
    }
    const cbOn = new Set((cb?.clients ?? []).filter((r) => r.loc && r.s === "on").map((r) => r.loc as string));
    const versions = new Set((settings.versions ?? DEFAULTS.versions!).map(normVersion));
    const holidays = new Set((settings.holidays ?? []).map(String));

    const toks = new Map<string, Promise<string | null>>();
    const tzs = new Map<string, string>();
    const token = (loc: string) => {
      if (!toks.has(loc)) toks.set(loc, getAppLocationToken(loc).then((t) => t.token ?? null).catch(() => null));
      return toks.get(loc)!;
    };
    const tz = async (loc: string) => {
      if (tzs.get(loc)) return tzs.get(loc)!;
      const t = await token(loc);
      let z = "";
      for (let i = 0; t && !z && i < 3; i++) { z = await locationTimezone(loc, t); if (!z) await sleep(1_000 * (i + 1)); }
      if (z) tzs.set(loc, z);
      return z;
    };
    const ctx: Ctx = {
      svc, now, startAtMs, dryRun, anyHour: !!(only && opts.testAnyHour), funnels, testSlugs, skipLocs, versions, holidays,
      studio, aiOn: (loc) => cbOn.has(loc), token, tz, pipes: new Map(),
    };

    // ── 1. Enrol: newest time passed since the switch-on (and inside the last 4.5 days) ──
    const fromMs = Math.max(startAtMs, now - ENROL_LOOKBACK_MS);
    res.window = { from: new Date(fromMs).toISOString(), to: new Date(now).toISOString() };
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const found: PickLead[] = [];
    for (let from = 0; ; from += 1000) {
      // slot_iso is the studio's wall clock with its offset: the date prefix is within a day of the real time — filtered exactly below.
      let q = svc.from("onebox_leads").select(LEAD_COLS)
        .gte("slot_iso", day(fromMs - DAY)).lt("slot_iso", day(now + 2 * DAY))
        .not("picked_time_at", "is", null).not("ghl_contact_id", "is", null);
      if (only) q = q.in("ghl_contact_id", [...only]);
      const { data, error } = await q.order("id").range(from, from + 999);
      if (error) throw new Error(`lead rows: ${error.message}`);
      found.push(...((data ?? []) as PickLead[]));
      if (!data || data.length < 1000) break;
    }
    const byContact = new Map<string, PickLead[]>();
    for (const l of found) {
      if (!funnels.has(l.slug)) continue;
      byContact.set(l.ghl_contact_id as string, [...(byContact.get(l.ghl_contact_id as string) ?? []), l]);
    }
    // Once per person ever: known by contact OR by phone (a second contact of the same person).
    const known = new Set<string>(), knownPhones = new Set<string>();
    const ids = [...byContact.keys()];
    const phones = [...new Set([...byContact.values()].map((rs) => last10(newestRow(rs).phone)).filter((x) => x.length === 10))];
    for (let i = 0; i < Math.max(ids.length, phones.length); i += 300) {
      const a = ids.slice(i, i + 300), b = phones.slice(i, i + 300);
      for (const [col, vals] of [["contact_id", a], ["phone10", b]] as const) {
        if (!vals.length) continue;
        const { data, error } = await svc.from(TABLE).select("contact_id, phone10").in(col, vals);
        if (isMissingTable(error)) { res.tableMissing = true; if (!dryRun) throw new Error(`${TABLE} table missing (supabase/rebook-sms.sql)`); break; }
        if (error) throw new Error(error.message);
        for (const r of data ?? []) { known.add(r.contact_id as string); if (r.phone10) knownPhones.add(r.phone10 as string); }
      }
    }
    /* Only people who could get it are recorded: the cheap gates below (our
       own lists and her funnel rows) run again at the decision, so whoever
       is left out now is looked at again on the next run. */
    const studioGate = (loc: string, slug: string) => {
      if (skipLocs.has(loc) || loc === AGENCY_LOCATION) return false;
      if (testSlugs.has(slug)) return true;
      const st = studio(loc);
      return !!st && st.live && versions.has(st.version);
    };
    const paidRow = (r: PickLead) => !!r.paid_at || PAID_STATUS.has(String(r.ghl_status ?? ""));
    const fresh: { contactId: string; latest: PickLead; slotMs: number; phone10: string }[] = [];
    const enrolledPhones = new Set<string>();
    for (const [contactId, rows] of byContact) {
      if (known.has(contactId)) continue;
      const latest = newestRow(rows);
      const slotMs = Date.parse(String(latest.slot_iso ?? ""));
      if (!Number.isFinite(slotMs) || slotMs > now || slotMs < fromMs) continue;
      if (!studioGate(latest.location_id, latest.slug) || rows.some(paidRow)) continue;
      if (rows.some((r) => (r.answers ?? {}).disqualified) || (!testSlugs.has(latest.slug) && rows.some((r) => isTest(r)))) continue;
      const phone10 = last10(latest.phone);
      if (phone10.length === 10 && (knownPhones.has(phone10) || enrolledPhones.has(phone10))) continue;
      if (phone10.length === 10) enrolledPhones.add(phone10);
      fresh.push({ contactId, latest, slotMs, phone10 });
    }
    // Studio clocks, read once per studio (in parallel).
    const locs = [...new Set(fresh.map((f) => f.latest.location_id))];
    let li = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { while (li < locs.length) await tz(locs[li++]); }));
    const queue: Person[] = [];
    for (const { contactId, latest, slotMs, phone10 } of fresh) {
      // First look: when her window opens on the studio's clock (her own clock is checked at the decision).
      const stz = (await tz(latest.location_id)) || "America/New_York";
      const opens = nextSendAt(now, slotMs, stz, holidays);
      if (opens === null && !dryRun) continue; // no window left
      const arm = rebookSmsArm(latest.phone);
      const person: Person = {
        contact_id: contactId, location_id: latest.location_id, slug: latest.slug, lead_id: latest.id ?? null, phone: latest.phone, phone10: phone10 || null, arm,
        picked_at: String(latest.picked_time_at), slot_at: new Date(slotMs).toISOString(), status: "pending", attempts: 0, decided_at: null,
        due_at: new Date(opens ?? now).toISOString(),
      };
      res.enrolled[arm]++;
      if (dryRun) { queue.push(person); continue; }
      const { error } = await svc.from(TABLE).insert(person);
      if (error && !/duplicate key/i.test(error.message)) res.errors.push(`enrol ${contactId}: ${error.message}`);
    }

    // ── 2. Who is due ──
    let due: Person[];
    const offset = dryRun ? Math.max(0, Math.floor(opts.offset ?? 0)) : 0;
    if (dryRun) {
      due = queue.slice(offset, offset + (opts.limit ?? queue.length)); // one page (default: all); the list says when each would go
    } else {
      let q = svc.from(TABLE).select(PERSON_COLS).eq("status", "pending").lte("due_at", new Date(now).toISOString()).gte("slot_at", startAt);
      if (only) q = q.in("contact_id", [...only]);
      const { data, error } = await q.order("due_at").limit(opts.limit ?? 60);
      if (error) throw new Error(error.message);
      due = (data ?? []) as Person[];
    }

    // Texts already sent per studio in the last day (the daily cap).
    const sentToday = new Map<string, number>();
    if (!dryRun) {
      const { data } = await svc.from(TABLE).select("location_id").eq("status", "sent").gte("sent_at", new Date(now - DAY).toISOString());
      for (const r of data ?? []) sentToday.set(r.location_id as string, (sentToday.get(r.location_id as string) ?? 0) + 1);
    }

    const stamp = () => new Date().toISOString();
    const bumpSkip = (p: Person, why: string, detail?: string) => {
      res.skipped[p.arm][why] = (res.skipped[p.arm][why] ?? 0) + 1;
      res.skippedList?.push({ contactId: p.contact_id, slug: p.slug, arm: p.arm, reason: why, ...(detail ? { detail } : {}) });
    };
    const applySkip = async (p: Person, why: string, detail?: string) => {
      bumpSkip(p, why, detail);
      if (dryRun) return;
      await svc.from(TABLE).update({ status: why, reason: detail?.slice(0, 200) ?? null, due_at: null, updated_at: stamp() }).eq("contact_id", p.contact_id).eq("status", "pending");
    };
    const applyLater = async (p: Person, why: string) => {
      res.errors.push(`${p.slug}: ${why}`);
      if (dryRun) { bumpSkip(p, "cant_check", why); return; }
      const attempts = p.attempts + 1;
      await svc.from(TABLE).update({
        attempts, error: why.slice(0, 300), updated_at: stamp(),
        due_at: attempts >= MAX_ATTEMPTS ? null : new Date(now + 30 * 60_000).toISOString(),
        status: attempts >= MAX_ATTEMPTS ? "check_failed" : "pending",
      }).eq("contact_id", p.contact_id).eq("status", "pending");
    };
    const applyDefer = async (p: Person, at: number, why: string) => {
      res.deferred[why] = (res.deferred[why] ?? 0) + 1;
      if (dryRun) return;
      await svc.from(TABLE).update({ due_at: new Date(at).toISOString(), reason: why, updated_at: stamp() }).eq("contact_id", p.contact_id).eq("status", "pending");
    };

    let settingsAt = Date.now();
    const stillOn = async () => {
      if (testOnly) return true;
      if (Date.now() - settingsAt > 20_000) { settings = await getRebookSmsSettings(svc); settingsAt = Date.now(); }
      return settings.enabled && settings.startAt === startAt;
    };
    const restores: Promise<void>[] = [];
    const restoreAi = async (p: Person, tok: string, messageId: string | null, text: string, first: string) => {
      let r: AiRestore;
      try {
        r = await keepAiOn(tok, p.location_id, p.contact_id, { messageId, text });
      } catch (e) {
        r = { result: "failed", tagsAfter: [], error: e instanceof Error ? e.message : String(e) };
      }
      res.aiRestored[r.result] = (res.aiRestored[r.result] ?? 0) + 1;
      const warn = r.result === "failed" ? `AI not back on: ${r.error ?? ""}` : r.result === "replied_during_restore" ? r.error ?? null : null;
      await svc.from(TABLE).update({ ai_restore: r.result, ai_restore_at: stamp(), updated_at: stamp(), ...(warn ? { error: warn.slice(0, 300) } : {}) })
        .eq("contact_id", p.contact_id).then(() => undefined, () => undefined);
      if (warn) {
        res.errors.push(`${p.slug}: ${warn}`);
        const studioName = funnels.get(p.slug)?.client_name ?? p.slug;
        const filed = await fileAlert(svc, {
          type: "rebook_sms", severity: "high",
          // She replied while the AI was coming back: the AI usually answers her a minute later — wait and look again (lib/reply-wait).
          ...(r.result === "replied_during_restore" ? { status: "waiting" as const } : {}),
          title: `${studioName}: ${first} got the "pick a new time" text, but ${r.result === "failed" ? "the AI did not switch back on" : "she replied while the AI was switching back on"} — please answer her`,
          detail: `Text sent: "${text}". ${r.error ?? ""}`.trim(),
          source_key: `rebook_sms:${p.contact_id}`,
          meta: { link: `https://app.gohighlevel.com/v2/location/${p.location_id}/contacts/detail/${p.contact_id}`, contact_name: first, location_id: p.location_id, contact_id: p.contact_id, result: r.result },
        }).catch(() => false);
        if (filed) res.alerts++;
      }
    };

    let next = 0, sending = 0, stopped = false;
    async function one(p: Person) {
      let d: Decision;
      try {
        d = await decideOne(ctx, p);
      } catch (e) {
        d = { kind: "later", why: e instanceof Error ? e.message : String(e) };
      }
      res.checked++;
      if (d.kind === "skip") return applySkip(p, d.why, d.detail);
      if (d.kind === "later") return applyLater(p, d.why);
      if (d.kind === "defer") return applyDefer(p, d.at, d.why);

      const preview: RebookPreview = {
        contactId: p.contact_id, slug: p.slug, locationId: p.location_id, arm: p.arm, version: d.version, ai: d.ai,
        slotIso: d.slotIso, dueAt: new Date(d.sendAt).toISOString(), text: d.text, segments: smsSegments(d.text).segments,
      };
      if (dryRun) { (p.arm === "sms" ? res.wouldSend! : res.wouldHold!).push(preview); return; }

      const decidedAt = p.decided_at ?? new Date(now).toISOString();
      const decidedCols = { decided_at: decidedAt, slot_at: new Date(Date.parse(d.slotIso)).toISOString(), version: d.version, ai_studio: d.ai, updated_at: stamp() };
      if (p.arm === "hold") {
        const { data: held } = await svc.from(TABLE).update({ status: "held", ...decidedCols }).eq("contact_id", p.contact_id).eq("status", "pending").select("contact_id");
        if (held?.length) res.held++;
        return;
      }
      // Last gates right before the text.
      if (elapsed() > SEND_DEADLINE_MS) { res.partial = true; return; } // stays pending: next run
      if (!(await stillOn())) { stopped = true; res.partial = true; return; }
      if (res.sent + sending >= MAX_SENDS_PER_RUN) { res.deferred.run_limit = (res.deferred.run_limit ?? 0) + 1; return; }
      if ((sentToday.get(p.location_id) ?? 0) >= PER_STUDIO_DAY) return applyDefer(p, now + 3 * 3600_000, "studio_daily_cap");
      const tok = await ctx.token(p.location_id);
      if (!tok) return applyLater(p, "no GHL token for the sub-account");
      // Her tags once more (an artist may have taken over while we read): a new "ai off" or a stop tag → no text.
      const cr = await contactNow(tok, p.contact_id);
      if (cr.kind !== "ok") return cr.kind === "gone" ? applySkip(p, "contact_gone") : applyLater(p, cr.why);
      const tagsNow = lowerTags(cr.c);
      if (tagsNow.includes("ai off") && !d.tagsBefore.includes("ai off")) return applySkip(p, "ai_off_new");
      if (hasPaidTag(cr.c) || hasGoodbyeTag(tagsNow) || tagsNow.some((t) => STOP_TAGS.includes(t))) return applySkip(p, "tag_changed");
      sentToday.set(p.location_id, (sentToday.get(p.location_id) ?? 0) + 1);
      sending++;
      try {
        // Claim before sending — a crash can lose one text, never send it twice.
        const { data: claimed } = await svc.from(TABLE)
          .update({ status: "sent", sent_at: stamp(), text: d.text, ...decidedCols })
          .eq("contact_id", p.contact_id).eq("status", "pending").select("contact_id");
        if (!claimed?.length) { sentToday.set(p.location_id, (sentToday.get(p.location_id) ?? 1) - 1); return; }
        const s = await sendSms(tok, p.contact_id, d.text);
        if (s.ok) {
          res.sent++;
          await svc.from(TABLE).update({ message_id: s.messageId, attempts: 0, error: null, updated_at: stamp() }).eq("contact_id", p.contact_id);
          if (d.ai) restores.push(restoreAi(p, tok, s.messageId, d.text, d.first));
          return;
        }
        const err = s.error ?? `HTTP ${s.status}`;
        res.errors.push(`${p.slug}: ${err}`);
        /* A 5xx or a timeout may have gone out anyway — keep the claim: one
           possibly-missed text beats a double. Only a clear refusal hands it back. */
        if (s.unknown || s.status >= 500) {
          await svc.from(TABLE).update({ error: `${s.unknown ? "unknown: " : ""}${err}`.slice(0, 300), updated_at: stamp() }).eq("contact_id", p.contact_id);
          if (d.ai) restores.push(restoreAi(p, tok, null, d.text, d.first)); // it may have gone out — then CloseBot switches off too
          return;
        }
        sentToday.set(p.location_id, (sentToday.get(p.location_id) ?? 1) - 1);
        const attempts = p.attempts + 1;
        const optOut = /\bdnd\b|do not disturb|opt(ed)?[\s-]?out|unsubscrib/i.test(err);
        await svc.from(TABLE).update({
          sent_at: null, attempts, error: err.slice(0, 300), updated_at: stamp(),
          due_at: optOut || attempts >= MAX_ATTEMPTS ? null : new Date(now + 30 * 60_000).toISOString(),
          status: optOut ? "sms_dnd" : attempts >= MAX_ATTEMPTS ? "send_failed" : "pending",
        }).eq("contact_id", p.contact_id);
      } finally {
        sending--;
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        if (stopped) return;
        if (elapsed() > budget) { res.partial = true; return; }
        if (!dryRun && res.sent + sending >= MAX_SENDS_PER_RUN) return;
        const p = due[next++];
        if (!p) return;
        try {
          await one(p);
        } catch (e) {
          res.errors.push(`${p.contact_id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }));
    res.unchecked = Math.max(0, due.length - res.checked);
    if (dryRun) {
      // Every person before `next` was taken and finished (each worker awaits its one); a budget stop leaves the rest.
      const done = Math.min(next, due.length);
      res.page = { offset, size: done, total: queue.length, nextOffset: offset + done < queue.length ? offset + done : null };
    }
    await Promise.allSettled(restores);
  }
}

// ─── Readout ────────────────────────────────────────────────────────────────
/* Both sides counted the same way: everyone who passed every check at the
   moment of the text ("decided": texted, or the send failed; held-back side:
   recorded). Paid = one of her funnel rows in the studio — her contact or
   her phone — paid within 7 days after that moment. Said in the owner's
   words: "X got the text, Y paid after" vs "X got no text, Y paid anyway". */
const MATURE_MS = 7 * DAY;
export const READ_MIN_PER_SIDE = 300, READ_MIN_PAID = 30;
export type RebookSide = {
  enrolled: number; pending: number; decided: number; sent: number; sendFailed: number; skipped: Record<string, number>;
  paid: number; matured: { decided: number; paid: number }; clicked: number; paidAfterClick: number;
  paidPct: number | null; // null until the gate is met
};
export type RebookSmsSummary = {
  settings: RebookSmsSettings; tableMissing: boolean;
  sides: { sms: RebookSide; hold: RebookSide };
  plain: { sms: string; hold: string };
  gate: { minPerSide: number; minPaid: number; ready: boolean };
  aiRestore: Record<string, number>; errors: number; lastError: string | null;
};

export async function rebookSmsSummary(svc: Svc): Promise<RebookSmsSummary> {
  const settings = await getRebookSmsSettings(svc);
  type Row = Person & { sent_at: string | null; clicked_at: string | null; error: string | null; updated_at: string; ai_restore: string | null };
  const people: Row[] = [];
  let tableMissing = false;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from(TABLE).select(`${PERSON_COLS}, sent_at, clicked_at, error, updated_at, ai_restore`).order("contact_id").range(from, from + 999);
    if (isMissingTable(error)) { tableMissing = true; break; }
    if (error) throw new Error(error.message);
    people.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  const decided = people.filter((p) => p.decided_at);
  // Paid rows from the first decision on (a row with no payment time counts as paid, time unknown).
  const firstMs = Math.min(...decided.map((p) => Date.parse(p.decided_at as string)).filter(Number.isFinite));
  const paidByContact = new Map<string, number | null>(), paidByPhone = new Map<string, number | null>();
  if (Number.isFinite(firstMs)) {
    const since = new Date(firstMs - DAY).toISOString();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await svc.from("onebox_leads").select("ghl_contact_id, location_id, phone, ghl_status, paid_at, created_at")
        .or(`paid_at.gte.${since},and(paid_at.is.null,ghl_status.in.(${[...PAID_STATUS].join(",")}),created_at.gte.${new Date(firstMs - 30 * DAY).toISOString()})`)
        .order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const r of data ?? []) {
        const t = r.paid_at ? Date.parse(r.paid_at as string) : null;
        const add = (m: Map<string, number | null>, k: string) => { const prev = m.get(k); m.set(k, prev === undefined ? t : prev == null || t == null ? (prev ?? t) : Math.min(prev, t)); };
        if (r.ghl_contact_id) add(paidByContact, r.ghl_contact_id as string);
        const p10 = last10(r.phone as string);
        if (p10.length === 10) add(paidByPhone, `${r.location_id}|${p10}`);
      }
      if (!data || data.length < 1000) break;
    }
  }
  const nowMs = Date.now();
  const side = (arm: Arm): RebookSide => {
    const ps = people.filter((p) => p.arm === arm);
    const skipped: Record<string, number> = {};
    let paid = 0, mDecided = 0, mPaid = 0, clicked = 0, paidAfterClick = 0;
    for (const p of ps) {
      if (!p.decided_at) { if (p.status !== "pending") skipped[p.status] = (skipped[p.status] ?? 0) + 1; continue; }
      const dMs = Date.parse(p.decided_at);
      const times = [paidByContact.get(p.contact_id), p.phone10 ? paidByPhone.get(`${p.location_id}|${p.phone10}`) : undefined].filter((x) => x !== undefined) as (number | null)[];
      const known = times.filter((x): x is number => x != null && x >= dMs - 3600_000);
      const at = known.length ? Math.min(...known) : times.includes(null) ? null : undefined;
      const won = at === null || (at !== undefined && at <= dMs + MATURE_MS);
      if (won) paid++;
      if (nowMs - dMs >= MATURE_MS) { mDecided++; if (won) mPaid++; }
      if (p.clicked_at) { clicked++; if (won && at != null && at >= Date.parse(p.clicked_at)) paidAfterClick++; }
    }
    return {
      enrolled: ps.length, pending: ps.filter((p) => p.status === "pending").length, decided: ps.filter((p) => p.decided_at).length,
      sent: ps.filter((p) => p.status === "sent").length, sendFailed: ps.filter((p) => p.status === "send_failed").length, skipped,
      paid, matured: { decided: mDecided, paid: mPaid }, clicked, paidAfterClick, paidPct: null,
    };
  };
  const s = side("sms"), h = side("hold");
  const ready = s.matured.decided >= READ_MIN_PER_SIDE && h.matured.decided >= READ_MIN_PER_SIDE && s.matured.paid + h.matured.paid >= READ_MIN_PAID;
  if (ready) {
    s.paidPct = Math.round((s.matured.paid / s.matured.decided) * 1000) / 10;
    h.paidPct = Math.round((h.matured.paid / h.matured.decided) * 1000) / 10;
  }
  const errs = people.filter((p) => p.error).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return {
    settings, tableMissing, sides: { sms: s, hold: h },
    plain: {
      sms: `${s.sent} got the text, ${s.paid} paid after${s.clicked ? ` (${s.clicked} opened the link)` : ""}`,
      hold: `${h.decided} got no text (held back), ${h.paid} paid anyway`,
    },
    gate: { minPerSide: READ_MIN_PER_SIDE, minPaid: READ_MIN_PAID, ready },
    aiRestore: people.filter((p) => p.sent_at).reduce<Record<string, number>>((acc, p) => {
      const k = p.ai_restore ?? (Date.now() - Date.parse(p.sent_at as string) > 5 * 60_000 ? "not_run" : "running");
      acc[k] = (acc[k] ?? 0) + 1; return acc;
    }, {}),
    errors: errs.length, lastError: errs[0]?.error ?? null,
  };
}
