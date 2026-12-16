/* Old-lead offer texts: pure rules. Nothing leaves this machine.
   Run: npx tsx --test src/lib/old-lead-offer.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { smsSegments } from "./pick-sms";
import { STUDIOS, areaWords, ourLabels, recentContact, repliedSince, sendWindowOpen, text1, text2, text2Due } from "./old-lead-offer";

const ET = "America/New_York";
test("approved words (plan 12/15, owner yes 12/16)", () => {
  assert.equal(text1({ first: "Maria", sender: "Casandra", studio: "Sabby Beauty Brows", offer: "$200 OFF", area: "eyebrows" }),
    "Hi Maria, it's Casandra from Sabby Beauty Brows! I have a few openings in the next 2 weeks, and I can still give you our $200 off on your eyebrows. Reply YES in the next 48 hours and I'll save one for you.");
  assert.equal(text2({ first: "Maria", offer: "$150 OFF" }),
    "Hi Maria, just a reminder: I can still save you a spot with our $150 off until tomorrow. Want it? Just reply YES.");
});
test("only the 5 approved studios", () => {
  assert.deepEqual(Object.values(STUDIOS).map((s) => s.studio).sort(),
    ["Be Browed ATL", "Belisima Brows Orlando", "Naples Beauty", "Permanent Perfection PMU", "Sabby Beauty Brows"]);
  assert.ok(!("dYwyxDQHMeVYzdEkste0" in STUDIOS) && !("bfrgIDvy4mFHwaQ2TOOq" in STUDIOS) && !("IA1ZnIL1ednAz0Q9BII3" in STUDIOS)); // Alluring, Yeni, Sidney (out 12/16)
  assert.equal(STUDIOS.pYkhOKuPdDFCTUo4JcsV.sender, null); // Naples: name comes from settings after Max confirms
});
test("area words", () => {
  assert.equal(areaWords("Eyebrows"), "eyebrows");
  assert.equal(areaWords("Microblading"), "eyebrows");
  assert.equal(areaWords("Eyebrows, Lips"), "eyebrows and lips");
  assert.equal(areaWords(""), "permanent makeup");
  assert.equal(areaWords("Scalp"), "permanent makeup");
});
test("studio hours: Mon–Sat 10–6, no Sunday, no holiday", () => {
  assert.equal(sendWindowOpen(Date.parse("2026-12-16T15:00:00Z"), ET), true);   // Wed 10 AM
  assert.equal(sendWindowOpen(Date.parse("2026-12-16T14:59:00Z"), ET), false);  // 9:59
  assert.equal(sendWindowOpen(Date.parse("2026-12-16T23:00:00Z"), ET), false);  // 6 PM
  assert.equal(sendWindowOpen(Date.parse("2026-12-20T16:00:00Z"), ET), false);  // Sunday
  assert.equal(sendWindowOpen(Date.parse("2026-12-24T16:00:00Z"), ET), false);  // Christmas Eve
});
test("text 2 only the next studio day", () => {
  const t1 = Date.parse("2026-12-16T16:00:00Z"); // Wed 11 AM ET
  assert.equal(text2Due(t1, Date.parse("2026-12-16T22:00:00Z"), ET), "wait");
  assert.equal(text2Due(t1, Date.parse("2026-12-17T14:00:00Z"), ET), "wait");    // Thu 9 AM
  assert.equal(text2Due(t1, Date.parse("2026-12-17T16:00:00Z"), ET), "now");
  assert.equal(text2Due(t1, Date.parse("2026-12-17T23:30:00Z"), ET), "missed");  // Thu 6:30 PM
  assert.equal(text2Due(t1, Date.parse("2026-12-18T16:00:00Z"), ET), "missed");
  const sat = Date.parse("2026-12-19T16:00:00Z");
  assert.equal(text2Due(sat, Date.parse("2026-12-20T16:00:00Z"), ET), "missed"); // Sunday → no text 2
  const wed23 = Date.parse("2026-12-23T16:00:00Z");
  assert.equal(text2Due(wed23, Date.parse("2026-12-24T16:00:00Z"), ET), "missed"); // Christmas Eve
});

test("text 1 is 2 parts, text 2 is 1 part (plain letters)", () => {
  const t = text1({ first: "Maria", sender: "Casandra", studio: "Sabby Beauty Brows", offer: "$200 OFF", area: "eyebrows" });
  assert.deepEqual([smsSegments(t).unicode, smsSegments(t).segments], [false, 2]);
  assert.equal(smsSegments(text2({ first: "Maria", offer: "$200 OFF" })).segments, 1);
});

test("30-day quiet + replied checks do not depend on message order", () => {
  const now = Date.parse("2026-12-16T16:00:00Z"), D = 86400_000;
  const old = Array.from({ length: 150 }, (_, i) => ({ at: now - (40 + i) * D, dir: "outbound", type: "TYPE_SMS" }));
  const lastWeek = { at: now - 7 * D, dir: "outbound", type: "TYPE_SMS" };
  // a text last week hidden at the END of a long oldest-last list, or at the start
  assert.equal(recentContact([...old, lastWeek], now), true);
  assert.equal(recentContact([lastWeek, ...old], now), true);
  assert.equal(recentContact(old, now), false);
  assert.equal(recentContact([{ at: NaN, dir: "inbound", type: "TYPE_SMS" }], now), true); // unreadable date = not quiet
  const reply = { at: now - 2 * 3600_000, dir: "inbound", type: "TYPE_SMS" };
  assert.equal(repliedSince([...old, reply], now - D), true);
  assert.equal(repliedSince([reply, ...old], now - D), true);
  assert.equal(repliedSince(old, now - D), false);
});

test("both labels are added: offer rules + wake check", () => {
  assert.deepEqual(ourLabels({ label: "win back offer", wakeLabel: "win back" }), ["win back offer", "win back"]);
  assert.deepEqual(ourLabels({ label: "win back", wakeLabel: "win back" }), ["win back"]);
});
