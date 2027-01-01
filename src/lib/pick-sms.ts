import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { locationTimezone, wallToIso } from "@/lib/onebox";
import {
  SLOT_MARGIN_MS, confirmLink, eligibleFunnels, firstName, freshPickers, hasPaidTag, lastArea, leadPaidState, leadTimezone,
  newestRow, nextDaytime, paidByPick, paidOnCheckout, pickMoment, readContact, resolveSlot, serviceWords,
} from "@/lib/pick-email";
import { closedByTag, isHandedOff } from "@/lib/ai-handoff";
import { CLIENTS_KEY, type CbClients } from "@/lib/closebot-coverage";
import { closeTimeReply } from "@/lib/time-reply";
import { fileAlert } from "@/lib/alerts";

type Svc = ReturnType<typeof createServiceClient>;

/* "You picked a time" text for QUIET pickers (owner, 11/21/2026). A one-box
   lead who picks a time but never texts back gets no pay link by text today:
   the AI only talks once she texts. About an hour after the pick, half of
   those quiet, unpaid pickers get ONE text from the artist's sub-account with
   her own finish-booking link; the other half get nothing (only recorded), so
   the hold side shows what the text adds. One text per contact, ever.

   Who: exactly the deposit email's pickers (src/lib/pick-email.ts — same
   funnels, same paid / booked / slot checks, plus extras.noPickSms per
   funnel), and at the moment of sending: no inbound message from her on any
   channel since this visit began, no SMS do-not-disturb, a phone on file, the
   picked time 3+ hours ahead, daytime for her (9 AM–8 PM, else 9 AM).
   Both sides go through every check at the same moment — the hold side is
   "decided" exactly when the text side would be sent — so "quiet at 1 hour"
   means the same thing on both sides.

   Split: a salted hash of the phone, independent of the email's coin and of
   the deposit-ask test's last digit. Ships OFF (app_settings "pick_sms");
   switching it on starts counting picks from that moment. Runs inside the
   existing /api/cron/pick-email (after the email pass) — no cron of its own. */

export const PICK_SMS_KEY = "pick_sms";
const TABLE = "pick_sms_people";
const GHL = "https://services.leadconnectorhq.com";
const AFTER_MS = 60 * 60_000;             // about an hour after the pick
const ENROLL_LOOKBACK_MS = 24 * 3600_000; // older picks are never enrolled late
const MAX_AGE_MS = 24 * 3600_000;         // never "you picked a time" a day later
const QUIET_LOOKBACK_MS = 30 * 86400_000; // any text from her in the 30 days before the pick = the AI already talked to her (review 11/21)
const SMS_DAY = { from: 9, to: 20, resume: 9 }; // the lead's clock
const MAX_ATTEMPTS = 3;
const MAX_PER_RUN = 40;                   // decisions per run, both sides together
const CB_FRESH_MS = 3 * 86400_000;        // the daily CloseBot check must be this fresh (same as the missed-booking text)

/* THE TEXT — draft, the owner approves it before the switch goes on.
   {first} = her clean first name ("there" when junk/empty → "Hi there!");
   {day}/{time} = the time she picked, as the booking page showed it;
   {service} = the area she asked for ("appointment" when unknown); {link} = her confirm link. */
export const PICK_SMS_TEXT =
  "Hi {first}! You picked {day} at {time} for your {service}. Finish your booking here to lock it in: {link}";

export type PickSmsSettings = { enabled: boolean; startAt: string | null; updatedBy?: string | null; replyLabelSlugs?: string[]; replyLabelSkipSlugs?: string[]; allAt?: string | null };
const DEFAULTS: PickSmsSettings = { enabled: false, startAt: null };

/* "She answered the pay text" fix (owner, 12/09/2026). Today a lead who answers
   this text keeps getting the survey's "never answered" follow-ups, because the
   studio's survey automation can't tell our text from its own. For the studios
   named in app_settings "pick_sms".replyLabelSlugs (funnel slugs, or "*" for
   every studio except the ones in replyLabelSkipSlugs — empty or missing =
   off for everyone, the default), the contact gets this label the
   moment the text goes out. Two small automations in that studio's GHL account
   start on "customer replied + has this label": they stop the survey follow-ups
   and ask for a photo about 3 minutes later (not when a photo already came).
   Text side only; the hold side is never labelled. Undo: empty the list. */
export const PICK_TEXT_SENT_LABEL = "pick-text-sent";
/* Protected studios (owner): never labelled, whatever the setting says —
   Alluring and Yeni take no fleet changes. The setting's own skip list adds to this. */
export const REPLY_LABEL_NEVER = ["alluring-pmu-aesthetics", "permanent-make-up-by-yeni"];
type LabelSwitch = Pick<PickSmsSettings, "replyLabelSlugs" | "replyLabelSkipSlugs">;
export function wantsReplyLabel(settings: LabelSwitch | null | undefined, slug: string | null | undefined): boolean {
  const norm = (x: unknown) => String(x ?? "").trim().toLowerCase();
  const list = Array.isArray(settings?.replyLabelSlugs) ? settings!.replyLabelSlugs!.map(norm) : [];
  const skip = Array.isArray(settings?.replyLabelSkipSlugs) ? settings!.replyLabelSkipSlugs!.map(norm) : [];
  const s = norm(slug);
  if (!s || s === "*" || skip.includes(s) || REPLY_LABEL_NEVER.includes(s)) return false;
  return list.includes("*") || list.includes(s);
}

const isMissingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(String(e.message ?? "")));

export async function getPickSmsSettings(svc: Svc): Promise<PickSmsSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", PICK_SMS_KEY).maybeSingle();
  return { ...DEFAULTS, ...((data?.value as Partial<PickSmsSettings> | null) ?? {}) };
}

/** On → counting starts now (picks before this moment never get the text). Refuses while the table is missing. */
export async function setPickSmsEnabled(svc: Svc, enabled: boolean, by: string): Promise<PickSmsSettings> {
  const prev = await getPickSmsSettings(svc);
  const next: PickSmsSettings = { ...prev, enabled, updatedBy: by };
  if (enabled && !prev.enabled) {
    const probe = await svc.from(TABLE).select("contact_id").limit(1);
    if (isMissingTable(probe.error)) throw new Error("The pick_sms_people table isn't created yet (supabase/pick-sms.sql) — nothing can be recorded, so it stays off.");
    if (probe.error) throw new Error(probe.error.message);
    next.startAt = new Date().toISOString();
    // Back on after a pause: whoever was still waiting from the earlier period is closed, never texted days late.
    const { error: pe } = await svc.from(TABLE).update({ status: "paused", due_at: null, updated_at: next.startAt })
      .eq("status", "pending").lt("picked_at", next.startAt);
    if (pe) throw new Error(pe.message);
  }
  const { error } = await svc.from("app_settings").upsert({ key: PICK_SMS_KEY, value: next, updated_by: by, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return next;
}

// ─── The text ───────────────────────────────────────────────────────────────
/** "Sat, Nov 28" + "1:00 PM" from the studio wall-clock ISO the funnel stores — the same clock the booking page showed her. */
export function smsWhen(slotIso: string | null | undefined): { day: string; time: string } | null {
  const m = String(slotIso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  // ICU puts a narrow no-break space before "PM" — not a texting character; a plain space keeps the text in GSM where it can.
  const plain = (s: string) => s.replace(/[  ]/g, " ");
  return {
    day: plain(d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })),
    time: plain(d.toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" })),
  };
}

/* The funnel stores the slot with the calendar's own offset and the page shows
   that wall clock as is. A slot read back from slot_at (timestamptz) comes in
   UTC — only then is it moved onto the studio's clock, so the text names the
   hour she saw. */
export function studioClock(iso: string, tz: string): string {
  if (!/(Z|[+-]00:?00)$/.test(iso) || !tz) return iso;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms));
    const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
    return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
  } catch {
    return iso;
  }
}

export type SmsVars = { first: string; slotIso: string | null; service: string; link: string };
/** The text filled in for one lead. No readable time → "You picked a time". */
export function pickSmsText(v: SmsVars, template = PICK_SMS_TEXT): string {
  const w = smsWhen(v.slotIso);
  const t = w ? template : template.replace("{day} at {time}", "a time");
  return t
    .replace("{first}", v.first || "there")
    .replace("{day}", w?.day ?? "")
    .replace("{time}", w?.time ?? "")
    .replace("{service}", v.service || "appointment")
    .replace("{link}", v.link);
}

/* Carriers bill per segment: 160 plain characters (153 each when split), but
   any emoji or curly quote turns the whole text into Unicode — 70 (67 each). */
const GSM_BASIC = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = "^{}\\[~]|€";
export function smsSegments(text: string): { chars: number; unicode: boolean; segments: number } {
  const chars = [...text];
  const unicode = chars.some((ch) => !GSM_BASIC.includes(ch) && !GSM_EXT.includes(ch));
  if (unicode) {
    const n = text.length; // UTF-16 units = what UCS-2 counts (an emoji is 2)
    return { chars: n, unicode, segments: n <= 70 ? 1 : Math.ceil(n / 67) };
  }
  const n = chars.reduce((s, ch) => s + (GSM_EXT.includes(ch) ? 2 : 1), 0);
  return { chars: n, unicode, segments: n <= 160 ? 1 : Math.ceil(n / 153) };
}

/* Text for everyone (owner, 12/11/2026: "Yes, turn it on for everyone").
   The 50/50 ended with the text side ahead (11/399 paid vs 4/394). From
   app_settings "pick_sms".allAt on, every new picker is on the text side —
   same AI studios, same checks, same text. Alluring and Yeni take no fleet
   changes, so they keep the old coin exactly as before. The test readout
   counts only picks before allAt, so the ended test's numbers stay frozen.
   Undo: remove allAt (back to 50/50 for new picks). */
export const ALL_SMS_NEVER = REPLY_LABEL_NEVER;
export function pickSmsArmAt(phone: string, slug: string | null | undefined, pickedAt: string | Date, allAt: string | null | undefined): "sms" | "hold" {
  const allMs = allAt ? Date.parse(allAt) : NaN;
  const pickMs = typeof pickedAt === "string" ? Date.parse(pickedAt) : pickedAt.getTime();
  const s = String(slug ?? "").trim().toLowerCase();
  if (Number.isFinite(allMs) && Number.isFinite(pickMs) && pickMs >= allMs && s && !ALL_SMS_NEVER.includes(s)) return "sms";
  return pickSmsArm(phone);
}
/** True when this pick belongs to the ended 50/50 (before the switch to "text for everyone"). */
export function inPickTest(pickedAt: string, allAt: string | null | undefined): boolean {
  const allMs = allAt ? Date.parse(allAt) : NaN;
  return !Number.isFinite(allMs) || Date.parse(pickedAt) < allMs;
}

/** Same side for every row and re-pick of one person; unrelated to the email's coin and the last-digit split. */
export function pickSmsArm(phone: string): "sms" | "hold" {
  const last10 = String(phone ?? "").replace(/\D/g, "").slice(-10);
  return createHash("sha256").update(`pick-sms-v1:${last10}`).digest()[0] & 1 ? "sms" : "hold";
}

/** POST one SMS from the sub-account. GHL answers with the new message's id. */
async function postSms(tok: string, contactId: string, message: string): Promise<{ ok: boolean; status: number; messageId: string | null; error: string | null }> {
  const r = await fetch(`${GHL}/conversations/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ type: "SMS", contactId, message }),
  });
  if (r.ok) {
    const j = (await r.json().catch(() => ({}))) as { messageId?: string; id?: string };
    return { ok: true, status: r.status, messageId: String(j.messageId ?? j.id ?? "") || null, error: null };
  }
  return { ok: false, status: r.status, messageId: null, error: `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 180)}` };
}

/* ── Keep the AI on after our text ──────────────────────────────────────────
   PROVEN on the Demo test (11/21/2026, contact audit log): CloseBot's "Bot
   Auto Shutoff" added "ai off" the same minute our text went out — it treats
   any text it didn't write as the artist taking over. CloseBot answers only
   when the lead has "(v3)" + "ai on" and NOT "ai off", and it never answers a
   text that came in while "ai off" was on (proven 11/09). Without this step
   her reply to our text got no answer at all (12 min, nobody). So right
   after the text: wait for the shutoff, take "ai off" off, put "ai on" +
   "(v3)" on — before she can reply — then check it stuck. Only for leads who
   had "(v3)" and no "ai off" before the text (checked before sending), so an
   artist's own takeover is never undone. Same recipe the owner approved for
   the 11/04 text-back round. */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const lowerTags = (c: Record<string, unknown>) => ((c.tags as string[] | undefined) ?? []).map((t) => String(t).toLowerCase());

/* Her tags say "no pick text" — checked when her contact is read AND again
   right before the decision (both sides of the split, so it stays fair): not
   on the V3 setup, "stop nurturing", or a chat the AI already closed —
   handed to the artist ("ai handoff", owner 11/30/2026) or said goodbye to
   ("goodbye sent"). The value is the skip reason; null = go on. */
export function pickSmsTagStop(tags: string[]): string | null {
  if (!tags.includes("(v3)")) return "not_v3";
  if (tags.includes("stop nurturing")) return "stop_nurturing";
  return closedByTag(tags);
}
/* Night picks and the "(v3)" label (owner yes 01/01/2027, "fix the night pick
   text"). The studio's survey automation — the one that puts "(v3)" on her —
   waits for the studio's morning (live 01/01: 15 of 15 night pickers got its
   first text 8:11–8:17 AM studio time, all carry "(v3)" now). A night pick read
   before that had no "(v3)" and was skipped for good as "not_v3" (~170 a week
   since 11/23). Now: if she picked in her night, "not_v3" only counts from 3
   hours after her 9 AM (covers a studio clock up to 3 hours behind hers);
   before that, look again in 30 minutes. Day picks: final at once, as before.
   Returns when to look again, or null = "not_v3" is final. */
export const V3_WAIT_MS = 3 * 3600_000;
export function v3RecheckAt(pickedAtIso: string, now: Date, tz: string): Date | null {
  const picked = new Date(pickedAtIso);
  const morning = nextDaytime(picked, tz, SMS_DAY);
  if (morning.getTime() <= picked.getTime()) return null;             // a day pick
  if (now.getTime() >= morning.getTime() + V3_WAIT_MS) return null;   // waited long enough
  if (now.getTime() - picked.getTime() >= MAX_AGE_MS) return null;    // too old anyway
  return new Date(Math.max(now.getTime() + 30 * 60_000, morning.getTime()));
}
export async function editTags(tok: string, contactId: string, method: "POST" | "DELETE", tags: string[]): Promise<string | null> {
  try {
    const r = await fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}/tags`, {
      method, headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tags }), signal: AbortSignal.timeout(15_000),
    });
    return r.ok ? null : `tags ${method} HTTP ${r.status}`;
  } catch (e) {
    return `tags ${method}: ${e instanceof Error ? e.message : String(e)}`;
  }
}
/** Her tags now, or null when GHL can't be read this moment (never throws). */
async function tagsNow(tok: string, contactId: string): Promise<string[] | null> {
  try {
    const cr = await readContact(tok, contactId);
    return cr.kind === "ok" ? lowerTags(cr.c) : null;
  } catch {
    return null;
  }
}
export type ThreadMsg = { id: string; direction: string; source: string; body: string; at: number; type: string };
/** Her messages on every conversation, newest first (first page of each — enough for the last few minutes). Null = can't read. */
export async function recentThread(tok: string, locationId: string, contactId: string): Promise<ThreadMsg[] | null> {
  const H = { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" };
  try {
    const sr = await fetch(`${GHL}/conversations/search?locationId=${encodeURIComponent(locationId)}&contactId=${encodeURIComponent(contactId)}`, { headers: H, signal: AbortSignal.timeout(15_000) });
    if (!sr.ok) return null;
    const convs = ((await sr.json()) as { conversations?: { id?: string }[] }).conversations ?? [];
    const out: ThreadMsg[] = [];
    for (const cv of convs.slice(0, 3)) {
      if (!cv.id) continue;
      const mr = await fetch(`${GHL}/conversations/${encodeURIComponent(cv.id)}/messages?limit=50`, { headers: H, signal: AbortSignal.timeout(15_000) });
      if (!mr.ok) return null;
      const msgs = ((await mr.json()) as { messages?: { messages?: Record<string, unknown>[] } }).messages?.messages ?? [];
      for (const m of msgs) {
        const type = String(m.messageType ?? "");
        if (/ACTIVITY/i.test(type)) continue;
        out.push({ id: String(m.id ?? ""), direction: String(m.direction ?? "").toLowerCase(), source: String(m.source ?? "").toLowerCase(), body: String(m.body ?? ""), at: Date.parse(String(m.dateAdded ?? "")), type });
      }
    }
    return out.sort((a, b) => b.at - a.at);
  } catch {
    return null;
  }
}
/* GHL's clock and ours differ by up to a minute (seen 11/21), so every
   thread comparison uses GHL's own time of OUR message as the zero point. */
export const AUTOMATED_SOURCES = ["workflow", "campaign", "bulk_actions", "trigger", "automation"];

export type AiRestore = {
  result: "ok" | "ok_no_shutoff_seen" | "artist_took_over" | "replied_during_restore" | "failed";
  tagsAfter: string[]; error?: string;
};
/* After our text: CloseBot's shutoff lands within about a minute. Watch for
   80 s; each time "ai off" shows up, first make sure nobody else texted her
   by hand in the 2 minutes around our text (any outbound that isn't ours and
   isn't an automation = the artist or the AI talking — never undo that), then
   take "ai off" off and put "ai on" + "(v3)" on. The last check comes after
   the 80 s, so a late shutoff is still caught. Never throws. */
export async function keepAiOn(tok: string, locationId: string, contactId: string, ours: { messageId: string | null; text: string }, watchMs = 80_000): Promise<AiRestore> {
  const start = Date.now();
  let removed = false, lastErr = "";
  let tags: string[] = [];
  const isOurs = (m: ThreadMsg) => (ours.messageId && m.id === ours.messageId) || m.body.trim() === ours.text.trim();
  const someoneElseTexted = async (): Promise<boolean | null> => {
    const th = await recentThread(tok, locationId, contactId);
    if (!th) return null;
    const mine = th.find((m) => m.direction === "outbound" && isOurs(m));
    const zero = mine?.at ?? Date.now();
    // Emails don't count (the deposit email goes out by API in the same run); texts and calls do.
    return th.some((m) => m.direction === "outbound" && !isOurs(m) && Number.isFinite(m.at) && m.at >= zero - 120_000
      && !AUTOMATED_SOURCES.includes(m.source) && !/EMAIL/i.test(m.type));
  };
  const putAiOn = async (): Promise<boolean> => {
    for (let t = 0; t < 3; t++) {
      const e1 = await editTags(tok, contactId, "DELETE", ["ai off"]);
      const e2 = await editTags(tok, contactId, "POST", ["ai on", "(v3)"]);
      if (!e1 && !e2) return true;
      lastErr = [e1, e2].filter(Boolean).join("; ");
      await sleep(3_000 * (t + 1));
    }
    return false;
  };
  // Watch until 80 s after the send; then one last look.
  for (;;) {
    if (Date.now() - start > watchMs + 45_000) break; // hard stop
    const last = Date.now() - start >= watchMs;
    await sleep(last ? 6_000 : 5_000);
    const t = await tagsNow(tok, contactId);
    if (!t) { if (last) break; continue; }
    tags = t;
    // The AI handed her to the artist (cancel / refund): never touch her AI tags again.
    if (isHandedOff(t)) return { result: "artist_took_over", tagsAfter: t };
    if (t.includes("ai off")) {
      const other = await someoneElseTexted();
      if (other === true) return { result: "artist_took_over", tagsAfter: t };
      if (other === null) { lastErr = "couldn't read her messages to rule out an artist takeover"; if (last) break; continue; }
      if (!(await putAiOn())) break;
      removed = true;
      continue; // check again on the next tick
    }
    if (!t.includes("ai on") || !t.includes("(v3)")) {
      const e = await editTags(tok, contactId, "POST", ["ai on", "(v3)"]);
      if (e) lastErr = e;
      continue;
    }
    if (last) break;
  }
  const clean = tags.includes("ai on") && tags.includes("(v3)") && !tags.includes("ai off");
  if (!clean) return { result: "failed", tagsAfter: tags, error: lastErr || "the AI is not on after 80 s" };
  // Did she answer before the AI was back on? CloseBot never answers that message — flag it for a person.
  const th = await recentThread(tok, locationId, contactId);
  const mine = th?.find((m) => m.direction === "outbound" && isOurs(m));
  if (th && mine && th.some((m) => m.direction === "inbound" && m.at > mine.at)) {
    const answered = th.some((m) => m.direction === "outbound" && !isOurs(m) && m.at > mine.at);
    if (!answered) return { result: "replied_during_restore", tagsAfter: tags, error: "she replied while the AI was switching back on — check that someone answers her" };
  }
  return { result: removed ? "ok" : "ok_no_shutoff_seen", tagsAfter: tags };
}

/* Did she send ANYTHING since `sinceMs` — a text, Facebook / Instagram /
   WhatsApp message, email, call, on any of her conversations? GHL's own
   activity lines (appointment created, form submitted…) don't count.
   Messages come newest first, 100 a page: read back until the page passes
   `sinceMs`; a thread too long to reach it is "can't tell", never "quiet". */
async function inboundSince(tok: string, locationId: string, contactId: string, sinceMs: number): Promise<{ ok: true; inbound: string | null } | { ok: false; why: string }> {
  const H = { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" };
  const sr = await fetch(`${GHL}/conversations/search?locationId=${encodeURIComponent(locationId)}&contactId=${encodeURIComponent(contactId)}`, { headers: H });
  if (!sr.ok) return { ok: false, why: `conversations HTTP ${sr.status}` };
  const convs = ((await sr.json()) as { conversations?: { id?: string }[] }).conversations ?? [];
  for (const cv of convs.slice(0, 5)) {
    if (!cv.id) continue;
    let last = "";
    for (let page = 0; ; page++) {
      if (page >= 5) return { ok: false, why: "her message thread is too long to read back to the pick" };
      const mr = await fetch(`${GHL}/conversations/${encodeURIComponent(cv.id)}/messages?limit=100${last ? `&lastMessageId=${encodeURIComponent(last)}` : ""}`, { headers: H });
      if (!mr.ok) return { ok: false, why: `messages HTTP ${mr.status}` };
      const box = ((await mr.json()) as { messages?: { messages?: { direction?: string; messageType?: string; dateAdded?: string }[]; nextPage?: boolean; lastMessageId?: string } }).messages;
      const msgs = box?.messages ?? [];
      const hit = msgs.find((m) => String(m.direction ?? "").toLowerCase() === "inbound"
        && !/ACTIVITY/i.test(String(m.messageType ?? "")) && Date.parse(String(m.dateAdded ?? "")) >= sinceMs);
      if (hit) return { ok: true, inbound: String(hit.messageType ?? "unknown") };
      const oldest = Math.min(...msgs.map((m) => Date.parse(String(m.dateAdded ?? ""))).filter(Number.isFinite));
      if (!msgs.length || !box?.nextPage || !box.lastMessageId || oldest < sinceMs) break; // read back far enough
      last = box.lastMessageId;
    }
  }
  return { ok: true, inbound: null };
}

/* A person has taken her over — never send our automated text then:
   - an artist text or call since `sinceMs`. GHL's own export marks every
     app's message with its app name (CloseBot, our dashboard), so an
     outbound text with NO app name that no automation sent was typed by a
     person; an outbound call is always a person;
   - her opportunity sits in a stage where the artist stopped the follow-ups
     (Call Later, Declining, Deposit Collected, Session Done, 5 Stars).
   Never throws; "can't tell" means try again later, never "send". */
const STOP_STAGE = /call later|declin|deposit collected|session done|5 stars/i;
export async function takenOver(tok: string, locationId: string, contactId: string, sinceMs: number): Promise<{ ok: true; by: "artist_text" | "artist_call" | "stop_stage" | null } | { ok: false; why: string }> {
  const H = { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" };
  try {
    const er = await fetch(`${GHL}/conversations/messages/export?locationId=${encodeURIComponent(locationId)}&contactId=${encodeURIComponent(contactId)}&limit=100`, { headers: H, signal: AbortSignal.timeout(20_000) });
    if (!er.ok) return { ok: false, why: `message export HTTP ${er.status}` };
    const msgs = (((await er.json()) as { messages?: Record<string, unknown>[] }).messages ?? []);
    const at = (m: Record<string, unknown>) => Date.parse(String(m.dateAdded ?? ""));
    if (msgs.length >= 100 && Math.min(...msgs.map(at).filter(Number.isFinite)) > sinceMs) return { ok: false, why: "her message history is too long to read back to the visit" };
    for (const m of msgs) {
      if (String(m.direction ?? "").toLowerCase() !== "outbound" || !(at(m) >= sinceMs)) continue;
      const type = String(m.messageType ?? "");
      if (/ACTIVITY|EMAIL/i.test(type)) continue;
      if (/CALL/i.test(type)) return { ok: true, by: "artist_call" };
      const appName = String(((m.meta as { marketplace?: { appName?: string } } | undefined)?.marketplace?.appName) ?? "");
      const source = String(m.source ?? "").toLowerCase();
      if (!appName && !AUTOMATED_SOURCES.includes(source)) return { ok: true, by: "artist_text" };
    }
    const or = await fetch(`${GHL}/opportunities/search?location_id=${encodeURIComponent(locationId)}&contact_id=${encodeURIComponent(contactId)}`, { headers: { ...H, Version: "2021-07-28" }, signal: AbortSignal.timeout(20_000) });
    if (!or.ok) return { ok: false, why: `opportunities HTTP ${or.status}` };
    const opps = (((await or.json()) as { opportunities?: { pipelineStageId?: string; status?: string }[] }).opportunities ?? []).filter((o) => o.pipelineStageId);
    if (opps.length) {
      const pr = await fetch(`${GHL}/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`, { headers: { ...H, Version: "2021-07-28" }, signal: AbortSignal.timeout(20_000) });
      if (!pr.ok) return { ok: false, why: `pipelines HTTP ${pr.status}` };
      const names = new Map<string, string>();
      for (const pl of (((await pr.json()) as { pipelines?: { stages?: { id: string; name: string }[] }[] }).pipelines ?? [])) for (const s of pl.stages ?? []) names.set(s.id, s.name);
      if (opps.some((o) => STOP_STAGE.test(names.get(String(o.pipelineStageId)) ?? ""))) return { ok: true, by: "stop_stage" };
    }
    return { ok: true, by: null };
  } catch (e) {
    return { ok: false, why: `takeover check: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ─── The run ────────────────────────────────────────────────────────────────
type Arm = "sms" | "hold";
type SmsPerson = {
  contact_id: string; location_id: string; slug: string; lead_id: number | null; phone: string | null; arm: Arm;
  picked_at: string; slot_at: string | null; status: string; due_at: string | null; attempts: number; decided_at: string | null;
};
const PERSON_COLS = "contact_id, location_id, slug, lead_id, phone, arm, picked_at, slot_at, status, due_at, attempts, decided_at";
const asTs = (iso: string | null | undefined) => (iso && Number.isFinite(Date.parse(iso)) ? iso : null);

export type PickSmsPreview = { contactId: string; slug: string; arm: Arm; dueAt: string; text: string };
export type PickSmsRun = {
  enabled: boolean; dryRun: boolean; tableMissing?: boolean;
  enrolled: { sms: number; hold: number };
  sent: number; held: number; deferred: number;
  aiRestored: Record<string, number>; // after each text: AI back on? (ok / ok_no_shutoff_seen / failed)
  skipped: { sms: Record<string, number>; hold: Record<string, number> };
  errors: string[]; partial: boolean;
  // Dry run only:
  notDueYet?: number;
  unchecked?: number;               // due, but past this run's limit / time budget
  wouldSend?: PickSmsPreview[];     // the text side: who WOULD get the text now (or at dueAt, her morning)
  wouldHold?: number;               // the hold side: passed every check, would be recorded, gets nothing
  skippedList?: { contactId: string; slug: string; arm: Arm; reason: string }[];
  repliedBy?: Record<string, number>; // what she sent that made her not quiet (message type)
  tzDiffers?: number;               // her contact's timezone ≠ the studio's (the text names the studio's clock, as the page did)
};

/* Enrol new pickers (both sides) as "pending", due an hour after the pick;
   then decide what's due: every check, for both sides, at the same moment —
   text side → send, hold side → "held". dryRun: nothing is written or sent —
   returns what WOULD happen (sinceIso stands in for the switch-on moment). */
/* Test runs only (scripts, never the cron): `extraSlugs` adds internal funnels
   such as the Demo one, and `onlyContacts` limits BOTH enrolment and decisions
   to the named contacts — a test with a made-up `now` can never touch a real
   lead's row. */
export async function runPickSms(svc: Svc, opts: { dryRun?: boolean; sinceIso?: string; now?: Date; budgetMs?: number; limit?: number; extraSlugs?: string[]; onlyContacts?: string[] } = {}): Promise<PickSmsRun> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 90_000;
  const limit = opts.limit ?? MAX_PER_RUN;
  const now = opts.now ?? new Date();
  const dryRun = !!opts.dryRun;
  const settings = await getPickSmsSettings(svc);
  const res: PickSmsRun = {
    enabled: settings.enabled, dryRun, enrolled: { sms: 0, hold: 0 }, sent: 0, held: 0, deferred: 0, aiRestored: {},
    skipped: { sms: {}, hold: {} }, errors: [], partial: false,
  };
  // Nothing may send while off: no switch-on moment → nothing to do (a dry run brings its own).
  const startAt = dryRun ? (opts.sinceIso ?? settings.startAt) : settings.enabled ? settings.startAt : null;
  if (!startAt) return res;
  const funnels = await eligibleFunnels(svc, ["noPickEmail", "noPickSms"]);
  if (opts.extraSlugs?.length) {
    const { data: extra } = await svc.from("onebox_clients").select("slug, location_id, client_name, status, config, extras").in("slug", opts.extraSlugs);
    for (const f of (extra ?? []) as Parameters<typeof funnels.set>[1][]) funnels.set(f.slug, f);
  }
  const only = opts.onlyContacts?.length ? new Set(opts.onlyContacts) : null;

  /* AI studios only (owner, 12/04/2026). Our text asks her to answer; in a
     studio where CloseBot is not on, nobody answers her reply — the survey's
     scripted reply doesn't come either once she answers OUR text (live check
     12/04: 9 of 9 replies in no-AI studios got no automatic answer, e.g. "I'm
     at work right now" left unanswered for a day). Same rule as the
     missed-booking text: the daily CloseBot check (app_settings
     closebot_clients) must be fresh and say "on" for the studio. Both sides
     skip the same way, so the split stays fair. Test funnels (extraSlugs) are
     exempt — they are not on the clients list. */
  const testSlugs = new Set(opts.extraSlugs ?? []);
  const { data: cbRow } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
  const cb = (cbRow?.value ?? null) as CbClients | null;
  const cbFresh = !!cb?.at && now.getTime() - Date.parse(cb.at) < CB_FRESH_MS;
  if (!cbFresh) res.errors.push(`the daily CloseBot check is missing or older than 3 days (${cb?.at ?? "none"}) — can't tell whose AI answers, nothing decided`);
  const cbOn = new Set((cb?.clients ?? []).filter((r) => r.loc && r.s === "on").map((r) => r.loc as string));

  // 1. Enrol: contacts who picked a time since the switch-on (and in the last day).
  const since = new Date(Math.max(Date.parse(startAt), now.getTime() - ENROLL_LOOKBACK_MS)).toISOString();
  const byContact = await freshPickers(svc, since, funnels);
  const ids = [...byContact.keys()];
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await svc.from(TABLE).select("contact_id").in("contact_id", ids.slice(i, i + 300));
    if (isMissingTable(error) && dryRun) { res.tableMissing = true; break; } // not created yet: nobody is known
    if (error) throw new Error(error.message);
    for (const r of data ?? []) known.add(r.contact_id as string);
  }
  const queue: SmsPerson[] = [];
  for (const [contactId, rows] of byContact) {
    if (known.has(contactId) || (only && !only.has(contactId))) continue;
    const latest = newestRow(rows);
    const pickedAt = pickMoment(rows, startAt);
    const arm = pickSmsArmAt(latest.phone ?? "", latest.slug, pickedAt, settings.allAt);
    const person: SmsPerson = {
      contact_id: contactId, location_id: latest.location_id, slug: latest.slug, lead_id: latest.id ?? null, phone: latest.phone, arm,
      picked_at: pickedAt.toISOString(), slot_at: asTs(latest.slot_iso), status: "pending", attempts: 0, decided_at: null,
      due_at: new Date(pickedAt.getTime() + AFTER_MS).toISOString(),
    };
    res.enrolled[arm]++;
    if (dryRun) { queue.push(person); continue; }
    const { error } = await svc.from(TABLE).insert(person);
    if (error && !/duplicate key/i.test(error.message)) res.errors.push(`enrol ${contactId}: ${error.message}`);
  }

  // 2. Decide what's due — both sides (picks from an earlier switched-on period never resume).
  // No fresh CloseBot check → decide nothing (never text blind); rows wait, and a pick older than a day ends as too_late.
  if (!cbFresh && !dryRun && !testSlugs.size) return res;
  let due: SmsPerson[] = queue.filter((p) => Date.parse(p.due_at as string) <= now.getTime());
  if (dryRun) {
    res.notDueYet = queue.length - due.length;
    res.wouldSend = []; res.wouldHold = 0; res.skippedList = []; res.repliedBy = {}; res.tzDiffers = 0;
  } else {
    let q = svc.from(TABLE).select(PERSON_COLS)
      .eq("status", "pending").lte("due_at", now.toISOString()).gte("picked_at", startAt);
    if (only) q = q.in("contact_id", [...only]);
    const { data, error } = await q.order("due_at").limit(limit);
    if (error) throw new Error(error.message);
    due = ((data ?? []) as SmsPerson[]).filter((p) => !only || only.has(p.contact_id));
  }

  const toks = new Map<string, string | null>();
  const tokenFor = async (loc: string) => {
    if (!toks.has(loc)) toks.set(loc, (await getAppLocationToken(loc)).token ?? null);
    return toks.get(loc) ?? null;
  };
  const stamp = () => new Date().toISOString();
  // A check said no: final for this contact (decided_at, if already set by a send retry, stays — the readout keeps her on her side).
  const skip = async (p: SmsPerson, reason: string) => {
    res.skipped[p.arm][reason] = (res.skipped[p.arm][reason] ?? 0) + 1;
    if (dryRun) { res.skippedList!.push({ contactId: p.contact_id, slug: p.slug, arm: p.arm, reason }); return; }
    await svc.from(TABLE).update({ status: reason, due_at: null, updated_at: stamp() }).eq("contact_id", p.contact_id).eq("status", "pending");
  };
  /* Couldn't decide this run (GHL or the database unreachable): try again in
     30 minutes, give up after 3 tries — a stuck row never blocks the queue. */
  const later = async (p: SmsPerson, why: string) => {
    res.errors.push(`${p.slug}: ${why}`);
    if (dryRun) { res.skipped[p.arm].cant_check = (res.skipped[p.arm].cant_check ?? 0) + 1; return; }
    const attempts = p.attempts + 1;
    await svc.from(TABLE).update({
      attempts, error: why.slice(0, 300), updated_at: stamp(),
      due_at: attempts >= MAX_ATTEMPTS ? null : new Date(now.getTime() + 30 * 60_000).toISOString(),
      status: attempts >= MAX_ATTEMPTS ? "check_failed" : "pending",
    }).eq("contact_id", p.contact_id).eq("status", "pending");
  };

  const restores: Promise<void>[] = [];
  // Runs alongside the next decisions; awaited before the run ends. Never throws.
  const restoreAi = async (p: SmsPerson, tok: string, messageId: string | null, text: string) => {
    let r: AiRestore;
    try {
      r = await keepAiOn(tok, p.location_id, p.contact_id, { messageId, text });
    } catch (e) {
      r = { result: "failed", tagsAfter: [], error: e instanceof Error ? e.message : String(e) };
    }
    res.aiRestored[r.result] = (res.aiRestored[r.result] ?? 0) + 1;
    const warn = r.result === "failed" ? `AI not back on: ${r.error ?? ""}` : r.result === "replied_during_restore" ? r.error ?? null : null;
    if (warn) res.errors.push(`${p.slug}: ${warn}`);
    await svc.from(TABLE).update({
      ai_restore: r.result, ai_restore_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...(warn ? { error: warn.slice(0, 300) } : {}),
    }).eq("contact_id", p.contact_id).then(() => undefined, () => undefined);
  };
  const batch = due.slice(0, limit);
  if (dryRun) res.unchecked = due.length - batch.length;
  for (const p of batch) {
    if (Date.now() - started > budget) { res.partial = true; if (dryRun) res.unchecked! += batch.length - batch.indexOf(p); break; }
    try {
      // The client may have been paused / switched to free booking / opted out since the pick.
      const funnel = funnels.get(p.slug);
      if (!funnel) { await skip(p, "funnel_off"); continue; }
      if (now.getTime() - Date.parse(p.picked_at) > MAX_AGE_MS) { await skip(p, "too_late"); continue; }
      // No AI answering in this studio → nobody would answer her reply (see the note at the top of the run).
      if (!testSlugs.has(p.slug) && !cbOn.has(p.location_id)) { await skip(p, "no_ai"); continue; }

      const ps = await leadPaidState(svc, p.slug, p.contact_id, p.phone, p.picked_at);
      if (ps.kind === "error") { await later(p, ps.why); continue; }
      if (ps.kind === "no_lead_row") { await skip(p, "no_lead_row"); continue; }
      if (ps.kind !== "open") { await skip(p, ps.kind); continue; }
      const rows = ps.rows;

      const tok = await tokenFor(p.location_id);
      if (!tok) { await later(p, "no GHL token for the sub-account"); continue; }
      const cr = await readContact(tok, p.contact_id);
      if (cr.kind === "gone") { await skip(p, "contact_gone"); continue; }
      if (cr.kind === "error") { await later(p, cr.why); continue; }
      const c = cr.c;
      if (hasPaidTag(c)) { await skip(p, "paid"); continue; }
      if (!String(c.phone ?? "").trim()) { await skip(p, "no_phone"); continue; }
      // dndSettings.SMS only — the contact-level `dnd` flag is unreliable (owner, 11/21/2026).
      const smsDnd = String(((c.dndSettings ?? {}) as Record<string, { status?: string } | undefined>).SMS?.status ?? "").toLowerCase();
      if (smsDnd === "active" || smsDnd === "permanent") { await skip(p, "sms_dnd"); continue; }
      /* The AI can only take over her reply on the V3 setup ("(v3)" tag).
         "ai off" alone is NOT a takeover: the survey puts "ai off" on every
         new lead and only her first reply turns the AI on, so a quiet picker
         always has it (11/23/2026: 14 of the first 20 "ai off" skips never
         replied, got no artist text and no call — the text never went to
         anyone). A real takeover — an artist text or call, a stop stage, the
         "stop nurturing" tag — is checked right before the decision below.
         Both sides skip the same way, so the split stays fair. */
      const tagStop0 = pickSmsTagStop(lowerTags(c));
      // "(v3)" missing may only mean the survey hasn't started yet (night picks) — decided below, once her clock is known.
      if (tagStop0 && tagStop0 !== "not_v3") { await skip(p, tagStop0); continue; }

      const cfg = funnel.config ?? {};
      const co = await paidOnCheckout(svc, String(c.email ?? "").trim(), String(cfg.fanbasisProductId ?? "").trim(), p.picked_at);
      if (!co.ok) { await later(p, co.why); continue; }
      if (co.paid) { await skip(p, "paid"); continue; }

      const sr0 = await resolveSlot({ contactId: p.contact_id, locationId: p.location_id, tok, cfg, rows, contact: c, fallbackSlot: p.slot_at, now });
      if (sr0.kind === "error") { await later(p, sr0.why); continue; }
      if (sr0.kind === "booked") { await skip(p, "booked"); continue; }
      const { slotIso, locTz } = sr0;
      // No time ahead, or it's less than 3 hours away → nothing left to finish.
      if (!slotIso || Date.parse(slotIso) - now.getTime() < SLOT_MARGIN_MS) { await skip(p, "slot_passed"); continue; }

      // Night for her → both sides wait for her 9 AM, and every check runs again then.
      const tz = leadTimezone(c, locTz);
      if (dryRun && locTz && tz !== locTz) res.tzDiffers!++;
      const sendAt = nextDaytime(now, tz, SMS_DAY);
      if (sendAt.getTime() > now.getTime() + 60_000 && !dryRun) {
        res.deferred++;
        await svc.from(TABLE).update({ due_at: sendAt.toISOString(), updated_at: stamp() }).eq("contact_id", p.contact_id).eq("status", "pending");
        continue;
      }
      // Not on V3 (yet): a night picker may still be waiting for the survey's morning start → look again soon.
      const notV3 = async (): Promise<void> => {
        const again = v3RecheckAt(p.picked_at, now, tz);
        if (!again) { await skip(p, "not_v3"); return; }
        if (dryRun) { await skip(p, "waiting_v3"); return; } // dry run: listed only, nothing written
        res.deferred++;
        await svc.from(TABLE).update({ due_at: again.toISOString(), updated_at: stamp() }).eq("contact_id", p.contact_id).eq("status", "pending");
      };
      if (tagStop0 === "not_v3") { await notV3(); continue; }

      /* Quiet = nothing from her in the 30 days before the pick, nor since.
         The AI only sends its pay link once she has texted — a lead who texted
         earlier (and then picked from the AI's own link, which re-stamps the
         pick) is one the AI is already working, never "quiet". */
      const pickMs = Date.parse(p.picked_at);
      const visitStart = pickMs - QUIET_LOOKBACK_MS;
      const q = await inboundSince(tok, p.location_id, p.contact_id, visitStart);
      if (!q.ok) { await later(p, q.why); continue; }
      if (q.inbound) {
        if (dryRun) res.repliedBy![q.inbound] = (res.repliedBy![q.inbound] ?? 0) + 1;
        await skip(p, "replied");
        continue;
      }

      // Has a person taken her over? (an artist text or call since the visit began, or a stop stage)
      const to = await takenOver(tok, p.location_id, p.contact_id, visitStart);
      if (!to.ok) { await later(p, to.why); continue; }
      if (to.by) { await skip(p, to.by); continue; }

      // Tags again, right before the decision (the checks above take a while; an artist may have just taken over).
      const tags1 = await tagsNow(tok, p.contact_id);
      if (!tags1) { await later(p, "couldn't re-read her tags"); continue; }
      const tagStop1 = pickSmsTagStop(tags1);
      if (tagStop1 === "not_v3") { await notV3(); continue; }
      if (tagStop1) { await skip(p, tagStop1); continue; }

      const text = pickSmsText({
        first: firstName(String(c.firstName ?? ""), newestRow(rows).full_name),
        slotIso: studioClock(slotIso, locTz), service: serviceWords(lastArea(rows)), link: confirmLink(p.slug, p.contact_id, "sms"),
      });
      if (dryRun) {
        if (p.arm === "sms") res.wouldSend!.push({ contactId: p.contact_id, slug: p.slug, arm: p.arm, dueAt: sendAt.toISOString(), text });
        else res.wouldHold!++;
        continue;
      }

      /* The "time reply" test's window ends here at the latest (both sides):
         from this decision on, an answer to the survey's first text must get
         today's reply, so the two tests never share a lead. Does nothing for
         contacts that test never tagged. */
      await closeTimeReply(svc, p.contact_id, "pick_sms", tok);

      const decidedAt = p.decided_at ?? now.toISOString();
      if (p.arm === "hold") {
        // Passed every check at the moment the text would go: recorded, nothing sent.
        const { data: held } = await svc.from(TABLE).update({ status: "held", decided_at: decidedAt, slot_at: asTs(slotIso), updated_at: stamp() })
          .eq("contact_id", p.contact_id).eq("status", "pending").select("contact_id");
        if (held?.length) res.held++;
        continue;
      }

      // Switched off (or restarted) while this run was working → stop now, send nothing more.
      const live = await getPickSmsSettings(svc);
      if (!live.enabled || live.startAt !== startAt) { res.partial = true; break; }
      // Claim before sending — a crash can lose one text, never send it twice.
      const { data: claimed } = await svc.from(TABLE)
        .update({ status: "sent", decided_at: decidedAt, sent_at: now.toISOString(), slot_at: asTs(slotIso), updated_at: stamp() })
        .eq("contact_id", p.contact_id).eq("status", "pending").select("contact_id");
      if (!claimed?.length) continue;
      // Our text makes CloseBot switch the AI off — keepAiOn (below) puts it back on before she can reply.
      const sent = await postSms(tok, p.contact_id, text);
      if (sent.ok) {
        res.sent++;
        await svc.from(TABLE).update({ message_id: sent.messageId, attempts: 0, error: null, updated_at: stamp() }).eq("contact_id", p.contact_id);
        // Pilot studios only: the label the studio's "pay text answered" automations start on (never blocks the run).
        if (wantsReplyLabel(live, p.slug)) {
          const le = await editTags(tok, p.contact_id, "POST", [PICK_TEXT_SENT_LABEL]);
          if (le) res.errors.push(`${p.slug}: ${PICK_TEXT_SENT_LABEL} label not added (${le})`);
        }
        // AI back on before she can reply (runs alongside the next decisions; awaited before the run ends).
        restores.push(restoreAi(p, tok, sent.messageId, text));
        continue;
      }
      const err = sent.error ?? `HTTP ${sent.status}`;
      res.errors.push(`${p.slug}: ${err}`);
      /* A 5xx may have gone out anyway (GHL's gateway can time out after
         queueing it) — keep the claim: one possibly-missed text beats a
         double. Only a clear refusal hands it back for a retry. */
      if (sent.status >= 500) {
        await svc.from(TABLE).update({ error: err, updated_at: stamp() }).eq("contact_id", p.contact_id);
        restores.push(restoreAi(p, tok, null, text)); // it may have gone out — then CloseBot switches off too
        continue;
      }
      const attempts = p.attempts + 1;
      const optOut = /\bdnd\b|do not disturb|opt(ed)?[\s-]?out|unsubscrib/i.test(err);
      await svc.from(TABLE).update({
        sent_at: null, attempts, error: err, updated_at: stamp(),
        due_at: optOut || attempts >= MAX_ATTEMPTS ? null : new Date(now.getTime() + 30 * 60_000).toISOString(),
        status: optOut ? "sms_dnd" : attempts >= MAX_ATTEMPTS ? "send_failed" : "pending",
      }).eq("contact_id", p.contact_id);
    } catch (e) {
      await later(p, e instanceof Error ? e.message : String(e)).catch(() => {});
    }
  }
  await Promise.allSettled(restores);
  return res;
}

// ─── Test hook (one text to one named contact — never the table) ────────────
/* For the owner's own test phone (Demo account): the real text, with a fake
   pick 2 days out at 1 PM studio time, to exactly the contact named — works
   while the switch is off, never reads or writes pick_sms_people, never
   texts anyone else. The cron route gates it behind CRON_SECRET + ?testContact=.
   aiTags = her AI tags as read just before the send; calling it again with
   ?dry=1 a couple of minutes later (no text) reads them again — the
   "does CloseBot switch the AI off after our text?" check before switch-on. */
const AI_TAGS = ["ai on", "ai off", "(v3)"];
export async function sendPickSmsTest(svc: Svc, o: { contactId: string; locationId: string; slug?: string | null; area?: string | null; dryRun?: boolean }): Promise<{ ok: boolean; sent: boolean; text?: string; aiTags?: string[]; messageId?: string | null; aiRestore?: AiRestore; label?: string; error?: string }> {
  if (!/^[A-Za-z0-9]{8,40}$/.test(o.contactId) || !/^[A-Za-z0-9]{8,40}$/.test(o.locationId)) return { ok: false, sent: false, error: "testContact and testLocation must be GHL ids" };
  let q = svc.from("onebox_clients").select("slug, location_id, status").eq("location_id", o.locationId);
  if (o.slug) q = q.eq("slug", o.slug.toLowerCase());
  const { data: fs, error: fe } = await q.limit(20);
  if (fe) return { ok: false, sent: false, error: fe.message };
  const f = ((fs ?? []) as { slug: string; status: string | null }[]).sort((a, b) => Number(b.status === "live") - Number(a.status === "live"))[0];
  if (!f) return { ok: false, sent: false, error: "no funnel for that location (and slug)" };
  const tok = (await getAppLocationToken(o.locationId)).token;
  if (!tok) return { ok: false, sent: false, error: "no GHL token for the sub-account" };
  const cr = await readContact(tok, o.contactId);
  if (cr.kind !== "ok") return { ok: false, sent: false, error: cr.kind === "gone" ? "contact not found in that location" : cr.why };
  const c = cr.c;
  if (c.locationId && String(c.locationId) !== o.locationId) return { ok: false, sent: false, error: "that contact belongs to another location" };
  const aiTags = ((c.tags as string[] | undefined) ?? []).map((t) => String(t).toLowerCase()).filter((t) => AI_TAGS.includes(t));
  if (!String(c.phone ?? "").trim()) return { ok: false, sent: false, error: "the contact has no phone" };
  const smsDnd = String(((c.dndSettings ?? {}) as Record<string, { status?: string } | undefined>).SMS?.status ?? "").toLowerCase();
  if (smsDnd === "active" || smsDnd === "permanent") return { ok: false, sent: false, error: "the contact has SMS do-not-disturb on" };
  const locTz = await locationTimezone(o.locationId, tok);
  const day = new Date(Date.now() + 2 * 86400_000).toLocaleDateString("en-CA", { timeZone: locTz || "America/New_York" }); // YYYY-MM-DD
  const wall = `${day}T13:00:00`;
  const text = pickSmsText({
    first: firstName(String(c.firstName ?? ""), String(c.contactName ?? c.name ?? "")),
    slotIso: locTz ? wallToIso(wall, locTz) : wall,
    service: serviceWords(o.area ?? "Eyebrows"),
    link: confirmLink(f.slug, o.contactId, "sms"),
  });
  if (o.dryRun) return { ok: true, sent: false, text, aiTags };
  const t0 = lowerTags(c);
  if (!t0.includes("(v3)") || t0.includes("ai off")) return { ok: false, sent: false, text, aiTags, error: "the real run skips this contact: it needs \"(v3)\" and no \"ai off\"" };
  const s = await postSms(tok, o.contactId, text);
  if (!s.ok) return { ok: false, sent: false, text, aiTags, error: s.error ?? `HTTP ${s.status}` };
  // Same switch as the real run, so the Demo test shows the label arriving by itself.
  let label: string | undefined;
  if (wantsReplyLabel(await getPickSmsSettings(svc), f.slug)) label = (await editTags(tok, o.contactId, "POST", [PICK_TEXT_SENT_LABEL])) ?? "added";
  const ai = await keepAiOn(tok, o.locationId, o.contactId, { messageId: s.messageId, text });
  return { ok: ai.result !== "failed", sent: true, text, aiTags, messageId: s.messageId, aiRestore: ai, label };
}

// ─── Readout (Funnels card) ─────────────────────────────────────────────────
/* The comparison is only between people who passed every check at the
   moment of the text: "decided" (text side: texted, or the send failed; hold
   side: recorded). Paid = the email readout's rule (one of her funnel rows
   paid within 7 days of the pick, never an earlier visit's deposit), among
   people not paid before that moment (always 1 h+ after the pick). */
export const READ_MIN_PER_SIDE = 1500, READ_MIN_PAID = 100;
const MATURE_MS = 7 * 86400_000;
export type PickSmsSide = {
  enrolled: number; pending: number; decided: number; sent: number; skipped: Record<string, number>;
  open: number; paid: number; matured: { open: number; paid: number }; earlier: number; clicked: number; paidAfterClick: number;
  paidPct: number | null; // null until the readout gate is met
};
export type PickSmsSummary = {
  settings: PickSmsSettings; tableMissing: boolean;
  sides: { sms: PickSmsSide; hold: PickSmsSide };
  gate: { minPerSide: number; minPaid: number; ready: boolean };
  firstMatureOn: string | null; errors: number; lastError: string | null;
  // After each text: was the AI put back on? (null = still running / never finished)
  aiRestore: Record<string, number>;
  // Since "text for everyone" (allAt): picks after the test, all studios but Alluring/Yeni on the text side.
  sinceAll: { at: string; enrolled: number; sent: number } | null;
};

export async function pickSmsSummary(svc: Svc): Promise<PickSmsSummary> {
  const settings = await getPickSmsSettings(svc);
  type Row = SmsPerson & { sent_at: string | null; clicked_at: string | null; error: string | null; updated_at: string; ai_restore: string | null };
  const people: Row[] = [];
  let tableMissing = false;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from(TABLE).select(`${PERSON_COLS}, sent_at, clicked_at, error, updated_at, ai_restore`).order("contact_id").range(from, from + 999);
    if (isMissingTable(error)) { tableMissing = true; break; }
    if (error) throw new Error(error.message);
    people.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  // Since "text for everyone": the readout is the ended 50/50 only; later picks are counted apart.
  const after = people.filter((p) => !inPickTest(p.picked_at, settings.allAt));
  people.splice(0, people.length, ...people.filter((p) => inPickTest(p.picked_at, settings.allAt)));
  const decided = people.filter((p) => p.decided_at);
  const { paidAt, paidBefore } = await paidByPick(svc, decided);
  const nowMs = Date.now();
  const side = (arm: Arm): Omit<PickSmsSide, "paidPct"> => {
    const ps = people.filter((p) => p.arm === arm);
    const skipped: Record<string, number> = {};
    let open = 0, paid = 0, mOpen = 0, mPaid = 0, earlier = 0, clicked = 0, paidAfterClick = 0;
    for (const p of ps) {
      if (!p.decided_at) {
        if (p.status !== "pending") skipped[p.status] = (skipped[p.status] ?? 0) + 1;
        continue;
      }
      const pick = Date.parse(p.picked_at), decidedMs = Date.parse(p.decided_at);
      const at = paidAt.get(p.contact_id); // undefined = not paid for this pick
      if (at === undefined && paidBefore.has(p.contact_id)) { earlier++; continue; }
      if (at != null && at <= decidedMs) continue; // paid before the text (the check missed it): out of both sides
      open++;
      const won = at === null || (at !== undefined && at <= pick + MATURE_MS);
      if (won) paid++;
      if (nowMs - pick >= MATURE_MS) { mOpen++; if (won) mPaid++; }
      if (p.clicked_at) {
        clicked++;
        if (won && at != null && at >= Date.parse(p.clicked_at)) paidAfterClick++;
      }
    }
    return {
      enrolled: ps.length, pending: ps.filter((p) => p.status === "pending").length, decided: ps.filter((p) => p.decided_at).length,
      sent: ps.filter((p) => p.status === "sent").length, skipped,
      open, paid, matured: { open: mOpen, paid: mPaid }, earlier, clicked, paidAfterClick,
    };
  };
  const s = side("sms"), h = side("hold");
  const ready = s.matured.open >= READ_MIN_PER_SIDE && h.matured.open >= READ_MIN_PER_SIDE && s.matured.paid + h.matured.paid >= READ_MIN_PAID;
  // The %s exist only once the gate is met — the card can't show a result too early.
  const pct = (x: typeof s) => (ready && x.matured.open ? Math.round((x.matured.paid / x.matured.open) * 1000) / 10 : null);
  const errs = people.filter((p) => p.error).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return {
    settings, tableMissing,
    sides: { sms: { ...s, paidPct: pct(s) }, hold: { ...h, paidPct: pct(h) } },
    gate: { minPerSide: READ_MIN_PER_SIDE, minPaid: READ_MIN_PAID, ready },
    // From the earliest person in the readout (a pause + resume moves startAt, not them).
    firstMatureOn: (() => {
      const first = Math.min(...decided.map((p) => Date.parse(p.picked_at)).filter(Number.isFinite));
      const base = Number.isFinite(first) ? first : settings.startAt ? Date.parse(settings.startAt) : NaN;
      return Number.isFinite(base) ? new Date(base + MATURE_MS).toISOString() : null;
    })(),
    errors: errs.length, lastError: errs[0]?.error ?? null,
    aiRestore: people.filter((p) => p.sent_at).reduce<Record<string, number>>((acc, p) => {
      const k = p.ai_restore ?? (Date.now() - Date.parse(p.sent_at as string) > 5 * 60_000 ? "never_finished" : "running");
      acc[k] = (acc[k] ?? 0) + 1; return acc;
    }, {}),
    sinceAll: settings.allAt ? { at: settings.allAt, enrolled: after.length, sent: after.filter((p) => p.sent_at).length } : null,
  };
}

/* Same-day alarm (owner rule 12/30: every fix gets one). Before the night-pick
   fix ~23% of decided pickers in AI studios ended "not_v3" (night picks read
   before the survey's morning start); after it only real non-V3 leads should
   (~2% of them, picked in the day). 10%+ of the last 24 hours' decisions (and at
   least 8 women) → one Alerts box; below that it closes by itself. Demo and
   test funnels are left out. */
export const NIGHT_FIX_AT = "2027-01-02T00:00:00.000Z";
export const NIGHT_ALARM_SHARE = 0.1;
export const NIGHT_ALARM_MIN = 8;
export function nightAlarmState(rows: { status: string }[]): { total: number; notV3: number; open: boolean } {
  const decided = rows.filter((r) => r.status !== "pending" && r.status !== "no_ai" && r.status !== "funnel_off");
  const notV3 = decided.filter((r) => r.status === "not_v3").length;
  return { total: decided.length, notV3, open: notV3 >= NIGHT_ALARM_MIN && notV3 >= NIGHT_ALARM_SHARE * decided.length };
}
export async function nightPickAlarm(svc: Svc, now = new Date()): Promise<{ total: number; notV3: number; open: boolean } | null> {
  // Only picks after the fix went out count (older night skips would open a box on day one).
  const since = new Date(Math.max(now.getTime() - 24 * 3600_000, Date.parse(NIGHT_FIX_AT))).toISOString();
  const { data, error } = await svc.from(TABLE).select("status, slug").gte("updated_at", since).gte("picked_at", NIGHT_FIX_AT).limit(5000);
  if (error) return null;
  const rows = ((data ?? []) as { status: string; slug: string }[]).filter((r) => !/demo|test/i.test(r.slug));
  const st = nightAlarmState(rows);
  const key = "pick-sms-not-v3";
  if (st.open) {
    await fileAlert(svc, {
      type: "pick_not_v3", severity: "medium", source_key: key, resurfaceAfterDays: 1,
      title: `Finish-booking text: ${st.notV3} of ${st.total} pickers skipped as "not V3" in 24 h`,
      detail: "Women who picked a time were skipped because the \"(v3)\" label was not on them. Since the 01/01 fix a night picker waits for the survey's morning start, so this should be rare. Check that the studios' survey automation still puts \"(v3)\" on new leads, and that night picks are re-checked in the morning.",
      meta: st,
    }).catch(() => undefined);
  } else if (st.total > 0) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (not-V3 skips back to normal)", resolved_at: now.toISOString() })
      .eq("type", "pick_not_v3").eq("source_key", key).eq("status", "open");
  }
  return st;
}
