/* Sales tab Quick Start picture rules (owner 12/22/2026). Nothing leaves this machine.
   Run: npx tsx --test src/lib/qs-picture.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { g2Kind, pathStep, nsKind, type Opp, type Msg } from "./qs-picture";

const NOW = Date.parse("2026-12-22T20:00:00Z");
const opp = (stage: string, status = "open"): Opp => ({ id: "o", contactId: "c1", stage, status });
const g2 = (over: Partial<Parameters<typeof g2Kind>[0]> = {}) => g2Kind({ contactId: "c1", opps: [opp("🤝 Showed - Didn't Close")], tags: [], phone: "+15551234567", email: "a@b.com", blocked: false, offeredIds: new Set(), runningIds: new Set(), clients: [], ...over });

test("group 2 kinds, in order", () => {
  assert.equal(g2().kind, "ready");
  assert.equal(g2({ clients: [{ phone: "5551234567", email: "", contactId: "", current: true }] }).kind, "client");
  assert.equal(g2({ clients: [{ phone: "5551234567", email: "", contactId: "", current: false }] }).kind, "pastClient");
  assert.equal(g2({ pastIds: new Set(["c1"]) }).kind, "pastClient");
  assert.equal(g2({ blocked: true }).kind, "stop");
  assert.equal(g2({ opps: [opp("🤝 Showed - Didn't Close"), opp("❌ DISQUALIFIED")] }).kind, "stop");
  assert.deepEqual(g2({ offeredIds: new Set(["c1"]), runningIds: new Set(["c1"]) }), { kind: "offered", running: true });
  assert.deepEqual(g2({ tags: ["ppa ai on"] }), { kind: "offered", running: false });
  assert.equal(g2({ phone: "+447700900123" }).kind, "noUs");
});

const out = (at: string, b: string, src = "workflow"): Msg => ({ d: "outbound", t: "TYPE_SMS", at, b, src });
const inb = (at: string, b: string): Msg => ({ d: "inbound", t: "TYPE_SMS", at, b, src: "app" });

test("path steps", () => {
  const t1 = out("2026-12-17T17:00:00Z", "Hi Ann, are you taking new brow clients in January?");
  const t2 = out("2026-12-21T17:00:00Z", "Hey Ann, we still have a few spots open in your area");
  assert.equal(pathStep("nr", [t1], [], false, NOW).step, "wait1");
  assert.equal(pathStep("nr", [t1, t2], [], false, NOW).step, "wait2");
  assert.equal(pathStep("nr", [t1, t2, out("2026-12-26T17:00:00Z", "Last one from me")], [], false, NOW + 5 * 864e5).step, "last");
  assert.equal(pathStep("aiOffer", [out("2026-12-07T17:00:00Z", "Since the monthly plan wasn't the right fit")], [], false, NOW).step, "last");
  assert.equal(pathStep("nr", [t1, inb("2026-12-18T17:00:00Z", "No thank you")], [], false, NOW).step, "no");
  assert.equal(pathStep("nr", [t1, inb("2026-12-18T17:00:00Z", "STOP")], [], false, NOW).step, "stop");
  const ans = out("2026-12-18T18:00:00Z", "It is...", "app");
  assert.deepEqual(pathStep("nr", [t1, inb("2026-12-18T17:00:00Z", "How much?"), ans], [], false, NOW), { step: "quiet", aiCheckIns: false });
  assert.deepEqual(pathStep("nr", [t1, inb("2026-12-18T17:00:00Z", "How much?"), ans, out("2026-12-20T18:00:00Z", "Just checking in", "app")], [], false, NOW), { step: "quiet", aiCheckIns: true });
  assert.equal(pathStep("nr", [t1, inb("2026-12-22T19:00:00Z", "How much?")], [], false, NOW).step, "talking");
  assert.equal(pathStep("nr", [t1], [{ cal: "AMoGjbDqJENonYdUnJuL", st: "confirmed", add: "2026-12-19T10:00:00Z" }], false, NOW).step, "booked");
});

test("no-show kinds", () => {
  const base = { name: "Ann Lee", tags: [], phone: "+15551234567", email: "", blocked: false, msgs: [] as Msg[], movedAt: "2026-12-01T00:00:00Z", clients: [], contactId: "c1" };
  assert.equal(nsKind({ ...base, name: "Test Lead" }, NOW).kind, "test");
  assert.equal(nsKind({ ...base, futureBooked: true }, NOW).kind, "rebooked");
  assert.equal(nsKind(base, NOW).kind, "never");
  assert.equal(nsKind({ ...base, msgs: [out("2026-12-20T17:00:00Z", "we had a call scheduled")] }, NOW).kind, "inNow");
  assert.equal(nsKind({ ...base, msgs: [out("2026-12-02T17:00:00Z", "we had a call scheduled")] }, NOW).kind, "ended");
  assert.equal(nsKind({ ...base, msgs: [out("2026-12-20T17:00:00Z", "Friendly reminder: your call is in 1 hour")] }, NOW).kind, "never");
  assert.equal(nsKind({ ...base, tags: ["noshow outreach start"] }, NOW).kind, "inNow");
});

test("asked to stop vs only not interested (owner 304)", async () => {
  const { saidInChat } = await import("./qs-picture");
  const inn = (b: string): Msg => ({ d: "inbound", t: "TYPE_SMS", at: "2026-12-01T00:00:00Z", b, src: "app" });
  assert.equal(saidInChat([inn("STOP")]), "stop");
  assert.equal(saidInChat([inn("Please remove me")]), "stop");
  assert.equal(saidInChat([inn("I'm not interested, thanks")]), "notInterested");
  assert.equal(saidInChat([inn("Not interested"), inn("stop")]), "stop");
  assert.equal(saidInChat([inn("Yes send me times")]), undefined);
  assert.equal(nsKind({ name: "A", tags: [], phone: "", email: "", blocked: false, msgs: [inn("not interested right now")], movedAt: "2026-11-01T00:00:00Z", clients: [], contactId: "x" }, NOW).kind, "notInterested");
  assert.equal(nsKind({ name: "A", tags: [], phone: "", email: "", blocked: true, msgs: [inn("not interested")], movedAt: "2026-11-01T00:00:00Z", clients: [], contactId: "x" }, NOW).kind, "stop");
});

test("rebook row next line: early starts + the rest (owner 312)", async () => {
  const { rebookNext } = await import("./stage-box");
  const sent = { a: { d: "2026-12-28", g: "disc" }, b: { d: "2026-12-28", g: "disc" }, c: { d: "2026-12-28", g: "demo" } };
  const line = rebookNext("disc", sent, Date.parse("2026-12-28T16:00:00Z"));
  assert.match(line, /^Next: 2 started Mon, 12\/28/);
  assert.match(line, /the rest start Thu, 01\/07/);
  assert.match(rebookNext("demo", {}, Date.parse("2026-12-28T16:00:00Z")), /^Next: text 1 starts Tue, 01\/05/);
});
