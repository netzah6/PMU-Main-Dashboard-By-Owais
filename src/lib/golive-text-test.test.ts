/* Go-live welcome-text check: night at the studio is "waiting", never a
   failure. Run: npx tsx --test src/lib/golive-text-test.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDaytime } from "@/lib/golive-text-test";

const NY = "America/New_York";

describe("isDaytime", () => {
  it("a test sent at 6 AM has no daytime yet 15 minutes later", () => {
    const start = "2026-12-05T11:00:00Z"; // 6:00 AM New York
    assert.equal(isDaytime(start, Date.parse(start) + 15 * 60_000, NY), false);
  });
  it("the same test passes the night once 10 minutes after 9 AM have gone by", () => {
    const start = "2026-12-05T11:00:00Z";
    assert.equal(isDaytime(start, Date.parse("2026-12-05T14:11:00Z"), NY), true); // 9:11 AM
  });
  it("a test sent at 2 PM fails normally after 10 minutes", () => {
    const start = "2026-12-05T19:00:00Z"; // 2 PM
    assert.equal(isDaytime(start, Date.parse(start) + 10 * 60_000, NY), true);
  });
  it("a test sent at 7:55 PM counts only the 5 daytime minutes", () => {
    const start = "2026-12-06T00:55:00Z"; // 7:55 PM
    assert.equal(isDaytime(start, Date.parse(start) + 30 * 60_000, NY), false);
  });
});
