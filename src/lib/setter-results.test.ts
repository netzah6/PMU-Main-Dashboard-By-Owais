import { test } from "node:test";
import assert from "node:assert/strict";
import { monthResults, type CalEvent } from "./setter-results";

const DISC = "sM5ENt37b5MGwKDOSOrl", DEMO = "8N5925C8NxX7E0Cbw1oF", J = "J", NOW = Date.parse("2026-12-21T12:00:00Z");

test("discoveries: hers only, held = not no-show/cancelled/invalid, future not due", () => {
  const ev: CalEvent[] = [
    { id: "1", calendarId: DISC, assignedUserId: J, startTime: "2026-11-10T10:00:00-08:00", appointmentStatus: "confirmed" },
    { id: "2", calendarId: DISC, assignedUserId: J, startTime: "2026-11-11T10:00:00-08:00", appointmentStatus: "noshow" },
    { id: "3", calendarId: DISC, assignedUserId: J, startTime: "2026-11-12T10:00:00-08:00", appointmentStatus: "invalid" },
    { id: "3", calendarId: DISC, assignedUserId: J, startTime: "2026-11-12T10:00:00-08:00", appointmentStatus: "invalid" }, // same booking twice
    { id: "4", calendarId: DISC, assignedUserId: "other", startTime: "2026-11-12T10:00:00-08:00" },
    { id: "5", calendarId: DISC, assignedUserId: J, startTime: "2026-12-28T10:00:00-08:00", appointmentStatus: "confirmed" },
    { id: "6", calendarId: DISC, assignedUserId: J, startTime: "2026-11-13T10:00:00-08:00", deleted: true },
  ];
  const r = monthResults(ev, J, "2026-05", NOW);
  assert.deepEqual(r["2026-11"], { discBooked: 3, discDue: 3, discHeld: 1, discInvalid: 1, demosBooked: 0, demoDue: 0, demoNoShow: 0, demoCancelled: 0 });
  assert.equal(r["2026-12"].discBooked, 1);
  assert.equal(r["2026-12"].discDue, 0);
});

test("demos: booked by the day she made it, show rate by demo month", () => {
  const ev: CalEvent[] = [
    { id: "a", calendarId: DEMO, createdBy: { userId: J }, dateAdded: "2026-11-30T20:00:00Z", startTime: "2026-12-02T10:00:00-08:00", appointmentStatus: "noshow" },
    { id: "b", calendarId: DEMO, createdBy: { userId: J }, dateAdded: "2026-12-01T09:00:00Z", startTime: "2026-12-03T10:00:00-08:00", appointmentStatus: "showed" }, // 1 AM PT 12/1 → December
    { id: "c", calendarId: DEMO, createdBy: { userId: "other" }, dateAdded: "2026-12-01T20:00:00Z", startTime: "2026-12-03T10:00:00-08:00" },
  ];
  const r = monthResults(ev, J, "2026-05", NOW);
  assert.equal(r["2026-11"].demosBooked, 1);
  assert.equal(r["2026-12"].demosBooked, 1);
  assert.equal(r["2026-12"].demoDue, 2);
  assert.equal(r["2026-12"].demoNoShow, 1);
});
