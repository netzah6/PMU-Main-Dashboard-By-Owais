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

test("coachSplit: every booked person lands in one coach row, rows add up", async () => {
  const { coachSplit } = await import("./qs-blasts");
  const p = (id: string) => ({ id, name: id });
  const rows = coachSplit({ refreshedAt: "", booked: 3, closed: 1, people: { booked: [p("a"), p("b"), p("c")], closed: [p("b")], noProof: [] } },
    (id) => ({ a: "Stephanie", b: "Viridiana", c: "Stephanie" } as Record<string, string>)[id]);
  assert.deepEqual(rows, [{ coach: "Stephanie", booked: 2, closed: 0 }, { coach: "Viridiana", booked: 1, closed: 1 }]);
});
