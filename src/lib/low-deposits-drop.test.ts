import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isBigDrop, isZero14, wentToZero } from "./low-deposits";

const c = (paid: number, leads: number) => ({ leads, paid, per100: leads ? Math.round((paid * 1000) / leads) / 10 : null });
/* Task 143 (owner 12/19/2026): Big drop = was good, fell to half or less. */
describe("big drop rule", () => {
  it("was 17 per 100, now 3: in", () => assert.equal(isBigDrop(c(10, 58), c(1, 29)), true));
  it("exactly half: in", () => assert.equal(isBigDrop(c(8, 50), c(4, 50)), true));
  it("a little more than half: out", () => assert.equal(isBigDrop(c(10, 50), c(6, 50)), false));
  it("was 7 per 100, now 2: in (owner 12/21, bar 5)", () => assert.equal(isBigDrop(c(7, 100), c(1, 50)), true));
  it("was under 5 per 100 before (never good): out", () => assert.equal(isBigDrop(c(4, 100), c(0, 40)), false));
  it("too few leads now: out", () => assert.equal(isBigDrop(c(10, 58), c(0, 19)), false));
  it("too few leads before: out", () => assert.equal(isBigDrop(c(5, 19), c(0, 40)), false));
});

import { offRanges, isOff } from "./low-deposits";
describe("only live days count (owner 12/19)", () => {
  const d = (s: string) => Date.parse(`2026-${s}T12:00:00Z`);
  const end = d("12-19");
  it("ads off 12/02, back on 12/12 = one off time", () => {
    const r = offRanges([{ at: d("12-02"), from: "$20", to: "$0 (ads off)" }, { at: d("12-12"), from: "$0 (ads off)", to: "$20" }], end);
    assert.deepEqual(r, [[d("12-02"), d("12-12")]]);
    assert.equal(isOff(d("12-05"), r), true);
    assert.equal(isOff(d("12-13"), r), false);
  });
  it("first change is FROM $0: she was off before it", () => {
    const r = offRanges([{ at: d("11-20"), from: "$0 (ads off)", to: "$15" }], end);
    assert.equal(isOff(d("11-10"), r), true);
    assert.equal(isOff(d("11-21"), r), false);
  });
  it("still off now: off until the end", () => {
    const r = offRanges([{ at: d("12-10"), from: "$20", to: "$0 (ads off)" }], end);
    assert.equal(isOff(d("12-18"), r), true);
  });
  it("only budget moves, never $0: no off time", () => {
    assert.deepEqual(offRanges([{ at: d("11-26"), from: "$10", to: "$15" }], end), []);
  });
});

it("0 paid of 30+ leads in the last 14 days is low (Max 12/20)", () => {
  assert.equal(isZero14({ leads: 65, paid: 0, per100: 0 }), true);
  assert.equal(isZero14({ leads: 29, paid: 0, per100: 0 }), false);
  assert.equal(isZero14({ leads: 65, paid: 1, per100: 1.5 }), false);
});

/* Owner 12/21/2026: "went to 0" also counts as a drop. */
describe("went to 0 rule", () => {
  it("Eunice: 2 of 57 before, 0 of 26 now: in", () => assert.equal(wentToZero(c(2, 57), c(0, 26)), true));
  it("1 paid now: out (big-drop rule decides)", () => assert.equal(wentToZero(c(2, 57), c(1, 26)), false));
  it("before under 3 per 100: out", () => assert.equal(wentToZero(c(2, 78), c(0, 20)), false));
  it("too few leads now: out", () => assert.equal(wentToZero(c(5, 50), c(0, 19)), false));
  it("too few leads before: out", () => assert.equal(wentToZero(c(3, 19), c(0, 40)), false));
});
