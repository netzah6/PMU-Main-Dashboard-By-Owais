/* Sales tab discovery numbers + morning Slack text: pure rules.
   Run: npx tsx --test src/lib/disc-calendar-stats.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { realTalk, outcomeOf, computeStats, pickNoAnswer, isTestName, type Booking, type CallMsg } from "./disc-calendar-stats";
import { buildText, buildMessages, yesterdays, testText, withTag, properName } from "./disc-unmarked-slack";

const NOW = Date.parse("2026-12-17T20:00:00Z");
const b = (id: string, contactId: string, startTime: string, appointmentStatus: string, calendarId = "sM5ENt37b5MGwKDOSOrl"): Booking => ({ id, contactId, startTime, appointmentStatus, calendarId });
const call = (dateAdded: string, duration: number): CallMsg => ({ messageType: "TYPE_CALL", direction: "outbound", dateAdded, meta: { call: { duration } } });

describe("realTalk", () => {
  const start = Date.parse("2026-12-10T18:00:00Z");
  it("60 s+ call near the start counts", () => assert.equal(realTalk([call("2026-12-10T18:02:00Z", 300)], start), true));
  it("short ring does not", () => assert.equal(realTalk([call("2026-12-10T18:02:00Z", 20)], start), false));
  it("talk 2 days later does not", () => assert.equal(realTalk([call("2026-12-12T18:02:00Z", 300)], start), false));
});

describe("outcomeOf", () => {
  it("statuses", () => {
    assert.equal(outcomeOf(b("1", "c", "2026-12-10T18:00:00Z", "noshow"), false, NOW), "missed");
    assert.equal(outcomeOf(b("1", "c", "2026-12-10T18:00:00Z", "showed"), false, NOW), "held");
    assert.equal(outcomeOf(b("1", "c", "2026-12-10T18:00:00Z", "cancelled"), false, NOW), "cancelled");
    assert.equal(outcomeOf(b("1", "c", "2026-12-10T18:00:00Z", "confirmed"), true, NOW), "held");
    assert.equal(outcomeOf(b("1", "c", "2026-12-10T18:00:00Z", "confirmed"), false, NOW), "notMarked");
    assert.equal(outcomeOf(b("1", "c", "2026-12-20T18:00:00Z", "confirmed"), false, NOW), "upcoming");
  });
});

describe("computeStats", () => {
  it("counts a miss, the new call and the show on it, and a demo after a held call", () => {
    const all = [
      b("a1", "A", "2026-12-01T18:00:00Z", "noshow"),
      b("a2", "A", "2026-12-05T18:00:00Z", "showed"),
      b("b1", "B", "2026-12-02T18:00:00Z", "confirmed"),
      b("c1", "C", "2026-12-03T18:00:00Z", "cancelled"),
      b("d1", "D", "2026-12-04T18:00:00Z", "confirmed"),
    ];
    const demos = [b("x", "A", "2026-12-08T18:00:00Z", "confirmed", "8N5925C8NxX7E0Cbw1oF")];
    const s = computeStats(all, all, demos, (x) => x.id === "b1", NOW);
    const want = { booked: 5, people: 4, held: 2, heldMarked: 1, heldTalk: 1, missed: 1, notMarked: 1, cancelled: 1, rebooked: 1, showedOnNew: 1, heldToDemo: 1, showUp: 50 };
    for (const [k, v] of Object.entries(want)) assert.equal(s[k as keyof typeof s], v, k);
  });
});

describe("morning Slack text", () => {
  it("one message per person, own calls only, nobody with none", () => {
    const list = [
      { name: "Ana", at: "2026-12-16T18:00:00Z", talked: true, who: "Jennifer" },
      { name: "Bea", at: "2026-12-16T22:30:00Z", talked: false, who: "Jennifer" },
      { name: "Cy", at: "2026-12-16T20:00:00Z", talked: false, who: "Nicolas" },
      { name: "Old", at: "2026-12-14T18:00:00Z", talked: false, who: "Jennifer" },
    ];
    assert.deepEqual(yesterdays(list, NOW).map((u) => u.name), ["Ana", "Cy", "Bea"]);
    const ms = buildMessages(list, NOW);
    assert.deepEqual(ms.map((m) => [m.person, m.calls]), [["Jennifer", 2]]);
    assert.equal(ms[0].text, "Good morning 👋\nPlease mark these 2 calls from Wed 12/16:\n\n• Ana · 10:00 AM → ✅ Showed\n• Bea · 2:30 PM → Showed or No-show?\n\nThank you!");
    assert.ok(!ms[0].text.includes("Cy"));
    assert.equal(buildText("Diego", [], NOW), null);
  });
  it("demos go to the person they are assigned to, in their own part", () => {
    const list = [
      { name: "Ana", at: "2026-12-16T18:00:00Z", talked: true, who: "Jennifer", kind: "discovery" as const },
      { name: "Dee", at: "2026-12-16T19:00:00Z", talked: false, who: "Jennifer", kind: "demo" as const },
      { name: "Eve", at: "2026-12-16T21:00:00Z", talked: false, who: "Diego", kind: "demo" as const },
    ];
    const ms = buildMessages(list, NOW);
    assert.deepEqual(ms.map((m) => [m.person, m.calls]), [["Jennifer", 2], ["Diego", 1]]);
    assert.ok(ms[0].text.includes("• Dee · 11:00 AM → Showed or No-show?"));
    assert.ok(ms[1].text.startsWith("Good morning 👋\nPlease mark this call from Wed 12/16:\n\n• Eve · 1:00 PM → Showed or No-show?"));
    assert.ok(!/PT|Sales tab/.test(ms[0].text + ms[1].text));
  });
  it("names in proper case; mixed case kept", () => {
    assert.equal(properName("samaher saad"), "Samaher Saad");
    assert.equal(properName("MARY-ANN O'NEIL"), "Mary-Ann O'Neil");
    assert.equal(properName("DeShawn McKay"), "DeShawn McKay");
  });
});

describe("replied, no answer yet", () => {
  it("keeps only unanswered no-show replies, drops stops / no / clients / booked / too fresh", () => {
    const at = (min: number) => NOW - min * 60_000;
    const c = (contactId: string, body: string, min: number, tags = ["noshow disc ai"]) => ({ contactId, fullName: contactId, lastMessageDate: at(min), lastMessageBody: body, lastMessageDirection: "inbound", tags });
    const list = pickNoAnswer([
      c("keep", "?", 60), c("fresh", "yes", 10), c("stop", "STOP", 60), c("no", "No.", 60), c("wrong", "wrong number", 60),
      c("client", "hi", 60, ["noshow disc ai", "closed"]), c("booked", "ok", 60), c("other", "hi", 60, ["discovery"]),
      c("old", "hi", 60 * 24 * 20), c("outreach", "Who is this", 90, ["noshow outreach start"]),
    ], new Set(["booked"]), NOW);
    assert.deepEqual(list.map((x) => x.contactId), ["keep", "outreach"]);
  });
});

describe("replied, no answer yet", () => {
  it("keeps only unanswered no-show replies, drops stops / no / clients / booked / too fresh", () => {
    const at = (min: number) => NOW - min * 60_000;
    const c = (contactId: string, body: string, min: number, tags = ["noshow disc ai"]) => ({ contactId, fullName: contactId, lastMessageDate: at(min), lastMessageBody: body, lastMessageDirection: "inbound", tags });
    const list = pickNoAnswer([
      c("keep", "?", 60), c("fresh", "yes", 10), c("stop", "STOP", 60), c("no", "No.", 60), c("wrong", "wrong number", 60),
      c("client", "hi", 60, ["noshow disc ai", "closed"]), c("booked", "ok", 60), c("other", "hi", 60, ["discovery"]),
      c("old", "hi", 60 * 24 * 20), c("outreach", "Who is this", 90, ["noshow outreach start"]),
    ], new Set(["booked"]), NOW);
    assert.deepEqual(list.map((x) => x.contactId), ["keep", "outreach"]);
  });
});

describe("Slack test message", () => {
  it("is clearly marked and works with no calls", () => {
    assert.ok(testText("Diego", undefined).startsWith("TEST from the dashboard, nothing to do:\nGood morning Diego"));
    assert.ok(testText("Jennifer", "Good morning Jennifer 👋 2 …").endsWith("Good morning Jennifer 👋 2 …"));
  });
});

it("shared-channel message starts with the person's tag", () => {
  assert.equal(withTag("U0B104T935G", "Good morning"), "<@U0B104T935G> Good morning");
});

describe("isTestName", () => {
  it("skips test contacts, keeps real names", () => {
    for (const n of ["Test", "X Test Ignore", "Tina Test Ignore", "ZZ TEST Same Channel (Claude)", "Testing", "TEST stop check 2 (Chloe)"]) assert.equal(isTestName(n), true, n);
    for (const n of ["Tessa Brown", "Maria Testa", "Celeste", "Contessa", "Ignacia", "", undefined]) assert.equal(isTestName(n), false, String(n));
  });
});
