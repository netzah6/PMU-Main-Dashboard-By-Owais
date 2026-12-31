import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { standsStill, wrongTexts, type LeadRow, type SentLog } from "@/lib/passed-day-stop-alarm";

const now = Date.parse("2027-01-01T20:00:00Z"), at = "2027-01-01T18:00:00Z";
const sent = (o: Partial<SentLog> = {}): SentLog => ({ key: "L:c1", op: "send", result: "sent", at, text: "Hi Ana, just checking in.", ...o });
const row = (o: Partial<LeadRow> = {}): LeadRow => ({ ghl_contact_id: "c1", location_id: "L", slot_iso: "2027-01-09T13:00:00-08:00", picked_time_at: "2026-12-22T21:00:00Z", created_at: "2026-12-22T20:00:00Z", paid_at: null, ...o });

describe("passed-day stop alarm", () => {
  it("a text over a picked time ahead or after a payment is wrong", () => {
    assert.match(wrongTexts([sent()], [row()], now)[0].why, /still ahead/);
    assert.match(wrongTexts([sent()], [row({ slot_iso: null, paid_at: "2026-12-30T10:00:00Z" })], now)[0].why, /paid/);
    assert.match(wrongTexts([sent({ result: "sent_ai_off" })], [], now)[0].why, /come back on/);
  });
  it("normal cases file nothing", () => {
    assert.deepEqual(wrongTexts([sent()], [], now), []);
    assert.deepEqual(wrongTexts([sent()], [row({ slot_iso: "2026-12-28T10:00:00-08:00" })], now), []);
    assert.deepEqual(wrongTexts([sent()], [row({ picked_time_at: "2027-01-01T18:30:00Z" })], now), []); // picked after our text
    assert.deepEqual(wrongTexts([sent()], [row({ slot_iso: null, paid_at: "2027-01-01T18:30:00Z" })], now), []); // paid after our text
    assert.deepEqual(wrongTexts([sent({ text: "Hi Ana, your Saturday, Jan 9 at 1:00 PM spot was just taken. I still have ..." })], [row()], now), []);
    assert.deepEqual(wrongTexts([sent({ result: "recent" }), sent({ op: "hold", result: "held" })], [row()], now), []); // no text went out
    assert.deepEqual(wrongTexts([sent({ at: "2026-12-31T22:39:00Z" })], [row()], now), []); // before the pick check was live
    assert.deepEqual(wrongTexts([sent()], [row()], now + 25 * 3600_000), []); // a day later the box closes
    assert.deepEqual(wrongTexts([sent()], [row({ location_id: "other" })], now), []);
  });
  it("sees a stop that stands still, not a busy Mac Mini", () => {
    const l = (h: number, done: boolean) => ({ at: new Date(now - h * 3600_000).toISOString(), done, savedAt: new Date(now - h * 3600_000 + 120_000).toISOString() });
    const fresh = { L: new Date(now - 600_000).toISOString() };
    assert.equal(standsStill(fresh, [l(0.5, true), l(1, true)], now), null);
    assert.equal(standsStill(fresh, [l(3, false), l(4, true)], now), null);
    assert.equal(standsStill(fresh, [], now), null);
    assert.equal(standsStill(fresh, [l(9, true)], now), null); // nothing to check since
    assert.equal(standsStill(fresh, [l(1, true), l(8, false)], now), null); // an old expired list, a newer one came back
    assert.match(standsStill(fresh, [l(1, false), l(5, false), l(7, false), l(9, true)], now)!, /Mac Mini/);
    assert.match(standsStill({ L: new Date(now - 4 * 3600_000).toISOString() }, [], now)!, /3 hours/);
    assert.match(standsStill({}, [], now)!, /3 hours/);
  });
});
