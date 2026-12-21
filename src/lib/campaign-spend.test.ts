import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fillDays, liveTodaySpend, presetRange, validRange, withLive } from "./campaign-spend";

describe("campaign spend by day", () => {
  it("presets match Facebook's: last N days end yesterday; this month includes today", () => {
    assert.deepEqual(presetRange("7d", "2026-12-21"), { from: "2026-12-14", to: "2026-12-20" });
    assert.deepEqual(presetRange("30d", "2026-12-21"), { from: "2026-11-21", to: "2026-12-20" });
    assert.deepEqual(presetRange("this_month", "2026-12-21"), { from: "2026-12-01", to: "2026-12-21" });
    assert.deepEqual(presetRange("last_month", "2026-12-21"), { from: "2026-11-01", to: "2026-11-30" });
    assert.deepEqual(presetRange("last_month", "2027-01-05"), { from: "2026-12-01", to: "2026-12-31" });
    assert.deepEqual(presetRange("7d", "2027-03-02"), { from: "2027-02-23", to: "2027-03-01" });
  });
  it("adds up ads of the same day, fills missing days with $0, exact cents", () => {
    const r = fillDays([{ day: "2026-12-01", spend: 5.1 }, { day: "2026-12-01", spend: 6.2 }, { day: "2026-12-03", spend: 0.1 }, { day: "2026-11-30", spend: 99 }], "2026-12-01", "2026-12-03");
    assert.deepEqual(r.days, [{ day: "2026-12-01", spend: 11.3 }, { day: "2026-12-02", spend: 0 }, { day: "2026-12-03", spend: 0.1 }]);
    assert.equal(r.total, 11.4);
  });
  it("refuses bad ranges", () => {
    assert.match(validRange("2026-12-05", "2026-12-01")!, /after/);
    assert.match(validRange("", "2026-12-01")!, /Pick/);
    assert.match(validRange("2024-01-01", "2026-12-01")!, /at most/);
    assert.equal(validRange("2026-12-01", "2026-12-21"), null);
  });
});


describe("today live from Facebook", () => {
  const fb = (body: unknown, ok = true) => async () => ({ ok, status: ok ? 200 : 400, json: async () => body });
  it("reads today's spend for the campaign and puts it in place of the nightly number", async () => {
    const live = await liveTodaySpend("6974378437311", { keys: ["k"], fetcher: fb({ data: [{ spend: "2.27", date_start: "2026-12-21" }] }), now: 0 });
    assert.deepEqual(live, { day: "2026-12-21", spend: 2.27, at: "1970-01-01T00:00:00.000Z" });
    const r = withLive({ days: [{ day: "2026-12-20", spend: 215.67 }, { day: "2026-12-21", spend: 0.62 }], total: 216.29 }, live);
    assert.equal(r.total, 217.94); assert.equal(r.days[1].spend, 2.27);
  });
  it("Facebook error, no key or no row: null → nightly number stays", async () => {
    assert.equal(await liveTodaySpend("6974378437311", { keys: ["k"], fetcher: fb({ error: { code: 190 } }, false) }), null);
    assert.equal(await liveTodaySpend("6974378437311", { keys: [] }), null);
    assert.equal(await liveTodaySpend("6974378437311", { keys: ["k"], fetcher: fb({ data: [] }) }), null);
    const r = withLive({ days: [{ day: "2026-12-20", spend: 1 }], total: 1 }, { day: "2026-12-21", spend: 5, at: "x" });
    assert.equal(r.total, 1); assert.equal(r.live, null);
  });
});
