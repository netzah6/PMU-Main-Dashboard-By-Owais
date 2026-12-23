/* Sales board stage details (owner 12/23/2026, INBOX #97). Run: npx tsx --test src/lib/board-stage-texts.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { STAGE_TEXTS, STAGE_AI, waitDays } from "./board-stage-texts";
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
  assert.equal(STAGE_AI.new.ai, "Survey Discovery AI");
  for (const k of ["req", "conf", "demo", "mcan", "sdc", "dcfu", "money", "strat", "qs", "paid", "closed", "ltn", "dq"] as const) assert.equal(STAGE_AI[k].ai, null, k);
});
test("waits add up to days", () => {
  assert.equal(waitDays([{ k: "wait", t: "1 day" }, { k: "sms", t: "x" }, { k: "wait", t: "36 hours" }, { k: "wait", t: "18 seconds" }]), 3);
  assert.equal(waitDays(STAGE_TEXTS.mns[0].steps), waitDays(STAGE_TEXTS.dns[0].steps));
});
