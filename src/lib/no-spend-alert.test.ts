import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clientVerdict, runningOurs, zeroRun, type ClientRow, type StatusRow } from "./no-spend-alert";

const c = (p: Partial<ClientRow>): ClientRow => ({ status: "Live", version: "V3", biz: "Studio", adNames: [], owner: "A", ...p });
const s = (p: Partial<StatusRow>): StatusRow => ({ account_id: "1", campaign_id: "c1", campaign_name: "Ad Shark (FU)", status: "ACTIVE", adset_status: "ACTIVE", campaign_status: "ACTIVE", campaign_daily_budget: 20, adset_daily_budget: null, ...p });

describe("campaign on, spends $0", () => {
  it("Live V3 client = box; Paused, V1, Grace = no box", () => {
    assert.equal(clientVerdict([c({})]).flag, true);
    assert.equal(clientVerdict([c({ status: "Paused" })]).flag, false);
    assert.equal(clientVerdict([c({ version: "(V1)" })]).flag, false);
    assert.equal(clientVerdict([c({}), c({ status: "Grace" })]).flag, false);
    assert.equal(clientVerdict([c({ status: "Offboarded" }), c({})]).flag, true); // returning client: Live row wins
  });
  it("only our running campaigns count", () => {
    assert.equal(runningOurs([s({})]).length, 1);
    assert.equal(runningOurs([s({ campaign_name: "Black Friday Powder Brow" })]).length, 0);
    assert.equal(runningOurs([s({ adset_status: "PAUSED" })]).length, 0);
    assert.equal(runningOurs([s({ status: "WITH_ISSUES" })]).length, 0);
  });
  it("spend yesterday or today = no box", () => {
    assert.equal(zeroRun([{ day: "2026-12-20", spend: 5 }], "2026-12-21"), null);
    assert.equal(zeroRun([{ day: "2026-12-21", spend: 1 }], "2026-12-21"), null);
  });
  it("$0 since the day after the last spend (Envy: last 12/11)", () => {
    const r = zeroRun([{ day: "2026-12-10", spend: 20 }, { day: "2026-12-11", spend: 2.5 }, { day: "2026-12-12", spend: 0 }], "2026-12-21");
    assert.deepEqual(r, { lastSpendDay: "2026-12-11", zeroSince: "2026-12-12", lastPerDay: 11.25 });
  });
});
