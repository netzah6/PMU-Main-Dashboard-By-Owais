/* AI sales words test: side, split check, join time and the Paid rule.
   Pure functions only — nothing leaves this machine.
   Run: npx tsx --test src/lib/words-ab.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { wordsArm, wordsEnteredAt, wordsExpected, wordsOutcome, WORDS_WINDOW_MS } from "@/lib/words-ab";

const H = 3600_000;
const T0 = Date.parse("2026-12-05T18:00:00Z");

describe("words test split check", () => {
  it("phone ends 0-4 = B, 5-9 = A, no phone = no check", () => {
    for (const d of ["0", "1", "2", "3", "4"]) assert.equal(wordsExpected(d), "b");
    for (const d of ["5", "6", "7", "8", "9"]) assert.equal(wordsExpected(d), "a");
    assert.equal(wordsExpected(null), null);
    assert.equal(wordsExpected(""), null);
  });
  it("side comes from the tag; both tags = both", () => {
    assert.equal(wordsArm(["offer made", "words-b"]), "b");
    assert.equal(wordsArm(["words-a"]), "a");
    assert.equal(wordsArm(["words-a", "words-b"]), "both");
    assert.equal(wordsArm(["deposit collected"]), null);
  });
});

describe("when she joined", () => {
  it("is her first text after the lower bound, not the first sighting", () => {
    const msgs = [
      { t: T0 - H, dir: "inbound", body: "old chat" },
      { t: T0 + 10 * 60_000, dir: "outbound", body: "Hi! thanks for your interest" },
      { t: T0 + 20 * 60_000, dir: "inbound", body: "how much for brows?" },
      { t: T0 + 30 * 60_000, dir: "inbound", body: "?" },
    ];
    assert.equal(wordsEnteredAt(msgs, T0, T0 + 2 * H), T0 + 20 * 60_000);
  });
  it("falls back to the first sighting when she sent nothing in the range", () => {
    assert.equal(wordsEnteredAt([{ t: T0 - H, dir: "inbound", body: "x" }], T0, T0 + H), T0 + H);
  });
});

describe("Paid = confirmation inside 8 days AND the fanbasis buyer tag", () => {
  const joined = T0 + H;
  const confirmed = (t: number) => ({ t, dir: "outbound", body: "Your appointment has been confirmed for Dec 9" });
  it("paid with both", () => {
    const r = wordsOutcome([confirmed(joined + 2 * H)], joined, ["words-b", "fanbasis buyer"]);
    assert.deepEqual(r, { booked: true, paid: true, confirmedAt: joined + 2 * H });
  });
  it("confirmed by hand (no tag) = booked only", () => {
    const r = wordsOutcome([confirmed(joined + 2 * H)], joined, ["words-b", "deposit collected"]);
    assert.equal(r.booked, true);
    assert.equal(r.paid, false);
  });
  it("a payment before she joined (paid on the page, texted later) is not counted", () => {
    const r = wordsOutcome([confirmed(joined - 30 * 60_000)], joined, ["words-a", "fanbasis buyer"]);
    assert.equal(r.paid, false);
    assert.equal(r.booked, false);
  });
  it("a confirmation after the 8 days is not counted", () => {
    const r = wordsOutcome([confirmed(joined + WORDS_WINDOW_MS + H)], joined, ["words-a", "fanbasis buyer"]);
    assert.equal(r.paid, false);
  });
  it("an inbound 'has been confirmed' (her own words) is not a confirmation", () => {
    const r = wordsOutcome([{ t: joined + H, dir: "inbound", body: "my appt has been confirmed?" }], joined, ["fanbasis buyer"]);
    assert.equal(r.paid, false);
  });
});
