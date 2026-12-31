/* #423 (12/31/2026): the pay link must not take a deposit for a time GHL no longer lists as open.
   Run: npx tsx --test src/lib/slot-still-free.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { freeStarts, slotStillFree, freeSlotsUrl } from "@/lib/slot-still-free";

const body = { "2026-12-31": { slots: ["2026-12-31T14:00:00-05:00", "2026-12-31T14:30:00-05:00"] }, traceId: "x" };
const fake = (status: number, json: unknown) => async () => new Response(JSON.stringify(json), { status });

describe("slotStillFree", () => {
  it("reads every open start, ignoring traceId", () => {
    assert.equal(freeStarts(body).size, 2);
    assert.equal(freeStarts({ traceId: "x" }).size, 0);
  });
  it("open time → true (same moment in another spelling too)", async () => {
    assert.equal(await slotStillFree("cal", "2026-12-31T14:00:00-05:00", "t", fake(200, body)), true);
    assert.equal(await slotStillFree("cal", "2026-12-31T19:30:00Z", "t", fake(200, body)), true);
  });
  it("12/29 case: 10 AM inside a 9–1 visit is not listed → false", async () => {
    assert.equal(await slotStillFree("cal", "2026-12-31T10:00:00-05:00", "t", fake(200, body)), false);
  });
  it("a day with no open times at all → false", async () => {
    assert.equal(await slotStillFree("cal", "2026-12-31T10:00:00-05:00", "t", fake(200, { traceId: "x" })), false);
  });
  it("failed read or bad input → null (old behaviour kept)", async () => {
    assert.equal(await slotStillFree("cal", "2026-12-31T10:00:00-05:00", "t", fake(429, {})), null);
    assert.equal(await slotStillFree("cal", "2026-12-31T10:00:00-05:00", "t", async () => { throw new Error("down"); }), null);
    assert.equal(await slotStillFree("", "2026-12-31T10:00:00-05:00", "t", fake(200, body)), null);
    assert.equal(await slotStillFree("cal", "nope", "t", fake(200, body)), null);
  });
  it("asks a day either side of her time", () => {
    const u = new URL(freeSlotsUrl("abc", 1_000_000_000_000));
    assert.equal(Number(u.searchParams.get("endDate")) - Number(u.searchParams.get("startDate")), 2 * 86_400_000);
  });
});
