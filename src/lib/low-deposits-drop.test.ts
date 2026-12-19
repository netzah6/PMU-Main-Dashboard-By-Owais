import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isBigDrop } from "./low-deposits";

const c = (paid: number, leads: number) => ({ leads, paid, per100: leads ? Math.round((paid * 1000) / leads) / 10 : null });
/* Task 143 (owner 12/19/2026): Big drop = was good, fell to half or less. */
describe("big drop rule", () => {
  it("was 17 per 100, now 3: in", () => assert.equal(isBigDrop(c(10, 58), c(1, 29)), true));
  it("exactly half: in", () => assert.equal(isBigDrop(c(8, 50), c(4, 50)), true));
  it("a little more than half: out", () => assert.equal(isBigDrop(c(10, 50), c(6, 50)), false));
  it("was under 8 per 100 before (never good): out", () => assert.equal(isBigDrop(c(7, 100), c(0, 40)), false));
  it("too few leads now: out", () => assert.equal(isBigDrop(c(10, 58), c(0, 19)), false));
  it("too few leads before: out", () => assert.equal(isBigDrop(c(5, 19), c(0, 40)), false));
});
