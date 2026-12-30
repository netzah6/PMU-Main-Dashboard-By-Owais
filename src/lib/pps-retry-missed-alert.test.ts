import { test } from "node:test";
import assert from "node:assert/strict";
import { missedFrom, lastRunDay, replaysFrom } from "./pps-retry-missed-alert";
import { isRetryDue, pacificDay, isReplayedAnswer, REPLAY_MARK } from "./ppa-retry";

// Real case 12/30/2026: the run read its list at 18:00:04 UTC (10:00:04 PT);
// one client's retry was set to 18:00:23 the same day → the old "to the second"
// rule left her out. By day she is due.
test("retry set a few seconds after the run starts is still due that day", () => {
  const runStart = new Date("2026-12-30T18:00:04Z");
  assert.equal(isRetryDue("2026-12-30T18:00:23.618Z", runStart), true);
  assert.equal(isRetryDue("2026-12-30T18:00:59.790Z", runStart), true);
  assert.equal(isRetryDue("2026-12-29T18:00:00Z", runStart), true); // overdue
  assert.equal(isRetryDue("2027-01-02T18:00:24Z", runStart), false); // later day
  assert.equal(isRetryDue(null, runStart), false);
});

test("days are Pacific days (late evening UTC is still the same Pacific day)", () => {
  assert.equal(pacificDay("2026-12-31T07:30:00Z"), "2026-12-30"); // 11:30 PM PT
  assert.equal(pacificDay("2026-12-31T08:30:00Z"), "2026-12-31");
});

test("last run day: before 11 AM PT it is yesterday, after it is today", () => {
  assert.equal(lastRunDay(new Date("2026-12-30T17:00:00Z")), "2026-12-29"); // 9 AM PT
  assert.equal(lastRunDay(new Date("2026-12-30T22:05:00Z")), "2026-12-30"); // 2 PM PT
});

test("box only for a due client the run left no line for", () => {
  const rows = [
    { owner_key: "client a", attempts: 2, next_attempt_at: "2026-12-30T18:00:23Z" }, // due, no line → box
    { owner_key: "client b", attempts: 1, next_attempt_at: "2026-12-30T18:00:00Z" }, // due, tried → no box
    { owner_key: "client c", attempts: 1, next_attempt_at: "2027-01-02T18:00:40Z" }, // not due → no box
  ];
  const m = missedFrom(rows, new Set(["client b"]), "2026-12-30");
  assert.equal(m.length, 1);
  assert.equal(m[0].key, "pps_retry_missed:client a");
  assert.match(m[0].title, /did not try it/);
  assert.deepEqual(missedFrom(rows, new Set(["client a", "client b"]), "2026-12-30"), []);
  // Tried by hand that day (no run-log line, last try time set) → no box.
  const byHand = [{ ...rows[0], last_attempt_at: "2026-12-30T18:37:36Z" }];
  assert.deepEqual(missedFrom(byHand, new Set(), "2026-12-30"), []);
});

test("an old Square answer is not a new try (11/15 problem); a fresh one is", () => {
  const now = Date.parse("2026-12-30T18:00:30Z");
  assert.equal(isReplayedAnswer("2026-12-30T18:00:29Z", now), false); // made 1 s ago = real try
  assert.equal(isReplayedAnswer("2026-11-09T18:00:00Z", now), true); // replayed old decline
  assert.equal(isReplayedAnswer(null, now), false);
});

test("box when the last try was not a new try; none after a real try", () => {
  const bad = { owner_key: "client a", last_attempt_at: "2026-12-30T18:00:30Z", last_error: `${REPLAY_MARK} (Square sent back its answer from 2026-11-09 18:00 UTC) — declined` };
  const ok = { owner_key: "client b", last_attempt_at: "2026-12-30T18:00:30Z", last_error: "Square payment failed (400): declined" };
  const m = replaysFrom([bad, ok]);
  assert.equal(m.length, 1);
  assert.equal(m[0].key, "pps_retry_missed:replay:client a");
  assert.match(m[0].title, /did NOT reach the bank/);
});
