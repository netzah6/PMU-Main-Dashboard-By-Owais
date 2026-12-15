import { test } from "node:test";
import assert from "node:assert/strict";
import { closeFor, slotsByDate, latestByDay, lateBookings, judgeLastStart, lastStartInstructions, type LastStartFacts } from "./calendar-last-start";
import { sanitizePlan, describeStep } from "./agent-exec";

const TZ = "America/Los_Angeles";
const iso = (date: string, hhmm: string) => `${date}T${hhmm}:00-08:00`;
const day = (date: string, starts: string[]) => ({ [date]: { slots: starts.map((t) => iso(date, t)) } });

test("closing = last start + one appointment", () => {
  assert.equal(closeFor("11:00", 30), "11:30");
  assert.equal(closeFor("11:00", 120), "13:00");
  assert.equal(closeFor("23:45", 30), null);
});

test("Joanel today: Saturday 9–1 with 30-min appointments offers up to 12:30", () => {
  const d = slotsByDate({ ...day("2027-01-09", ["11:00", "11:30", "12:00", "12:30"]), ...day("2027-01-06", ["09:00", "13:30"]), traceId: "x" }, TZ);
  assert.equal(d.length, 2);
  const last = latestByDay(d);
  assert.equal(last[6], "12:30");
  assert.equal(last[3], "13:30");
  assert.equal(last[0], null);
});

test("bookings later than the new last start are listed, cancelled ones are not", () => {
  const ev = [
    { startTime: "2026-12-19T12:00:00-08:00", appointmentStatus: "confirmed" },
    { startTime: "2026-12-19T10:00:00-08:00", appointmentStatus: "confirmed" },
    { startTime: "2026-12-26T12:30:00-08:00", appointmentStatus: "cancelled" },
    { startTime: "2026-12-16T13:00:00-08:00", appointmentStatus: "confirmed" }, // Wednesday
  ];
  assert.deepEqual(lateBookings(ev, [6], "11:00", TZ), ["Sat 12/19/2026 12:00 PM (confirmed)"]);
});

const facts: LastStartFacts = { checked_at: "2026-12-15T10:00:00Z", tz: TZ, calendar_id: "c1", calendar_name: "Permanent Makeup Transformation", duration_min: 30, interval_min: 30, new_close: "11:30", offered_last: { 0: null, 1: null, 2: null, 3: "13:30", 4: "15:30", 5: "17:30", 6: "12:30" }, late_bookings: ["Sat 12/19/2026 12:00 PM (confirmed)"] };
const step = { days: [6], last_start: "11:00", facts };

test("after: Saturday stops at 11:00 and other days unchanged → ok", () => {
  const after = slotsByDate({ ...day("2027-01-09", ["09:00", "10:30", "11:00"]), ...day("2027-01-06", ["09:00", "13:30"]), ...day("2027-01-07", ["15:30"]), ...day("2027-01-08", ["17:30"]) }, TZ);
  const r = judgeLastStart(step, after);
  assert.equal(r.ok, true, r.lines.join("\n"));
  assert.match(r.lines[0], /✓ Saturday: last start leads see is now 11:00 AM/);
});

test("after: Saturday still offers 12:30 → not ok", () => {
  const after = slotsByDate({ ...day("2027-01-09", ["11:00", "12:30"]), ...day("2027-01-06", ["13:30"]), ...day("2027-01-07", ["15:30"]), ...day("2027-01-08", ["17:30"]) }, TZ);
  const r = judgeLastStart(step, after);
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /still offered starts after 11:00 AM/);
});

test("after: another day moved → not ok, says which", () => {
  const after = slotsByDate({ ...day("2027-01-09", ["11:00"]), ...day("2027-01-06", ["11:30"]), ...day("2027-01-07", ["15:30"]), ...day("2027-01-08", ["17:30"]) }, TZ);
  const r = judgeLastStart(step, after);
  assert.equal(r.ok, false);
  assert.ok(r.lines.some((l) => /Wednesday last start 1:30 PM → 11:30 AM/.test(l)));
});

test("after: no open Saturday to look at → stays ok but says not checked yet", () => {
  const after = slotsByDate({ ...day("2027-01-06", ["13:30"]), ...day("2027-01-07", ["15:30"]), ...day("2027-01-08", ["17:30"]) }, TZ);
  const r = judgeLastStart(step, after);
  assert.equal(r.ok, true);
  assert.match(r.lines[0], /not checked yet/);
});

test("Mac Mini instructions carry the exact numbers and the guard rails", () => {
  const t = lastStartInstructions(step);
  assert.match(t, /Saturday = 11:00 AM/);
  assert.match(t, /CLOSING time to 11:30 AM \(= 11:00 AM last start \+ 30-min appointment\)/);
  assert.match(t, /Latest start leads are offered now: Saturday 12:30 PM/);
  assert.match(t, /Sat 12\/19\/2026 12:00 PM \(confirmed\)/);
  assert.match(t, /never move or cancel/);
  assert.match(t, /Do not touch other days/);
  assert.match(t, /TIME ZONE: every time written here is what leads see on the booking page \(America\/Los_Angeles\)/);
  const noFacts = lastStartInstructions({ days: [6], last_start: "11:00", facts: { ...facts, error: "calendars HTTP 401" } });
  assert.match(noFacts, /could not read the calendar first \(calendars HTTP 401\)/);
});

test("plan step survives sanitizePlan and reads well", () => {
  const plan = sanitizePlan([{ type: "calendar_last_start", days: [6, 9, "6"], last_start: "11:00" }, { type: "calendar_last_start", days: [6], last_start: "25:00" }]);
  assert.equal(plan.length, 1);
  assert.deepEqual(plan[0], { type: "calendar_last_start", calendar: undefined, days: [6], last_start: "11:00" });
  assert.match(describeStep(plan[0]), /LAST START TIME/);
});
