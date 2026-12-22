import { test } from "node:test";
import assert from "node:assert/strict";
import { blastRow, qsClosed, wholePool, newSignups, pastClients, BLASTS, QS_CAL, type BlastPerson } from "./qs-blasts";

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

test("whole pool: each person once, latest answer wins, follow-ups and quiet", () => {
  const bf2 = BLASTS.find((b) => b.key === "bf2")!;
  const nr = BLASTS.find((b) => b.key === "nr")!;
  const a = P("a", [out("2026-11-24T18:00:00Z", "Black Friday"), inb("2026-11-24T19:00:00Z", "stop"), out("2026-12-17T18:00:00Z", "Are you taking new brow clients in January?"), inb("2026-12-17T19:00:00Z", "yes how much?")]);
  const b = { ...P("b", [out("2026-11-24T18:00:00Z", "Black Friday")]), tags: ["ppa ai on"] };
  const c = P("c", [out("2026-11-24T18:00:00Z", "Black Friday")]);
  const d = P("d", [out("2026-12-17T18:00:00Z", "taking new brow clients in January")]); // current campaign, 1 of 3 texts sent
  const w = wholePool({ bf2: blastRow(bf2, [a, b, c]), nr: blastRow(nr, [a, d]) });
  assert.equal(w.pool, 4);
  assert.equal(w.replied, 1);
  assert.equal(w.positive, 1); // her latest answer was yes
  assert.equal(w.negative, 0);
  assert.deepEqual(w.people.follow.map((p) => p.id), ["b", "d"]); // a replied and has no AI on: not followed
  assert.deepEqual(w.people.quiet.map((p) => p.id), ["c"]);
});

test("coachSplit: every booked person lands in one coach row, rows add up", async () => {
  const { coachSplit } = await import("./qs-blasts");
  const p = (id: string) => ({ id, name: id });
  const rows = coachSplit({ refreshedAt: "", booked: 3, closed: 1, people: { booked: [p("a"), p("b"), p("c")], closed: [p("b")], noProof: [] } },
    (id) => ({ a: "Stephanie", b: "Viridiana", c: "Stephanie" } as Record<string, string>)[id]);
  assert.deepEqual(rows, [{ coach: "Stephanie", booked: 2, closed: 0 }, { coach: "Viridiana", booked: 1, closed: 1 }]);
});

test("new sign-ups: signed or first launch after the date; anyone with an earlier launch call is not new", () => {
  const since = Date.parse("2026-11-19T08:00:00Z"), d = (s: string) => Date.parse(s);
  const r = newSignups([
    { id: "a", name: "Signed QS", signedAt: d("2026-12-04T12:00:00Z"), launches: [d("2026-12-08T17:00:00Z")] },
    { id: "b", name: "Launch only", signedAt: null, launches: [d("2026-11-30T17:00:00Z")] },
    { id: "c", name: "Switcher", signedAt: d("2026-12-09T12:00:00Z"), launches: [d("2025-10-09T17:00:00Z")] },
    { id: "d", name: "Old client", signedAt: d("2026-02-09T12:00:00Z"), launches: [] },
    { id: "e", name: "Signed on the day", signedAt: d("2026-11-19T12:00:00Z"), launches: [] },
    { id: "a", name: "Signed QS", signedAt: d("2026-12-04T12:00:00Z"), launches: [] },
  ], new Set(["a"]), since);
  assert.equal(r.count, 3);
  assert.equal(r.fromQs, 1);
  assert.deepEqual(r.people.map((p) => p.id).sort(), ["a", "b", "e"]);
  assert.match(r.people.find((p) => p.id === "b")!.note!, /^launch call 11\/30\/2026/);
});

test("past clients: came back = texted by win-back AND marked came back; every past client listed once", () => {
  const r = pastClients([
    { contact_id: "a", owner_name: "Ann", outcome: "won", batch_no: 1, replied_at: "2026-10-23T22:31:20Z" },
    { contact_id: "b", owner_name: "Bea", outcome: "won", batch_no: null, replied_at: null }, // marked by hand, never texted
    { contact_id: "c", owner_name: "Cat", outcome: "lost", batch_no: 2, replied_at: null },
    { contact_id: null, owner_name: "No id", outcome: null, batch_no: null, replied_at: null },
    { contact_id: "a", owner_name: "Ann dup", outcome: null, batch_no: null, replied_at: null },
  ]);
  assert.equal(r.total, 5);
  assert.deepEqual(r.all.map((p) => p.id), ["a", "b", "c"]);
  assert.deepEqual(r.cameBack.map((p) => p.id), ["a"]);
  assert.match(r.cameBack[0].note ?? "", /came back · answered the win-back text 10\/23\/2026/);
});
