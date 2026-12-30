/* Bookings box on a client's profile: ONE line per paying client, the true
   number (owner 12/30/2026, INBOX 390 → 392 → 393: "just show the accurate
   number… remove the duplicate lines").

   Why: the bookings sheet gets a new row every time a booking is made or
   changed — the same woman written twice on one day, a moved booking written
   again, a one-time catch-up load. One studio checked 12/30: 130 rows, 82
   lines after the old merge, for 46 women — and her GHL board holds exactly 46
   paying clients (34 Deposit Collected + 8 Session Done + 4 5-star).

   The owner counts clients by the board, so the box does too: one line per
   woman in Deposit Collected / Session Done / 5 Stars Google Review (read live,
   lib/board-women.ts). The right side shows her kept bookings on the
   calendar, or her stage when none is kept (a cancelled or moved calendar
   entry does NOT remove a woman who paid — that was the 36 mistake).
   Board unreadable → one line per woman from our sheet list, marked so.
   The number at the top = women. Pure, browser-safe. */

export type BoardWoman = {
  contactId: string; name: string; stage: string;
  /** Card's last stage change (ISO). */
  date: string;
  /** Kept (not cancelled / invalid) calendar appointments since 06/01/2026. */
  kept: number;
  /** Start of her latest kept appointment (ISO), if any. */
  lastVisit: string | null;
};

export type BookingWomanRow = Record<string, unknown> & { name: string; date: string; right: string };

const DAY = 86400000;
const SAME_BOOKING_DAYS = 3; // a reschedule / double write

const plural = (n: number) => `${n} ${n === 1 ? "booking" : "bookings"}`;

/** The board's paying women, one line each. Date = her latest kept visit so
 *  far; a visit still to come (or none) → the day her card last moved stage,
 *  so the 7/14/30-day buttons never hide a woman behind a far-future date. */
export function boardBookingRows(board: BoardWoman[], inRange: (date: string) => boolean, now = Date.now()): BookingWomanRow[] {
  return board
    .map((w) => {
      const past = w.lastVisit && Date.parse(w.lastVisit) <= now ? w.lastVisit : null;
      return { ...w, date: past || w.date, right: w.kept > 0 ? plural(w.kept) : w.stage };
    })
    .filter((r) => inRange(r.date));
}

const phone10 = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);

function personKey(r: Record<string, unknown>): string {
  const p = phone10(r.phone);
  if (p.length >= 7) return "p:" + p;
  const e = String(r.email ?? "").trim().toLowerCase();
  if (e) return "e:" + e;
  return "n:" + String(r.name ?? "").trim().toLowerCase();
}

/** Fallback when the board can't be read: our sheet rows, one line per woman. */
export function groupBookingWomen(rows: Record<string, unknown>[], parseMs: (s: string) => number): BookingWomanRow[] {
  const groups = new Map<string, Record<string, unknown>[]>();
  const out: BookingWomanRow[] = [];
  for (const r of rows) {
    const k = personKey(r);
    if (k === "n:") { out.push({ ...r, name: "—", date: String(r.date ?? ""), right: plural(1) }); continue; }
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const g of groups.values()) {
    const dated = g.map((r) => ({ r, ms: parseMs(String(r.date ?? "")) })).sort((a, b) => (a.ms || 0) - (b.ms || 0));
    const latest = dated[dated.length - 1].r;
    // Separate booking days: rows within 3 days of the previous one are the same booking.
    let days = 0, prev = NaN;
    for (const d of dated) { if (isNaN(prev) || isNaN(d.ms) || d.ms - prev > SAME_BOOKING_DAYS * DAY) days++; prev = d.ms; }
    out.push({ ...latest, name: String(latest.name ?? "").trim() || "—", date: String(latest.date ?? ""), right: plural(days) });
  }
  return out;
}
