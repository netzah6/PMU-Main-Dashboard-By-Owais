/* Performance CPL / Spent from Facebook's own numbers (owner, 12/08/2026).
   Run: npx tsx --test src/lib/ad-cpl.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeCpl, computeOldHistory, type CplInput } from "@/lib/ad-cpl";
import { websiteLeads } from "@/lib/ad-stats";

const NOW = Date.parse("2026-12-12T12:00:00Z");
const READ = "2026-12-12T09:30:00Z"; // last full day = 12/11
const base = (): CplInput => ({
  rows: [{ sheet_row: 1, acct_key: "blossom beauty.", ad_account_name: "Blossom Beauty" }],
  accounts: [{ account_id: "A", name: "Blossom Beauty.", checked_at: READ }],
  campaigns: [
    { campaign_id: "c1", account_id: "A", campaign_name: "Ad.Shark (FU) - Copy", campaign_status: "ACTIVE" },
    { campaign_id: "c2", account_id: "A", campaign_name: "Ad.Shark (T).", campaign_status: "PAUSED" },
    { campaign_id: "c3", account_id: "A", campaign_name: "Ad.Shark (FU) old", campaign_status: "PAUSED" },
  ],
  days: [
    { account_id: "A", campaign_id: "c1", day: "2026-12-11", spend: 20, leads: 4 },
    { account_id: "A", campaign_id: "c1", day: "2026-12-05", spend: 10, leads: 1 },
    { account_id: "A", campaign_id: "c1", day: "2026-12-04", spend: 30, leads: 5 }, // outside 7, inside 14
    { account_id: "A", campaign_id: "c1", day: "2026-12-12", spend: 99, leads: 9 }, // today: never counted
    { account_id: "A", campaign_id: "c2", day: "2026-12-10", spend: 43.8, leads: 2 }, // not a tracked campaign
    { account_id: "A", campaign_id: "c3", day: "2026-12-10", spend: 7, leads: 1 }, // tracked, paused now, but spent in the window: counts (12/17)
  ],
  patterns: ["adsharkfu", "adsharkfu", "adsharke"],
  overrides: [],
});
const one = (i: CplInput) => computeCpl(i, NOW).get(1)!;

describe("CPL from Facebook", () => {
  it("adds up tracked campaigns that are on now or spent in the window, over full days only", () => {
    const r = one(base());
    assert.deepEqual(r.w7, { spend: 37, leads: 6, cpl: 6.17, from: "2026-12-05", to: "2026-12-11" });
    assert.deepEqual(r.w14, { spend: 67, leads: 11, cpl: 6.09, from: "2026-11-28", to: "2026-12-11" });
    assert.equal(r.w30?.from, "2026-11-12");
    assert.equal(r.account, "Blossom Beauty.");
  });

  it("the team's campaign switch wins over Facebook's on/off", () => {
    const i = base();
    i.overrides = [{ account_key: "blossom beauty.", campaign_norm: "adsharkfuold", include: true }, { account_key: "blossom beauty.", campaign_norm: "adsharkfucopy", include: false }];
    assert.deepEqual(one(i).w7, { spend: 7, leads: 1, cpl: 7, from: "2026-12-05", to: "2026-12-11" });
  });

  it("old account + new one with a dot are added up", () => {
    const i = base();
    i.accounts.push({ account_id: "B", name: "Blossom Beauty", checked_at: READ });
    i.campaigns.push({ campaign_id: "c9", account_id: "B", campaign_name: "Ad.Shark (FU)", campaign_status: "ACTIVE" });
    i.days.push({ account_id: "B", campaign_id: "c9", day: "2026-12-06", spend: 5, leads: 0 });
    assert.equal(one(i).w7?.spend, 42);
  });

  it("a campaign switched off mid-week keeps its spend; one off the whole window does not; the team's untick wins", () => {
    // off now, spent only before the 7-day window: in 14, not in 7
    const i = base();
    i.days = i.days.filter((d) => d.campaign_id !== "c3");
    i.days.push({ account_id: "A", campaign_id: "c3", day: "2026-12-01", spend: 8, leads: 1 });
    assert.equal(one(i).w7?.spend, 30);
    assert.equal(one(i).w14?.spend, 68);
    // the team unticked the paused campaign: never counted
    const u = base();
    u.overrides = [{ account_key: "blossom beauty.", campaign_norm: "adsharkfuold", include: false }];
    assert.equal(one(u).w7?.spend, 30);
  });

  it("no leads gives no cost per lead", () => {
    const i = base();
    i.days = [{ account_id: "A", campaign_id: "c1", day: "2026-12-11", spend: 20, leads: 0 }];
    assert.equal(one(i).w7?.cpl, null);
  });

  it("keeps the sheet (null + reason) when the window is not fully saved", () => {
    // 30 days not saved yet on 12/09 (data starts 11/10)
    const early = computeCpl({ ...base(), accounts: [{ account_id: "A", name: "Blossom Beauty.", checked_at: "2026-12-09T09:30:00Z" }] }, Date.parse("2026-12-09T12:00:00Z")).get(1)!;
    assert.equal(early.w30, null);
    assert.match(early.why.w30!, /12\/10\/2026/);
    assert.ok(early.w14);
    // lead count missing on a day with spend
    const i = base();
    i.days[0].leads = null;
    assert.deepEqual(one(i).w7, { spend: 37, leads: null, cpl: null, from: "2026-12-05", to: "2026-12-11" });
    assert.match(one(i).why.w7!, /lead count/);
    // lead count not switched on yet: spend from Facebook, no Facebook CPL
    const off = one({ ...base(), leadsOn: false });
    assert.equal(off.w7?.spend, 37);
    assert.equal(off.w7?.leads, null);
    assert.equal(off.w7?.cpl, null);
    // old read
    const old = base();
    old.accounts[0].checked_at = "2026-12-10T09:30:00Z";
    assert.equal(one(old).w7, null);
    // no account by that name
    const none = base();
    none.accounts = [];
    assert.equal(one(none).w7, null);
    // spend on a campaign with no name
    const unk = base();
    unk.days.push({ account_id: "A", campaign_id: "zzz", day: "2026-12-10", spend: 15, leads: 1 });
    assert.equal(one(unk).w7, null);
  });

  it("Spent (All) = lifetime spend up to its last day + the saved days after it, every tracked campaign", () => {
    const i: CplInput = { ...base(), allOn: true, daysFrom: "2026-11-09" };
    i.rows[0].spent_all = "1,000.00";
    i.accounts[0].lifetime_through = "2026-12-08";
    i.lifetime = [
      { campaign_id: "c1", account_id: "A", campaign_name: "Ad.Shark (FU) - Copy", spend: 900 },
      { campaign_id: "c3", account_id: "A", campaign_name: "Ad.Shark (FU) old", spend: 100 }, // paused but tracked: counts
      { campaign_id: "c2", account_id: "A", campaign_name: "Ad.Shark (T).", spend: 500 }, // not tracked
    ];
    // days after 12/08 up to 12/11: c1 12/11 = 20, c3 12/10 = 7 (c2 not tracked, 12/12 is today)
    assert.deepEqual(one(i).all, { spend: 1027, to: "2026-12-11" });
    // switched off, not read yet, or clearly below the sheet: the sheet stays, with the reason
    assert.equal(one({ ...i, allOn: false }).all, null);
    assert.match(one({ ...i, allOn: false }).why.all!, /checked/);
    const noRead = { ...i, accounts: [{ ...i.accounts[0], lifetime_through: null }] };
    assert.equal(one(noRead).all, null);
    const less = { ...i, rows: [{ ...i.rows[0], spent_all: 5000 }] };
    assert.equal(one(less).all, null);
    assert.match(one(less).why.all!, /less history/);
    // "no sheet" switch (Task 40): the sheet number is not given, so Facebook's own number shows
    assert.deepEqual(one({ ...i, rows: [{ ...i.rows[0], spent_all: null }] }).all, { spend: 1027, to: "2026-12-11" });
  });

  it("reads Facebook's website lead count", () => {
    assert.equal(websiteLeads({ actions: [{ action_type: "lead", value: "9" }, { action_type: "offsite_conversion.fb_pixel_lead", value: "7" }, { action_type: "link_click", value: "40" }] }), 7);
    assert.equal(websiteLeads({}), 0);
  });
});

describe("Daily Budget, Campaigns column and Paused chip from Facebook", () => {
  const ad = (campaign_id: string, name: string, status: string, extra: Partial<CplInput["campaigns"][number]> = {}) =>
    ({ campaign_id, account_id: "A", campaign_name: name, campaign_status: status, updated_at: READ, ...extra });
  const camps = (): CplInput => ({
    ...base(),
    campaigns: [
      ad("c1", "Ad.Shark (FU) - Copy", "ACTIVE", { campaign_daily_budget: 20 }),
      ad("c2", "Ad.Shark (T).", "ACTIVE", { campaign_daily_budget: 50 }), // not ours
      ad("c3", "Ad.Shark (FU) old", "PAUSED", { campaign_daily_budget: 10 }), // paused, spent $7 on 12/10
      ad("c4", "Ad.Shark (FU) dead", "PAUSED", { campaign_daily_budget: 99 }), // paused, no spend
    ],
  });

  it("lists running campaigns and ones that spent in 7 days; budget follows the same list", () => {
    const c = one(camps()).camp!;
    assert.deepEqual(c.campaigns, [
      { name: "Ad.Shark (FU) - Copy", norm: "adsharkfucopy", budget: 20, spent: 30, active: true, included: true, fb: [{ id: "c1", account_id: "A", active: true }] },
      { name: "Ad.Shark (FU) old", norm: "adsharkfuold", budget: 10, spent: 7, active: false, included: false, fb: [{ id: "c3", account_id: "A", active: false }] },
    ]);
    assert.equal(c.budget, 30);
    assert.equal(c.paused, false);
  });

  it("no campaign budget: adds the ad sets that are switched on, once each", () => {
    const i = camps();
    i.campaigns = [
      ad("c1", "Ad.Shark (FU)", "ACTIVE", { adset_id: "s1", adset_status: "ACTIVE", adset_daily_budget: "12" }),
      ad("c1", "Ad.Shark (FU)", "ACTIVE", { adset_id: "s1", adset_status: "ACTIVE", adset_daily_budget: "12" }),
      ad("c1", "Ad.Shark (FU)", "ACTIVE", { adset_id: "s2", adset_status: "PAUSED", adset_daily_budget: "40" }),
      ad("c1", "Ad.Shark (FU)", "ACTIVE", { adset_id: "s3", adset_status: "ACTIVE", adset_daily_budget: "8" }),
    ];
    assert.equal(one(i).camp!.budget, 20);
  });

  it("Paused = has our campaigns and none is running", () => {
    const i = camps();
    for (const c of i.campaigns) c.campaign_status = "PAUSED";
    const c = one(i).camp!;
    assert.equal(c.paused, true);
    assert.equal(c.budget, 30); // both spent in the last 7 days
    i.campaigns = [ad("c2", "Ad.Shark (T).", "PAUSED")];
    i.days = [];
    assert.equal(one(i).camp!.paused, false); // no campaign of ours at all
  });

  it("the team's tick shows a paused campaign in the list, without adding its budget", () => {
    const i = camps();
    i.overrides = [{ account_key: "blossom beauty.", campaign_norm: "adsharkfudead", include: true }];
    const c = one(i).camp!;
    assert.deepEqual(c.campaigns.map((x) => [x.norm, x.included]), [["adsharkfucopy", true], ["adsharkfudead", true], ["adsharkfuold", false]]);
    assert.equal(c.budget, 30);
  });

  it("an old disabled account next to the new one adds nothing; a second good account carries its own key", () => {
    const i = camps();
    i.accounts = [{ account_id: "A", name: "Blossom Beauty.", checked_at: READ, account_status: 1 }, { account_id: "B", name: "Blossom Beauty", checked_at: READ, account_status: 2 }];
    i.campaigns.push({ ...ad("c9", "Ad.Shark (FU)", "ACTIVE", { campaign_daily_budget: 500 }), account_id: "B" });
    assert.equal(one(i).camp!.budget, 30);
    i.accounts[1].account_status = 1;
    const c = one(i).camp!;
    assert.equal(c.budget, 530);
    assert.equal(c.campaigns.find((x) => x.norm === "adsharkfu")?.acct, "blossom beauty");
  });

  it("skips ad lines Facebook no longer gives, and keeps the sheet when Facebook was not read", () => {
    const i = camps();
    i.campaigns[0].updated_at = "2026-12-01T09:00:00Z";
    assert.deepEqual(one(i).camp!.campaigns.map((x) => x.norm), ["adsharkfuold"]);
    i.accounts[0].checked_at = "2026-12-09T09:00:00Z";
    const r = one(i);
    assert.equal(r.camp, null);
    assert.ok(r.why.camp);
  });
});

describe("Spent (All) with the saved old history", () => {
  const life = (): CplInput => ({
    ...base(), allOn: true, daysFrom: "2026-11-09",
    accounts: [{ account_id: "A", name: "Blossom Beauty.", checked_at: READ, lifetime_through: "2026-12-09" }],
    lifetime: [{ campaign_id: "c1", account_id: "A", campaign_name: "Ad.Shark (FU) - Copy", spend: 1000 }, { campaign_id: "c2", account_id: "A", campaign_name: "Ad.Shark (T).", spend: 500 }],
    days: [
      { account_id: "A", campaign_id: "c1", day: "2026-12-08", spend: 40, leads: 1 }, // inside the lifetime read
      { account_id: "A", campaign_id: "c1", day: "2026-12-09", spend: 30, leads: 1 }, // inside the lifetime read
      { account_id: "A", campaign_id: "c1", day: "2026-12-10", spend: 20, leads: 1 },
      { account_id: "A", campaign_id: "c1", day: "2026-12-11", spend: 10, leads: 1 },
    ],
  });

  it("the fill saves the sheet's surplus over Facebook on the freeze day, small gaps as 0", () => {
    const i = life();
    i.rows = [
      { sheet_row: 1, acct_key: "blossom beauty.", ad_account_name: "Blossom Beauty", spent_all: 3500 },
      { sheet_row: 2, acct_key: "no fb studio", ad_account_name: "No FB Studio", spent_all: "$1,234.50" },
    ];
    // Facebook up to 12/08 = 1000 lifetime (to 12/09) minus the $30 of 12/09 = 970.
    assert.deepEqual(computeOldHistory(i, "2026-12-08").rows, [
      { fam: "blossom beauty", sheet_total: 3500, fb_total: 970, extra: 2530, through: "2026-12-08" },
      { fam: "no fb studio", sheet_total: 1234.5, fb_total: null, extra: 1234.5, through: "2026-12-08" },
    ]);
    i.rows[0].spent_all = 985; // $15 apart: a cut-off difference, not history
    assert.equal(computeOldHistory(i, "2026-12-08").rows[0].extra, 0);
    i.accounts[0].lifetime_through = null;
    assert.deepEqual(computeOldHistory(i, "2026-12-08").skipped.map((x) => x.fam), ["blossom beauty"]);
  });

  it("Spent (All) = Facebook + saved extra, and keeps growing with Facebook's days", () => {
    const i = life();
    i.rows = [{ sheet_row: 1, acct_key: "blossom beauty.", ad_account_name: "Blossom Beauty", spent_all: 99999 }];
    assert.equal(one(i).all, null); // no saved history: Facebook far below the sheet keeps the sheet
    i.history = [{ fam: "blossom beauty", extra: 2530, through: "2026-12-08" }];
    assert.deepEqual(one(i).all, { spend: 3560, to: "2026-12-11", old: 2530 }); // 1000 + 20 + 10 + 2530
    i.history = [{ fam: "blossom beauty", extra: 0, through: "2026-12-08" }];
    assert.deepEqual(one(i).all, { spend: 1030, to: "2026-12-11" });
  });

  it("a client Facebook's read does not have shows the frozen total, only when the switch is on", () => {
    const i = life();
    i.rows = [{ sheet_row: 1, acct_key: "no fb studio", ad_account_name: "No FB Studio", spent_all: 1234.5 }];
    i.history = [{ fam: "no fb studio", extra: 1234.5, through: "2026-12-08" }];
    const r = one(i);
    assert.equal(r.connected, false);
    assert.deepEqual(r.all, { spend: 1234.5, to: "2026-12-08", old: 1234.5 });
    i.allOn = false;
    assert.equal(one(i).all, null);
  });
});
