/* CloseBot off for cleaned accounts: never quiet (owner 12/21/2026) — pure parts.
   Run: npx tsx --test src/lib/pool-closebot.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cbOffOutcome, cbOffPlan } from "./pool-closebot";

test("REMOVED and NONE are success", () => {
  assert.equal(cbOffOutcome("done", "• opened\nCLOSEBOT: REMOVED — 1️⃣ PMU Flow; UNINSTALLED 1").ok, true);
  assert.equal(cbOffOutcome("done", "CLOSEBOT: NONE").ok, true);
});

test("out of usage credits (12/20) is a retryable failure, not success", () => {
  const o = cbOffOutcome("failed", "✗ The browser run ended without a report — last words: You're out of usage credits.");
  assert.equal(o.ok, false);
  assert.equal(o.final, false);
  assert.match(o.why, /out of usage credits/);
});

test("done without a CLOSEBOT line is not success", () => {
  assert.equal(cbOffOutcome("done", "I looked around").ok, false);
});

test("someone else's draft or a taken account stops retries", () => {
  const d = cbOffOutcome("needs_teammate", "x\nCLOSEBOT: STUCK — 1️⃣ PMU Flow - Main AI has an unpublished draft from someone else");
  assert.deepEqual([d.ok, d.final], [false, true]);
  assert.match(d.why, /unpublished draft/);
  assert.equal(cbOffOutcome("done", "CLOSEBOT: STUCK — account now named Jane Brows, in use").final, true);
});

test("plan checks for a waiting draft before removing anything", () => {
  const plan = cbOffPlan("LOC1", "Clean New Account 1", ["Old Studio"]).join("\n");
  const guard = plan.indexOf("unpublished draft");
  const remove = plan.indexOf('click the × at the end of that row');
  assert.ok(guard > 0 && guard < remove);
});
