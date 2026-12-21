import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { ptLocalMs } from "@/lib/ghl-local-time";
import { buildOutreachRows, buildPoolRows, type OutreachRow, type PoolRow } from "@/lib/outreach-box";
import { refreshQsBlasts, QS_CAL, type QsBlastsState } from "@/lib/qs-blasts";

/* Sales tab discovery numbers from the DISCOVERY CALENDARS (owner 12/17/2026:
   "I want the Sales tab right … a better source than the Google Sheet").

   Only the 2 real discovery calendars count — never the strategy / coach
   calendars. One row = one booking, by its CALL date (not the sheet's
   sign-up date), so a person who missed and rebooked shows both bookings.

   Outcome of a booking whose call time has passed:
     cancelled   — GHL status cancelled / invalid
     missed      — marked no-show on the calendar
     held        — marked showed, OR still "confirmed" but the call log shows a
                   real talk (picked-up call of 60 s+ from 2 h before to 3 h
                   after the start — same rule as the live "hasn't called" alert)
     notMarked   — still "confirmed" and no real talk found. Never guessed:
                   shown red so Jennifer marks it.
   Extra: missed → got a new discovery booking later (not cancelled); showed on
   that new booking; held → a demo booked after it.

   A job every 30 min reads GHL and saves the result in app_settings
   (sales_disc_calendar); the Sales tab only reads that row. */

type Svc = SupabaseClient;
const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
export const DISC_CALENDARS = ["sM5ENt37b5MGwKDOSOrl", "FCh30J8vxsFdVKQsBEMH"]; // Nicolas (CEO) | Discovery Call, PPS Discovery Call
export const DEMO_CALENDARS = ["8N5925C8NxX7E0Cbw1oF", "RP7VFqOadCAfpKAfwM9F"]; // Demo Call, Reschedule - Demo
export const STATE_KEY = "sales_disc_calendar";
export const WINDOWS = [14, 30, 60, 90] as const;
export type Win = (typeof WINDOWS)[number];
const DAY = 86400_000;
const TALK_SECONDS = 60;
const TALK_FROM_MIN = 120; // before the start
const TALK_TO_MIN = 180; // after the start

export type Booking = { id: string; calendarId: string; contactId: string; startTime: string; appointmentStatus?: string; assignedUserId?: string; title?: string; deleted?: boolean };
export type CallMsg = { messageType?: string; direction?: string; status?: string; dateAdded: string; meta?: { call?: { status?: string; duration?: number } } };
export type Outcome = "cancelled" | "missed" | "held" | "notMarked" | "upcoming";

export type DiscStats = {
  booked: number; people: number; held: number; heldMarked: number; heldTalk: number;
  missed: number; missedPeople: number; notMarked: number; cancelled: number;
  rebooked: number; showedOnNew: number; heldToDemo: number;
  showUp: number | null; // held ÷ (booked − cancelled)
};

export const msOf = (s: string) => ptLocalMs(s);

/** A real talk around the start: a picked-up call of 60 s or more. */
export function realTalk(calls: CallMsg[], startMs: number): boolean {
  return calls.some((m) => {
    if (m.messageType !== "TYPE_CALL" && m.messageType !== "TYPE_CAMPAIGN_CALL") return false;
    const t = Date.parse(m.dateAdded);
    if (!(t >= startMs - TALK_FROM_MIN * 60_000 && t <= startMs + TALK_TO_MIN * 60_000)) return false;
    return (m.meta?.call?.duration ?? 0) >= TALK_SECONDS;
  });
}

export function outcomeOf(b: Booking, talked: boolean, now: number): Outcome {
  const st = (b.appointmentStatus ?? "").toLowerCase();
  if (st === "cancelled" || st === "invalid") return "cancelled";
  if (msOf(b.startTime) > now) return "upcoming";
  if (st === "noshow") return "missed";
  if (st === "showed") return "held";
  return talked ? "held" : "notMarked";
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** The numbers for one window. `all` = every discovery booking we know (also
 *  later / future ones, for "got a new call"); `demos` = demo bookings. */
export function computeStats(inWin: Booking[], all: Booking[], demos: Booking[], talk: (b: Booking) => boolean, now: number): DiscStats {
  const past = inWin.filter((b) => !b.deleted && msOf(b.startTime) <= now);
  const out = past.map((b) => ({ b, o: outcomeOf(b, talk(b), now) }));
  const n = (o: Outcome) => out.filter((x) => x.o === o).length;
  const missed = out.filter((x) => x.o === "missed").map((x) => x.b);
  let rebooked = 0, showedOnNew = 0;
  for (const m of missed) {
    const later = all.filter((a) => a.contactId === m.contactId && a.id !== m.id && !a.deleted && msOf(a.startTime) > msOf(m.startTime)
      && !["cancelled", "invalid"].includes((a.appointmentStatus ?? "").toLowerCase()));
    if (!later.length) continue;
    rebooked++;
    if (later.some((a) => outcomeOf(a, talk(a), now) === "held")) showedOnNew++;
  }
  const held = out.filter((x) => x.o === "held");
  const heldToDemo = held.filter((x) => demos.some((d) => d.contactId === x.b.contactId && !d.deleted && msOf(d.startTime) > msOf(x.b.startTime)
    && (d.appointmentStatus ?? "").toLowerCase() !== "invalid")).length;
  const cancelled = n("cancelled");
  return {
    booked: past.length, people: new Set(past.map((b) => b.contactId)).size,
    held: held.length, heldMarked: held.filter((x) => (x.b.appointmentStatus ?? "").toLowerCase() === "showed").length,
    heldTalk: held.filter((x) => (x.b.appointmentStatus ?? "").toLowerCase() !== "showed").length,
    missed: missed.length, missedPeople: new Set(missed.map((b) => b.contactId)).size,
    notMarked: n("notMarked"), cancelled, rebooked, showedOnNew, heldToDemo,
    showUp: pct(held.length, past.length - cancelled),
  };
}

/* Test bookings (owner tests, "Test Ignore" fakes) must not count on the Sales
   tab or in the morning Slack list (Max 12/17/2026). Whole words only, so a
   real "Tessa" or "Testa" is never skipped. */
const TEST_NAME = /\b(test|testing|ignore)\b/i;
export const isTestName = (name: string | undefined | null) => TEST_NAME.test(name ?? "");

export type UnmarkedCall = { name: string; at: string; talked: boolean; who: string; kind?: "discovery" | "demo" };
export type NoAnswer = { contactId: string; name: string; at: string; text: string };

/* "Replied, no answer yet" (owner via Max 12/17/2026): a no-show artist (AI
   label or outreach label) whose LAST message in the inbox is theirs, 30+ min
   old and at most 14 days old, with no discovery call booked after now. Stops,
   a plain "no" and wrong numbers are left out so the list stays short. Read
   only — it messages nobody. */
export const NO_ANSWER_TAGS = ["noshow disc ai", "noshow outreach start"];
const CLIENT_TAG = /^(closed|closed by|fanbasis buyer|client|paid|signed)$/i;
const STOP_WORDS = /\b(stop|unsubscribe|remove me|take me off|don'?t (text|contact|call)|leave me alone|wrong (number|person)|not interested|no thanks?|no thank you|not me)\b|^\s*(no|nope|stop)[.!]*\s*$/i;
export type InboxConv = { contactId?: string; fullName?: string; contactName?: string; lastMessageDate?: number | string; lastMessageBody?: string; lastMessageDirection?: string; lastMessageType?: string; tags?: string[] };
export function pickNoAnswer(convs: InboxConv[], futureBooked: Set<string>, now: number): NoAnswer[] {
  const out = new Map<string, NoAnswer>();
  for (const c of convs) {
    if (!c.contactId || c.lastMessageDirection !== "inbound") continue;
    const t = Number(c.lastMessageDate);
    if (!(now - t >= 30 * 60_000 && now - t <= 14 * 86400_000)) continue;
    const tags = (c.tags ?? []).map((x) => x.toLowerCase());
    if (!tags.some((x) => NO_ANSWER_TAGS.includes(x))) continue;
    if (tags.some((x) => CLIENT_TAG.test(x))) continue;
    if (futureBooked.has(c.contactId)) continue;
    const text = (c.lastMessageBody ?? "").split(/\n\s*(Sent from|On .{5,80} wrote:)/)[0].replace(/\s+/g, " ").trim();
    if (STOP_WORDS.test(text)) continue;
    const prev = out.get(c.contactId);
    if (!prev || Date.parse(prev.at) < t) out.set(c.contactId, { contactId: c.contactId, name: (c.fullName || c.contactName || "(no name)").trim(), at: new Date(t).toISOString(), text: text.slice(0, 140) });
  }
  return [...out.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
export type DiscCalendarState = {
  checkedAt: string;
  seats: string[]; // assigned users with bookings in 90 d (first names), "ALL" not included
  stats: Record<string, Record<Win, DiscStats>>; // "ALL" + each seat
  unmarked: UnmarkedCall[]; // every past booking still "confirmed" (≤ 14 d), newest first
  noAnswer?: NoAnswer[]; // no-show artists whose last message is theirs, unanswered
  outreach?: OutreachRow[]; // one row per outreach group we started (see outreach-box.ts)
  pools?: PoolRow[]; // artists still to reach, per group not started yet (Task 132)
  qsBlasts?: QsBlastsState; // past Quick Start text blasts (one refreshed per run) + closed from Quick Start Calls
  testCache?: Record<string, boolean>; // contactId → name looks like a test contact (names rarely change)
  talkCache: Record<string, boolean>; // bookingId → real talk (frozen once the call is 2+ days old)
  error?: string | null;
};

async function ghl<T>(tok: string, path: string, version = "2021-07-28"): Promise<T> {
  let last = "";
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}`, Version: version }, cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      last = `${r.status}`;
      if (r.status === 401 || r.status === 403 || r.status === 404) break;
    } catch (e) { last = e instanceof Error ? e.message : "fetch failed"; }
    await new Promise((res) => setTimeout(res, (last === "429" ? 3000 : 600) * (i + 1)));
  }
  throw new Error(`GHL ${path.split("?")[0]} failed (${last})`);
}

async function calendarBookings(tok: string, cal: string, from: number, to: number): Promise<Booking[]> {
  const out = new Map<string, Booking>();
  for (let t = from; t < to; t += 14 * DAY) {
    const r = await ghl<{ events?: Booking[] }>(tok, `/calendars/events?locationId=${LOC}&calendarId=${cal}&startTime=${t}&endTime=${Math.min(t + 14 * DAY, to)}`, "2021-04-15");
    for (const e of r.events ?? []) if (e.contactId) out.set(e.id, e);
  }
  return [...out.values()];
}

/** Calls of one contact from `sinceMs` on (pages back until older). */
async function callsSince(tok: string, contactId: string, sinceMs: number): Promise<CallMsg[]> {
  const out: CallMsg[] = [];
  const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${LOC}&contactId=${contactId}`);
  for (const cv of conv.conversations ?? []) {
    let last: string | null = null;
    for (let page = 0; page < 6; page++) {
      const r: { messages?: { messages?: (CallMsg & { id: string })[]; nextPage?: boolean; lastMessageId?: string } } =
        await ghl(tok, `/conversations/${cv.id}/messages?limit=100${last ? `&lastMessageId=${last}` : ""}`);
      const mm = r.messages?.messages ?? [];
      out.push(...mm.filter((m) => m.messageType === "TYPE_CALL" || m.messageType === "TYPE_CAMPAIGN_CALL"));
      const oldest = mm.length ? Math.min(...mm.map((m) => Date.parse(m.dateAdded))) : 0;
      if (!r.messages?.nextPage || !mm.length || oldest < sinceMs) break;
      last = r.messages?.lastMessageId ?? mm[mm.length - 1].id;
    }
  }
  return out;
}

const firstName = (s: string | undefined) => (s ?? "").trim().split(/\s+/)[0] || "Unassigned";

export async function runDiscCalendarStats(svc: Svc, opts: { now?: number; dry?: boolean } = {}): Promise<DiscCalendarState> {
  const now = opts.now ?? Date.now();
  const jobStart = Date.now();
  const { data: prevRow } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  const prev = (prevRow?.value ?? null) as DiscCalendarState | null;
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error || "no GHL token");

  const from = now - 100 * DAY, to = now + 45 * DAY;
  const all: Booking[] = [];
  for (const c of DISC_CALENDARS) all.push(...await calendarBookings(token, c, from, to));
  const demos: Booking[] = [];
  for (const c of DEMO_CALENDARS) demos.push(...await calendarBookings(token, c, from, to));

  // Skip test contacts: the booking title often has only the first name, so
  // read each contact's full name once and keep the answer.
  const testCache: Record<string, boolean> = {};
  for (const cid of new Set([...all, ...demos].map((b) => b.contactId))) {
    if (prev?.testCache && cid in prev.testCache) { testCache[cid] = prev.testCache[cid]; continue; }
    try {
      const c = await ghl<{ contact?: { firstName?: string; lastName?: string; contactName?: string } }>(token, `/contacts/${cid}`);
      testCache[cid] = isTestName([c.contact?.firstName, c.contact?.lastName, c.contact?.contactName].filter(Boolean).join(" "));
    } catch { /* unread now → counted as real, tried again next run */ }
  }
  const real = (b: Booking) => !testCache[b.contactId] && !isTestName(b.title);
  for (const list of [all, demos]) { const keep = list.filter(real); list.length = 0; list.push(...keep); }

  const users = new Map<string, string>();
  try {
    const u = await ghl<{ users?: { id: string; name?: string; firstName?: string }[] }>(token, `/users/?locationId=${LOC}`);
    for (const x of u.users ?? []) users.set(x.id, firstName(x.firstName || x.name));
  } catch { /* names are a nice-to-have */ }
  const seatOf = (b: Booking) => (b.assignedUserId ? users.get(b.assignedUserId) ?? "Other" : "Unassigned");

  // Real talk only matters for past bookings still "confirmed". Results of
  // calls 2+ days old are kept (the call log does not change any more).
  const talkCache: Record<string, boolean> = {};
  const needTalk = all.filter((b) => !b.deleted && (b.appointmentStatus ?? "").toLowerCase() === "confirmed" && msOf(b.startTime) <= now && msOf(b.startTime) >= now - 92 * DAY);
  const byContact = new Map<string, Booking[]>();
  for (const b of needTalk) {
    if (prev?.talkCache && b.id in prev.talkCache && msOf(b.startTime) < now - 2 * DAY) { talkCache[b.id] = prev.talkCache[b.id]; continue; }
    byContact.set(b.contactId, [...(byContact.get(b.contactId) ?? []), b]);
  }
  // One lead GHL can't read right now (busy limit) must not stop the count:
  // keep the last known answer for it (or "no talk" on the very first run)
  // and try again on the next run. Too many misses = the run fails.
  let misses = 0;
  for (const [cid, bs] of byContact) {
    const since = Math.min(...bs.map((b) => msOf(b.startTime))) - TALK_FROM_MIN * 60_000;
    try {
      const calls = await callsSince(token, cid, since);
      for (const b of bs) talkCache[b.id] = realTalk(calls, msOf(b.startTime));
    } catch {
      misses++;
      for (const b of bs) if (prev?.talkCache && b.id in prev.talkCache) talkCache[b.id] = prev.talkCache[b.id];
    }
  }
  if (misses > Math.max(5, byContact.size * 0.2)) throw new Error(`GHL busy: ${misses} of ${byContact.size} call logs unread`);
  const talk = (b: Booking) => talkCache[b.id] === true;

  const inWin = (b: Booking, w: Win) => { const t = msOf(b.startTime); return t <= now && now - t <= w * DAY; };
  const recent = all.filter((b) => inWin(b, 90) && !b.deleted);
  const seats = [...new Set(recent.map(seatOf))].sort();
  const stats: DiscCalendarState["stats"] = {};
  for (const seat of ["ALL", ...seats]) {
    const mine = seat === "ALL" ? all : all.filter((b) => seatOf(b) === seat);
    stats[seat] = Object.fromEntries(WINDOWS.map((w) => [w, computeStats(mine.filter((b) => inWin(b, w)), all, demos, talk, now)])) as Record<Win, DiscStats>;
  }

  // Calls still "confirmed" after their time (last 14 days) — for the morning list.
  const names = new Map<string, string>();
  const stillConfirmed = (b: Booking) => !b.deleted && (b.appointmentStatus ?? "").toLowerCase() === "confirmed" && msOf(b.startTime) <= now - 60 * 60_000 && msOf(b.startTime) >= now - 14 * DAY;
  const unmarkedB = all.filter(stillConfirmed).sort((a, b) => msOf(b.startTime) - msOf(a.startTime));
  // Demos too (owner via Max 12/17): each person gets the unmarked meetings assigned to them.
  const unmarkedD = demos.filter(stillConfirmed).sort((a, b) => msOf(b.startTime) - msOf(a.startTime));
  for (const b of [...unmarkedB, ...unmarkedD]) {
    if (names.has(b.contactId)) continue;
    let n = "";
    try {
      const c = await ghl<{ contact?: { firstName?: string; lastName?: string; contactName?: string } }>(token, `/contacts/${b.contactId}`);
      n = [c.contact?.firstName, c.contact?.lastName].filter(Boolean).join(" ").trim() || (c.contact?.contactName ?? "").trim();
    } catch { /* fall back to the booking title */ }
    names.set(b.contactId, n || (b.title ?? "").split(/[–-]/)[0].trim() || "(no name)");
  }
  const unmarked: UnmarkedCall[] = [
    ...unmarkedB.map((b) => ({ name: names.get(b.contactId) ?? "(no name)", at: new Date(msOf(b.startTime)).toISOString(), talked: talk(b), who: seatOf(b), kind: "discovery" as const })),
    ...unmarkedD.map((b) => ({ name: names.get(b.contactId) ?? "(no name)", at: new Date(msOf(b.startTime)).toISOString(), talked: false, who: seatOf(b), kind: "demo" as const })),
  ];

  // Inbox: conversations whose last message is inbound, newest first (≤ 3 pages).
  let noAnswer: NoAnswer[] | undefined;
  try {
    const convs: InboxConv[] = [];
    let startAfter: number | null = null;
    for (let page = 0; page < 3; page++) {
      const r: { conversations?: (InboxConv & { sort?: number[] })[] } = await ghl(token, `/conversations/search?locationId=${LOC}&lastMessageDirection=inbound&sortBy=last_message_date&sort=desc&limit=100${startAfter ? `&startAfterDate=${startAfter}` : ""}`);
      const cs = r.conversations ?? [];
      convs.push(...cs);
      const oldest = cs.length ? Number(cs[cs.length - 1].lastMessageDate) : 0;
      if (cs.length < 100 || now - oldest > 14 * DAY) break;
      startAfter = oldest;
    }
    const futureBooked = new Set(all.filter((b) => !b.deleted && msOf(b.startTime) > now && !["cancelled", "invalid"].includes((b.appointmentStatus ?? "").toLowerCase())).map((b) => b.contactId));
    noAnswer = pickNoAnswer(convs, futureBooked, now);
  } catch { noAnswer = prev?.noAnswer; } // keep the last list if the inbox read fails

  // Outreach box: one row per outreach group (keep the last rows if GHL is busy).
  let outreach: OutreachRow[] | undefined;
  try { outreach = await buildOutreachRows(token, LOC, BASE, ghl, new Set([...DISC_CALENDARS, ...DEMO_CALENDARS])); }
  catch { outreach = prev?.outreach; }
  let pools: PoolRow[] | undefined;
  try { pools = await buildPoolRows(token, LOC, BASE); }
  catch { pools = prev?.pools; }

  let qsBlasts: QsBlastsState | undefined = prev?.qsBlasts;
  try { qsBlasts = await refreshQsBlasts(svc, token, LOC, BASE, ghl, prev?.qsBlasts, () => calendarBookings(token, QS_CAL, Date.parse("2026-11-01T00:00:00Z"), now + 90 * DAY), now, jobStart + 230_000, (u) => users.get(u) ?? "Other"); } // stops by ~230 s so the job (300 s max) still saves
  catch { /* keep the last lines */ }

  const state: DiscCalendarState = { checkedAt: new Date(now).toISOString(), seats, stats, unmarked, noAnswer, outreach, pools, qsBlasts, testCache, talkCache, error: null };
  if (!opts.dry) await svc.from("app_settings").upsert({ key: STATE_KEY, value: state, updated_at: new Date().toISOString() });
  return state;
}

export async function loadDiscCalendarStats(svc: Svc): Promise<Omit<DiscCalendarState, "talkCache"> | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  const v = (data?.value ?? null) as DiscCalendarState | null;
  if (!v) return null;
  const { talkCache: _drop, testCache: _drop2, ...rest } = v; // never ship the caches to the page
  void _drop; void _drop2;
  return rest;
}
