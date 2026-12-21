import { test } from "node:test";
import assert from "node:assert/strict";
import { addCall, firstMonth, ptMonth, type MonthTable } from "./dialer-months";

test("months are Pacific", () => {
  assert.equal(ptMonth("2026-12-01T05:00:00Z"), "2026-11"); // 9 PM PT on 11/30
  assert.equal(ptMonth("2026-12-01T09:00:00Z"), "2026-12");
});

test("first month = this month and 7 before", () => {
  assert.equal(firstMonth(new Date("2026-12-21T12:00:00Z")), "2026-05");
  assert.equal(firstMonth(new Date("2026-03-10T12:00:00Z")), "2025-08");
});

test("dials, talks, incoming; voicemail drops and old months skipped", () => {
  const t: MonthTable = {};
  const at = "2026-12-10T18:00:00Z";
  addCall(t, { userId: "J", direction: "outbound", messageType: "TYPE_CALL", dateAdded: at, meta: { call: { duration: 61 } } }, "2026-05");
  addCall(t, { userId: "J", direction: "outbound", messageType: "TYPE_CAMPAIGN_CALL", dateAdded: at, meta: { call: { duration: 10 } } }, "2026-05");
  addCall(t, { userId: "J", direction: "inbound", messageType: "TYPE_CALL", dateAdded: at, meta: { call: { duration: 120 } } }, "2026-05");
  addCall(t, { userId: "J", direction: "outbound", messageType: "TYPE_CAMPAIGN_VOICEMAIL", dateAdded: at }, "2026-05");
  addCall(t, { userId: "J", direction: "outbound", messageType: "TYPE_CALL", dateAdded: "2026-04-10T18:00:00Z" }, "2026-05");
  assert.deepEqual(t, { J: { "2026-12": { dials: 2, talks: 2, incoming: 1 } } });
});
