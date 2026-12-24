/* Run: npx tsx --test src/lib/outreach-fill.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { outreachMonth, outreachPlace, outreachSender } from "./outreach-fill";

test("month: this month to day 20, next month from day 21 (Pacific)", () => {
    assert.equal(outreachMonth(new Date("2026-12-10T18:00:00Z")), "December");
    assert.equal(outreachMonth(new Date("2026-12-21T18:00:00Z")), "January");
    assert.equal(outreachMonth(new Date("2027-01-21T03:00:00Z")), "January"); // still the 20th in Pacific
});
test("sender: assigned first name, else Nicolas", () => {
    assert.equal(outreachSender("jennifer"), "Jennifer");
    assert.equal(outreachSender(""), "Nicolas");
    assert.equal(outreachSender(undefined), "Nicolas");
});
test("place: big city, else state, never a zip", () => {
    assert.equal(outreachPlace("Seattle"), "Seattle");
    assert.equal(outreachPlace("Atlanta, ga"), "Atlanta");
    assert.equal(outreachPlace("Fort Myers, FL"), "Florida");
    assert.equal(outreachPlace("Columbus, GA"), "Georgia");
    assert.equal(outreachPlace("Virginia Beach, Virginia"), "Virginia Beach");
    assert.equal(outreachPlace("Valley stream ny"), "New York");
    assert.equal(outreachPlace("Brooklyn"), "New York");
    assert.equal(outreachPlace("Vancouver Wa"), "Washington");
    assert.equal(outreachPlace("Toronto"), "Toronto");
    assert.equal(outreachPlace("60172"), "Illinois");
    assert.equal(outreachPlace("M5V 2T6"), "Ontario");
    assert.equal(outreachPlace("Nail"), "your area");
    assert.equal(outreachPlace(""), "your area");
    assert.equal(outreachPlace("", "TX"), "Texas");
});
