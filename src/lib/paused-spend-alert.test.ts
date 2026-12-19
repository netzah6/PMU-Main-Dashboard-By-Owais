import { test } from "node:test";
import assert from "node:assert/strict";
import { isOurCampaign, spendRun, verdict, type ClientRow } from "./paused-spend-alert";

test("our campaign = Ad Shark in any spelling; hers never", () => {
  for (const n of ["Ad Shark (FU)", "Ad.Shark(Funnel)", "AD Shark (FU)", "Ad. Shark (FU V2)", "Ad.Shark (FU) - Copy"]) assert.equal(isOurCampaign(n), true, n);
  for (const n of ["Eyebrows 2 combo/hybrid", "Test remarketing", "General Leads Campaign", null]) assert.equal(isOurCampaign(n), false, String(n));
});

const row = (status: string, pay: string | null = null): ClientRow => ({ status, biz: "B", adNames: [], owner: "o", pay });
test("status: paused/off flagged; live, onboarding, grace skipped", () => {
  assert.equal(verdict([row("Paused")]).flag, true);
  assert.equal(verdict([row("Offboarded")]).flag, true);
  assert.equal(verdict([row("Paused"), row("Live")]).flag, false);
  assert.equal(verdict([row("Onboarding")]).flag, false);
  assert.equal(verdict([row("Paused", "Grace")]).flag, false);
  assert.equal(verdict([row("Grace")]).flag, false);
  assert.equal(verdict([]).flag, false);
  assert.equal(verdict([row("")]).flag, false);
});

test("spend run: restart after a long gap; per day leaves today out (Beauty By Ari 12/19)", () => {
  const d = (day: string, spend: number, leads = 0) => ({ day, spend, leads, buys: 0 });
  const r = spendRun([d("2026-11-10", 19.35, 3), d("2026-11-11", 7.4), d("2026-12-15", 25.94), d("2026-12-16", 31.65, 4), d("2026-12-17", 30.61, 2), d("2026-12-18", 29.79, 1), d("2026-12-19", 1.09)], "2026-12-19");
  assert.equal(r?.since, "2026-12-15");
  assert.equal(r?.total, 119.08);
  assert.equal(r?.perDay, 29.5);
  assert.equal(r?.leads, 7);
  // 2 empty days do not restart the run; 3+ empty days do
  assert.equal(spendRun([d("2026-12-13", 5), d("2026-12-16", 5), d("2026-12-19", 5)], "2026-12-19")?.since, "2026-12-13");
  assert.equal(spendRun([d("2026-12-10", 5), d("2026-12-14", 5), d("2026-12-19", 5)], "2026-12-19")?.since, "2026-12-19");
  // nothing in the last 2 days = no box
  assert.equal(spendRun([d("2026-12-15", 20), d("2026-12-16", 20)], "2026-12-19"), null);
});
