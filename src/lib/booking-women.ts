/* Bookings box on a client's profile: ONE line per woman (owner 12/30/2026,
   INBOX 390: "Only show one per client, no duplicates").

   Why: the bookings sheet gets a new row every time a booking is made or
   changed — the same woman written twice on one day, a moved booking written
   again, a one-time catch-up load, and bookings later cancelled. One studio
   checked 12/30: 130 rows for 46 women; her real calendar held 36 women with
   a kept booking.

   So the box lists each woman once, with how many bookings she really has.
   When her studio's live calendar could be read, a woman whose every
   appointment was cancelled is left out and "N bookings" counts her KEPT
   appointments. A woman not found on the calendar stays (nothing proves she
   cancelled) and counts her separate booking days from our list.
   The number at the top = women. Pure, browser-safe. */

export type CalendarWoman = { phone: string; email: string; kept: number; cancelled: number; last: string | null };

export type BookingWomanRow = Record<string, unknown> & {
  name: string; date: string; bookings: number; onCalendar: boolean;
};

export type BookingWomen = { rows: BookingWomanRow[]; sheetWomen: number; cancelledOnly: number; notOnCalendar: number };

const DAY = 86400000;
const SAME_BOOKING_DAYS = 3; // a reschedule / double write, as before

const phone10 = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);

function personKey(r: Record<string, unknown>): string {
  const p = phone10(r.phone);
  if (p.length >= 7) return "p:" + p;
  const e = String(r.email ?? "").trim().toLowerCase();
  if (e) return "e:" + e;
  return "n:" + String(r.name ?? "").trim().toLowerCase();
}

/** Group sheet rows (already filtered to one studio + date range) per woman. */
export function groupBookingWomen(
  rows: Record<string, unknown>[],
  parseMs: (s: string) => number,
  calendar: CalendarWoman[] | null,
): BookingWomen {
  const byPhone = new Map<string, CalendarWoman>(), byEmail = new Map<string, CalendarWoman>();
  for (const w of calendar ?? []) {
    if (w.phone.length >= 7) byPhone.set(w.phone, w);
    if (w.email) byEmail.set(w.email, w);
  }

  const groups = new Map<string, Record<string, unknown>[]>();
  const loose: Record<string, unknown>[] = [];
  for (const r of rows) {
    const k = personKey(r);
    if (k === "n:") { loose.push(r); continue; }
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }

  const out: BookingWomanRow[] = [];
  let cancelledOnly = 0, notOnCalendar = 0;
  for (const g of groups.values()) {
    const dated = g.map((r) => ({ r, ms: parseMs(String(r.date ?? "")) })).sort((a, b) => (a.ms || 0) - (b.ms || 0));
    const latest = dated[dated.length - 1].r;
    // Separate booking days in our list: rows within 3 days of the previous one are the same booking.
    let days = 0, prev = NaN;
    for (const d of dated) { if (isNaN(prev) || isNaN(d.ms) || d.ms - prev > SAME_BOOKING_DAYS * DAY) days++; prev = d.ms; }

    const cal = calendar
      ? byPhone.get(phone10(latest.phone)) ?? byEmail.get(String(latest.email ?? "").trim().toLowerCase()) ?? null
      : null;
    if (cal && cal.kept === 0) { cancelledOnly++; continue; }
    if (calendar && !cal) notOnCalendar++;
    out.push({
      ...latest,
      name: String(latest.name ?? "").trim() || "—",
      date: String(latest.date ?? ""),
      bookings: cal ? cal.kept : days,
      onCalendar: !!cal,
    });
  }
  for (const r of loose) out.push({ ...r, name: "—", date: String(r.date ?? ""), bookings: 1, onCalendar: false });
  return { rows: out, sheetWomen: groups.size + loose.length, cancelledOnly, notOnCalendar };
}
