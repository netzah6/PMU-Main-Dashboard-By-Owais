/* #337 (12/31/2026): 3 real open times, 3 different days, daytime only.
   Run: npx tsx --test src/lib/open-times-field.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pickThreeDays, fmtOpenTime, openTimesText } from "@/lib/open-times-field";

const now = Date.parse("2027-01-04T15:00:00Z"); // Mon 10 AM Eastern
describe("pickThreeDays", () => {
  it("first daytime opening of 3 different days, skipping night slots and the next 2 hours", () => {
    const slots = [
      "2027-01-04T10:30:00-05:00", // inside 2 h → no
      "2027-01-04T14:00:00-05:00",
      "2027-01-04T15:00:00-05:00", // same day → no
      "2027-01-05T01:00:00-05:00", // night → no
      "2027-01-05T10:00:00-05:00",
      "2027-01-06T19:00:00-05:00", // after 6 PM → no
      "2027-01-07T09:30:00-05:00",
      "2027-01-08T11:00:00-05:00",
    ];
    assert.deepEqual(pickThreeDays(slots, now), ["2027-01-04T14:00:00-05:00", "2027-01-05T10:00:00-05:00", "2027-01-07T09:30:00-05:00"]);
  });
  it("fewer than 3 open days → what there is; none → empty", () => {
    assert.equal(pickThreeDays(["2027-01-05T10:00:00-05:00"], now).length, 1);
    assert.equal(pickThreeDays([], now).length, 0);
  });
});
describe("text", () => {
  it("studio wall clock, plain words", () => {
    assert.equal(fmtOpenTime("2027-01-07T09:30:00-05:00"), "Thursday, January 7 at 9:30 AM");
    assert.equal(openTimesText(["2027-01-05T10:00:00-05:00", "2027-01-07T14:00:00-08:00"]), "Tuesday, January 5 at 10:00 AM; Thursday, January 7 at 2:00 PM");
  });
});
