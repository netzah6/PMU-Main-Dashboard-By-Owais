import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { ptLocalMs } from "@/lib/ghl-local-time";
import { recentThread } from "@/lib/pick-sms";

// ── Rebook text sender (owner 12/13/2026, via Max; words approved 12/13) ────
// A sales lead missed her discovery call or demo. The rep moves the deal to
// "🔁 Discovery - Reschedule" or "🔁 Demo - Reschedule" (💸 SALES PIPELINE,
// agency account). CloseBot's two rebook AIs (Chloe, 12/13) only ANSWER after
// she replies and can't read the calendar for a first text — so this sends
// the first text with 3 real open times, then adds the label that lets the
// AI answer ("resched disc ai" / "resched demo ai").
//
//  • First text: as soon as the deal is in the stage (inside texting hours).
//  • Check-in: a day later if she did not reply, did not book, and the deal
//    is still in the stage. Same rule, new times. Then nothing more from here.
//  • 3 times on ONE day, at least 2.5 h apart, the soonest day that has 3
//    ("today", else "tomorrow", else the day name, owner OK 12/13). Times are
//    read live from the calendar in HER time zone.
//      Discovery = "Nicolas (CEO) | Discovery Call" (Jennifer's hours, the
//      calendar itself has no Sunday); never a Sunday.
//      Demo = "🖥️ Demo Call", Monday–Friday only, inside Diego's own work
//      hours and never over one of Diego's appointments.
//    8 AM–8 PM her clock, at least 3 h after the text (owner 12/13).
//  • Never: DND, label "ppa ai on", disqualified / closed / csm, no time zone,
//    no first name, a future sales call booked, a "test" name (except the
//    test path). Never two texts from here to one person on one day; the
//    check-in also waits if anyone texted her that day.
//  • Texting hours: Mon–Sat 9 AM–7 PM her clock.
//
// Ships OFF: app_settings "rebook_text_sender" {enabled:false}. The first ON
// run only writes the start time ("since"); deals that entered the stage
// before it are never texted. ?dry=1 shows who would get what, sends nothing.

const LOC = "SfpNMJ5YU9lBkxss47lK"; // PMU Bookings On Demand (agency account)
const BASE = "https://services.leadconnectorhq.com";
const SALES_PIPELINE = "YA9eFBz6BVKNN8381dbx";
export const SETTINGS_KEY = "rebook_text_sender";
const STATE_KEY = "rebook_text_state";
const LOCK_KEY = "rebook_text_lock";

export const DISC_CAL = "sM5ENt37b5MGwKDOSOrl"; // Nicolas (CEO) | Discovery Call
export const DEMO_CAL = "8N5925C8NxX7E0Cbw1oF"; // 🖥️ Demo Call
const DIEGO = "V1PQgn94nOsZDeaRh1Gg";
const JENNIFER_TZ = "America/Denver"; // her GHL work hours are Mountain
const DEMO_MIN = 45; // Demo Call slot length
const DIEGO_MARGIN_MIN = 15;

export const LABEL = { discovery: "resched disc ai", demo: "resched demo ai" } as const;
// A future booking on any of these = she already has her next call.
const SALES_CALENDARS = new Set([
  "sM5ENt37b5MGwKDOSOrl", "FCh30J8vxsFdVKQsBEMH", "ttbEAT20nqZNUzQbTQUA", // discovery
  "8N5925C8NxX7E0Cbw1oF", "RP7VFqOadCAfpKAfwM9F", // demo
  "AMoGjbDqJENonYdUnJuL", "0t39pSQHCKKGUtVYLEnr", // Quick Start, Free Demo Call (/ppa page)
  "4FG5yV50RFMPGndIsk0w", "9klo32r1Vj08Oq4AtmAV", "KTN7xrdgH7jn6TVA8LJP", "NW3xtMOcKWlsy2w0AFHC", "fuMZ70vIoDxAid9KEGrl", "uUHtU77nekeJKYnAa9dW", // strategy
  "cxvzMMBnJvcp0LK6CYsy", // launch
]);

const H = 3600_000;
const GAP_MIN = 150;
const SEND_SLACK_MS = 5 * 60_000; // the text leaves a few seconds–minutes after the check
const MIN_LEAD_MS = 3 * H; // owner 12/13: earliest time ≥3 h after the text, both kinds (GHL calendar settings are NOT changed)
const DAY_FROM = 8 * 60, DAY_TO = 20 * 60; // her clock, slot start
const SEND_FROM = 9, SEND_TO = 19; // her clock, Mon–Sat
const CHECKIN_AFTER_MS = 24 * H;
/** Left the stage after the first text: still send the check-in only while the first text is younger than this. */
const FOLLOW_MAX_MS = 72 * H;
const MAX_SENDS_PER_RUN = 10;
const LOOK_DAYS = 6;

export type Kind = "discovery" | "demo";
export type Step = "first" | "checkin";

// Owner-approved words (Netzah 12/13/2026, as Nicolas, no emojis). Only the
// day word and the 3 times change.
export function rebookText(kind: Kind, step: Step, first: string, day: string, t: [string, string, string]): string {
  const times = `${t[0]}, ${t[1]} or ${t[2]}`;
  if (step === "checkin") return `Hi ${first}, just checking in. I can also do ${day} at ${times}. Which one works best for you?`;
  if (kind === "discovery") return `Hi ${first}, it's Nicolas from PMU Bookings On Demand. Looks like we missed each other for our call. I can call you ${day} at ${times}. Which one works best for you?`;
  return `Hi ${first}, it's Nicolas from PMU Bookings On Demand. Looks like we missed each other for your demo call. I have ${day} at ${times}. Which one works best for you? Please make sure you can be in front of a computer, laptop or iPad for the call.`;
}

// ── Clock helpers (pure) ─────────────────────────────────────────────────────
/** Wall clock of an instant in a time zone. */
export function wall(msOrIso: number | string, tz: string): { date: string; weekday: number; minutes: number } {
  const d = new Date(typeof msOrIso === "number" ? msOrIso : Date.parse(msOrIso));
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday"));
  return { date: `${g("year")}-${g("month")}-${g("day")}`, weekday: wd, minutes: Number(g("hour")) * 60 + Number(g("minute")) };
}

/** "9:00 AM" from a minute-of-day. */
export function clockText(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "today" / "tomorrow" / "Thursday" for a date (YYYY-MM-DD) seen from now in her zone. */
export function dayWord(date: string, nowMs: number, tz: string): string {
  const today = wall(nowMs, tz).date;
  if (date === today) return "today";
  const t = Date.parse(`${today}T12:00:00Z`), d = Date.parse(`${date}T12:00:00Z`);
  if (Math.round((d - t) / 86400_000) === 1) return "tomorrow";
  return DAY_NAMES[new Date(d).getUTCDay()];
}

export type Busy = { start: number; end: number };
export type PickRules = {
  now: number;
  tz: string; // her zone
  kind: Kind;
  diego?: { tz: string; hours: Record<number, [number, number][]>; busy: Busy[] }; // demo only
  exclude?: Set<number>; // times already offered
};
export type Pick = { date: string; day: string; slots: string[]; times: [string, string, string] };

/** Pure: is this free slot one we may offer? */
export function slotAllowed(iso: string, r: PickRules): boolean {
  const at = Date.parse(iso);
  if (!Number.isFinite(at) || at < r.now + MIN_LEAD_MS) return false;
  if (r.exclude?.has(at)) return false;
  const her = wall(at, r.tz);
  if (her.minutes < DAY_FROM || her.minutes > DAY_TO) return false;
  if (r.kind === "discovery") {
    if (her.weekday === 0 || wall(at, JENNIFER_TZ).weekday === 0) return false; // never Sunday
    return true;
  }
  // Demo: Monday–Friday for her AND for Diego, inside his hours, not over his meetings.
  if (her.weekday === 0 || her.weekday === 6) return false;
  const d = r.diego;
  if (!d) return false; // never offer a demo time without Diego's calendar
  const dw = wall(at, d.tz);
  if (dw.weekday === 0 || dw.weekday === 6) return false;
  const end = dw.minutes + DEMO_MIN;
  if (!(d.hours[dw.weekday] ?? []).some(([a, b]) => dw.minutes >= a && end <= b)) return false;
  const s = at - DIEGO_MARGIN_MIN * 60_000, e = at + (DEMO_MIN + DIEGO_MARGIN_MIN) * 60_000;
  return !d.busy.some((b) => b.start < e && b.end > s);
}

/** Pure: the soonest day with 3 allowed times ≥2.5 h apart (earliest first). */
export function pickThree(freeSlots: string[], r: PickRules): Pick | null {
  const byDay = new Map<string, { iso: string; at: number; min: number }[]>();
  for (const iso of freeSlots) {
    if (!slotAllowed(iso, r)) continue;
    const at = Date.parse(iso), w = wall(at, r.tz);
    byDay.set(w.date, [...(byDay.get(w.date) ?? []), { iso, at, min: w.minutes }]);
  }
  for (const date of [...byDay.keys()].sort()) {
    const xs = byDay.get(date)!.sort((a, b) => a.at - b.at);
    const got: typeof xs = [];
    for (const x of xs) if (!got.length || x.at - got[got.length - 1].at >= GAP_MIN * 60_000) got.push(x);
    if (got.length >= 3) {
      const three = got.slice(0, 3);
      return { date, day: dayWord(date, r.now, r.tz), slots: three.map((x) => new Date(x.at).toISOString()), times: three.map((x) => clockText(x.min)) as [string, string, string] };
    }
  }
  return null;
}

/** Pure: may we text her right now (her clock)? */
export function inTextingHours(nowMs: number, tz: string): boolean {
  const w = wall(nowMs, tz);
  return w.weekday !== 0 && w.minutes >= SEND_FROM * 60 && w.minutes < SEND_TO * 60;
}

// ── People state ─────────────────────────────────────────────────────────────
export type Person = {
  oppId: string; contactId: string; kind: Kind; name: string;
  enteredAt: string; // the deal's last stage change
  first?: { at: string; text: string; slots: string[]; messageId?: string | null };
  checkin?: { at: string; text: string; slots: string[]; messageId?: string | null };
  lastSentAt?: string; // our last text to her, any round (never two on one day)
  done?: string; // why nothing more will be sent in this round
  waiting?: string; // last reason it was not sent yet (shown in dry runs)
};
type State = { people: Record<string, Person>; checkedAt: string };
type Settings = { enabled: boolean; since?: string | null; testContacts?: string[] };

type Svc = SupabaseClient;
async function readKey<T>(svc: Svc, key: string): Promise<T | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", key).maybeSingle();
  return ((data as { value?: T } | null)?.value ?? null);
}
async function writeKey(svc: Svc, key: string, value: unknown) {
  const { error } = await svc.from("app_settings").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw new Error(`save ${key}: ${error.message}`);
}
export async function getSettings(svc: Svc): Promise<Settings> {
  const v = (await readKey<Settings>(svc, SETTINGS_KEY)) ?? { enabled: false };
  return { enabled: v.enabled === true, since: v.since ?? null, testContacts: v.testContacts ?? [] };
}

// ── GHL ─────────────────────────────────────────────────────────────────────
async function ghl<T>(tok: string, path: string, init: { method?: string; body?: unknown; version?: string } = {}): Promise<T> {
  let last = "";
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + path, {
        method: init.method ?? "GET",
        headers: { Authorization: `Bearer ${tok}`, Version: init.version ?? "2021-07-28", Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
        cache: "no-store",
      });
      if (r.ok) return (await r.json()) as T;
      last = `${r.status} ${(await r.text()).slice(0, 160)}`;
      if (r.status >= 400 && r.status < 500 && r.status !== 429) break;
      if (init.method === "POST") break; // never risk a second text
    } catch (e) { last = e instanceof Error ? e.message : "fetch failed"; if (init.method === "POST") break; }
    await new Promise((res) => setTimeout(res, (last.startsWith("429") ? 3000 : 800) * (i + 1)));
  }
  throw new Error(`GHL ${path.split("?")[0]} failed (${last})`);
}

type Contact = { id: string; firstName?: string; lastName?: string; contactName?: string; phone?: string; timezone?: string; tags?: string[]; dnd?: boolean; dndSettings?: Record<string, { status?: string }> };
type Appt = { calendarId: string; startTime: string; appointmentStatus?: string; appoinmentStatus?: string; deleted?: boolean };
type Opp = { id: string; contactId?: string; name?: string; lastStageChangeAt?: string; updatedAt?: string; createdAt?: string; pipelineStageId: string; contact?: { id?: string; name?: string } };

export type Calendars = { freeCache: Map<string, string[]>; diego?: PickRules["diego"] };

async function freeSlots(tok: string, cal: Calendars, calendarId: string, tz: string, now: number): Promise<string[]> {
  const k = `${calendarId}|${tz}`;
  const hit = cal.freeCache.get(k);
  if (hit) return hit;
  const r = await ghl<Record<string, { slots?: string[] }>>(tok, `/calendars/${calendarId}/free-slots?startDate=${now}&endDate=${now + LOOK_DAYS * 86400_000}&timezone=${encodeURIComponent(tz)}`, { version: "2021-04-15" });
  const out = Object.entries(r).filter(([d]) => /^\d{4}-\d{2}-\d{2}$/.test(d)).flatMap(([, v]) => v?.slots ?? []);
  cal.freeCache.set(k, out);
  return out;
}

const DAYS: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const hm = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + (m || 0); };

/** Diego's work hours (his own GHL schedule) + every appointment he has. Read live. */
async function diegoCalendar(tok: string, now: number): Promise<NonNullable<PickRules["diego"]>> {
  const s = await ghl<{ schedules?: { timezone?: string; deleted?: boolean; rules?: { type: string; day?: string; intervals?: { from: string; to: string }[] }[] }[] }>(tok, `/calendars/schedules/search?locationId=${LOC}&userId=${DIEGO}`, { version: "2021-04-15" });
  const sch = (s.schedules ?? []).find((x) => !x.deleted);
  if (!sch?.timezone) throw new Error("Diego's work hours not found");
  const hours: Record<number, [number, number][]> = {};
  for (const r of sch.rules ?? []) if (r.type === "wday" && r.day && DAYS[r.day] !== undefined) hours[DAYS[r.day]] = (r.intervals ?? []).map((i) => [hm(i.from), hm(i.to)]);
  const busy: Busy[] = [];
  const from = now - 86400_000, to = now + (LOOK_DAYS + 1) * 86400_000;
  const ev = await ghl<{ events?: (Appt & { endTime?: string })[] }>(tok, `/calendars/events?locationId=${LOC}&userId=${DIEGO}&startTime=${from}&endTime=${to}`, { version: "2021-04-15" });
  const bl = await ghl<{ events?: { startTime: string; endTime: string }[] }>(tok, `/calendars/blocked-slots?locationId=${LOC}&userId=${DIEGO}&startTime=${from}&endTime=${to}`, { version: "2021-04-15" });
  for (const e of [...(ev.events ?? []), ...(bl.events ?? [])]) {
    const st = String((e as Appt).appointmentStatus ?? "").toLowerCase();
    if ((e as Appt).deleted || st === "cancelled" || st === "invalid") continue;
    const a = Date.parse(e.startTime), b = Date.parse(String(e.endTime ?? e.startTime));
    if (Number.isFinite(a)) busy.push({ start: a, end: Number.isFinite(b) && b > a ? b : a + 30 * 60_000 });
  }
  return { tz: sch.timezone, hours, busy };
}

const lower = (xs?: string[]) => (xs ?? []).map((t) => t.toLowerCase().trim());
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export type Decision = {
  oppId?: string; contactId: string; name: string; kind: Kind; step: Step | null;
  send: boolean; reason?: string; tz?: string; pick?: Pick | null; text?: string;
};

/** Every live check for one person + the text she would get. Sends nothing. */
export async function decide(tok: string, cal: Calendars, p: { contactId: string; kind: Kind; step: Step; now: number; exclude?: string[]; allowTest?: boolean }): Promise<Decision> {
  const { contact: c } = await ghl<{ contact: Contact }>(tok, `/contacts/${p.contactId}`);
  const name = (c.contactName || `${c.firstName ?? ""} ${c.lastName ?? ""}`).trim() || "(no name)";
  const out: Decision = { contactId: p.contactId, name, kind: p.kind, step: p.step, send: false, tz: c.timezone };
  const tags = lower(c.tags);
  const no = (reason: string) => ({ ...out, reason });
  if (!p.allowTest && /\btest(ing)?\b/i.test(name)) return no("test contact");
  if (c.dnd === true || c.dndSettings?.SMS?.status === "active" || tags.includes("dnd") || tags.includes("do-not-contact") || tags.includes("do not contact")) return no("do not text (DND)");
  if (tags.includes("client match")) return no("client (client match)");
  if (tags.includes("ppa ai on")) return no("label \"ppa ai on\"");
  if (tags.some((t) => t.includes("disqualif"))) return no("disqualified");
  if (!p.allowTest && (tags.includes("closed") || tags.includes("csm"))) return no("client (closed / csm)");
  if (!c.phone) return no("no phone");
  const first = (c.firstName ?? "").trim().split(/\s+/)[0];
  if (!first) return no("no first name");
  if (!c.timezone) return no("no time zone on her contact");
  const { events } = await ghl<{ events?: Appt[] }>(tok, `/contacts/${p.contactId}/appointments`);
  const future = (events ?? []).some((a) => !a.deleted && SALES_CALENDARS.has(a.calendarId) && ptLocalMs(a.startTime) > p.now
    && !["cancelled", "invalid", "noshow"].includes(String(a.appointmentStatus ?? a.appoinmentStatus ?? "").toLowerCase()));
  if (future && !p.allowTest) return no("she already has a call booked");
  if (p.kind === "demo" && !cal.diego) cal.diego = await diegoCalendar(tok, p.now);
  const free = await freeSlots(tok, cal, p.kind === "discovery" ? DISC_CAL : DEMO_CAL, c.timezone, p.now);
  const pick = pickThree(free, { now: p.now, tz: c.timezone, kind: p.kind, diego: cal.diego, exclude: new Set((p.exclude ?? []).map((x) => Date.parse(x))) });
  if (!pick) return no("no day with 3 open times in the next days");
  const text = rebookText(p.kind, p.step, cap(first), pick.day, pick.times);
  return { ...out, send: true, pick, text };
}

async function sendSms(tok: string, contactId: string, text: string): Promise<string | null> {
  const r = await ghl<{ messageId?: string; id?: string }>(tok, "/conversations/messages", { method: "POST", body: { type: "SMS", contactId, message: text }, version: "2021-04-15" });
  return r.messageId ?? r.id ?? null;
}
async function addLabel(tok: string, contactId: string, label: string): Promise<string | null> {
  try { await ghl(tok, `/contacts/${contactId}/tags`, { method: "POST", body: { tags: [label] } }); return null; }
  catch (e) { return e instanceof Error ? e.message : "label failed"; }
}

function stageKind(name: string): Kind | null {
  const n = name.toLowerCase();
  if (!n.includes("reschedule")) return null;
  if (n.includes("discovery")) return "discovery";
  if (n.includes("demo")) return "demo";
  return null;
}

/** The Reschedule stages to work on. Owner 12/17/2026: the discovery one is
 *  merged into "Discovery - No show" and will be removed later, so ONE stage
 *  (demo) is fine. Zero, or two of the same kind (renamed/duplicated) → stop,
 *  never guess. */
/* "Not now" (Max 12/17/2026, after a real case: she wrote "Please cancel" /
   "I will reschedule when I'm ready", the AI cancelled and said "text me as
   soon as you are ready", and 10 min later this sender texted her 3 times).
   Looks at the last 3 days: her own words saying not now / cancel / stop /
   reschedule when ready, or our side (AI or a person) telling her to text us
   when she is ready → no first text, no check-in. Read only. */
const NOT_NOW_HER = /\b(cancel|stop|not now|not right now|not at this time|not interested|no thanks?|when i'?m ready|when i am ready|reschedule (it )?(later|myself|when)|i'?ll (reach out|text|call|let you know|get back)|i will (reach out|text|call|let you know|get back)|(text|call|reach out to) you (later|when)|busy right now|another time|maybe later|leave me a ?lone|leave me be|lose my number|remove me|take me off|wrong number)\b/i;
const NOT_NOW_US = /\b(text|message|call|reach out to|let) (me|us) (know )?(as soon as|when(ever)?|once) you('| a)?re ready\b|\bwhen(ever)? you('| a)?re ready,? (just )?(text|message|reach out|let)/i;
export function saidNotNow(thread: { direction: string; body: string; at: number; type: string }[], now: number): string | null {
  const recent = thread.filter((m) => Number.isFinite(m.at) && now - m.at <= 3 * 86400_000 && !/CALL|ACTIVITY/i.test(m.type));
  const her = recent.find((m) => m.direction === "inbound" && NOT_NOW_HER.test(m.body));
  if (her) return `she said not now: "${her.body.trim().slice(0, 80)}"`;
  const us = recent.find((m) => m.direction === "outbound" && NOT_NOW_US.test(m.body));
  if (us) return `we told her to text when ready: "${us.body.trim().slice(0, 80)}"`;
  return null;
}

/** Both, one or NO reschedule stage (Task 121/118: both are being folded into the no-show stages; none = nothing to send). */
export function pickRescheduleStages<T extends { name: string }>(all: T[]): T[] {
  const stages = all.filter((s) => stageKind(s.name));
  const kinds = stages.map((s) => stageKind(s.name));
  if (new Set(kinds).size !== kinds.length) throw new Error(`two reschedule stages of the same kind: ${stages.map((s) => s.name).join(", ")}`);
  return stages;
}

export type RunResult = { dry: boolean; enabled: boolean; since: string | null; sent: number; decisions: (Decision & { action: string })[]; note?: string };

/** The cron. dry = read everything live, decide, send and save nothing. */
export async function runRebookText(svc: Svc, opts: { now?: number; dry?: boolean } = {}): Promise<RunResult> {
  const now = opts.now ?? Date.now();
  const dry = !!opts.dry;
  const settings = await getSettings(svc);
  if (!settings.enabled && !dry) return { dry, enabled: false, since: settings.since ?? null, sent: 0, decisions: [], note: "switched off" };
  if (settings.enabled && !settings.since && !dry) {
    // First ON run: start line only. Deals already in the stage are never texted.
    await writeKey(svc, SETTINGS_KEY, { ...settings, since: new Date(now).toISOString() });
    return { dry, enabled: true, since: new Date(now).toISOString(), sent: 0, decisions: [], note: "start time saved; nothing sent this run" };
  }
  if (!dry) {
    const lock = await readKey<{ at?: string }>(svc, LOCK_KEY);
    if (lock?.at && now - Date.parse(lock.at) < 10 * 60_000) return { dry, enabled: true, since: settings.since ?? null, sent: 0, decisions: [], note: "another run is busy" };
    await writeKey(svc, LOCK_KEY, { at: new Date(now).toISOString() });
  }
  try {
    const { token, error } = await getAppLocationToken(LOC);
    if (!token) throw new Error(error || "no GHL token");
    const sinceMs = settings.since ? Date.parse(settings.since) : now; // dry run while OFF: as if switched on now
    const state: State = (await readKey<State>(svc, STATE_KEY)) ?? { people: {}, checkedAt: "" };

    const { pipelines } = await ghl<{ pipelines: { id: string; name: string; stages: { id: string; name: string }[] }[] }>(token, `/opportunities/pipelines?locationId=${LOC}`);
    const sales = pipelines.find((p) => p.id === SALES_PIPELINE);
    if (!sales) throw new Error("SALES PIPELINE not found");
    const stages = pickRescheduleStages(sales.stages);

    const opps: (Opp & { kind: Kind })[] = [];
    for (const s of stages) {
      const r = await ghl<{ opportunities?: Opp[] }>(token, `/opportunities/search?location_id=${LOC}&pipeline_id=${sales.id}&pipeline_stage_id=${s.id}&status=open&limit=100`);
      for (const o of r.opportunities ?? []) opps.push({ ...o, kind: stageKind(s.name)! });
    }

    // Keep following (Max 12/17/2026): someone who got the first text but no
    // check-in yet stays ours after her deal left the stage (moved by hand),
    // as long as the deal is still open and the first text is < 72 h old.
    // Every stop below still applies; her stage-entry time is kept so this
    // never starts a new round.
    const following = new Set<string>();
    const inStage = new Set(opps.map((o) => o.id));
    for (const p of Object.values(state.people)) {
      if (inStage.has(p.oppId) || p.done || !p.first || p.checkin) continue;
      if (now - Date.parse(p.first.at) > FOLLOW_MAX_MS) continue;
      try {
        const { opportunity: o } = await ghl<{ opportunity: Opp & { status?: string } }>(token, `/opportunities/${p.oppId}`);
        if (o && (o.status ?? "open") === "open") { opps.push({ ...o, id: p.oppId, contactId: o.contactId ?? p.contactId, kind: p.kind }); following.add(p.oppId); }
      } catch { /* deal gone or unreadable → nothing to send */ }
    }

    const cal: Calendars = { freeCache: new Map() };
    const decisions: RunResult["decisions"] = [];
    let sent = 0;
    for (const o of opps) {
      const contactId = o.contactId ?? o.contact?.id;
      if (!contactId) continue;
      let p = state.people[o.id];
      const enteredAt = following.has(o.id) && p ? p.enteredAt : o.lastStageChangeAt ?? o.updatedAt ?? o.createdAt ?? new Date(now).toISOString();
      // Back in the stage after it left (a new missed call) → a new round.
      if (!p || (p.enteredAt !== enteredAt && Date.parse(enteredAt) > Date.parse(p.enteredAt) && (p.done || p.checkin))) {
        p = { oppId: o.id, contactId, kind: o.kind, name: o.contact?.name || o.name || "", enteredAt, lastSentAt: p?.lastSentAt };
      }
      p.kind = o.kind;
      const base = { oppId: o.id, contactId, name: p.name, kind: o.kind };
      const skip = (action: string, reason: string, done = false) => {
        decisions.push({ ...base, step: null, send: false, reason, action });
        if (done) p.done = reason; else p.waiting = reason;
        state.people[o.id] = p;
      };
      if (p.done) { decisions.push({ ...base, step: null, send: false, reason: p.done, action: "done" }); continue; }
      if (!p.first && Date.parse(enteredAt) < sinceMs) { skip("skip", "was in the stage before the switch-on", true); continue; }

      let step: Step;
      if (!p.first) step = "first";
      else if (!p.checkin) {
        if (now - Date.parse(p.first.at) < CHECKIN_AFTER_MS) { decisions.push({ ...base, step: null, send: false, reason: "check-in not due yet", action: "wait" }); continue; }
        step = "checkin";
      } else { skip("done", "first text + check-in sent", true); continue; }

      // Did she answer since our text? → the AI has her; nothing more from here.
      const thread = await recentThread(token, LOC, contactId);
      if (thread === null) { skip("wait", "could not read her messages"); continue; }
      if (p.first && thread.some((m) => m.direction === "inbound" && m.at > Date.parse(p!.first!.at))) { skip("done", "she replied", true); continue; }
      const notNow = saidNotNow(thread, now);
      if (notNow) { skip("skip", notNow, true); continue; }

      // Fresh clock per person + a few minutes: a long run must never cut the 3 h notice short.
      const d = await decide(token, cal, { contactId, kind: o.kind, step, now: (opts.now ?? Date.now()) + SEND_SLACK_MS, exclude: [...(p.first?.slots ?? [])] });
      if (!d.send) {
        const final = /DND|ppa ai on|disqualified|client|already has a call/.test(d.reason ?? "");
        skip(final ? "skip" : "wait", d.reason ?? "?", final);
        continue;
      }
      const tz = d.tz!;
      if (!inTextingHours(now, tz)) { decisions.push({ ...d, ...base, step, send: false, reason: "outside texting hours (Mon–Sat 9 AM–7 PM her time)", action: "wait" }); continue; }
      const today = wall(now, tz).date;
      if (p.lastSentAt && wall(p.lastSentAt, tz).date === today) { skip("wait", "we already texted her today"); continue; }
      if (step === "checkin" && thread.some((m) => m.direction === "outbound" && !/EMAIL/i.test(m.type) && Number.isFinite(m.at) && wall(m.at, tz).date === today)) { skip("wait", "someone already texted her today"); continue; }
      if (sent >= MAX_SENDS_PER_RUN) { decisions.push({ ...d, ...base, step, send: false, reason: "run limit, next run", action: "wait" }); continue; }

      if (dry) { decisions.push({ ...d, ...base, step, action: "would send" }); continue; }
      // Save BEFORE sending: a crash after the send must never send it twice.
      const rec = { at: new Date(now).toISOString(), text: d.text!, slots: d.pick!.slots, messageId: null as string | null };
      p[step] = rec; p.lastSentAt = rec.at; delete p.waiting;
      state.people[o.id] = p;
      await writeKey(svc, STATE_KEY, { ...state, checkedAt: new Date(now).toISOString() });
      try { rec.messageId = await sendSms(token, contactId, d.text!); }
      catch (e) { decisions.push({ ...d, ...base, step, send: false, reason: `send failed: ${e instanceof Error ? e.message : e}`, action: "error" }); p.done = "send failed (check by hand)"; continue; }
      sent++;
      const labelErr = step === "first" ? await addLabel(token, contactId, LABEL[o.kind]) : null;
      decisions.push({ ...d, ...base, step, action: labelErr ? `sent, label failed: ${labelErr}` : "sent" });
    }
    // Deals that left the stage: keep their record (so a re-entry knows the history), nothing to send.
    if (!dry) await writeKey(svc, STATE_KEY, { ...state, checkedAt: new Date(now).toISOString() });
    return { dry, enabled: settings.enabled, since: settings.since ?? null, sent, decisions };
  } finally {
    if (!dry) await writeKey(svc, LOCK_KEY, { at: null });
  }
}

/** Preview for any contacts (dry; for checks and the PR). */
export async function previewRebook(people: { contactId: string; kind: Kind }[], step: Step, now = Date.now(), allowTest = false): Promise<Decision[]> {
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error || "no GHL token");
  const cal: Calendars = { freeCache: new Map() };
  const out: Decision[] = [];
  for (const p of people) {
    try { out.push(await decide(token, cal, { ...p, step, now, allowTest })); }
    catch (e) { out.push({ contactId: p.contactId, name: "?", kind: p.kind, step, send: false, reason: e instanceof Error ? e.message : "failed" }); }
  }
  return out;
}

/** One real text to an allowed TEST contact (settings.testContacts). Works while switched OFF. */
export async function sendTest(svc: Svc, contactId: string, kind: Kind, step: Step, now = Date.now()): Promise<Decision & { sent: boolean; messageId?: string | null; labelError?: string | null }> {
  const settings = await getSettings(svc);
  if (!settings.testContacts?.includes(contactId)) throw new Error("not an allowed test contact (app_settings rebook_text_sender.testContacts)");
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error || "no GHL token");
  const d = await decide(token, { freeCache: new Map() }, { contactId, kind, step, now: now + SEND_SLACK_MS, allowTest: true });
  if (!d.send) return { ...d, sent: false };
  const messageId = await sendSms(token, contactId, d.text!);
  const labelError = step === "first" ? await addLabel(token, contactId, LABEL[kind]) : null;
  return { ...d, sent: true, messageId, labelError };
}
