import { test } from "node:test";
import assert from "node:assert/strict";
import { offsetMinutes, visitDayOver } from "./pps-day-over";

// Real case (Mary Roh, Tara Edge): Mon 12/07 1:00 PM Eastern; the Monday
// auto-charge ran 12/07 10:00 AM Pacific = 18:00 UTC, the start minute.
const ST = "2026-12-07T18:00:00.000Z";
const RAW = "2026-12-07T13:00:00-05:00";

test("same day, even after the start time: not billable yet", () => {
  assert.equal(visitDayOver(ST, RAW, Date.parse("2026-12-07T18:00:00Z")), false);
  assert.equal(visitDayOver(ST, RAW, Date.parse("2026-12-08T04:59:00Z")), false); // 11:59 PM Eastern
});

test("from the next local day: billable", () => {
  assert.equal(visitDayOver(ST, RAW, Date.parse("2026-12-08T05:01:00Z")), true); // 12:01 AM Eastern
  assert.equal(visitDayOver(ST, RAW, Date.parse("2026-12-14T18:00:00Z")), true); // next Monday's run
});

test("Pacific studio uses its own midnight", () => {
  const raw = "2026-12-07T17:00:00-08:00";
  const st = "2026-12-08T01:00:00.000Z";
  assert.equal(visitDayOver(st, raw, Date.parse("2026-12-08T07:59:00Z")), false); // 11:59 PM Pacific
  assert.equal(visitDayOver(st, raw, Date.parse("2026-12-08T08:01:00Z")), true);
});

test("no offset: waits for Hawaii midnight (never early)", () => {
  assert.equal(offsetMinutes(null), -600);
  assert.equal(visitDayOver(ST, null, Date.parse("2026-12-08T09:59:00Z")), false);
  assert.equal(visitDayOver(ST, null, Date.parse("2026-12-08T10:01:00Z")), true);
});

test("future or missing start: never billable", () => {
  assert.equal(visitDayOver("2026-12-21T19:00:00Z", "2026-12-21T14:00:00-05:00", Date.parse("2026-12-14T18:00:00Z")), false);
  assert.equal(visitDayOver(null, null), false);
  assert.equal(visitDayOver("garbage", null), false);
});
