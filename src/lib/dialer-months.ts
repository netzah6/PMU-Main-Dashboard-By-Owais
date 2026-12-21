import { BASE, LOC, getJson } from "@/lib/power-dialer";

/* Sales → Power Dialer → Activity → "Calls per month" (owner yes 12/21/2026:
   "yes, you can add the two small boxes"). One row per person per month:
     dials     — calls this person made (outbound normal + dialer calls)
     talks     — calls of 60 seconds or more, either way (the dialer's pick-up rule)
     incoming  — calls that came in to this person
   Voicemail drops (TYPE_CAMPAIGN_VOICEMAIL) are NOT dials. Months are Pacific.
   Source: the agency account's GHL call log, read live in pieces (the browser
   asks for the next piece until the log reaches the first month). Nothing is saved. */

export const MONTHS_BACK = 8; // this month + 7 before it
const PAGES_PER_PIECE = 10;
const PIECE_BUDGET_MS = 40_000; // stop well before the 120 s server limit (GHL is slower from the server than locally)
const CALL_TYPES = new Set(["TYPE_CALL", "TYPE_CAMPAIGN_CALL"]);
const TALK_SECONDS = 60;

export type MonthCounts = { dials: number; talks: number; incoming: number };
/** userId → "YYYY-MM" → counts */
export type MonthTable = Record<string, Record<string, MonthCounts>>;
type Msg = { userId?: string; direction?: string; messageType?: string; dateAdded?: string; meta?: { call?: { duration?: number } } };

export function ptMonth(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit" }).format(new Date(iso)).slice(0, 7);
}
/** First Pacific month shown ("YYYY-MM"). */
export function firstMonth(now = new Date()): string {
  const [y, m] = ptMonth(now.toISOString()).split("-").map(Number);
  const k = y * 12 + (m - 1) - (MONTHS_BACK - 1);
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
}

/** Adds one message to the table. Pure, so the test can check the rules. */
export function addCall(t: MonthTable, m: Msg, from: string): void {
  if (!m.userId || !m.dateAdded || !CALL_TYPES.has(m.messageType ?? "")) return;
  const ym = ptMonth(m.dateAdded);
  if (ym < from) return;
  const row = ((t[m.userId] ??= {})[ym] ??= { dials: 0, talks: 0, incoming: 0 });
  if (m.direction === "outbound") row.dials++;
  else if (m.direction === "inbound") row.incoming++;
  if ((m.meta?.call?.duration ?? 0) >= TALK_SECONDS) row.talks++;
}

/** One piece of the call log (newest first), counted. done = reached the first month. */
export async function monthPiece(H: Record<string, string>, cursor: string | null, from: string): Promise<{ table: MonthTable; nextCursor: string | null; reached: string | null; done: boolean; pages: number; ms: number }> {
  const table: MonthTable = {};
  let reached: string | null = null;
  const t0 = Date.now();
  let pages = 0;
  for (let page = 0; page < PAGES_PER_PIECE && (page === 0 || Date.now() - t0 < PIECE_BUDGET_MS); page++) {
    pages++;
    const r: { messages?: Msg[]; nextCursor?: string } =
      await getJson(`${BASE}/conversations/messages/export?locationId=${LOC}&channel=Call&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, H);
    const ms = r.messages ?? [];
    for (const m of ms) addCall(table, m, from);
    const oldest = ms.length ? ms[ms.length - 1].dateAdded : undefined;
    if (oldest) reached = ptMonth(oldest);
    if (!ms.length || !r.nextCursor || (reached && reached < from)) return { table, nextCursor: null, reached, done: true, pages, ms: Date.now() - t0 };
    cursor = r.nextCursor;
  }
  return { table, nextCursor: cursor, reached, done: false, pages, ms: Date.now() - t0 };
}
