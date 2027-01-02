/* "A running test with an empty side" rule (owner 12/13/2026, via Max).
   Pure rule only — nothing leaves this machine.
   Run: npx tsx --test src/lib/ab-zero-alert.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tooFewVisitors, zeroSides } from "./ab-zero-alert";

const now = Date.parse("2026-12-13T08:00:00Z");
const t = (since: string | null, ...n: number[]) => ({ key: "k", name: "Test", since, sides: n.map((x, i) => ({ label: `S${i}`, n: x })) });

test("12/12 price test replay: 0 on both sides 18 h after start → fires", () => {
  const r = zeroSides([t("2026-12-12T13:42:17Z", 0, 0)], now);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].empty, ["S0", "S1"]);
});
test("one empty side fires, naming only that side", () => {
  assert.deepEqual(zeroSides([t("2026-12-12T00:00:00Z", 12, 0)], now)[0].empty, ["S1"]);
});
test("under 6 hours → too early", () => {
  assert.equal(zeroSides([t("2026-12-13T03:00:00Z", 0, 0)], now).length, 0);
});
test("both sides have leads → nothing", () => {
  assert.equal(zeroSides([t("2026-12-01T00:00:00Z", 1, 1)], now).length, 0);
});
test("no start time / no sides → never a guess", () => {
  assert.equal(zeroSides([t(null, 0, 0), t("2026-12-01T00:00:00Z")], now).length, 0);
});
test("page test: 1-99 visitors without a lead is too early, 0 visitors or 100+ is not", () => {
  assert.deepEqual([0, 1, 99, 100].map(tooFewVisitors), [false, true, true, false]);
});
