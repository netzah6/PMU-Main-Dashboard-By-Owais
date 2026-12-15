import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { verdict, boxText } from "./open-times-alert";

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
