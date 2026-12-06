/* Worth / mo fixes (owner 12/06/2026). Run: npx tsx --test src/lib/worth-plan.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planMonths, type FeeMonth } from "@/lib/worth-recent";
import { clientPerMonth } from "@/components/performance/ClientWorthBox";

const M = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const fm = (list: Array<Partial<FeeMonth> & { i: number }>): FeeMonth[] =>
  list.map(({ i, ...f }) => ({ m: M[i], cents: 0, cat: "match", ...f }) as FeeMonth);

describe("planMonths", () => {
  it("reads the sheet notes", () => {
    assert.equal(planMonths("5 + 2 Months plan - $3,485", 348500), 7);
    assert.equal(planMonths("3 Moths Plan $2,091", 209100), 3);
    assert.equal(planMonths("$2091 - 3 Motnhs Plan", 209100), 3);
    assert.equal(planMonths("3 Months $2091 - may upgrade to the 5 + 2 months.", 209100), 3);
    assert.equal(planMonths("9 + 3 months - $4,500", 450000), 12);
    assert.equal(planMonths("697/mo - Switched to $1,791 for 3 months until September 5th", 179100), 3);
  });
  it("leaves small, split or note-less payments alone", () => {
    assert.equal(planMonths("3 Months Plan", 69700), undefined);
    assert.equal(planMonths("7 Months Plan (4/7) $497", 199800), undefined);
    assert.equal(planMonths("3 Months $2,091 into half $1,045.5", 209100), undefined);
    assert.equal(planMonths("Paid $1791 on April 17th (July free month)", 179100), undefined);
  });
});

describe("clientPerMonth", () => {
  it("a 5 + 2 plan paid last month counts 7 months", () => {
    const r = clientPerMonth(undefined, fm([{ i: 5, cents: 348500, plan: 7 }]));
    assert.equal(r.months, 7);
    assert.equal(Math.round(r.perMonth), 498);
  });
  it("a 3-month plan paid in October covers Oct–Dec", () => {
    const r = clientPerMonth(undefined, fm([{ i: 4, cents: 209100, plan: 3 }, { i: 5, cat: "upfront" }]));
    assert.equal(r.months, 3);
    assert.equal(r.perMonth, 697);
  });
  it("two 3-month plans = 6 months", () => {
    const r = clientPerMonth(undefined, fm([
      { i: 1, cents: 209100, plan: 3 }, { i: 2, cat: "upfront" }, { i: 3, cat: "upfront" },
      { i: 4, cents: 209100, plan: 3 }, { i: 5, cat: "upfront" }]));
    assert.equal(r.months, 6);
    assert.equal(r.perMonth, 697);
  });
  it("counts only from the first pay-per-appointment month", () => {
    const r = clientPerMonth(undefined, fm([
      { i: 0, cat: "inactive" }, { i: 1, cat: "inactive" }, { i: 2, cents: 69700 },
      { i: 3, cat: "inactive" }, { i: 4, cat: "pps_none", pps: true }, { i: 5, cents: 31500, pps: true }]));
    assert.equal(r.months, 2);
    assert.equal(r.before, 4);
    assert.equal(r.perMonth, 157.5);
  });
  it("upfront months paid before the 6 months are not counted", () => {
    const r = clientPerMonth(undefined, fm([{ i: 0, cat: "upfront" }, { i: 1, cat: "upfront" }, { i: 2, cents: 69700 }, { i: 3, cents: 69700 }]));
    assert.equal(r.months, 2);
    assert.equal(r.perMonth, 697);
  });
  it("paused months stay out", () => {
    const r = clientPerMonth(undefined, fm([{ i: 0, cents: 59700 }, { i: 1, cents: 59700 }, { i: 2, cat: "inactive" }, { i: 3, cat: "inactive" }]));
    assert.equal(r.months, 2);
    assert.equal(r.perMonth, 597);
  });
  it("need-more-bookings months count with no fee", () => {
    const r = clientPerMonth(undefined, fm([{ i: 1, cents: 69700 }, { i: 2, cents: 69700 }, { i: 3, cents: 69700 }, { i: 4, cat: "inactive", nmb: true }, { i: 5, cat: "inactive", nmb: true }]));
    assert.equal(r.months, 5);
    assert.equal(r.perMonth, 418.2);
  });
});
