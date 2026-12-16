/* "Stuck after call" rule (owner 12/13/2026). Nothing leaves this machine.
   Run: npx tsx --test src/lib/stuck-after-call.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ptLocalMs } from "./ghl-local-time";
import { judgeDeal, recapText, waitingKind, type StuckItem } from "./stuck-after-call";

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

// Live stage names of the 💸 SALES PIPELINE, read from GHL 12/13/2026 after
// the two reschedule stages were added.
const LIVE_STAGES = ["🚨 New Leads", "🔥 Hot Leads ", "⏳Short Term Nurture", "👀 Discovery Call REQUESTED", "📞 Discovery Call CONFIRMED",
  "🔁 Discovery - Reschedule", "❌ Discovery - Cancelled ", "👎 Discovery - No show ", "☹️ Didn't Convert", "✅ Demo - Booked ", "🔁 Demo - Reschedule",
  "❌ Demo - Cancelled", "👎 Demo - No Show", "😭 Showed - Didn't Close", "🫠 Didn't Close (Follow-Up Messages)", "🔕 Strategy Booked (No Messages) ",
  "🤷🏻‍♀️ Don't have money ", "⚡ Quick Start Booked", "💰 Paid Deposit", "🎉 Closed Paying Client", "🤝 Closed - Custom Price",
  "🧾 Pay Per Appointment Closed", "⏰ Long Term Nurture", "🛑 DISQUALIFIED"];

test("only the 3 waiting stages are read; every other stage (reschedule too) = moved", () => {
  const waiting = LIVE_STAGES.filter((s) => waitingKind(s));
  assert.deepEqual(waiting.map((s) => s.trim()), ["👀 Discovery Call REQUESTED", "📞 Discovery Call CONFIRMED", "✅ Demo - Booked"]);
});

test("deal moved to a reschedule stage leaves the list on the next check", () => {
  // The check only reads deals whose stage is a waiting stage, so the same
  // stuck deal drops out once its stage is a reschedule stage.
  const deal = (stage: string) => ({ stage, appts: [appt(DISC, 30 * H)] });
  const listed = (d: ReturnType<typeof deal>) => {
    const kind = waitingKind(d.stage);
    return !!kind && "stuck" in judgeDeal({ ...base, kind, appts: d.appts });
  };
  assert.equal(listed(deal("📞 Discovery Call CONFIRMED")), true);
  assert.equal(listed(deal("🔁 Discovery - Reschedule")), false);
  assert.equal(listed({ stage: "✅ Demo - Booked ", appts: [appt(DEMO, 30 * H)] }), true);
  assert.equal(listed({ stage: "🔁 Demo - Reschedule", appts: [appt(DEMO, 30 * H)] }), false);
});

const item = (kind: "discovery" | "demo", name: string, hoursAgo: number, assigned: string): StuckItem => ({
  key: name, kind, oppId: name, contactId: name, name, stage: "x", assigned, apptStatus: "confirmed",
  callAt: new Date(NOW - hoursAgo * H).toISOString(), callEndedAt: new Date(NOW - hoursAgo * H).toISOString(),
});

test("Sunday text: counts, who, longest-stuck names first, max 3", () => {
  const t = recapText([
    item("discovery", "anna lee", 20, "Jennifer Roman"), item("discovery", "Bea Cruz", 40, "Jennifer Roman"),
    item("discovery", "Cleo Dunn", 140, "Jennifer Roman"), item("discovery", "Dora Eng", 210, "Jennifer Roman"),
    item("demo", "eva fox", 130, "Diego Ruiz Mendoza"),
  ], NOW);
  assert.equal(t, [
    "Sales recap 12/13: 5 leads had their call but the stage was not updated.",
    "Discovery: 4 (Jennifer) - Dora Eng, Cleo Dunn, Bea Cruz +1 more",
    "Demo: 1 (Diego) - Eva Fox",
    "Full list: Sales tab.",
  ].join("\n"));
  assert.match(recapText([], NOW), /nobody is stuck/);
});

test("contact list times are Pacific: a call later the same day is never stuck (12/15 bug)", () => {
  // NOW = 12/13 12:00 PM PT. Call today at 3:00 PM PT, written the way the
  // contact appointment list gives it (no offset). Read as UTC it was 7 AM PT,
  // i.e. "ended 4.5 h ago" → wrongly stuck.
  const later = { id: "x", calendarId: DISC, startTime: "2026-12-13 15:00:00", endTime: "2026-12-13 15:15:00", appointmentStatus: "confirmed" };
  const earlier = { id: "y", calendarId: DISC, startTime: "2026-12-12 09:00:00", endTime: "2026-12-12 09:15:00", appointmentStatus: "confirmed" };
  assert.deepEqual(judgeDeal({ ...base, appts: [later] }), { skip: "future call" });
  assert.deepEqual(judgeDeal({ ...base, appts: [earlier, later] }), { skip: "future call" });
  const r = judgeDeal({ ...base, appts: [earlier] });
  assert.ok("stuck" in r && Date.parse(new Date(ptLocalMs(r.stuck.startTime)).toISOString()) === Date.parse("2026-12-12T09:00:00-08:00"));
});
