import { test } from "node:test";
import assert from "node:assert/strict";
import { blastRow, qsClosed, BLASTS, QS_CAL, type BlastPerson } from "./qs-blasts";

const bf1 = BLASTS.find((b) => b.key === "bf1")!;
const out = (at: string, body: string) => ({ direction: "outbound", messageType: "TYPE_SMS", dateAdded: at, body });
const inb = (at: string, body: string) => ({ direction: "inbound", messageType: "TYPE_SMS", dateAdded: at, body });
const P = (id: string, msgs: BlastPerson["msgs"], appts: BlastPerson["appts"] = [], signedAt: number | null = null) => ({ id, name: id, msgs, appts, signedAt });

test("blast line: sent / replied / mood / booked / closed, reply counted once", () => {
  const r = blastRow(bf1, [
    P("a", [out("2026-11-17T18:00:00Z", "Want more brow clients from Black Friday?"), inb("2026-11-17T19:00:00Z", "yes how much?")],
      [{ calendarId: QS_CAL, dateAdded: "2026-11-30T18:00:00Z", appointmentStatus: "confirmed" }], Date.parse("2026-12-01T12:00:00Z")),
    P("b", [out("2026-11-17T18:00:00Z", "Black Friday ads"), inb("2026-11-17T20:00:00Z", "stop")]),
    // reply after the NEXT blast reached her belongs to that blast, not this one
    P("c", [out("2026-11-17T18:00:00Z", "Black Friday"), out("2026-12-03T18:00:00Z", "Want more brow clients in December?"), inb("2026-12-03T19:00:00Z", "yes")]),
    P("d", [out("2026-10-01T18:00:00Z", "Black Friday early")]), // text before the blast: not in it
  ]);
  assert.equal(r.sent, 3);
  assert.equal(r.replied, 2);
  assert.equal(r.positive, 1);
  assert.equal(r.negative, 1);
  assert.equal(r.booked, 1);
  assert.equal(r.closed, 1);
  assert.equal(r.people.closed[0].id, "a");
});

test("Quick Start total: signed proof only, cancelled-only not counted", () => {
  const c = qsClosed([
    P("s", [], [{ calendarId: QS_CAL, dateAdded: "2026-12-14T17:00:00Z", appointmentStatus: "confirmed" }], Date.parse("2026-12-12T12:00:00Z")),
    P("n", [], [{ calendarId: QS_CAL, dateAdded: "2026-12-15T17:00:00Z", appointmentStatus: "confirmed" }]),
    P("x", [], [{ calendarId: QS_CAL, dateAdded: "2026-12-04T17:00:00Z", appointmentStatus: "cancelled" }], Date.parse("2026-12-04T12:00:00Z")),
    P("old", [], [{ calendarId: QS_CAL, dateAdded: "2026-12-18T17:00:00Z", appointmentStatus: "confirmed" }], Date.parse("2026-09-06T12:00:00Z")),
  ]);
  assert.equal(c.booked, 3);
  assert.equal(c.closed, 1);
  assert.deepEqual(c.people.noProof.map((p) => p.id), ["n", "old"]);
});

test("booking time from the contact list is Pacific local (no offset), not UTC", () => {
  const ai = BLASTS.find((b) => b.key === "aiOffer")!;
  const bfwb = BLASTS.find((b) => b.key === "bfwb")!;
  const p = P("ap", [out("2026-11-19T18:59:50Z", "Quick one before Black Friday"), out("2026-12-14T17:06:30Z", "Since the monthly plan wasn't the right fit")],
    [{ calendarId: QS_CAL, dateAdded: "2026-12-14 09:26:58", appointmentStatus: "confirmed" }]); // = 17:26 UTC, after the AI offer text
  assert.equal(blastRow(bfwb, [p]).booked, 0);
  assert.equal(blastRow(ai, [p]).booked, 1);
});
