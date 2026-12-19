import { test } from "node:test";
import assert from "node:assert/strict";
import { factsText, factsVerdict } from "./ppa-facts-alert";

const day = (d: string, deposits: number, missing: number) => ({ day: d, deposits, missing });
test("12/19 real case: missing since 12/07 → box with count, oldest day, last full day", () => {
  const days = [day("2026-12-05", 10, 0), day("2026-12-06", 6, 0), day("2026-12-07", 10, 10), day("2026-12-18", 6, 6), day("2026-12-19", 4, 4)];
  const v = factsVerdict(days, {}, "2026-12-19");
  assert.equal(v.open, true);
  assert.equal(v.totalMissing, 20);
  assert.equal(v.recentMissing, 6); // today's 4 are left out
  assert.equal(v.oldestMissing, "2026-12-07");
  assert.equal(v.lastGoodDeposit, "2026-12-06");
  const t = factsText(v, { lastOkAt: "2026-12-07T03:00:00Z" });
  assert.match(t.title, /20 paid deposits are not on the visit bills \(since 12\/07\/2026\)/);
  assert.doesNotMatch(t.detail, /charge (her|them|now)|auto/i); // facts only
});
test("only today's newest missing → no box; failing last run → box; good run after → none", () => {
  assert.equal(factsVerdict([day("2026-12-19", 4, 2)], {}, "2026-12-19").open, false);
  assert.equal(factsVerdict([], { lastOkAt: "2026-12-19T01:00:00Z", lastErrorAt: "2026-12-19T04:00:00Z" }, "2026-12-19").open, true);
  assert.equal(factsVerdict([], { lastOkAt: "2026-12-19T05:00:00Z", lastErrorAt: "2026-12-19T04:00:00Z" }, "2026-12-19").open, false);
});
