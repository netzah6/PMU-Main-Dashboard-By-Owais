import { test } from "node:test";
import assert from "node:assert/strict";
import { addRun, checkKind, judgeLead, nextStepBooked, ptLocalMs } from "./discovery-call-check";

const START = Date.parse("2026-12-14T08:00:00-08:00");
const NOW = START + 8 * 60_000;
const at = (min: number) => new Date(START + min * 60_000).toISOString();
const call = (min: number, status: string, duration: number, type = "TYPE_CALL") =>
  ({ id: String(min), messageType: type, direction: "outbound", status, dateAdded: at(min), meta: { call: { status, duration } } });

test("PT local time from the appointment list", () => {
  assert.equal(ptLocalMs("2026-12-14 07:34:56"), Date.parse("2026-12-14T07:34:56-08:00"));
  assert.equal(ptLocalMs("2026-07-01 10:00:00"), Date.parse("2026-07-01T10:00:00-07:00"));
  assert.equal(ptLocalMs("2026-12-14T15:34:56Z"), Date.parse("2026-12-14T15:34:56Z"));
});

test("real talk 43 min before the start counts (the 12/14 case)", () => {
  const v = judgeLead([call(-52, "completed", 10), call(-43, "completed", 1109), call(-1, "no-answer", 0, "TYPE_CAMPAIGN_CALL")], START, NOW);
  assert.equal(v.reached, true);
});

test("early ring with no answer does NOT count", () => {
  assert.equal(judgeLead([call(-59, "no-answer", 0), call(-58, "completed", 12)], START, NOW).reached, false);
});

test("talk more than 2 hours before does NOT count", () => {
  assert.equal(judgeLead([call(-130, "completed", 600)], START, NOW).reached, false);
});

test("an on-time dial still counts as before", () => {
  assert.equal(judgeLead([call(3, "no-answer", 0)], START, NOW).reached, true);
});

test("no call at all = alert", () => {
  assert.equal(judgeLead([], START, NOW).reached, false);
});

test("demo booked 26 min before the start = no alert", () => {
  assert.ok(nextStepBooked([{ calendarId: "8N5925C8NxX7E0Cbw1oF", appointmentStatus: "confirmed", dateAdded: "2026-12-14 07:34:56" }], START));
});

test("old, cancelled or deleted demos do not stop the alert", () => {
  assert.equal(nextStepBooked([{ calendarId: "8N5925C8NxX7E0Cbw1oF", appointmentStatus: "noshow", dateAdded: "2026-11-01 07:34:56" }], START), null);
  assert.equal(nextStepBooked([{ calendarId: "8N5925C8NxX7E0Cbw1oF", appointmentStatus: "cancelled", dateAdded: "2026-12-14 07:34:56" }], START), null);
  assert.equal(nextStepBooked([{ calendarId: "8N5925C8NxX7E0Cbw1oF", appointmentStatus: "confirmed", dateAdded: "2026-12-14 07:34:56", deleted: true }], START), null);
  assert.equal(nextStepBooked([{ calendarId: "sM5ENt37b5MGwKDOSOrl", appointmentStatus: "confirmed", dateAdded: "2026-12-14 07:34:56" }], START), null);
});

test("run history keeps only runs that did something, newest first, max 400", () => {
  const empty = { checked: 0, alerted: [], okay: [], resolved: 0, skipped: [], errors: [] };
  assert.deepEqual(addRun([], empty, START), []);
  const one = addRun([], { ...empty, skipped: ["Discovery 7:30 AM (x): status noshow"] }, START);
  assert.equal(one.length, 1);
  assert.equal(one[0].skipped[0], "Discovery 7:30 AM (x): status noshow");
  let many = one;
  for (let i = 0; i < 450; i++) many = addRun(many, { ...empty, checked: 1, okay: [String(i)] }, START + i);
  assert.equal(many.length, 400);
  assert.equal(many[0].okay[0], "449");
});

test("which appointments are checked: confirmed, or no-show marked BEFORE the start", () => {
  const startTime = "2026-12-14T07:30:00-08:00";
  assert.equal(checkKind({ appointmentStatus: "confirmed", startTime }), "confirmed");
  assert.equal(checkKind({ appointmentStatus: "noshow", startTime, dateUpdated: "2026-12-14T14:44:56.000Z" }), "early-noshow"); // 6:44 AM PT
  assert.equal(checkKind({ appointmentStatus: "noshow", startTime, dateUpdated: "2026-12-14T15:35:00.000Z" }), null); // 7:35 AM PT = after start
  assert.equal(checkKind({ appointmentStatus: "noshow", startTime }), null);
  assert.equal(checkKind({ appointmentStatus: "cancelled", startTime, dateUpdated: "2026-12-14T14:00:00.000Z" }), null);
  assert.equal(checkKind({ appointmentStatus: "showed", startTime, dateUpdated: "2026-12-14T14:00:00.000Z" }), null);
});
