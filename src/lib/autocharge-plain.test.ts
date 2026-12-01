/* Plain-word notes for the Monday auto-charge box (owner 12/01/2026).
   Inputs are the real notes from the 11/30/2026 run.
   Run: npx tsx --test src/lib/autocharge-plain.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { failedNext, failedReason, skippedTodo } from "@/lib/autocharge-plain";

describe("autocharge plain words", () => {
  it("card refusals", () => {
    assert.equal(failedReason("Square payment failed (400): Authorization error: 'TRANSACTION_LIMIT'"), "Bank said no (card limit)");
    assert.equal(failedReason("Square payment failed (400): Authorization error: 'INSUFFICIENT_FUNDS'"), "Not enough money on the card");
    assert.equal(failedNext("x — will try again 2026-12-08 (3 tries)"), "Will try again on its own 12/08");
    assert.match(failedNext("Square payment failed (400): Authorization error: 'TRANSACTION_LIMIT'"), /Not retried/);
  });
  it("skip reasons", () => {
    assert.equal(skippedTodo("2 usable cards (MASTERCARD ••8256, VISA ••2104). Square has no default — this would charge the one they last paid with, VISA ••2104. Pick one to silence this. ⚠ NOT ORGANIZED — 13 past appointments still sitting in \"confirmed\". Billed as shown by default, so double-check before charging."), "Pick which card to charge");
    assert.equal(skippedTodo("⚠ NOT ORGANIZED — 13 past appointments still sitting in \"confirmed\". Billed as shown by default, so double-check before charging. Couldn't read a per-show fee from the financing sheet notes (\"$50 deposit + $50 per show\") — using the dashboard fee $50. State it in the sheet to be sure."), "Write her per-show fee clearly in the sheet");
    assert.equal(skippedTodo("No Square customer found for x@example.com, \"Kay\" or \"Studio\"."), "Link her to her Square profile");
    assert.equal(skippedTodo("Matched by phone ((952) 463-0044) — email didn't match any Square customer."), "Confirm her Square profile (found by phone only)");
    assert.equal(skippedTodo("Client is marked Paused in Clients Master. ⚠ NOT ORGANIZED — 30 past appointments still sitting in \"confirmed\". Billed as shown by default, so double-check before charging."), "She is paused — charge by hand only if she should pay");
    assert.equal(skippedTodo("Something new happened. More text."), "Something new happened.");
  });
});
