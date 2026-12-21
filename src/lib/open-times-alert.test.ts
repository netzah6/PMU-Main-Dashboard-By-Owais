import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { verdict, boxText, calendarCheck } from "./open-times-alert";

const s = (o: Partial<{ open4: number; booked4: number; nextOpen: string | null; protectedStudio: boolean }>) =>
  ({ slug: "x", name: "Studio X", open4: 0, booked4: 0, nextOpen: null, protectedStudio: false, ...o });

describe("low open times rule", () => {
  it("any open time in 4 days = no box", () => assert.equal(verdict(s({ open4: 1 })), null));
  it("no open time + 0–1 bookings = CLOSED (call the artist)", () => {
    assert.deepEqual(verdict(s({ booked4: 0 })), { kind: "closed" });
    assert.deepEqual(verdict(s({ booked4: 1 })), { kind: "closed" });
  });
  it("no open time + 2+ bookings = FULL (booked up)", () => assert.deepEqual(verdict(s({ booked4: 5 })), { kind: "full" }));
  it("box names the next open time in the studio's own clock", () => {
    const t = boxText(s({ nextOpen: "2026-12-19T10:00:00-05:00" }), { kind: "closed" });
    assert.match(t.title, /CLOSED/);
    assert.match(t.detail, /Sat 12\/19 10:00 AM/);
  });
  it("protected studio box says no changes", () => assert.match(boxText(s({ protectedStudio: true, booked4: 3 }), { kind: "full" }).detail, /Protected studio/));
});

describe("Funnels list calendar check (few open days = red)", () => {
  const now = Date.parse("2026-12-21T12:00:00-05:00");
  const day = (d: string, n = 1) => Array.from({ length: n }, (_, i) => `${d}T1${i}:00:00-05:00`);
  const spread = (from: number, count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => {
    const d = new Date(now + (from + i) * 86400000).toISOString().slice(0, 10);
    return [d, day(d)];
  }));
  it("open soon and 5+ days in 3 weeks = green", () => assert.equal(calendarCheck(spread(1, 6), now).ok, true));
  it("nothing in the next 4 days = red, names the next open time", () => {
    const r = calendarCheck(spread(8, 12), now);
    assert.equal(r.ok, false);
    assert.match(r.note, /no open time in the next 4 days \(next open time /);
  });
  it("open soon but fewer than 5 days in 3 weeks = red", () => {
    const r = calendarCheck(spread(1, 3), now);
    assert.equal(r.ok, false);
    assert.match(r.note, /only 3 days with open times/);
  });
  it("nothing at all = red", () => assert.equal(calendarCheck({}, now).ok, false));
  it("empty days are not counted", () => assert.equal(calendarCheck({ ...spread(1, 4), "2027-01-05": [] }, now).ok, false));
});
