/* Bookings box: one line per paying client (owner 12/30/2026, INBOX 390/393).
   Made-up people only. Run: npx tsx --test src/lib/booking-women.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { boardBookingRows, groupBookingWomen, type BoardWoman } from "./booking-women";

const pm = (s: string) => { const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : NaN; };
const b = (name: string, phone: string, date: string) => ({ name, phone, date, email: "" });

describe("boardBookingRows", () => {
  const board: BoardWoman[] = [
    { contactId: "c1", name: "Client 1", stage: "Session done", date: "2026-09-01T00:00:00Z", kept: 6, lastVisit: "2026-12-06T18:00:00Z" },
    // Paid, but her only calendar entry was cancelled: she still counts.
    { contactId: "c2", name: "Client 2", stage: "Deposit collected", date: "2026-08-20T00:00:00Z", kept: 0, lastVisit: null },
  ];
  it("every paying woman counts once; kept bookings or her stage on the right", () => {
    const rows = boardBookingRows(board, () => true, Date.parse("2026-12-30T00:00:00Z"));
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.name === "Client 1")!.right, "6 bookings");
    assert.equal(rows.find((r) => r.name === "Client 2")!.right, "Deposit collected");
    assert.equal(rows.find((r) => r.name === "Client 1")!.date, "2026-12-06T18:00:00Z");
  });
  it("a visit still to come shows the stage-change date instead", () => {
    const rows = boardBookingRows(board, () => true, Date.parse("2026-11-01T00:00:00Z"));
    assert.equal(rows.find((r) => r.name === "Client 1")!.date, "2026-09-01T00:00:00Z");
  });
  it("date range uses her latest visit, else the stage change", () => {
    const rows = boardBookingRows(board, (d) => d >= "2026-12-01", Date.parse("2026-12-30T00:00:00Z"));
    assert.deepEqual(rows.map((r) => r.name), ["Client 1"]);
  });
});

describe("groupBookingWomen (board not readable)", () => {
  it("one line per woman; counts separate booking days", () => {
    const g = groupBookingWomen([
      b("Client 1", "15550000001", "17/8/2026"), b("Client 1", "15550000001", "17/8/2026"), b("Client 1", "15550000001", "10/9/2026"),
      b("Client 2", "15550000002", "15/8/2026"),
    ], pm);
    assert.equal(g.length, 2);
    assert.equal(g.find((r) => r.name === "Client 1")!.right, "2 bookings");
  });
});
