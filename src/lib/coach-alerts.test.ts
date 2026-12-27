import { test } from "node:test";
import assert from "node:assert/strict";
import { offboardedCheck, pausedCheck } from "./coach-alerts";

const statusOf = (a: { title?: string | null }) =>
  String(a.title ?? "").startsWith("iBrow.Inc") ? "Offboarded" : String(a.title ?? "").startsWith("Tali") ? "Paused" : "Live";

test("offboarded client's problem box is hidden; live and paused are not", () => {
  const isOff = offboardedCheck(statusOf);
  assert.equal(isOff({ type: "ig_link", title: "iBrow.Inc: no Instagram pictures on her page" }), true);
  assert.equal(isOff({ type: "ig_link", title: "Glam Brows: no Instagram pictures on her page" }), false);
  assert.equal(isOff({ type: "ig_link", title: "Tali: no Instagram pictures" }), false);
});

test("boxes about an off client still getting leads or ad spend stay", () => {
  const isOff = offboardedCheck(statusOf);
  assert.equal(isOff({ type: "status", title: "iBrow.Inc: leads but not Live" }), false);
  assert.equal(isOff({ type: "paused_spend", title: "iBrow.Inc: our ads spend" }), false);
});

test("paused check unchanged", () => {
  const isPaused = pausedCheck(statusOf);
  assert.equal(isPaused({ type: "ig_link", title: "Tali: x" }), true);
  assert.equal(isPaused({ type: "status", title: "Tali: x" }), false);
  assert.equal(isPaused({ type: "ig_link", title: "iBrow.Inc: x" }), false);
});

test("person boxes: matched by the client's own name on our agency account (Arnice Cox)", () => {
  const link = "https://app.gohighlevel.com/v2/location/SfpNMJ5YU9lBkxss47lK/contacts/detail/x";
  const statusOf = (a: { type: string; meta?: Record<string, unknown> | null }, opts?: { byPerson?: boolean }) =>
    opts?.byPerson && a.type === "bad_number" && String(a.meta?.link ?? "").includes("SfpNMJ5YU9lBkxss47lK") ? "Offboarded" : "";
  const isOff = offboardedCheck(statusOf);
  assert.equal(isOff({ type: "bad_number", title: "Arnice Cox: texts are not arriving", meta: { contact_name: "Arnice Cox", link } }), true);
  assert.equal(pausedCheck(statusOf)({ type: "bad_number", title: "Arnice Cox: x", meta: { link } }), false);
});
