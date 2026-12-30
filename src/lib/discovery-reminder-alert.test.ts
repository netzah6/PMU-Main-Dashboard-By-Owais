import test from "node:test";
import assert from "node:assert/strict";
import { gotReminder, isDue, isReminder, type Call } from "./discovery-reminder-alert";

const H = 3600_000, start = Date.parse("2026-12-29T16:30:00Z");
const call: Call = { id: "a", contactId: "c", start, booked: start - 42 * H, status: "confirmed" };

test("due from 90 minutes before until 48 hours after, never for cancelled or short notice", () => {
  assert.equal(isDue(call, start - 2 * H), false);
  assert.equal(isDue(call, start - 1 * H), true);
  assert.equal(isDue({ ...call, status: "noshow" }, start + 10 * H), true);
  assert.equal(isDue(call, start + 49 * H), false);
  assert.equal(isDue({ ...call, status: "cancelled" }, start), false);
  assert.equal(isDue({ ...call, booked: start - 3 * H }, start), false);
});

test("reminder words: texts and emails count, the booking and 5-minute texts do not", () => {
  assert.ok(isReminder("Just a reminder that your discovery call&nbsp;is tomorrow at 10:00 AM."));
  assert.ok(isReminder("Your discovery call is in 2 hours 10:00 AM."));
  assert.ok(!isReminder("Hey A! Your call's booked for Monday at 10am"));
  assert.ok(!isReminder("I'm calling you in 5 minutes from this number for our call."));
});

test("only an outbound reminder for this call counts", () => {
  const body = "Your discovery call is in 2 hours 10:00 AM.";
  assert.equal(gotReminder(call, [{ direction: "outbound", body, at: start - 2 * H }]), true);
  assert.equal(gotReminder(call, [{ direction: "inbound", body, at: start - 2 * H }]), false);
  assert.equal(gotReminder(call, [{ direction: "outbound", body, at: start - 80 * H }]), false);
  assert.equal(gotReminder(call, []), false);
});
