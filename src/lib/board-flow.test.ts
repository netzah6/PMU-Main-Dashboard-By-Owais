/* Sales tab "Sales board in order" rules (owner 12/22/2026). Run: npx tsx --test src/lib/board-flow.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { stageKey, kindOf, nextStep, readChat, qsnsStep, offerNext, cut } from "./board-flow";

const NOW = Date.parse("2026-12-22T23:00:00Z");
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

test("maps every sales stage name", () => {
    assert.equal(stageKey("👎 Discovery - No show"), "dns");
    assert.equal(stageKey("👎 Demo - No Show"), "mns");
    assert.equal(stageKey("🫠 Didn't Close (Follow-Up Messages)"), "dcfu");
    assert.equal(stageKey("😭 Showed - Didn't Close"), "sdc");
    assert.equal(stageKey("🧾 Pay Per Appointment Closed"), "closed");
    assert.equal(stageKey("⏳Short Term Nurture"), "short");
    assert.equal(stageKey("🤷🏻‍♀️ Don't have money"), "money");
  });
test("waiting / in follow-up / no follow-up", () => {
    assert.equal(kindOf({ callAt: ago(-2), la: ago(1) }, NOW), "w");
    assert.equal(kindOf({ callAt: ago(2), la: ago(3) }, NOW), "f");
    assert.equal(kindOf({ la: ago(20) }, NOW), "n");
    assert.equal(kindOf({ la: ago(20), tags: ["noshow outreach start"] }, NOW), "f");
    assert.equal(kindOf({ la: ago(20), tags: ["noshow outreach start", "noshow outreach done"] }, NOW), "n");
  });
test("reminders and her own texts are not a follow-up", () => {
    const c = readChat([
      { d: "outbound", t: "TYPE_SMS", at: ago(2), b: "Friendly reminder: your call is in 1 hour", src: "workflow" },
      { d: "outbound", t: "TYPE_SMS", at: ago(1), b: "hi from Brenda", src: "app" },
      { d: "inbound", t: "TYPE_SMS", at: ago(0.5), b: "  sounds   good ", src: "" },
    ]);
    assert.equal(c.la, ""); assert.equal(c.lo, ago(1)); assert.equal(c.li, ago(0.5)); assert.equal(c.lb, "sounds good");
  });
test("next expected message", () => {
    assert.equal(nextStep("mns", ago(2), undefined, NOW), new Date(Date.parse(ago(2)) + 3 * 86_400_000).toISOString());
    assert.equal(nextStep("mns", ago(2), ago(1), NOW), null); // she replied: the sequence stops
    assert.notEqual(nextStep("short", ago(2), ago(1), NOW), null); // short term does not stop on reply
    assert.equal(nextStep("demo", ago(2), undefined, NOW), null);
    assert.equal(nextStep("ltn", ago(200), undefined, NOW), null); // emails ended
  });
test("Quick Start no-show texts step", () => {
    const mv = ago(5);
    const t = (d: number) => ({ d: "outbound", t: "TYPE_SMS", at: ago(d), b: "x", src: "workflow" });
    assert.equal(qsnsStep([t(5), t(4)], mv, false), "wait2");
    assert.equal(qsnsStep([t(5), t(4), t(1)], mv, false), "last");
    assert.equal(qsnsStep([t(5), { d: "inbound", t: "TYPE_SMS", at: ago(3), b: "ok" }], mv, false), "answered");
    assert.equal(qsnsStep([t(5)], mv, true), "booked");
  });

test("running offer: next planned text", () => {
  const sms = (at: string, b: string) => ({ d: "outbound", t: "TYPE_SMS", at, b, src: "workflow" });
  // #124: text 1 on 12/21 → text 2 four days later (12/25)
  assert.deepEqual(offerNext("t124", [sms("2026-12-21T18:00:00Z", "Hi Ana, it's Nicolas. We now work pay per appointment")], "wait1", undefined, Date.parse("2026-12-22T00:00:00Z")), { n: 2, at: "2026-12-25T18:00:00.000Z" });
  // #107: text 2 on 12/19 → text 3 five days later
  assert.deepEqual(offerNext("nr", [sms("2026-12-16T18:00:00Z", "Are you taking new brow clients in January?"), sms("2026-12-19T18:00:00Z", "We still have a few spots open")], "wait2", undefined, Date.parse("2026-12-22T00:00:00Z")), { n: 3, at: "2026-12-24T18:00:00.000Z" });
  // she replied: nothing more from the offer
  assert.equal(offerNext("nr", [sms("2026-12-16T18:00:00Z", "taking new brow clients in January")], "talking"), null);
  // #124 after text 2: offer done
  assert.equal(offerNext("t124", [sms("2026-12-21T18:00:00Z", "we now work pay per appointment"), sms("2026-12-25T18:00:00Z", "quick follow-up on pay per appointment")], "last"), null);
  // Stephanie's no-reply texts only go Mon–Fri: a Saturday date moves to Monday
  const n = offerNext("aiOffer", [sms("2026-12-08T18:00:00Z", "monthly plan wasn't the right fit"), sms("2026-12-10T18:00:00Z", "We just opened a new program")], "last", undefined, Date.parse("2026-12-12T00:00:00Z"));
  // far past its date: she left the automation → nothing
  assert.equal(offerNext("aiOffer", [sms("2026-12-08T18:00:00Z", "monthly plan wasn't the right fit")], "last", undefined, Date.parse("2026-12-22T00:00:00Z")), null);
  assert.deepEqual(n, { n: 3, at: "2026-12-14T18:00:00.000Z" }); // 12/13 is a Sunday → Monday 12/14
});

test("cut keeps emoji whole (database refuses broken halves)", () => {
  const s = "ab😀cd";
  assert.equal(cut(s, 3), "ab😀");
  assert.equal(cut("x\ud83d", 5), "x");
  assert.equal(cut("a\u0000b", 5), "ab");
});
