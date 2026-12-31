import { test } from "node:test";
import assert from "node:assert/strict";
import { namesPassedDate, namesPassedWeekday, passedDatesIn, type Msg } from "./passed-date-alert";

const TZ = "America/New_York";
const AT = "2026-12-30T15:55:00Z"; // 12/30, 10:55 AM Eastern
const bad = (b: string, at = AT, tz = TZ) => assert.equal(namesPassedDate(b, at, tz), true, b);
const ok = (b: string, at = AT, tz = TZ) => assert.equal(namesPassedDate(b, at, tz), false, b);

test("days that are over", () => {
  bad("Your Monday, Dec 28 at 11 AM time isn't booked yet until the reservation fee is paid.");
  bad("Your Tuesday, December 29, 2026 10:00 AM time isn't booked yet. Tap here to pay");
  bad("Would Monday, Dec 28 or Thursday, Dec 31 work for you?");
  bad("Your Wednesday, Dec. 30th at 9 AM time is still open", "2027-01-02T15:00:00Z"); // over New Year
});

test("normal: today, future, next year, no date, says it is over", () => {
  ok("Your Wednesday, December 30, 2026 12:00 PM time isn't booked yet.");
  ok("Would Monday, Jan 11 or Tuesday, Jan 26 still work for you?");
  ok("Your Friday, March 12 at 1 PM time is still open.");
  ok("Your Friday, July 9 at 1 PM time is still open.");
  ok("Hey, did you get my last text?");
  ok("I may 2 openings left"); // month word but day 2 of May is far away
  ok("Dec 28 has already passed, so I can find you a new time.");
});

test("Monday the 28th", () => {
  bad("Your Monday the 28th at 11 AM time isn't booked yet.");
  bad("Does Tuesday, the 29th still work?");
  bad("Your Monday the 28th time isn't booked yet", "2027-01-04T15:00:00Z"); // over New Year
  ok("I have Monday the 4th at 11 AM open."); // Jan 4, 2027
  ok("Your Wednesday the 30th at 2 PM time isn't booked yet."); // later today
  ok("I have Monday the 28th at 11 AM open.", "2026-12-20T15:00:00Z"); // still coming
  ok("Tuesday the 29th at 11:00 AM is passed, so would Thursday or Friday work better?");
  ok("Friday the 13th deal"); // no such day near
});

test("a time earlier today", () => {
  bad("Your Wednesday, Dec 30 at 9 AM time isn't booked yet.");
  bad("Your Wednesday, December 30, 2026 10:30 AM time isn't booked yet.");
  bad("Your Wednesday the 30th at 9:00 a.m. time isn't booked yet.");
  ok("Your Wednesday, Dec 30 at 11 AM time isn't booked yet.");
  ok("We are open Dec 30, 9 AM to 6 PM."); // opening hours
  ok("I have an opening on Dec 30.");
});

test("the day is the studio's day, not UTC", () => {
  ok("Your Dec 29 time isn't booked yet", "2026-12-30T04:30:00Z"); // still 12/29 in New York
  bad("Your Dec 29 time isn't booked yet", "2026-12-30T05:30:00Z");
});

test("only CloseBot texts to the lead, inside the look-back", () => {
  const m = (id: string, o: Partial<Msg> = {}): Msg => ({ id, contactId: "c", direction: "outbound", dateAdded: AT, body: "Your Dec 28 time isn't booked yet", meta: { marketplace: { appName: "CloseBot" } }, ...o });
  const out = passedDatesIn([m("ai"), m("person", { meta: null }), m("lead", { direction: "inbound" }), m("old", { dateAdded: "2026-12-29T10:00:00Z" })], TZ, Date.parse("2026-12-30T00:00:00Z"));
  assert.deepEqual(out.map((x) => x.id), ["ai"]);
});

test("a weekday with no date is judged by her own chat", () => {
  const m = (dateAdded: string, body: string, direction = "outbound"): Msg => ({ id: dateAdded, contactId: "c", direction, dateAdded, body });
  const first = m("2026-12-20T20:00:00Z", "Your Wednesday, December 23, 2026 9:00 AM time isn't booked yet.");
  const late = m("2026-12-24T13:00:00Z", "Just following up on your Wednesday 9:00 AM time. It's still open");
  assert.equal(namesPassedWeekday(late, [first, late], TZ), true);
  assert.equal(namesPassedWeekday(late, [late], TZ), false); // no date anywhere: unknown, no flag
  assert.equal(namesPassedWeekday(m("2026-12-22T13:00:00Z", late.body!), [first], TZ), false); // still ahead
  assert.equal(namesPassedWeekday(m("2026-12-24T13:00:00Z", "How about Wednesday at 2 PM?"), [first], TZ), false); // another time = a new offer
  const again = m("2026-12-24T12:00:00Z", "I have Wednesday, Dec 30 at 9 AM open.");
  assert.equal(namesPassedWeekday(late, [first, again], TZ), false); // offered again for the next week
  assert.equal(namesPassedWeekday(late, [m("2026-12-20T20:00:00Z", first.body!, "inbound")], TZ), false); // only our own texts count
  assert.equal(namesPassedWeekday(m("2026-12-24T13:00:00Z", "We are open Wednesday 9 AM to 5 PM"), [first], TZ), false);
});
