/* Run: npx tsx --test src/lib/coach-ppa-line.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bizKey, depositMonth, depositsByMonth, monthlyDepositLine, isPpaClient, ppaLineText } from "./coach-ppa-line";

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
    assert.deepEqual(m.get("2026-12")?.get("studiobyann"), { n: 2, usd: 100, by: [[50, 2]] });
    assert.deepEqual(m.get("2026-11")?.get("studiobyann"), { n: 1, usd: 50, by: [[50, 1]] });
  });
  it("knows a pay-per-appointment client", () => {
    assert.equal(isPpaClient(0, "PPA"), true);
    assert.equal(isPpaClient(0, "PPS"), true);
    assert.equal(isPpaClient(3, ""), true);
    assert.equal(isPpaClient(0, "Paid"), false);
  });
  it("writes the owner's line shapes, labelled PPA", () => {
    const line = (dep_by: Array<[number, number]>, fee_usd: number) => {
      const dep_n = dep_by.reduce((t, [, n]) => t + n, 0), dep_usd = dep_by.reduce((t, [a, n]) => t + a * n, 0);
      return ppaLineText({ dep_n, dep_usd, dep_by, fee_n: fee_usd ? 1 : 0, fee_usd, key: "x" });
    };
    assert.equal(line([[50, 4]], 130), "4 X $50 = $200 + $130 = $330 PPA");
    assert.equal(line([[50, 4]], 0), "4 X $50 = $200 + $0 = $200 PPA");
    assert.equal(line([], 180), "0 X $50 = $0 + $180 = $180 PPA");
    assert.equal(line([], 0), "0 X $50 = $0 + $0 = $0 PPA");
    assert.equal(line([[50, 2], [25, 1]], 130), "2 X $50 + 1 X $25 = $125 + $130 = $255 PPA");
    assert.doesNotMatch(line([[50, 1]], 45), /PPS|deposit|fee|·/);
  });
  it("writes a monthly client's deposits in the owner's words", () => {
    assert.equal(monthlyDepositLine(200, 697, "Paid"), "$200 deposits + $697 = $897 · Paid");
    assert.equal(monthlyDepositLine(50, 597, ""), "$50 deposits + $597 = $647");
    assert.equal(monthlyDepositLine(100, 0, "Paid Upfront"), "$100 deposits + Paid Upfront");
    assert.equal(monthlyDepositLine(125, 697, "Paid"), "$125 deposits + $697 = $822 · Paid");
  });
});
