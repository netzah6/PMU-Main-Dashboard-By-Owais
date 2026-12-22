/* Run: npx tsx --test src/lib/coach-ppa-line.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bizKey, depositMonth, depositsByMonth, isPpaClient, ppaLineText } from "./coach-ppa-line";

describe("coach report PPA line", () => {
  it("reads sheet and webhook deposit dates", () => {
    assert.equal(depositMonth("08/12/2026"), "2026-12");
    assert.equal(depositMonth("2026-12-03T10:00:00Z"), "2026-12");
    assert.equal(depositMonth(""), null);
  });
  it("counts deposits per business per month, refunds and repeats left out", () => {
    const k = bizKey("Studio By Ann\u200e\u200f");
    const m = depositsByMonth([
      { appt_id: "a", biz_norm: k, amount: "$50", deposit_date: "01/12/2026" },
      { appt_id: "a", biz_norm: k, amount: "$50", deposit_date: "01/12/2026" },
      { appt_id: "b", biz_norm: k, amount: "$50", deposit_date: "02/12/2026" },
      { appt_id: "c", biz_norm: k, amount: "$50", deposit_date: "30/11/2026" },
      { appt_id: "r", biz_norm: k, amount: "$50", deposit_date: "03/12/2026" },
    ], new Set(["r"]));
    assert.deepEqual(m.get("2026-12")?.get("studiobyann"), { n: 2, usd: 100 });
    assert.deepEqual(m.get("2026-11")?.get("studiobyann"), { n: 1, usd: 50 });
  });
  it("knows a pay-per-appointment client", () => {
    assert.equal(isPpaClient(0, "PPA"), true);
    assert.equal(isPpaClient(0, "PPS"), true);
    assert.equal(isPpaClient(3, ""), true);
    assert.equal(isPpaClient(0, "Paid"), false);
  });
  it("writes deposits + fees once, labelled PPA", () => {
    const t = ppaLineText({ dep_n: 3, dep_usd: 150, fee_n: 2, fee_usd: 130, key: "x" });
    assert.equal(t, "3 deposits $150 + 2 fees $130 = $280 · PPA");
    assert.doesNotMatch(t, /PPS/);
  });
});
