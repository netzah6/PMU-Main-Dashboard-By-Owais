import { test } from "node:test";
import assert from "node:assert/strict";
import { b2bCalendarId } from "./b2b-calendar";

const on = { calendarId: "disc", quickStart: "1", quickStartCalendarId: "quick" };

test("normal booking always uses the discovery calendar", () => {
  assert.equal(b2bCalendarId(on, undefined), "disc");
  assert.equal(b2bCalendarId(on, ""), "disc");
  assert.equal(b2bCalendarId(on, "other"), "disc");
});
test("quick uses its own calendar only while switched on", () => {
  assert.equal(b2bCalendarId(on, "quick"), "quick");
  assert.equal(b2bCalendarId({ ...on, quickStart: "" }, "quick"), "");
  assert.equal(b2bCalendarId({ calendarId: "disc" }, "quick"), "");
  assert.equal(b2bCalendarId(undefined, "quick"), "");
});
