import { test } from "node:test";
import assert from "node:assert/strict";
import { nightTextsIn, isNight, type Msg } from "./night-text-alert";

const TZ = "America/New_York";
// 12/30/2026 is EST (UTC-5): 02:00Z = 9 PM the day before, 13:00Z = 8 AM.
const m = (id: string, at: string, o: Partial<Msg> = {}): Msg => ({ id, dateAdded: at, direction: "outbound", source: "workflow", messageType: "TYPE_SMS", body: "Client 1, my brows schedule is filling up", ...o });

test("night hours are 9 PM to 8 AM her time", () => {
  assert.equal(isNight("2026-12-31T01:59:00Z", TZ), false); // 8:59 PM
  assert.equal(isNight("2026-12-31T02:00:00Z", TZ), true); // 9:00 PM
  assert.equal(isNight("2026-12-31T12:59:00Z", TZ), true); // 7:59 AM
  assert.equal(isNight("2026-12-31T13:00:00Z", TZ), false); // 8:00 AM
});

test("an automatic follow-up at 11 PM is a night text", () => {
  const out = nightTextsIn([m("a", "2026-12-29T15:00:00Z", { body: "Hi" }), m("b", "2026-12-31T04:00:00Z")], TZ, 0);
  assert.deepEqual(out.map((x) => x.id), ["b"]);
});

test("normal on purpose: reply, sign-up texts, person, booking, daytime", () => {
  const msgs: Msg[] = [
    m("first", "2026-12-31T03:00:00Z", { body: "Hi, this is Studio A" }), // sign-up text at 10 PM
    m("first2", "2026-12-31T03:01:00Z", { body: "I just received a request" }),
    m("in", "2026-12-31T04:00:00Z", { direction: "inbound", source: undefined }),
    m("reply", "2026-12-31T04:05:00Z", { source: "api" }), // CloseBot answering her
    m("person", "2026-12-31T05:00:00Z", { source: "mobile" }),
    m("booking", "2026-12-31T05:30:00Z", { body: "Your appointment is confirmed" }),
    m("day", "2026-12-31T15:00:00Z"),
    m("again", "2026-12-31T06:00:00Z", { body: "Hi, this is Studio A 💞" }), // repeat sign-up at 1 AM
  ];
  assert.deepEqual(nightTextsIn(msgs, TZ, 0), []);
});

test("texts before the look-back start are not counted", () => {
  assert.deepEqual(nightTextsIn([m("x", "2026-12-28T15:00:00Z"), m("y", "2026-12-29T04:00:00Z")], TZ, Date.parse("2026-12-30T00:00:00Z")), []);
});
