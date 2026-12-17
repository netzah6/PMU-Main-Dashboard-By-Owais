import { test } from "node:test";
import assert from "node:assert/strict";
import { outreachRow, isBlocked, type OutreachGroup, type OutreachPerson } from "./outreach-box";

const G: OutreachGroup = { key: "t", name: "t", tag: "t", start: "2026-12-17T00:00:00Z", firstText: "never got to have our call" };
const CAL = new Set(["disc"]);
const out = (status: string, at = "2026-12-17T18:00:00Z", body = "Hi Ann, we never got to have our call") => ({ direction: "outbound", messageType: "TYPE_SMS", status, dateAdded: at, body });
const inb = (body: string, at = "2026-12-17T19:00:00Z") => ({ direction: "inbound", messageType: "TYPE_SMS", dateAdded: at, body });
const p = (x: Partial<OutreachPerson>): OutreachPerson => ({ contactId: Math.random().toString(), blocked: false, msgs: [], bookings: [], ...x });

test("counts reached, waiting, replied, booked, showed, stops", () => {
  const r = outreachRow(G, [
    p({ msgs: [out("delivered")] }), // reached
    p({ msgs: [out("pending")] }), // waiting
    p({ msgs: [out("delivered", "2026-12-17T18:00:00Z", "Reminder: your call is at 12")] }), // other text only → waiting
    p({ msgs: [out("delivered", "2026-12-10T18:00:00Z")] }), // old text only → waiting
    p({ msgs: [out("delivered"), inb("yes please")], bookings: [{ calendarId: "disc", dateAdded: "2026-12-17 12:00:00", appointmentStatus: "showed" }] }),
    p({ msgs: [out("delivered"), inb("STOP")] }), // stop by text
    p({ blocked: true }), // blocked, never reached
    p({ bookings: [{ calendarId: "disc", dateAdded: "2026-12-10 12:00:00", appointmentStatus: "confirmed" }] }), // old booking
    p({ bookings: [{ calendarId: "other", dateAdded: "2026-12-17 12:00:00" }] }), // not a sales calendar
  ], CAL);
  assert.deepEqual({ ...r, key: undefined, name: undefined, tag: undefined, start: undefined }, { key: undefined, name: undefined, tag: undefined, start: undefined, inGroup: 8, takenOut: 1, bookedCancelled: 0, reached: 3, waiting: 5, replied: 2, booked: 1, showed: 1, stops: 1 });
});

test("a cancelled booking is not booked (shown apart); invalid is neither", () => {
  const r = outreachRow(G, [
    p({ bookings: [{ calendarId: "disc", dateAdded: "2026-12-17 09:00:00", appointmentStatus: "cancelled" }] }),
    p({ bookings: [{ calendarId: "disc", dateAdded: "2026-12-17 09:00:00", appointmentStatus: "invalid" }] }),
  ], CAL);
  assert.equal(r.booked, 0);
  assert.equal(r.bookedCancelled, 1);
});

test("people pulled out by hand do not count in the group", () => {
  const r = outreachRow({ ...G, takenOut: ["x"] }, [p({ contactId: "x" }), p({ msgs: [out("delivered")] })], CAL);
  assert.equal(r.inGroup, 1); assert.equal(r.takenOut, 1); assert.equal(r.waiting, 0);
});

test("text block from STOP (permanent) counts as blocked", () => {
  assert.equal(isBlocked({ id: "a", dndSettings: { SMS: { status: "permanent" } } }), true);
  assert.equal(isBlocked({ id: "a", dndSettings: { SMS: { status: "inactive" } } }), false);
  assert.equal(isBlocked({ id: "a", dnd: true }), true);
});
