/* Night picks wait for the survey's "(v3)" label (owner yes 01/01/2027).
   Run: npx tsx --test src/lib/pick-sms-night.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { v3RecheckAt, V3_WAIT_MS } from "@/lib/pick-sms";

const NY = "America/New_York";
// 12/30 11:00 PM New York = 12/31 04:00 UTC; her 9 AM = 12/31 14:00 UTC.
const NIGHT_PICK = "2026-12-31T04:00:00.000Z";
const NINE = Date.parse("2026-12-31T14:00:00.000Z");

describe("night pick: not_v3 waits for the morning survey", () => {
  it("a day pick is final at once (as before)", () => {
    assert.equal(v3RecheckAt("2026-12-31T17:00:00.000Z", new Date("2026-12-31T18:00:00.000Z"), NY), null);
  });
  it("read at night → look again at her 9 AM", () => {
    assert.equal(v3RecheckAt(NIGHT_PICK, new Date("2026-12-31T05:00:00.000Z"), NY)?.getTime(), NINE);
  });
  it("at 9 AM still no label → again in 30 minutes", () => {
    assert.equal(v3RecheckAt(NIGHT_PICK, new Date(NINE), NY)?.getTime(), NINE + 30 * 60_000);
  });
  it("3 hours after her 9 AM → final", () => {
    assert.equal(v3RecheckAt(NIGHT_PICK, new Date(NINE + V3_WAIT_MS), NY), null);
    assert.ok(v3RecheckAt(NIGHT_PICK, new Date(NINE + V3_WAIT_MS - 60_000), NY));
  });
  it("early-morning pick (5 AM) also waits for 9 AM", () => {
    const pick = "2026-12-31T10:00:00.000Z"; // 5 AM New York
    assert.equal(v3RecheckAt(pick, new Date("2026-12-31T11:00:00.000Z"), NY)?.getTime(), NINE);
  });
  it("late evening (8:30 PM) counts as night", () => {
    const pick = "2027-01-01T01:30:00.000Z"; // 12/31 8:30 PM New York
    assert.ok(v3RecheckAt(pick, new Date("2027-01-01T02:30:00.000Z"), NY));
  });
});

import { nightAlarmState } from "@/lib/pick-sms";
const rows = (notV3: number, other: number, extra: string[] = []) =>
  [...Array(notV3).fill({ status: "not_v3" }), ...Array(other).fill({ status: "sent" }), ...extra.map((status) => ({ status }))];
describe("same-day alarm: night pickers skipped again", () => {
  it("old pattern (~23%) opens the box", () => assert.equal(nightAlarmState(rows(40, 130)).open, true));
  it("after the fix (~2%) stays closed", () => assert.equal(nightAlarmState(rows(3, 150)).open, false));
  it("fewer than 8 women never opens it", () => assert.equal(nightAlarmState(rows(7, 10)).open, false));
  it("pending / no-AI / funnel-off rows don't count", () => {
    const st = nightAlarmState(rows(8, 60, [...Array(50).fill("pending"), ...Array(30).fill("no_ai"), "funnel_off"]));
    assert.equal(st.total, 68); assert.equal(st.open, true);
  });
});
