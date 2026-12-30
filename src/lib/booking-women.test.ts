/* Bookings box: one line per woman (owner 12/30/2026, INBOX 390).
   Made-up people only. Run: npx tsx --test src/lib/booking-women.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { groupBookingWomen, type CalendarWoman } from "./booking-women";

const pm = (s: string) => { const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : NaN; };
const b = (name: string, phone: string, date: string) => ({ name, phone, date, email: "" });

describe("groupBookingWomen", () => {
  const rows = [
    b("Client 1", "15550000001", "17/8/2026"), b("Client 1", "15550000001", "17/8/2026"), b("Client 1", "15550000001", "10/9/2026"),
    b("Client 2", "15550000002", "15/8/2026"),
    b("Client 3", "15550000003", "2/8/2026"),
  ];
  it("one line per woman; without the calendar counts separate booking days", () => {
    const g = groupBookingWomen(rows, pm, null);
    assert.equal(g.rows.length, 3);
    assert.equal(g.rows.find((r) => r.name === "Client 1")!.bookings, 2);
  });
  it("with the calendar: cancelled-only women left out, number = kept bookings, unknown women stay", () => {
    const cal: CalendarWoman[] = [
      { phone: "5550000001", email: "", kept: 6, cancelled: 0, last: null },
      { phone: "5550000002", email: "", kept: 0, cancelled: 1, last: null },
    ];
    const g = groupBookingWomen(rows, pm, cal);
    assert.deepEqual(g.rows.map((r) => r.name).sort(), ["Client 1", "Client 3"]);
    assert.equal(g.rows.find((r) => r.name === "Client 1")!.bookings, 6);
    assert.equal(g.cancelledOnly, 1);
    assert.equal(g.notOnCalendar, 1);
  });
});
