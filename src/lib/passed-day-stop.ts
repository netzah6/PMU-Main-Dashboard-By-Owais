import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountHeaders, ghlJson } from "@/lib/alerts";
import { dashboardUrl } from "@/lib/agent-notify";
import { CLOSEBOT_SIGN_IN } from "@/lib/closebot-signin";
import { dndOn, tagStop } from "@/lib/later-leads";
import { nightTextStudios } from "@/lib/night-text-alert";
import { getSurveyFieldMap, parseReservedTime, wallToIso } from "@/lib/onebox";
import type { Msg } from "@/lib/passed-date-alert";

/* ── ✋ Passed-day hard stop for the AI check-ins (#337, INBOX 427, 12/31/2026) ──
   CloseBot has no "look at the text before it goes" step: the AI writes a
   check-in at the moment it sends it. But every planned check-in has a time we
   can read and move (proven on Demo 12/31: moved/removed → nothing goes out).
   So the stop works on the CHECK-IN, not on the words:

     1. Every 30 min: which leads were last offered a day ("Monday, Dec 28 at
        11 AM")? When is that day over?
     2. hold — the Mac Mini (signed in to CloseBot) reads her next check-in. If
        it comes AFTER that day is over, it is moved GAP days later at once. The
        AI can no longer write that text.
        Her answer does not end the watch: the old day is still in the chat.
     3. send — at the time the check-in was due, she gets one fixed text with 3
        REAL free times read from the studio's calendar that minute. CloseBot
        turns its AI off after a planned text (Demo 12/31), so the same run turns
        it back on and reads it back. She answers → the AI goes on as always.

   "Your spot was taken" (Netzah 12/31, INBOX 429: add scarcity, only when true):
   her one saved time is still ahead, but someone ELSE has a confirmed booking on
   it, made in the last 3 days, and the calendar no longer offers it. Then her
   check-in is stopped too and the text says so, with 3 other free times. A day
   that simply passed never says "taken". A booker with her phone, email or first
   name may be herself on a second contact card → never "taken".

   Never: Alluring, Yeni, V1, not-Live, Demo (nightTextStudios); test names; DND;
   booked / closed / opted-out labels; a lead the artist took over ("ai off");
   a lead who wrote after our text; a lead who paid, or whose own picked time is
   still ahead (her check-in stays stopped until that time is over).
   Ships OFF: app_settings "passed_day_stop" = {"on": true} turns it on. While
   off it reads and writes nothing. */

type Svc = SupabaseClient;
export const STOP_KEY = "passed_day_stop";
export const STOP_STATE_KEY = "passed_day_stop_state";
export const STOP_LOG_KEY = "passed_day_stop_log";
const batchKey = (t: string) => `passed_day_stop_batch:${t}`;
const CONV_ID = "closebot:passed_day_stop";
const LOCATION = "closebot-later"; // the worker's "run this fixed CloseBot function" prompt
const GHL = "https://services.leadconnectorhq.com";
const H = 3600_000, DAY = 24 * H;
const LINK_MS = 4 * H;
const CHUNK = 120; // 40 checks took the Mac Mini about a minute (12/31); what it can not reach goes in the next list
const MAX_TEXTS = 18; // per list: each text takes the function about 90 s to see out
const LOOK_BACK_DAYS = 14;
const FORGET_MS = 30 * DAY;
const SEND_FROM = 9 * 60, SEND_TO = 19 * 60; // studio clock
const SLOT_DAYS = 21;
const MIN_LEAD_MS = 3 * H;
const MAX_TRIES = 3;

// ── Reading a day out of a text (pure) ──────────────────────────────────────
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const TIME = String.raw`(?:,?\s*(?:at|@)?\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b)?`;
const DATE_RE = new RegExp(String.raw`\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:%|people|clients|spots|openings))(?:,?\s+(20\d\d))?` + TIME, "gi");
/* "Monday the 28th at 2:00 PM" */
const NTH_RE = new RegExp(String.raw`\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?,?\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b` + TIME, "gi");
/* "Monday at 2 PM": only with a clock time, so "closed on Sunday" is not a day we offered. */
const WEEKDAY_RE = /\b(sun|mon|tues|wednes|thurs|fri|satur)day,?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/gi;

/** Wall clock of an instant in a zone. */
export function wall(ms: number, tz: string): { ymd: string; minutes: number; weekday: number } {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  const ymd = `${g("year")}-${g("month")}-${g("day")}`;
  return { ymd, minutes: Number(g("hour")) * 60 + Number(g("minute")), weekday: new Date(`${ymd}T00:00:00Z`).getUTCDay() };
}
/** The instant of a wall clock (ymd + minutes) in a zone. minutes 1440 = the end of the day. */
export function wallToUtc(ymd: string, minutes: number, tz: string): number {
  const want = Date.parse(`${ymd}T00:00:00Z`) + minutes * 60_000;
  let at = want;
  for (let i = 0; i < 3; i++) {
    const w = wall(at, tz);
    at += want - (Date.parse(`${w.ymd}T00:00:00Z`) + w.minutes * 60_000);
  }
  return at;
}
const clockMin = (h?: string, m?: string, ap?: string) => (h && ap ? ((Number(h) % 12) + (ap.toLowerCase() === "p" ? 12 : 0)) * 60 + Number(m ?? 0) : 1440);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** The text itself says a day is over ("Dec 29 has already passed, I have…"): its past days are not an offer. */
const SAYS_OVER_RE = /\b(?:has|have|already)\s+(?:already\s+)?passed\b/i;
/** When is the FIRST day (or day + time) this text names over? null = no day in it. */
export function firstOver(body: string, sentIso: string, tz: string): number | null {
  const sent = Date.parse(sentIso);
  const today = wall(sent, tz);
  const year = Number(today.ymd.slice(0, 4));
  const saysOver = SAYS_OVER_RE.test(body);
  const overs: number[] = [];
  const push = (ymd: string, min: number) => { const at = wallToUtc(ymd, min, tz); if (at < sent + 120 * DAY && at > (saysOver ? sent : sent - 60 * DAY)) overs.push(at); };
  for (const m of body.matchAll(DATE_RE)) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), d = Number(m[2]);
    if (d < 1 || d > 31) continue;
    for (const y of m[3] ? [Number(m[3])] : [year - 1, year, year + 1]) push(new Date(Date.UTC(y, mo, d)).toISOString().slice(0, 10), clockMin(m[4], m[5], m[6]));
  }
  for (const m of body.matchAll(NTH_RE)) {
    const d = Number(m[2]), wd = WEEKDAYS.indexOf(m[1].slice(0, 3).toLowerCase());
    for (let i = 0; i < 62; i++) {
      const ymd = addDays(today.ymd, i);
      if (Number(ymd.slice(8)) === d && new Date(`${ymd}T00:00:00Z`).getUTCDay() === wd) { push(ymd, clockMin(m[3], m[4], m[5])); break; }
    }
  }
  for (const m of body.matchAll(WEEKDAY_RE)) {
    const wd = WEEKDAYS.indexOf(m[1].slice(0, 3).toLowerCase());
    push(addDays(today.ymd, (wd - today.weekday + 7) % 7), clockMin(m[2], m[3], m[4]));
  }
  return overs.length ? Math.min(...overs) : null;
}

/** "Your Monday, Jan 4 at 1 PM time isn't booked yet" / "You picked Thu, Dec 24 at 10:00 AM" → her ONE saved time, studio clock ("2027-01-04T13:00"). Two days on offer = no saved time. */
export function savedSpot(body: string, sentIso: string, tz: string): string | null {
  const timed = [...body.matchAll(DATE_RE), ...body.matchAll(NTH_RE)];
  if (timed.length !== 1 || [...body.matchAll(WEEKDAY_RE)].length || SAYS_OVER_RE.test(body)) return null;
  const m = timed[0], clock = m[0].match(/(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i);
  if (!clock || !/\b(?:your|you\s+(?:picked|chose))\b[^.?!]{0,30}$/i.test(body.slice(0, m.index))  && !/^your\b/i.test(m[0])) return null;
  const at = firstOver(body, sentIso, tz);
  if (at === null) return null;
  const w = wall(at, tz);
  return `${w.ymd}T${String(Math.floor(w.minutes / 60)).padStart(2, "0")}:${String(w.minutes % 60).padStart(2, "0")}`;
}
export const spotMs = (spot: string, tz: string) => wallToUtc(spot.slice(0, 10), Number(spot.slice(11, 13)) * 60 + Number(spot.slice(14, 16)), tz);

export type Booking = { contactId?: string; startTime: string; endTime: string; appointmentStatus?: string; appoinmentStatus?: string; deleted?: boolean; dateAdded?: string };
const JUST_MS = 3 * DAY; // the text says "just taken"
/** Someone else's confirmed booking on her time, made in the last 3 days, and the time is no longer offered (pure). */
export function takenBy(at: number, contactId: string, bookings: Booking[], free: string[], now: number): Booking | null {
  if (at <= now || free.some((s) => Date.parse(s) === at)) return null;
  return bookings.find((b) => !b.deleted && !!b.contactId && b.contactId !== contactId
    && ["confirmed", "showed"].includes(String(b.appointmentStatus ?? b.appoinmentStatus ?? "").toLowerCase())
    && Date.parse(b.startTime) <= at && at < Date.parse(b.endTime)
    && now - Date.parse(String(b.dateAdded ?? "")) <= JUST_MS) ?? null;
}
/** Could the booker be the lead herself on a second contact card? Unsure = yes. */
export function maybeSame(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const digits = (c: Record<string, unknown>) => String(c.phone ?? "").replace(/\D/g, "").slice(-10);
  const low = (v: unknown) => String(v ?? "").trim().toLowerCase();
  const first = (c: Record<string, unknown>) => low(c.firstName).split(/\s+/)[0];
  if (!first(a) || !first(b)) return true;
  return (!!digits(a) && digits(a) === digits(b)) || (!!low(a.email) && low(a.email) === low(b.email)) || first(a) === first(b);
}

export type Seen = { offer: { textAt: string; overAt: number; spot?: string } | null; lastIn: string | null };
/** Per lead: our last text that offers a day, and when she last wrote. Her answer does NOT close the offer: the old day stays in the chat, and the AI can still copy it. */
export function openOffers(msgs: Msg[], tz: string): Map<string, Seen> {
  const out = new Map<string, Seen>();
  for (const m of [...msgs].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded))) {
    const c = String(m.contactId ?? "");
    if (!c || !m.body) continue;
    const cur = out.get(c) ?? { offer: null, lastIn: null };
    if (m.direction === "inbound") cur.lastIn = m.dateAdded;
    else if (m.direction === "outbound") {
      const overAt = firstOver(m.body, m.dateAdded, tz);
      if (overAt !== null) {
        const spot = savedSpot(m.body, m.dateAdded, tz);
        cur.offer = { textAt: m.dateAdded, overAt, ...(spot ? { spot } : {}) };
      }
    }
    out.set(c, cur);
  }
  return out;
}

// ── The 3 free times and the text (pure) ────────────────────────────────────
const LONG_DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Saturday, Jan 2 at 4:30 PM", the studio's own clock (the slot carries its offset). */
export function slotWords(iso: string): string {
  const [, y, mo, d, h, mi] = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(iso)!.map(Number);
  return `${LONG_DAY[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]}, ${SHORT_MON[mo - 1]} ${d} at ${h % 12 || 12}:${String(mi).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** 3 real free times: the 3 soonest days, one in the morning, one midday, one later. Fewer days → more times on one day (2.5 h apart). null = no 3 times. */
export function threeTimes(slots: string[], now: number): [string, string, string] | null {
  const ok = [...new Set(slots)].filter((s) => /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(s) && Date.parse(s) >= now + MIN_LEAD_MS).sort((a, b) => Date.parse(a) - Date.parse(b));
  const min = (s: string) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
  const days = [...new Set(ok.map((s) => s.slice(0, 10)))].slice(0, 3);
  const got = days.map((d, i) => ok.filter((s) => s.startsWith(d)).reduce((a, b) => (Math.abs(min(b) - [600, 780, 960][i]) < Math.abs(min(a) - [600, 780, 960][i]) ? b : a)));
  for (const s of ok) if (got.length < 3 && got.every((g) => Math.abs(Date.parse(g) - Date.parse(s)) >= 2.5 * H)) got.push(s);
  return got.length === 3 ? (got.sort((a, b) => Date.parse(a) - Date.parse(b)) as [string, string, string]) : null;
}
/* Nothing is sent while the switch is off. taken = her saved time, only when someone else really booked it. */
export function stopText(first: string, t: [string, string, string] | null, taken?: string): string {
  if (taken && t) return `Hi ${first}, your ${slotWords(taken)} spot was just taken. I still have ${slotWords(t[0])}, ${slotWords(t[1])} or ${slotWords(t[2])} open. Which one works best for you?`;
  const hi = `Hi ${first}, just checking in.`;
  if (!t) return `${hi} Are you still thinking about getting this done? Tell me which days work best for you and I'll find you a time.`;
  return `${hi} I have ${slotWords(t[0])}, ${slotWords(t[1])} or ${slotWords(t[2])} open. Which one works best for you?`;
}

// ── The function the Mac Mini runs in app.closebot.com ──────────────────────
export type StopPick =
  | { key: string; op: "hold"; contactId: string; sourceId: string; overAt: number; gapDays: number }
  | { key: string; op: "send"; contactId: string; sourceId: string; text: string; quietHours?: number };
export type StopResult = { key: string; op: "hold" | "send"; result: string; next?: string | null; why?: string };

export function stopScript(src: string | StopPick[], post: string | null, dry = false): string {
  return `async () => {
  const SRC = ${JSON.stringify(src)}, POST = ${JSON.stringify(post)}, DRY = ${dry ? "true" : "false"};
  const started = Date.now(), DEADLINE = 8 * 60_000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!window.Clerk || !window.Clerk.session) return "LATER: ERROR — not signed in to CloseBot";
  const api = async (path, opt = {}) => {
    const tries = opt.method === "POST" && path.includes("scheduled-message") ? 1 : 3; // never risk a second text
    for (let i = 0; i < tries; i++) {
      const auth = "Bearer " + await window.Clerk.session.getToken();
      const r = await fetch("https://api.closebot.com" + path, { ...opt, headers: { Authorization: auth, "Content-Type": "application/json" } }).catch(() => null);
      if (r && r.status !== 429 && r.status < 500) return r;
      if (i + 1 < tries) await sleep(3000 * (i + 1));
    }
    return null;
  };
  const json = async (r) => (r && r.ok ? r.json().catch(() => null) : null);
  const picks = typeof SRC === "string" ? await fetch(SRC).then((r) => (r.ok ? r.json() : null)).catch(() => null) : SRC;
  if (!Array.isArray(picks)) return "LATER: ERROR — could not load the list";
  /* followUpTime is a wall clock in followUpTimezone → an instant. */
  const toUtc = (local, tz) => {
    const want = Date.parse(String(local).slice(0, 19) + "Z"); let at = want;
    for (let i = 0; i < 3; i++) {
      const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at));
      const g = (t) => p.find((x) => x.type === t).value;
      at += want - Date.parse(g("year") + "-" + g("month") + "-" + g("day") + "T" + g("hour") + ":" + g("minute") + ":" + g("second") + "Z");
    }
    return at;
  };
  const OURS = /spot was just taken\\. I still have .* open\\. Which one works best for you|just checking in\\. (I have .* open\\. Which one works best for you|Are you still thinking about getting this done)/;
  const isOff = (x) => (x.tags || []).some((t) => String(t).toLowerCase() === "ai off") || x.mostRecentFailureReason === "ai_off";
  const plan = (x) => (x.instances || []).filter((i) => i.followUpTime).map((i) => ({ botId: i.botId, at: toUtc(i.followUpTime, i.followUpTimezone) }));
  const pending = async (id) => { const l = await json(await api("/lead/" + id + "/scheduled-message")); return Array.isArray(l) ? l.filter((s) => String(s.status || "").toLowerCase() === "pending") : null; };
  const one = async (p) => {
    const res = { key: p.key, op: p.op };
    const j = await json(await api("/lead/search", { method: "POST", body: JSON.stringify({ search: p.contactId, sourceIds: [], channels: [], botIds: [], personaIds: [] }) }));
    if (!j) return { ...res, result: "error", why: "lead search failed" };
    const L = (j.leads || []).find((x) => x.contactId === p.contactId && x.source && x.source.id === p.sourceId);
    if (!L) return { ...res, result: "no_lead" };
    const x = await json(await api("/lead/" + L.id));
    if (!x) return { ...res, result: "error", why: "lead unreadable" };
    if (p.op === "hold") {
      /* Our own text left her AI off (that run died before the switch): put it back on. */
      if (!DRY && isOff(x) && OURS.test(x.lastMessage || "")) await api("/lead/" + L.id + "/ai-toggle", { method: "PUT", body: JSON.stringify({ enabled: true }) });
      const fus = plan(x).sort((a, b) => a.at - b.at);
      if (!fus.length) return { ...res, result: "none", next: null };
      const late = fus.filter((f) => f.at >= p.overAt);
      if (!late.length) return { ...res, result: "in_time", next: new Date(fus[fus.length - 1].at).toISOString() };
      const next = new Date(late[0].at).toISOString();
      if (DRY) return { ...res, result: "would_hold", next };
      for (const f of late) {
        const w = await api("/lead/" + L.id + "/instance/" + f.botId, { method: "PUT", body: JSON.stringify({ followUpTime: new Date(Math.max(f.at, Date.now()) + p.gapDays * 86400000).toISOString() }) });
        if (!w || !w.ok) return { ...res, result: "error", next, why: "CloseBot refused the move " + (w ? w.status : "") };
      }
      const back = await json(await api("/lead/" + L.id));
      const still = back ? plan(back).filter((f) => f.at < late[0].at + (p.gapDays - 1) * 86400000 && f.at >= p.overAt) : [1];
      return still.length ? { ...res, result: "error", next, why: "moved but still there when read back" } : { ...res, result: "held", next };
    }
    if (isOff(x)) return { ...res, result: "ai_off" };
    if (x.lastMessageDirection === "in") return { ...res, result: "replied" };
    /* Somebody texted her a moment ago (or an earlier list did, and died before it could say so): never two in a row. */
    const quiet = p.quietHours === undefined ? 20 : p.quietHours;
    if (quiet && Date.now() - Date.parse(String(x.lastMessageTime || "").slice(0, 19) + "Z") < quiet * 3600000) return { ...res, result: "recent" };
    const pend = await pending(L.id);
    if (!pend) return { ...res, result: "error", why: "planned texts unreadable" };
    if (pend.length) return { ...res, result: "planned" };
    if (DRY) return { ...res, result: "would_send" };
    const w = await api("/lead/" + L.id + "/scheduled-message", { method: "POST", body: JSON.stringify({ kind: "manual", body: p.text, sendAt: new Date(Date.now() + 45000).toISOString(), cancelOnReply: true }) });
    /* From here on "error" could mean a second text on a retry, so it is "unsure": never sent again. */
    if (!w) return { ...res, result: "unsure", why: "no answer from CloseBot" };
    if (!w.ok) return { ...res, result: "error", why: "CloseBot refused the text " + w.status };
    let left = null;
    for (let i = 0; i < 24; i++) { await sleep(10000); left = await pending(L.id); if (left && !left.length) break; }
    const y = await json(await api("/lead/" + L.id));
    if (y && y.lastMessageDirection === "in") return { ...res, result: "replied", why: "she wrote before it left" };
    if (!left || left.length || !y || y.lastMessage !== p.text) return { ...res, result: "unsure", why: "text not seen as sent" };
    const t = await api("/lead/" + L.id + "/ai-toggle", { method: "PUT", body: JSON.stringify({ enabled: true }) });
    await sleep(3000);
    const z = await json(await api("/lead/" + L.id));
    return t && t.ok && z && !isOff(z) ? { ...res, result: "sent" } : { ...res, result: "sent_ai_off", why: "the AI is still off" };
  };
  const out = [];
  let i = 0;
  const lane = async () => { while (i < picks.length && Date.now() - started < DEADLINE) { const p = picks[i++]; out.push(await one(p).catch((e) => ({ key: p.key, op: p.op, result: "error", why: String(e).slice(0, 80) }))); } };
  await Promise.all(Array.from({ length: 6 }, lane));
  const count = {};
  for (const o of out) count[o.op + " " + o.result] = (count[o.op + " " + o.result] || 0) + 1;
  const line = Object.keys(count).map((k) => k + " " + count[k]).join(", ") + (out.length < picks.length ? ", NOT REACHED " + (picks.length - out.length) : "");
  window.__stopOut = out;
  if (!POST) return "LATER: DONE " + line;
  const r = await fetch(POST, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ results: out }) }).catch(() => null);
  return "LATER: " + (r && r.ok ? "SAVED " : "ERROR ") + line;
}`;
}

// ── State ───────────────────────────────────────────────────────────────────
export type Lead = {
  loc: string; contactId: string; textAt: string; overAt: number;
  status: "check" | "wait" | "held" | "done";
  checkAt?: number; // "wait": look at her check-in again from here
  spot?: string;    // her one saved time, studio clock
  taken?: boolean;  // someone else really booked it
  due?: string;     // "held": when the check-in would have gone out
  lastIn?: string;  // her last text we know of
  rounds: number; tries: number; nones?: number; again?: boolean; why?: string;
};
/** card = the list the Mac Mini has now. One at a time. */
export type State = { leads: Record<string, Lead>; read: Record<string, string>; card?: string };
type Batch = { task: string; at: string; picks: StopPick[]; results?: StopResult[]; merged?: boolean };

export const gapDays = (rounds: number) => (rounds === 0 ? 3 : rounds === 1 ? 7 : 14);

/** A studio's texts just read → who has a day on the table (pure). */
export function noteOffers(st: State, loc: string, msgs: Msg[], tz: string): void {
  for (const [c, { offer, lastIn }] of openOffers(msgs, tz)) {
    const key = `${loc}:${c}`;
    let cur: Lead | undefined = st.leads[key];
    const wrote = !!lastIn && (!cur || lastIn > (cur.lastIn ?? cur.textAt));
    if (offer && (!cur || offer.textAt > cur.textAt)) {
      cur = st.leads[key] = { loc, contactId: c, ...offer, status: "check", lastIn: lastIn ?? cur?.lastIn, rounds: wrote ? 0 : cur?.rounds ?? 0, tries: 0, again: true };
    } else if (cur && wrote) {
      /* She wrote: CloseBot plans her check-ins anew, so look again. */
      cur.lastIn = lastIn!; cur.rounds = 0; cur.tries = 0; cur.nones = 0; cur.status = "check"; cur.again = true;
    }
  }
}

/** What the Mac Mini found/did → the lead's next step (pure). A lead leaves only when CloseBot plans nothing for her. */
export function mergeResults(st: State, picks: StopPick[], results: StopResult[], now: number): void {
  const byKey = new Map(results.map((r) => [`${r.op} ${r.key}`, r]));
  const wait = (l: Lead, ms: number) => { l.status = "wait"; l.checkAt = now + ms; };
  for (const p of picks) {
    const l = st.leads[p.key];
    if (!l) continue;
    const r = byKey.get(`${p.op} ${p.key}`);
    if (!r) { l.why = "not reached"; continue; } // stays as it is → next list
    l.why = r.why ?? r.result;
    if (p.op === "send" && (r.result === "sent" || r.result === "sent_ai_off" || r.result === "unsure")) l.rounds++;
    if (l.again) { l.status = "check"; continue; } // a newer text came in while the list was out
    if (r.result === "error") {
      /* A failed stop is tried again until it holds. A text is tried MAX_TRIES times, then only the stop stays. */
      if (p.op === "send" && ++l.tries >= MAX_TRIES) { l.tries = 0; wait(l, DAY); }
      continue;
    }
    l.tries = 0;
    if (r.result === "no_lead") l.status = "done";
    else if (r.result === "none") { l.nones = (l.nones ?? 0) + 1; if (l.nones >= 3) l.status = "done"; else wait(l, 6 * H); }
    else if (r.result === "held") { l.nones = 0; l.status = "held"; l.due = r.next ?? new Date(now).toISOString(); }
    else if (r.result === "in_time") { l.nones = 0; l.status = "wait"; l.checkAt = Date.parse(String(r.next)) + H; }
    else if (r.result === "replied" || r.result === "planned") wait(l, H);
    else wait(l, DAY); // sent, unsure, recent, ai_off: the moved check-in is still ahead, keep watching it
  }
}

/** Which leads go in the next list, before the live checks (pure). */
export function dueNow(st: State, now: number): { hold: Lead[]; send: Lead[] } {
  const all = Object.values(st.leads);
  return {
    hold: all.filter((l) => l.status === "check" || (l.status === "wait" && (l.checkAt ?? 0) <= now)).sort((a, b) => Number(!!b.taken) - Number(!!a.taken) || a.overAt - b.overAt), // "just taken" first: it is only true for a few days
    send: all.filter((l) => l.status === "held" && Date.parse(l.due!) <= now).sort((a, b) => a.due!.localeCompare(b.due!)),
  };
}

// ── The run (every 30 min) ──────────────────────────────────────────────────
async function readKey<T>(svc: Svc, key: string): Promise<T | null> {
  const { data, error } = await svc.from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`${key}: ${error.message}`);
  return (data?.value ?? null) as T | null;
}
async function save(svc: Svc, key: string, value: unknown) {
  const { error } = await svc.from("app_settings").upsert({ key, value, updated_by: "passed-day stop", updated_at: new Date().toISOString() });
  if (error) throw new Error(`save ${key}: ${error.message}`);
}

type Heads = { H4: Record<string, string>; H7: Record<string, string> };
async function studioHeads(loc: string): Promise<Heads> {
  const h = await accountHeaders(loc);
  if ("error" in h) throw new Error("no token");
  return h as unknown as Heads;
}
export async function studioTz(loc: string, h: Heads, budget: { retries: number }): Promise<string> {
  const l = await ghlJson<{ location?: { timezone?: string } }>(`${GHL}/locations/${loc}`, h.H7, budget);
  if (!l.location?.timezone) throw new Error("no time zone");
  return l.location.timezone;
}
export async function studioTexts(loc: string, h: Heads, sinceIso: string, budget: { retries: number }): Promise<Msg[]> {
  const out: Msg[] = [];
  let cursor = "";
  for (let page = 0; page < 60; page++) {
    const q = new URLSearchParams({ locationId: loc, limit: "100", startDate: sinceIso, endDate: new Date().toISOString() });
    if (cursor) q.set("cursor", cursor);
    const j = await ghlJson<{ messages?: Msg[]; nextCursor?: string | null }>(`${GHL}/conversations/messages/export?${q}`, h.H4, budget);
    out.push(...(j.messages ?? []));
    if (!j.nextCursor || !j.messages?.length) return out;
    cursor = j.nextCursor;
  }
  throw new Error("too many messages to read");
}
/** The studio's own booking calendar: the one the AI books on. */
async function studioCalendar(loc: string, h: Heads, budget: { retries: number }): Promise<string> {
  const v = await ghlJson<{ customValues?: { fieldKey?: string; value?: string }[] }>(`${GHL}/locations/${loc}/customValues`, h.H7, budget);
  const cal = (v.customValues ?? []).find((x) => /cc__permanent_makeup_transformation_calendar_id/.test(String(x.fieldKey ?? "")))?.value?.trim();
  if (!cal) throw new Error("no booking calendar");
  return cal;
}
/** Its free times, read now. */
export async function studioSlots(loc: string, h: Heads, now: number, budget: { retries: number }, cal?: string): Promise<string[]> {
  cal ??= await studioCalendar(loc, h, budget);
  const j = await ghlJson<Record<string, { slots?: string[] }>>(`${GHL}/calendars/${encodeURIComponent(cal)}/free-slots?startDate=${now}&endDate=${now + SLOT_DAYS * DAY}`, h.H4, budget);
  return Object.entries(j).filter(([k, x]) => /^\d{4}-\d\d-\d\d$/.test(k) && Array.isArray(x?.slots)).flatMap(([, x]) => x.slots!);
}

/** Every booking on it from now on (a booking already running counts too). */
async function studioBookings(loc: string, h: Heads, now: number, budget: { retries: number }, cal: string): Promise<Booking[]> {
  const j = await ghlJson<{ events?: Booking[] }>(`${GHL}/calendars/events?locationId=${loc}&calendarId=${encodeURIComponent(cal)}&startTime=${now - DAY}&endTime=${now + 120 * DAY}`, h.H4, budget);
  if (!Array.isArray(j.events)) throw new Error("bookings unreadable");
  return j.events;
}
type Contact = Record<string, unknown>;
const readContact = async (id: string, h: Heads, budget: { retries: number }) => (await ghlJson<{ contact: Contact }>(`${GHL}/contacts/${id}`, h.H7, budget)).contact;
/** Did someone ELSE really take her saved time? Any doubt = false. */
export async function reallyTaken(l: { loc: string; contactId: string; spot?: string }, me: Contact | null, h: Heads, tz: string, now: number, budget: { retries: number }, cal?: { bookings: Booking[]; free: string[] }): Promise<boolean> {
  if (!l.spot) return false;
  if (!cal) {
    const id = await studioCalendar(l.loc, h, budget);
    cal = { bookings: await studioBookings(l.loc, h, now, budget, id), free: await studioSlots(l.loc, h, now, budget, id) };
  }
  const b = takenBy(spotMs(l.spot, tz), l.contactId, cal.bookings, cal.free, now);
  if (!b) return false;
  return !maybeSame(me ?? await readContact(l.contactId, h, budget), await readContact(b.contactId!, h, budget));
}

export async function runPassedDayStop(svc: Svc, opts: { budgetMs?: number; now?: number } = {}): Promise<Record<string, unknown>> {
  const on = await readKey<{ on?: boolean }>(svc, STOP_KEY);
  if (on?.on !== true) return { on: false };
  const t0 = Date.now(), now = opts.now ?? t0, budgetMs = opts.budgetMs ?? 120_000;
  if (budgetMs < 20_000) return { on: true, skipped: "no time left in this run" };
  const st = (await readKey<State>(svc, STOP_STATE_KEY)) ?? { leads: {}, read: {} };

  // 1. The list that came back (or was never picked up).
  let openCard = false;
  if (st.card) {
    const b = await readKey<Batch>(svc, batchKey(st.card));
    if (b?.results) { mergeResults(st, b.picks, b.results, now); delete st.card; }
    else if (b && now - Date.parse(b.at) < LINK_MS) openCard = true;
    else { // the link is dead now: that list can no longer do anything
      await svc.from("agent_proposals").update({ status: "failed", result: "✗ Expired before the AI Agent got to it, the leads go in the next list" }).eq("id", st.card).in("status", ["queued_browser", "running"]);
      delete st.card;
    }
  }

  // 2. New texts. A studio never read before: LOOK_BACK_DAYS; else since its last read.
  const studios = await nightTextStudios(svc);
  const sources = new Map<string, string>();
  for (const s of ((await readKey<{ sources?: { id: string; k: string; f: { on: boolean }[] }[] }>(svc, "closebot_sources"))?.sources ?? [])) if (s.f.some((f) => f.on)) sources.set(s.k, s.id);
  const queue = studios.filter((s) => sources.has(s.loc)).sort((a, b) => String(st.read[a.loc] ?? "").localeCompare(String(st.read[b.loc] ?? "")));
  const watched = new Set(queue.map((s) => s.loc));
  const budget = { retries: 8 };
  let read = 0;
  const failed: string[] = [];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      if (Date.now() - t0 > budgetMs * 0.7) return;
      try {
        const h = await studioHeads(s.loc), tz = await studioTz(s.loc, h, budget), at = new Date().toISOString();
        /* 2 h of overlap: GHL's list of texts can lag a few minutes. */
        const since = st.read[s.loc] ? Date.parse(st.read[s.loc]) - 2 * H : now - LOOK_BACK_DAYS * DAY;
        noteOffers(st, s.loc, await studioTexts(s.loc, h, new Date(since).toISOString(), budget), tz);
        st.read[s.loc] = at; read++;
        /* Saved times still ahead: did someone else book one? Then her next check-in is stopped now. */
        const open = Object.values(st.leads).filter((l) => l.loc === s.loc && l.spot && !l.taken && l.status !== "done" && spotMs(l.spot, tz) > now);
        if (open.length) {
          const id = await studioCalendar(s.loc, h, budget);
          const cal = { bookings: await studioBookings(s.loc, h, now, budget, id), free: await studioSlots(s.loc, h, now, budget, id) };
          for (const l of open) if (await reallyTaken(l, null, h, tz, now, budget, cal)) { l.taken = true; l.overAt = now; if (l.status === "wait") l.status = "check"; }
        }
      } catch { failed.push(s.name); }
    }
  }));
  for (const [k, l] of Object.entries(st.leads)) if (!watched.has(l.loc) || now - Date.parse(l.textAt) > FORGET_MS) delete st.leads[k];

  // 3. The next list. One open list at a time.
  const picks: StopPick[] = [];
  let task: string | null = null;
  if (!openCard) {
    const due = dueNow(st, now);
    for (const l of due.send) {
      if (picks.length >= MAX_TEXTS || Date.now() - t0 > budgetMs * 0.9) break;
      const p = await sendPick(svc, l, sources.get(l.loc)!, budget).catch((e) => ({ later: e instanceof Error ? e.message : "read failed" }));
      if ("later" in p) l.why = p.later;
      else if ("never" in p) { l.status = "wait"; l.checkAt = now + DAY; l.why = p.never; } // no text, but her check-in stays stopped
      else picks.push(p);
    }
    for (const l of due.hold) { if (picks.length >= CHUNK) break; picks.push({ key: `${l.loc}:${l.contactId}`, op: "hold", contactId: l.contactId, sourceId: sources.get(l.loc)!, overAt: l.overAt, gapDays: gapDays(l.rounds) }); }
    if (picks.length) {
      task = randomUUID();
      st.card = task;
      for (const p of picks) delete st.leads[p.key].again;
    }
  }
  if (task) await save(svc, batchKey(task), { task, at: new Date().toISOString(), picks } satisfies Batch);
  await save(svc, STOP_STATE_KEY, st);
  if (task) await queueCard(svc, task, picks);
  const n = (s: Lead["status"]) => Object.values(st.leads).filter((l) => l.status === s).length;
  return { on: true, read, failed, watching: Object.keys(st.leads).length, held: n("held"), list: task ? { hold: picks.filter((p) => p.op === "hold").length, send: picks.filter((p) => p.op === "send").length } : null, waitingForMini: openCard };
}

type Appt = { startTime: string; appointmentStatus?: string; appoinmentStatus?: string; deleted?: boolean };
/** Labels and appointments that mean "no text for her" (pure). The AI's unpaid hold leaves the label "booked" behind when it
    runs out (28 of 173 watched leads, 12/31): when such a dead hold explains it and she has no live
    appointment, that label alone does not count. No appointment at all = the artist may have put it there by hand, so it counts. */
export function notHer(tags: string[], events: Appt[], now: number): string | null {
  const is = (e: Appt) => String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase();
  const live = events.filter((e) => !e.deleted && !["cancelled", "invalid", "noshow"].includes(is(e)));
  const stop = tagStop(live.length || !events.some((e) => is(e) === "invalid") ? tags : tags.filter((t) => t !== "booked"));
  if (stop) return `label ${stop}`;
  /* No zone on these times: a day of slack, "booked" wins when unsure. */
  return live.some((e) => Date.parse(`${String(e.startTime).slice(0, 19).replace(" ", "T")}Z`) > now - DAY) ? "she has an appointment" : null;
}

export type PickRow = { slot_iso: string | null; picked_time_at: string | null; created_at: string; paid_at: string | null };
/** Her own picked time while it is ahead (pure), same order as her pay page: the reserved time on her contact, else her newest
    pick on the booking page. 12/31: two leads with a pick on Jan 9 / Jan 15 were offered 3 other times. */
export function pickedAhead(reservedIso: string, rows: PickRow[], now: number): number | null {
  const ahead = (iso: string | null | undefined) => { const ms = Date.parse(String(iso ?? "")); return ms > now ? ms : null; };
  const at = (r: PickRow) => Date.parse(r.picked_time_at ?? r.created_at);
  const newest = rows.filter((r) => r.slot_iso).sort((a, b) => at(b) - at(a))[0];
  return ahead(reservedIso) ?? ahead(newest?.slot_iso);
}
async function pickStop(svc: Svc, l: Lead, c: Contact, h: Heads, tz: string, now: number): Promise<{ paid: boolean; picked: number | null }> {
  const { data, error } = await svc.from("onebox_leads").select("slot_iso, picked_time_at, created_at, paid_at").eq("ghl_contact_id", l.contactId).eq("location_id", l.loc);
  if (error) throw new Error(`lead rows: ${error.message}`); // → next run, never a text on a guess
  const rows = (data ?? []) as PickRow[];
  const field = (await getSurveyFieldMap(l.loc, h.H7.Authorization.replace(/^Bearer /, ""))).reserved_time;
  const val = field ? ((c.customFields as { id?: string; value?: unknown }[] | undefined) ?? []).find((x) => x.id === field)?.value : undefined;
  const local = val ? parseReservedTime(String(val)) : "";
  return { paid: rows.some((r) => r.paid_at), picked: pickedAhead(local ? wallToIso(local, tz) : "", rows, now) };
}

/** Every live check for one text + its words. later = try the next run, never = nothing more for this offer. */
export async function sendPick(svc: Svc, l: Lead, sourceId: string, budget: { retries: number }, allowTest = false): Promise<StopPick | { later: string } | { never: string }> {
  const h = await studioHeads(l.loc), now = Date.now();
  const tz = await studioTz(l.loc, h, budget);
  const w = wall(now, tz);
  if (!allowTest && (w.minutes < SEND_FROM || w.minutes >= SEND_TO)) return { later: "outside texting hours" };
  const c = await readContact(l.contactId, h, budget);
  const name = `${c.firstName ?? ""} ${c.lastName ?? ""}`;
  if (!allowTest && /\b(test|ignore)\b/i.test(name)) return { never: "test lead" };
  if (dndOn(c)) return { never: "do not text" };
  const { events } = await ghlJson<{ events?: Appt[] }>(`${GHL}/contacts/${l.contactId}/appointments`, h.H7, budget);
  const no = notHer(((c.tags as string[] | undefined) ?? []).map((x) => String(x).toLowerCase()), events ?? [], now);
  if (no) return { never: no };
  const pick = await pickStop(svc, l, c, h, tz, now);
  if (pick.paid) return { never: "she paid" };
  const first = String(c.firstName ?? "").trim().split(/\s+/)[0];
  const cal = await studioCalendar(l.loc, h, budget);
  const free = await studioSlots(l.loc, h, now, budget, cal);
  let taken: string | undefined;
  if (l.taken && l.spot && spotMs(l.spot, tz) > now) { // still ahead: read the bookings again. The day passed since = the normal text.
    if (!(await reallyTaken(l, c, h, tz, now, budget, { bookings: await studioBookings(l.loc, h, now, budget, cal), free }))) {
      l.taken = false; l.overAt = spotMs(l.spot, tz);
      return { never: "her time is not taken any more" };
    }
    taken = l.spot;
  }
  /* Only a pick that someone else really took may be replaced by other times. */
  if (pick.picked && !(taken && pick.picked === spotMs(taken, tz))) return { never: "her picked time is still ahead" };
  const times = threeTimes(free, now);
  return { key: `${l.loc}:${l.contactId}`, op: "send", contactId: l.contactId, sourceId, text: stopText(first ? first[0].toUpperCase() + first.slice(1) : "there", times, taken) };
}

// ── The Mac Mini's card and its signed link ─────────────────────────────────
function secret(): string {
  const s = process.env.AGENT_WORKER_SECRET || process.env.CRON_SECRET;
  if (!s) throw new Error("AGENT_WORKER_SECRET / CRON_SECRET not set");
  return s;
}
export const signStop = (t: string) => createHmac("sha256", secret()).update(`passed-day-stop:${t}`).digest("hex").slice(0, 40);
export function verifyStop(t: string, sig: string): boolean {
  const a = Buffer.from(signStop(t)), b = Buffer.from(String(sig ?? ""));
  return a.length === b.length && timingSafeEqual(a, b);
}
async function queueCard(svc: Svc, id: string, picks: StopPick[]) {
  const url = `${dashboardUrl()}/api/closebot/passed-day-stop?task=${id}&sig=${signStop(id)}`;
  const sends = picks.filter((p) => p.op === "send").length, at = new Date().toISOString();
  const { error } = await svc.from("agent_proposals").insert({
    id, conversation_id: CONV_ID, message_id: `day-stop#${id.slice(0, 8)}`, contact_id: null, contact_name: "Passed-day stop (CloseBot)", channel: null,
    client_message: `Passed-day stop: check ${picks.length - sends} planned AI check-ins, send ${sends} texts with 3 free times.`,
    summary: `CloseBot: passed-day stop (${picks.length - sends} checks, ${sends} texts)`,
    action_type: "account_change", proposed_reply: null,
    action_detail: "Run the given function in CloseBot. It does everything itself. Click nothing, type no message.",
    action_plan: [
      `Open https://app.closebot.com/bots and wait until the page has loaded. ${CLOSEBOT_SIGN_IN}`,
      `Run this exact function with the browser's evaluate tool (browser_evaluate) on that page, copy it unchanged. It takes up to 10 minutes. Do not click anything in CloseBot: ${stopScript(url, url)}`,
      `If it returns "LATER: ERROR — not signed in to CloseBot", sign in as above, open https://app.closebot.com/bots again and run the same function once more. In every other case never run it a second time.`,
      `Report. Your summary must be the exact line the function returned (it starts with "LATER:"). Status "done" when it says SAVED; "failed" when it says ERROR.`,
    ].map((what) => ({ type: "manual", what })),
    location_id: LOCATION, status: "queued_browser", decided_by: "passed-day stop", decided_at: at, executed_at: at, result: "⏳ Waiting for the AI Agent (passed-day stop)",
  });
  if (error) throw new Error(`could not queue the passed-day list: ${error.message}`);
}
/** The list, only while it is fresh, the switch is on and it was not done yet (a second run can never text twice). */
export async function stopListFor(svc: Svc, task: string): Promise<StopPick[] | null> {
  const b = await readKey<Batch>(svc, batchKey(task));
  if (!b || b.results || Date.now() - Date.parse(b.at) > LINK_MS) return null;
  if ((await readKey<{ on?: boolean }>(svc, STOP_KEY))?.on !== true) return null;
  /* 3 free times go stale: a list older than 2 h only holds, its texts go in the next one. */
  return Date.now() - Date.parse(b.at) > 2 * H ? b.picks.filter((p) => p.op === "hold") : b.picks;
}
/** Results are parked on the list; the next run merges them (one writer of the state). */
export async function saveStopResults(svc: Svc, task: string, raw: unknown): Promise<{ ok: boolean; error?: string; saved?: number }> {
  const b = await readKey<Batch>(svc, batchKey(task));
  if (!b) return { ok: false, error: "unknown list" };
  if (b.results) return { ok: false, error: "already saved" };
  const list = (raw as { results?: unknown } | null)?.results;
  if (!Array.isArray(list)) return { ok: false, error: "no results" };
  const known = new Set(b.picks.map((p) => `${p.op} ${p.key}`));
  const results = (list as StopResult[]).filter((r) => r && known.has(`${r.op} ${r.key}`)).map((r) => ({ key: r.key, op: r.op, result: String(r.result).slice(0, 20), next: r.next ? String(r.next).slice(0, 30) : null, why: r.why ? String(r.why).slice(0, 120) : undefined }));
  await save(svc, batchKey(task), { ...b, results });
  const at = new Date().toISOString();
  const log = (await readKey<{ entries?: unknown[] }>(svc, STOP_LOG_KEY))?.entries ?? [];
  const words = new Map(b.picks.map((p) => [`${p.op} ${p.key}`, p.op === "send" ? p.text : undefined]));
  await save(svc, STOP_LOG_KEY, { entries: [...log, ...results.filter((r) => r.result !== "none" && r.result !== "in_time").map((r) => ({ ...r, text: words.get(`${r.op} ${r.key}`), at }))].slice(-2000) });
  await svc.from("agent_proposals").update({ status: "done", executed_at: at, result: `✓ LATER: SAVED ${results.length} results` }).eq("id", task).in("status", ["queued_browser", "running"]);
  return { ok: true, saved: results.length };
}
