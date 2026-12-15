/* One ad account status for every screen: Facebook's fresh reading wins over
   the sheet (owner, 12/08/2026: VY Tatlock was unsettled but showed "—").
   Run: npx tsx --test src/lib/ad-account-status.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { acctFamily, fbAdsManagerUrl, fbBillingUrl, fbIndex, resolveAccountStatus, type FbAccount } from "@/lib/ad-account-status";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const acct = (name: string, st: number | null, hoursAgo = 3, id = name): FbAccount =>
  ({ account_id: id, name, account_status: st, checked_at: new Date(NOW - hoursAgo * 3_600_000).toISOString() });
const idx = (...a: FbAccount[]) => fbIndex(a, NOW);

describe("ad account status", () => {
  it("family key matches the database rule", () => {
    assert.equal(acctFamily(" Blossom  Beauty. "), "blossom beauty");
    assert.equal(acctFamily("Dani.inklv"), "dani.inklv");
    assert.equal(acctFamily("Love•Lei Aesthetics"), "love•lei aesthetics");
    assert.equal(acctFamily("Tha Beauté Hub"), "tha beauté hub");
  });

  it("empty sheet + Facebook unsettled shows UNSETTLED", () => {
    const r = resolveAccountStatus({ campaign_status: null, acct_key: "vy tatlock beauty studio", ad_account_name: "VY Tatlock Beauty Studio" }, idx(acct("VY Tatlock Beauty Studio", 3)));
    assert.equal(r.status, "UNSETTLED");
    assert.equal(r.source, "facebook");
  });

  it("sheet ACTIVE + Facebook unsettled shows UNSETTLED; sheet UNSETTLED + Facebook fine shows ACTIVE", () => {
    assert.equal(resolveAccountStatus({ campaign_status: "ACTIVE", acct_key: "serafina ink studio" }, idx(acct("Serafina Ink Studio", 3))).status, "UNSETTLED");
    const r = resolveAccountStatus({ campaign_status: "UNSETTLED", acct_key: "bellezza ink" }, idx(acct("Bellezza ink", 1)));
    assert.equal(r.status, "ACTIVE");
    assert.equal(r.sheet, "UNSETTLED");
  });

  it("no Facebook reading, an old one, or an unknown number keeps the sheet", () => {
    const row = { campaign_status: "IN_GRACE_PERIOD", acct_key: "x studio", ad_account_name: "X Studio" };
    for (const i of [idx(), idx(acct("X Studio", 3, 40)), idx(acct("X Studio", null)), idx(acct("X Studio", 555))]) {
      const r = resolveAccountStatus(row, i);
      assert.equal(r.status, "IN_GRACE_PERIOD");
      assert.equal(r.source, "sheet");
    }
    assert.deepEqual(resolveAccountStatus({ campaign_status: "", acct_key: "x studio" }, idx()), { status: null, source: null, sheet: null, fbName: null, checkedAt: null, accountId: null });
  });

  it("old account + new one with a dot: the account the view picked wins", () => {
    const i = idx(acct("Blossom Beauty", 2, 3, "1"), acct("Blossom Beauty.", 3, 3, "2"));
    assert.equal(resolveAccountStatus({ campaign_status: "ACTIVE", acct_key: "blossom beauty.", ad_account_name: "Blossom Beauty" }, i).status, "UNSETTLED");
    assert.equal(resolveAccountStatus({ campaign_status: null, acct_key: "blossom beauty", ad_account_name: "Blossom Beauty" }, i).status, "DISABLED");
    // No exact name: a fine account first, else the worst problem.
    assert.equal(resolveAccountStatus({ acct_key: "blossom beauty.." }, idx(acct("Blossom Beauty", 2, 3, "1"), acct("Blossom Beauty.", 1, 3, "2"))).status, "ACTIVE");
    assert.equal(resolveAccountStatus({ acct_key: "blossom beauty.." }, idx(acct("Blossom Beauty", 2, 3, "1"), acct("Blossom Beauty.", 9, 3, "2"))).status, "IN_GRACE_PERIOD");
  });

  it("falls back to the ad account name when the view's key has no Facebook account", () => {
    assert.equal(resolveAccountStatus({ campaign_status: null, acct_key: "some business", ad_account_name: "Status Ink" }, idx(acct("Status Ink", 3))).status, "UNSETTLED");
  });
});

describe("open-on-Facebook links (link text only; the pages are not opened by us)", () => {
  it("billing + ads manager addresses", () => {
    assert.equal(fbBillingUrl("123456789"), "https://business.facebook.com/billing_hub/accounts/details?asset_id=123456789");
    assert.equal(fbAdsManagerUrl("123456789"), "https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=123456789");
  });
  it("dot family: the in-use (unsettled exact) account's number is linked", () => {
    const now = new Date().toISOString();
    const idx = fbIndex([
      { account_id: "111", name: "Blossom Beauty", account_status: 2, checked_at: now },
      { account_id: "222", name: "Blossom Beauty.", account_status: 3, checked_at: now },
    ]);
    assert.equal(resolveAccountStatus({ acct_key: "blossom beauty.", ad_account_name: "Blossom Beauty." }, idx).accountId, "222");
  });
});
