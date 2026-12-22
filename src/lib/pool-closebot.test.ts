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

test("12/21: a bulleted last line and an \"Already done\" re-run are success", () => {
  assert.equal(cbOffOutcome("done", "✓ Removed it\n• checked 12 agents\n• CLOSEBOT: REMOVED — 1️⃣ PMU Flow - Main AI; UNINSTALLED 1").ok, true);
  assert.equal(cbOffOutcome("done", "✓ Already clean: no agent holds it, so nothing was changed\n• CLOSEBOT: NONE").ok, true);
  assert.equal(cbOffOutcome("done", "✓ Already done: Clean New Account 187 is attached to none of the 12 CloseBot agents, so nothing was changed.\n• Nothing uninstalled").ok, true);
  // still not success: a failed run, or a bulleted STUCK line
  assert.equal(cbOffOutcome("failed", "✓ Already done: nothing was changed").ok, false);
  const s = cbOffOutcome("done", "• looked\n• CLOSEBOT: STUCK — 1️⃣ PMU Flow - Main AI has an unpublished draft from someone else");
  assert.deepEqual([s.ok, s.final], [false, true]);
});

test("plan always asks for the CLOSEBOT line, even when nothing changed", () => {
  assert.match(cbOffPlan("LOC1", "Clean New Account 1", []).join("\n"), /ALWAYS end your report — also when everything was already clean/);
});
