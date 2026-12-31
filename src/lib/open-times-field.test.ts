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

// ── Read-back (Max 12/31: 2 saves counted as done were not on the contact) ──
import { writeLanded, writeAndCheck } from "@/lib/open-times-field";
const T = "Saturday, January 2 at 9:00 AM; Monday, January 4 at 9:00 AM; Tuesday, January 5 at 9:00 AM";
const contactWith = (open: string, reserved: string) => ({ customFields: [{ id: "F", value: open }, { id: "R", value: reserved }] });
const fakeGhl = (reads: object[], putStatus = 200) => {
  const calls: string[] = []; let i = 0;
  const f = (async (_u: string, init?: { method?: string }) => {
    calls.push(init?.method ?? "GET");
    if (init?.method === "PUT") return new Response("{}", { status: putStatus });
    return new Response(JSON.stringify({ contact: reads[Math.min(i++, reads.length - 1)] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
};
const noWait = async () => undefined;
describe("writeLanded", () => {
  it("both values there → true; times missing or old date left → false", () => {
    assert.equal(writeLanded(contactWith(T, ""), "F", T, "R"), true);
    assert.equal(writeLanded(contactWith("", ""), "F", T, "R"), false);
    assert.equal(writeLanded(contactWith(T, "Wednesday, December 30, 2026 1:00 PM"), "F", T, "R"), false);
    assert.equal(writeLanded(null, "F", T, "R"), false);
  });
});
describe("writeAndCheck", () => {
  it("lands first time → ok, one save", async () => {
    const g = fakeGhl([contactWith(T, "")]);
    assert.equal(await writeAndCheck("c", "t", "F", T, "R", g.f, noWait), "ok");
    assert.deepEqual(g.calls, ["PUT", "GET"]);
  });
  it("dropped once, lands on the second try → ok", async () => {
    const g = fakeGhl([contactWith("", "old"), contactWith(T, "")]);
    assert.equal(await writeAndCheck("c", "t", "F", T, "R", g.f, noWait), "ok");
    assert.deepEqual(g.calls, ["PUT", "GET", "PUT", "GET"]);
  });
  it("GHL says OK but drops it both times → failed, not counted", async () => {
    const g = fakeGhl([contactWith("", "old")]);
    assert.match(await writeAndCheck("c", "t", "F", T, "R", g.f, noWait), /not on her contact, after 2 tries/);
  });
  it("save refused → failed with the reason", async () => {
    const g = fakeGhl([contactWith("", "old")], 422);
    assert.match(await writeAndCheck("c", "t", "F", T, "R", g.f, noWait), /save refused \(422\)/);
  });
});
