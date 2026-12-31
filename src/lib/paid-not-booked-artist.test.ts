/* #423 (12/31/2026): a paid-but-not-booked box tells the artist the same day.
   Run: npx tsx --test src/lib/paid-not-booked-artist.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { boxesDue, artistText, amountText, timeTaken, studioHour, whenText, WAIT_MS, type PaidBox } from "@/lib/paid-not-booked-artist";

const now = Date.parse("2027-01-04T17:00:00Z"); // 12 PM Eastern
const box = (o: Partial<PaidBox> & { meta?: Record<string, unknown> } = {}): PaidBox => ({
  id: "b1", created_at: new Date(now - 5 * 60_000).toISOString(), title: "Ann Lee paid X but is NOT on the calendar (Jan 6, 10:00 AM studio time)",
  detail: 'GoHighLevel refused the booking: "The slot you have selected is no longer available.".',
  ...o, meta: { slug: "s", location_id: "L", contact_id: "C", slot_iso: "2027-01-06T10:00:00-05:00", ...(o.meta ?? {}) },
});

describe("boxesDue", () => {
  it("taken time: due at once", () => assert.equal(boxesDue([box()], now, 0).length, 1));
  it("other error: waits 45 min, then due", () => {
    const b = box({ detail: 'GoHighLevel refused the booking: "timeout".' });
    assert.equal(boxesDue([b], now, 0).length, 0);
    assert.equal(boxesDue([{ ...b, created_at: new Date(now - WAIT_MS - 1).toISOString() }], now, 0).length, 1);
  });
  it("never twice, never 'other time', never before the switch, never for a passed time", () => {
    assert.equal(boxesDue([box({ meta: { artist_texted_at: "x" } })], now, 0).length, 0);
    assert.equal(boxesDue([box({ meta: { other_time: true } })], now, 0).length, 0);
    assert.equal(boxesDue([box({ title: "Ann paid X for Jan 6, but her appointment is at another time" })], now, 0).length, 0);
    assert.equal(boxesDue([box()], now, now).length, 0);
    assert.equal(boxesDue([box({ meta: { slot_iso: "2027-01-03T10:00:00-05:00" } })], now, 0).length, 0);
  });
  it("night by the studio clock: waits", () => {
    const night = Date.parse("2027-01-04T04:00:00Z"); // 11 PM Eastern
    assert.equal(boxesDue([box({ created_at: new Date(night - 60_000).toISOString() })], night, 0).length, 0);
  });
});

describe("text", () => {
  it("studio hour from the slot offset", () => assert.equal(studioHour("2027-01-06T10:00:00-05:00", now), 12));
  it("name, time and phone", () => assert.equal(whenText("2027-01-06T10:00:00-05:00"), "Wed, Jan 6 at 10:00 AM"));
  it("taken time, with amount (owner words)", () => {
    assert.equal(artistText({ artistName: "Ann Artist", leadName: "Bea Lee", slotIso: "2027-01-06T10:00:00-05:00", phone: "+12675551234", taken: true, amount: "$50" }),
      "Hi Ann, it's Nicolas from PMU Care. Bea Lee paid her $50 deposit for Wed, Jan 6 at 10:00 AM, but she is NOT on your calendar: that time was no longer open when she paid. Nobody has told her yet. Please reach out to her today to set her time: (267) 555-1234. Thank you!");
  });
  it("other failure, no amount found", () => {
    assert.equal(artistText({ artistName: "", leadName: "Bea Lee", slotIso: "2027-01-06T10:00:00-05:00", phone: "2675551234", taken: false, amount: "" }),
      "Hi there, it's Nicolas from PMU Care. Bea Lee paid her deposit for Wed, Jan 6 at 10:00 AM, but she is NOT on your calendar: our system could not book her. Nobody has told her yet. Please reach out to her today to set her time: (267) 555-1234. Thank you!");
  });
  it("amount and reason helpers", () => {
    assert.equal(amountText("$50"), "$50"); assert.equal(amountText("37.5"), "$37.50"); assert.equal(amountText(""), "");
    assert.equal(timeTaken('refused: "The slot you have selected is no longer available."'), true);
    assert.equal(timeTaken('refused: "timeout"'), false);
  });
});
