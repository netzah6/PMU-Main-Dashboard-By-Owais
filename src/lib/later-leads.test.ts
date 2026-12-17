/* "Later" leads check-back: the approved words, the day rules, the split.
   Run: npx tsx --test src/lib/later-leads.test.ts */
import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { checkBackDay, elevenAm, firstWorkday, laterArm, laterText, LATER_HINT, tagStop, dndOn } from "./later-leads";
import { laterBookScript } from "./later-leads-book";

describe("laterText", () => {
  it("fills the approved words exactly", () => {
    assert.equal(
      laterText("time", { first: "April", name: "Annie", area: "Eyebrows", when: "January" }),
      "Hi April, it's Annie! You mentioned January would be a better time for your Eyebrows 😊 Would you like me to find you a time that works?",
    );
    assert.equal(
      laterText("think", { first: "Kim", name: "Annie", area: "Lips" }),
      "Hi Kim, it's Annie! Just checking in 😊 Are you still thinking about your Lips, or should I close your request for now?",
    );
    assert.equal(
      laterText("last", { first: "Kim", name: "Annie", area: "" }),
      "Hi Kim, it's Annie. I'll keep your request for your permanent makeup saved here. Just text me whenever you're ready 💕",
    );
  });
  it("never guesses the AI's name and needs a month for the time text", () => {
    assert.equal(laterText("think", { first: "Kim", name: " ", area: "Lips" }), null);
    assert.equal(laterText("time", { first: "Kim", name: "Annie", area: "Lips" }), null);
  });
});

describe("days", () => {
  it("January → first workday on/after Jan 5 (2027-01-05 is a Tuesday)", () => {
    assert.deepEqual(checkBackDay("time", "2027-01-05", "2026-12-10"), { ymd: "2027-01-05", when: "January" });
  });
  it("skips weekends and holidays", () => {
    assert.equal(firstWorkday("2026-12-12"), "2026-12-14"); // Sat → Mon
    assert.equal(firstWorkday("2026-12-24"), "2026-12-28"); // Eve, Day, Sat, Sun → Mon
  });
  it("defaults: think +3, money +14, past or far dates refused", () => {
    assert.equal(checkBackDay("think", null, "2026-12-10")?.ymd, "2026-12-14"); // Sun 13 → Mon 14
    assert.equal(checkBackDay("money", null, "2026-12-10")?.ymd, "2026-12-28"); // Thu 24 → Mon 28
    assert.equal(checkBackDay("time", "2026-12-01", "2026-12-10"), null);
    assert.equal(checkBackDay("time", "2027-08-01", "2026-12-10"), null);
    assert.equal(checkBackDay("time", null, "2026-12-10"), null);
  });
  it("her own words when known, else the month", () => {
    assert.equal(checkBackDay("time", "2026-12-28", "2026-12-10", "after Christmas")?.when, "after Christmas");
    assert.equal(checkBackDay("time", "2027-01-05", "2026-12-10", "something odd")?.when, "January");
    assert.equal(checkBackDay("time", "2027-01-05", "2026-12-10", "january")?.when, "January");
  });
  it("11 AM her clock", () => {
    assert.equal(elevenAm("2027-01-05", "America/New_York"), "2027-01-05T16:00:00.000Z");
    assert.equal(elevenAm("2027-01-05", "America/Los_Angeles"), "2027-01-05T19:00:00.000Z");
  });
});

describe("who", () => {
  it("same side for the same phone, both sides exist", () => {
    assert.equal(laterArm("+1 (555) 010-1234"), laterArm("5550101234"));
    const sides = new Set(Array.from({ length: 40 }, (_, i) => laterArm(`55501012${String(i).padStart(2, "0")}`)));
    assert.equal(sides.size, 2);
  });
  it("paid / booked / stop labels are out", () => {
    assert.equal(tagStop(["(v3)", "fanbasis buyer"]), "fanbasis buyer");
    assert.equal(tagStop(["(v3)", "goodbye sent"]), null);
  });
  it("first pass catches the real words seen 12/09", () => {
    for (const s of ["I have to wait till January after the holidays.", "I'll wait a little longer I have to save up the money.", "Can I think about it first .", "I'll get back to you"]) assert.ok(LATER_HINT.test(s), s);
  });
});

test("skips Gina's older-leads list and DND", () => {
  assert.equal(tagStop(["(v3)", "lfu older 3"]), "older-leads follow-up");
  assert.equal(tagStop(["(v3)", "lfutest"]), "older-leads follow-up");
  assert.equal(tagStop(["(v3)", "later-leads hold"]), "later-leads hold");
  assert.equal(dndOn({ dnd: true }), true);
  assert.equal(dndOn({ dndSettings: { SMS: { status: "active" } } }), true);
  assert.equal(dndOn({ dndSettings: { SMS: { status: "inactive" } } }), false);
  assert.equal(dndOn({}), false);
});

test("the Mac Mini's function is valid JavaScript", () => {
  process.env.CRON_SECRET ||= "x";
  const src = laterBookScript([{ key: "a", contactId: "c", sourceId: "s", arm: "text", stage: "first", sendAt: "2026-12-14T16:00:00.000Z", text: "Hi" }], null, true);
  assert.doesNotThrow(() => new Function(`return (${src})`));
  assert.doesNotThrow(() => new Function(`return (${laterBookScript("https://x.test/l", "https://x.test/l")})`));
});
