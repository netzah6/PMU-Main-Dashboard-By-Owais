/* Sales board stage details (owner 12/23/2026, INBOX #97). Run: npx tsx --test src/lib/board-stage-texts.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { STAGE_TEXTS, STAGE_AI, STAGE_SUM } from "./board-stage-texts";
import { FOLLOW } from "./board-flow";

test("every board stage has an entry", () => {
  for (const k of Object.keys(FOLLOW)) { assert.ok(k in STAGE_TEXTS, k); assert.ok(k in STAGE_AI, k); }
});
test("texts and emails are never empty", () => {
  for (const flows of Object.values(STAGE_TEXTS)) for (const f of flows) for (const s of f.steps) {
    assert.ok(s.t.trim().length > 0);
    if (s.k === "email") assert.ok((s.s ?? "").trim().length > 0);
  }
});
test("booked-call stages show their booking reminders; no raw {{fields}} left", () => {
  for (const k of ["req", "conf", "demo", "strat", "qs"] as const) assert.ok(STAGE_TEXTS[k].some((f) => f.steps.some((s) => s.k === "sms")), k);
  assert.ok(!JSON.stringify(STAGE_TEXTS).includes("{{"));
});
test("AI per stage = Chloe's live map 12/23", () => {
  assert.equal(STAGE_AI.dns.ai, "No-show Discovery AI");
  assert.equal(STAGE_AI.mns.ai, "No-show Demo AI");
  assert.equal(STAGE_AI.mcan.ai, "Demo Reschedule AI"); // #98 live 12/23
  assert.match(STAGE_AI.mns.what ?? "", /Diego/);
  assert.equal(STAGE_AI.new.ai, "Survey Discovery AI");
  for (const k of ["req", "conf", "demo", "sdc", "dcfu", "money", "strat", "qs", "paid", "closed", "ltn", "dq"] as const) assert.equal(STAGE_AI[k].ai, null, k);
});
test("summary = one person's longest path, not all paths added up", () => {
  assert.equal(STAGE_SUM.qs?.sms, 4); // 3 booking texts + 1 terms text
  assert.equal(STAGE_SUM.req?.call, 1); // warm call is a call, not a voicemail
  assert.equal(STAGE_SUM.req?.voicemail, 0);
  assert.equal(STAGE_SUM.ltn?.days, 101); // to the last email, not the wait after it
  assert.equal(STAGE_SUM.closed?.sms, 1);
  assert.equal(STAGE_SUM.paid, null);
});

test('owner word: "discovery call", never "first call" (INBOX #102, 12/23)', () => {
  assert.doesNotMatch(JSON.stringify(STAGE_AI), /first call/i);
  assert.doesNotMatch(JSON.stringify(STAGE_TEXTS.dns.map((f) => f.name)), /first call/i);
});
