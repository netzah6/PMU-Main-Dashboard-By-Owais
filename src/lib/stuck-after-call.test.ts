/* "Stuck after call" rule (owner 12/13/2026). Nothing leaves this machine.
   Run: npx tsx --test src/lib/stuck-after-call.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeDeal, waitingKind } from "./stuck-after-call";

const NOW = Date.parse("2026-12-13T20:00:00Z");
const H = 3600_000;
const DISC = "sM5ENt37b5MGwKDOSOrl";
const DEMO = "8N5925C8NxX7E0Cbw1oF";
const STRAT = "4FG5yV50RFMPGndIsk0w";
const appt = (cal: string, startMsAgo: number, status = "confirmed", extra: Record<string, unknown> = {}) => ({
  id: `a${cal}${startMsAgo}`, calendarId: cal, startTime: new Date(NOW - startMsAgo).toISOString(),
  endTime: new Date(NOW - startMsAgo + 0.5 * H).toISOString(), appointmentStatus: status, ...extra,
});
const base = { kind: "discovery" as const, name: "Jane Doe", tags: [], isClient: false, now: NOW };

test("stage names", () => {
  assert.equal(waitingKind("👀 Discovery Call REQUESTED"), "discovery");
  assert.equal(waitingKind("📞 Discovery Call CONFIRMED"), "discovery");
  assert.equal(waitingKind("✅ Demo - Booked "), "demo");
  assert.equal(waitingKind("👎 Discovery - No show "), null);
  assert.equal(waitingKind("🔁 Demo - Reschedule"), null);
  assert.equal(waitingKind("🔕 Strategy Booked (No Messages) "), null);
});

test("discovery ended 5 h ago, nothing booked → stuck", () => {
  const r = judgeDeal({ ...base, appts: [appt(DISC, 5.5 * H)] });
  assert.ok("stuck" in r);
});

test("call ended under 2 h ago → not yet", () => {
  assert.deepEqual(judgeDeal({ ...base, appts: [appt(DISC, 2 * H)] }), { skip: "call < 2 h ago" });
});

test("a future call is booked → not stuck", () => {
  assert.deepEqual(judgeDeal({ ...base, appts: [appt(DISC, 30 * H), appt(DISC, -24 * H)] }), { skip: "future call" });
  assert.deepEqual(judgeDeal({ ...base, kind: "demo", appts: [appt(DEMO, 30 * H), appt(STRAT, -48 * H)] }), { skip: "future call" });
});

test("a cancelled future call does not count as booked", () => {
  const r = judgeDeal({ ...base, appts: [appt(DISC, 30 * H), appt(DISC, -24 * H, "cancelled")] });
  assert.ok("stuck" in r);
});

test("disqualified, client, test → skipped", () => {
  assert.deepEqual(judgeDeal({ ...base, tags: ["Disqualified"], appts: [appt(DISC, 30 * H)] }), { skip: "disqualified" });
  assert.deepEqual(judgeDeal({ ...base, tags: ["closed"], appts: [appt(DISC, 30 * H)] }), { skip: "client" });
  assert.deepEqual(judgeDeal({ ...base, isClient: true, appts: [appt(DISC, 30 * H)] }), { skip: "client" });
  assert.deepEqual(judgeDeal({ ...base, name: "Claude Test B", appts: [appt(DISC, 30 * H)] }), { skip: "test" });
});

test("demo deal judged on the DEMO call, not the old discovery", () => {
  assert.deepEqual(judgeDeal({ ...base, kind: "demo", appts: [appt(DISC, 100 * H)] }), { skip: "no call on calendar" });
  const r = judgeDeal({ ...base, kind: "demo", appts: [appt(DISC, 100 * H), appt(DEMO, 20 * H)] });
  assert.ok("stuck" in r && r.stuck.calendarId === DEMO);
});

test("deleted / invalid appointments ignored; older than 30 days left out", () => {
  assert.deepEqual(judgeDeal({ ...base, appts: [appt(DISC, 10 * H, "invalid"), appt(DISC, 20 * H, "confirmed", { deleted: true })] }), { skip: "no call on calendar" });
  assert.deepEqual(judgeDeal({ ...base, appts: [appt(DISC, 31 * 24 * H)] }), { skip: "older than 30 days" });
});
