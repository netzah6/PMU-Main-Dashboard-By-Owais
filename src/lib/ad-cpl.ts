import type { SupabaseClient } from "@supabase/supabase-js";
import { FB_ACCOUNT_STATUS, FB_FRESH_MS, acctFamily } from "@/lib/ad-account-status";

/* Performance tab: spend and cost per lead from Facebook's own numbers
   (owner 12/08/2026: "the CPL data comes from the google sheet right? I want
   it to come from the campaign as well so the data will be more accurate").

   Source: meta_ad_daily (spend + Facebook's website lead count per ad per
   day), saved every night by src/lib/ad-stats.ts. No Facebook call here.

   Same rules as the sheet numbers in the performance_overview view:
   - the ad accounts of a row = its name family (acctFamily: "Blossom Beauty"
     = "Blossom Beauty."), tried by the view's acct_key, then the ad account
     name; spend and leads are added up over every account in the family;
   - tracked campaigns only: the campaign name (letters and digits only)
     must contain one of tracked_campaigns.pattern;
   - a campaign counts when the team switched it on in the Campaigns column
     (campaign_overrides), else when it is ACTIVE on Facebook now or spent
     money inside the window (12/17/2026: a campaign switched off mid-week
     kept its spend out of Spent 7 / 14 / 30 and CPL). The team's untick wins.
   - CPL = spend ÷ Facebook's website leads, nothing when there are 0 leads.

   A window (7 / 14 / 30 days) = that many FULL days ending the day before
   the last nightly read (same as the sheet's "last N days", which leaves
   today out). The Facebook number is given only when the whole window is
   saved; otherwise `why` says what is missing and the screen keeps the
   sheet number, marked. Spend and leads are judged apart: a window can have
   its spend from Facebook while the lead count is not there yet (leads =
   null: Spent comes from Facebook, CPL stays the sheet's).

   The lead count is used only when app_settings "fb_cpl_leads_on" is true:
   it is switched on after the saved counts were checked against the sheet
   (first lead counts arrive with the nightly read of 12/09/2026). */

/* Spent (All) (owner 12/08/2026: "take the spent (all) as well from Facebook")
   = for every ad account of the family, every tracked campaign (running or
   not, like the sheet's all-time number): Facebook's lifetime spend up to
   meta_ad_accounts.lifetime_through (meta_campaign_lifetime, re-read about
   once a week) + the saved days after that (meta_ad_daily).
   Given only when: app_settings "fb_spent_all_on" is true (switched on after
   the first lifetime numbers were checked against the sheet), every account
   of the family has a lifetime read, and Facebook's total is not clearly
   below the sheet's (an old closed ad account that Facebook no longer gives
   us, or campaigns older than Facebook's 37 months, are only in the sheet). */
export const SPENT_ALL_ON_KEY = "fb_spent_all_on";
/* "No sheet" switch for the Performance tab (owner 12/10/2026, Task 40:
   "Yes, you can remove it, but first make sure that you have all the data
   coming from Facebook first"). When app_settings "perf_no_sheet" is true
   the tab never shows a Google Sheet number: a cell Facebook cannot fill
   stays empty, and Spent (All) is Facebook + the saved old history only
   (no "keep the sheet when Facebook is lower" rule). Off = the sheet is the
   back-up again, at once. The sheet sync itself keeps running for the other
   screens. */
export const NO_SHEET_KEY = "perf_no_sheet";

/* Daily Budget, the Campaigns column and the "Paused" chip (owner 12/09/2026:
   "we will only take the data from Facebook … rather than … the Google
   sheet"). From the ads Facebook gave in the nightly read (meta_ad_status:
   every ad with its campaign and ad set, their on/off state and budgets).
   Same idea as the sheet rule in the performance_overview view:
   - "front" ad accounts of the family only: the ones that are fine on
     Facebook (ACTIVE), else the other open ones; when every account is
     disabled or closed, only one (most spend in the last 7 days). So an old
     disabled account never doubles the budget.
   - tracked campaigns only, grouped by name (the team's tick is saved per
     account + campaign name).
   - a campaign is "Active" when Facebook says it is ACTIVE now.
   - its budget = the campaign's own daily budget, else the daily budgets of
     its ad sets that are switched on (the sheet shows nothing for these).
   - Daily Budget = the budgets of the campaigns that are Active now or
     spent in the last 7 days (the sheet's rule: every tracked campaign in
     its 7-day tab, also one paused a few days ago).
   - the list shows a campaign when it is Active, or spent in the last 7
     days, or the team ticked it on.
   - "Paused" = the client has tracked campaigns and none is Active.
   Given whenever Facebook was read for the family in the last 36 hours;
   otherwise the screen keeps the sheet's values, marked. */
/** fb: the Facebook campaigns behind this line (same name in one ad account), for the owner's on/off switch (src/lib/fb-campaign-switch.ts). */
export type CampItem = { name: string; norm: string; budget: number | null; spent: number | null; active: boolean; included: boolean; acct?: string; fb?: { id: string; account_id: string; active: boolean }[] };
export type CampCell = { budget: number; paused: boolean; campaigns: CampItem[] };
export type CplLifetime = { campaign_id: string; account_id: string; campaign_name: string | null; spend: number };
/** old = the part that comes from the saved old history (0 or absent: all of it is Facebook's). */
export type AllCell = { spend: number; to: string; old?: number };

/* Old history (owner 12/09/2026: "save it once from the sheet before anything
   is switched"). Facebook gives about 37 months of spend and nothing for ad
   accounts our reader no longer sees (closed or replaced accounts, studios
   not connected). The Google Sheet had all of it. Table ad_spend_old_history
   holds, per ad account name family, ONE frozen number: what the sheet's
   all-time total was on the freeze day MINUS what Facebook gives up to that
   same day ("extra", never below 0; the whole sheet total when Facebook has
   no account of that family). From then on
     Spent (All) = Facebook's all-time spend + extra
   which equals the sheet on the freeze day and grows with Facebook's own
   days after it. A gap under $50 or under 2% is saved as 0 (it is the sheet
   and Facebook cutting the last day at a different hour, not history).
   A family with no Facebook account shows the frozen total.
   With a saved row the "Facebook is clearly below the sheet" test is not
   needed any more (the gap is exactly what was saved). */
export const OLD_HISTORY_MIN = 50; // dollars; and over 2% of the sheet total
export type CplHistory = { fam: string; extra: number; through: string };
export type OldHistoryRow = { fam: string; sheet_total: number; fb_total: number | null; extra: number; through: string };

export const FB_DATA_SINCE = "2026-11-10"; // first day the nightly read saved (ad-stats.ts SINCE)
export const CPL_WINDOWS = [7, 14, 30] as const;
export type CplWindow = (typeof CPL_WINDOWS)[number];
export const LEADS_ON_KEY = "fb_cpl_leads_on";
/** leads = null: Facebook's lead count is not usable for this window (see why), so no Facebook CPL. */
export type CplCell = { spend: number; leads: number | null; cpl: number | null; from: string; to: string };
export type RowCpl = { [K in `w${CplWindow}`]: CplCell | null } & { all: AllCell | null; camp: CampCell | null; /** false = Facebook's nightly read has no ad account of this client's name family at all. */ connected: boolean; account: string | null; why: { [K in `w${CplWindow}` | "all" | "camp"]?: string } };

export type CplAccount = { account_id: string; name: string | null; checked_at: string | null; lifetime_through?: string | null; account_status?: number | null };
export type CplDay = { account_id: string; campaign_id: string | null; day: string; spend: number; leads: number | null };
/* One line per AD (meta_ad_status). The budget / ad set / updated_at fields are only needed for the Campaigns column. */
export type CplCampaign = {
  campaign_id: string; account_id: string; campaign_name: string | null; campaign_status: string | null;
  campaign_daily_budget?: number | string | null; adset_id?: string | null; adset_status?: string | null; adset_daily_budget?: number | string | null; updated_at?: string | null;
};
export type CplOverride = { account_key: string; campaign_norm: string; include: boolean };
export type CplRow = { sheet_row: number; acct_key: string | null; ad_account_name: string | null; spent_all?: number | string | null };
export type CplInput = { rows: CplRow[]; accounts: CplAccount[]; days: CplDay[]; campaigns: CplCampaign[]; patterns: string[]; overrides: CplOverride[]; leadsOn?: boolean; lifetime?: CplLifetime[]; allOn?: boolean; daysFrom?: string; history?: CplHistory[] };

const campNorm = (t: unknown) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function computeCpl(input: CplInput, now = Date.now()): Map<number, RowCpl> {
  const patterns = [...new Set(input.patterns.map((p) => p.trim()).filter(Boolean))];
  const tracked = (norm: string) => patterns.some((p) => norm.includes(p));

  /* campaign id → name; account + campaign name → is it ACTIVE on Facebook now. */
  const campName = new Map<string, string>();
  const activeNow = new Set<string>();
  for (const c of input.campaigns) {
    if (!c.campaign_id || c.campaign_name == null) continue;
    const norm = campNorm(c.campaign_name);
    campName.set(c.campaign_id, norm);
    if (c.campaign_status === "ACTIVE") activeNow.add(`${c.account_id}|${norm}`);
  }
  const override = new Map(input.overrides.map((o) => [`${o.account_key}|${o.campaign_norm}`, o.include]));
  const lifeByAcct = new Map<string, CplLifetime[]>();
  for (const l of input.lifetime ?? []) {
    if (!campName.has(l.campaign_id) && l.campaign_name != null) campName.set(l.campaign_id, campNorm(l.campaign_name));
    if (!lifeByAcct.has(l.account_id)) lifeByAcct.set(l.account_id, []);
    lifeByAcct.get(l.account_id)!.push(l);
  }

  const byFamily = new Map<string, CplAccount[]>();
  for (const a of input.accounts) {
    const fam = acctFamily(a.name);
    if (!fam) continue;
    if (!byFamily.has(fam)) byFamily.set(fam, []);
    byFamily.get(fam)!.push(a);
  }
  const daysByAcct = new Map<string, CplDay[]>();
  for (const d of input.days) {
    if (!daysByAcct.has(d.account_id)) daysByAcct.set(d.account_id, []);
    daysByAcct.get(d.account_id)!.push(d);
  }

  /* Daily Budget, Campaigns column, "Paused" chip (see CampCell above). */
  const adsByAcct = new Map<string, CplCampaign[]>();
  for (const c of input.campaigns) {
    if (!c.campaign_id || c.campaign_name == null) continue;
    if (!adsByAcct.has(c.account_id)) adsByAcct.set(c.account_id, []);
    adsByAcct.get(c.account_id)!.push(c);
  }
  const moneyOrNull = (v: unknown) => { const n = v == null || v === "" ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
  const DEAD = new Set(["DISABLED", "CLOSED", "PENDING_CLOSURE"]);
  const tier = (a: CplAccount) => { const w = a.account_status == null ? "" : FB_ACCOUNT_STATUS[Number(a.account_status)] ?? ""; return w === "ACTIVE" ? 1 : DEAD.has(w) ? 3 : 2; };
  function campCell(r: CplRow, fresh: CplAccount[], end: string): CampCell {
    const from7 = addDays(end, -6);
    const spent7 = (a: CplAccount, ids?: Set<string>) => {
      let s = 0;
      for (const d of daysByAcct.get(a.account_id) ?? []) if (d.day >= from7 && d.day <= end && (!ids || (d.campaign_id != null && ids.has(d.campaign_id)))) s += d.spend;
      return s;
    };
    const best = Math.min(...fresh.map(tier));
    const front = best < 3 ? fresh.filter((a) => tier(a) === best)
      : [[...fresh].sort((a, b) => spent7(b) - spent7(a) || String(a.name).localeCompare(String(b.name)))[0]];
    const mainKey = String(r.acct_key ?? "").trim().toLowerCase();
    const items: (CampItem & { rn: number })[] = [];
    let budget = 0, nTracked = 0, anyActive = false;
    front.forEach((a, rn) => {
      const key = String(a.name ?? "").trim().toLowerCase();
      /* An ad that Facebook no longer gives (deleted, archived) keeps its old line: skip lines not refreshed by the last read. */
      const cut = Date.parse(String(a.checked_at)) - 6 * 3_600_000;
      type Camp = { active: boolean; own: number | null; sets: Map<string, { on: boolean; budget: number | null }> };
      const groups = new Map<string, { name: string; camps: Map<string, Camp> }>();
      for (const c of adsByAcct.get(a.account_id) ?? []) {
        if (c.updated_at && Date.parse(c.updated_at) < cut) continue;
        const norm = campNorm(c.campaign_name);
        if (!tracked(norm)) continue;
        if (!groups.has(norm)) groups.set(norm, { name: String(c.campaign_name), camps: new Map() });
        const g = groups.get(norm)!;
        if (String(c.campaign_name) < g.name) g.name = String(c.campaign_name);
        if (!g.camps.has(c.campaign_id)) g.camps.set(c.campaign_id, { active: c.campaign_status === "ACTIVE", own: moneyOrNull(c.campaign_daily_budget), sets: new Map() });
        if (c.adset_id) g.camps.get(c.campaign_id)!.sets.set(c.adset_id, { on: c.adset_status === "ACTIVE" || c.adset_status === "CAMPAIGN_PAUSED", budget: moneyOrNull(c.adset_daily_budget) });
      }
      for (const l of lifeByAcct.get(a.account_id) ?? []) if (tracked(campNorm(l.campaign_name)) && !groups.has(campNorm(l.campaign_name))) nTracked++;
      for (const [norm, g] of groups) {
        nTracked++;
        const camps = [...g.camps.values()];
        const active = camps.some((c) => c.active);
        let b: number | null = null;
        for (const c of camps) {
          if (active && !c.active) continue;
          const sets = [...c.sets.values()].filter((s) => s.on && s.budget != null);
          const one = c.own ?? (sets.length ? sets.reduce((x, s) => x + (s.budget ?? 0), 0) : null);
          if (one != null) b = (b ?? 0) + one;
        }
        const spent = round2(spent7(a, new Set(g.camps.keys())));
        const ovr = override.get(`${key}|${norm}`);
        if (active) anyActive = true;
        if (active || spent > 0) budget += b ?? 0;
        if (!active && !(spent > 0) && ovr !== true) continue;
        const fb = [...g.camps.entries()].map(([id, c]) => ({ id, account_id: a.account_id, active: c.active }));
        items.push({ name: g.name, norm, budget: b == null ? null : round2(b), spent, active, included: ovr ?? active, ...(key !== mainKey ? { acct: key } : {}), fb, rn });
      }
    });
    items.sort((x, y) => Number(y.included) - Number(x.included) || x.name.localeCompare(y.name) || x.rn - y.rn);
    return { budget: round2(budget), paused: nTracked > 0 && !anyActive, campaigns: items.map((c) => ({ name: c.name, norm: c.norm, budget: c.budget, spent: c.spent, active: c.active, included: c.included, ...(c.acct ? { acct: c.acct } : {}), ...(c.fb?.length ? { fb: c.fb } : {}) })) };
  }

  const hist = new Map((input.history ?? []).map((h) => [h.fam, h]));
  const histOf = (r: CplRow) => hist.get(acctFamily(r.acct_key)) ?? hist.get(acctFamily(r.ad_account_name));

  const out = new Map<number, RowCpl>();
  for (const r of input.rows) {
    const res: RowCpl = { w7: null, w14: null, w30: null, all: null, camp: null, connected: true, account: null, why: {} };
    out.set(r.sheet_row, res);
    const fam = byFamily.get(acctFamily(r.acct_key)) ?? byFamily.get(acctFamily(r.ad_account_name));
    const all = (k: string) => { for (const w of CPL_WINDOWS) res.why[`w${w}`] = k; res.why.all = k; res.why.camp = k; };
    if (!fam?.length) {
      res.connected = false; all("Facebook has no ad account with this name in our nightly read");
      const h = histOf(r);
      if (h && input.allOn === true) { res.all = { spend: round2(h.extra), to: h.through, old: round2(h.extra) }; delete res.why.all; }
      continue;
    }
    const isFresh = (a: CplAccount) => !!a.checked_at && now - Date.parse(a.checked_at) <= FB_FRESH_MS;
    const fresh = fam.filter(isFresh);
    res.account = (fresh[0] ?? fam[0]).name;
    if (!fresh.length) { all("Facebook was not read for this ad account in the last 36 hours"); continue; }
    /* Last full day = the day before the oldest of the fresh reads. */
    const end = addDays(fresh.map((a) => String(a.checked_at).slice(0, 10)).sort()[0], -1);

    res.camp = campCell(r, fresh, end);

    /* Spent (All). */
    res.why.all = (() => {
      if (input.allOn !== true) return "Facebook's all-time spend is being checked against the sheet first";
      const fb = fbAllTime(input, fam, end, tracked, campName, lifeByAcct, daysByAcct);
      if (typeof fb === "string") return fb;
      const h = histOf(r);
      if (h) { res.all = { spend: round2(fb + h.extra), to: end, ...(h.extra > 0 ? { old: round2(h.extra) } : {}) }; return undefined; }
      const sheet = Number(String(r.spent_all ?? "").replace(/[$,]/g, "")) || 0;
      if (fb < sheet * 0.95) return "Facebook gives less history than the sheet for this client (an old closed ad account, or campaigns older than 37 months)";
      res.all = { spend: round2(fb), to: end };
      return undefined;
    })();
    if (!res.why.all) delete res.why.all;

    for (const w of CPL_WINDOWS) {
      const from = addDays(end, -(w - 1));
      if (from < FB_DATA_SINCE) { res.why[`w${w}`] = `Facebook numbers are saved from ${usDate(FB_DATA_SINCE)} only; the full ${w} days are there from ${usDate(addDays(FB_DATA_SINCE, w))}`; continue; }
      let spend = 0, leads = 0, noLeadCount = 0, unknown = 0, staleSpend = 0;
      /* Owner/Max 12/17/2026: money really spent must show. A campaign counts
         when the team ticked it on, else when it is ON now OR it spent money
         inside this window (switched off mid-week). The team's untick wins. */
      const spentIn = new Set<string>();
      for (const a of fam) for (const d of daysByAcct.get(a.account_id) ?? []) {
        if (d.day < from || d.day > end || !(d.spend > 0) || !d.campaign_id) continue;
        const norm = campName.get(d.campaign_id);
        if (norm != null) spentIn.add(`${a.account_id}|${norm}`);
      }
      for (const a of fam) {
        const key = String(a.name ?? "").trim().toLowerCase();
        for (const d of daysByAcct.get(a.account_id) ?? []) {
          if (d.day < from || d.day > end) continue;
          const norm = d.campaign_id ? campName.get(d.campaign_id) : undefined;
          if (norm == null) { unknown += d.spend; continue; }
          if (!tracked(norm)) continue;
          const ck = `${a.account_id}|${norm}`;
          if (!(override.get(`${key}|${norm}`) ?? (activeNow.has(ck) || spentIn.has(ck)))) continue;
          if (!isFresh(a)) { staleSpend += d.spend; continue; }
          spend += d.spend;
          if (d.leads == null) noLeadCount += d.spend; else leads += d.leads;
        }
      }
      const small = Math.max(1, spend * 0.01);
      if (staleSpend > small) { res.why[`w${w}`] = "one ad account of this client was not read by Facebook in the last 36 hours"; continue; }
      if (unknown > small) { res.why[`w${w}`] = "some spend is on a campaign whose name we could not read"; continue; }
      const noLeads = input.leadsOn === false ? "Facebook's lead count is being checked against the sheet first"
        : noLeadCount > small ? "Facebook's lead count is not saved yet for some of these days" : null;
      if (noLeads) res.why[`w${w}`] = noLeads;
      res[`w${w}`] = { spend: round2(spend), leads: noLeads ? null : leads, cpl: !noLeads && leads > 0 ? round2(spend / leads) : null, from, to: end };
    }
  }
  return out;
}

/* Facebook's all-time spend of a family's tracked campaigns up to and including
   `upTo`: the lifetime read (up to each account's lifetime_through) plus the
   saved days after it; when the lifetime read is newer than `upTo`, the saved
   days after `upTo` are taken off again. A string = why it cannot be given. */
function fbAllTime(input: CplInput, fam: CplAccount[], upTo: string, tracked: (norm: string) => boolean, campName: Map<string, string>,
  lifeByAcct: Map<string, CplLifetime[]>, daysByAcct: Map<string, CplDay[]>): number | string {
  if (fam.some((a) => !a.lifetime_through)) return "Facebook's all-time spend was not read yet for this ad account";
  if (input.daysFrom && fam.some((a) => addDays(String(a.lifetime_through), 1) < input.daysFrom! || addDays(upTo, 1) < input.daysFrom!)) return "Facebook's all-time spend was read too long ago";
  let total = 0, unknown = 0;
  for (const a of fam) {
    const life = String(a.lifetime_through);
    for (const l of lifeByAcct.get(a.account_id) ?? []) if (tracked(campNorm(l.campaign_name))) total += l.spend;
    for (const d of daysByAcct.get(a.account_id) ?? []) {
      const sign = d.day > life && d.day <= upTo ? 1 : d.day > upTo && d.day <= life ? -1 : 0;
      if (!sign) continue;
      const norm = d.campaign_id ? campName.get(d.campaign_id) : undefined;
      if (norm == null) unknown += d.spend; else if (tracked(norm)) total += sign * d.spend;
    }
  }
  if (unknown > Math.max(1, total * 0.01)) return "some spend is on a campaign whose name we could not read";
  return total;
}

/* The one-time fill of ad_spend_old_history (scripts/fill-ad-spend-old-history.mts).
   rows[].spent_all must be the SHEET's all-time number, and `through` the last
   day that number covers. One row per family key; a client whose family
   Facebook cannot total yet is left out and named in `skipped`. */
export function computeOldHistory(input: CplInput, through: string): { rows: OldHistoryRow[]; skipped: { fam: string; why: string }[] } {
  const patterns = [...new Set(input.patterns.map((p) => p.trim()).filter(Boolean))];
  const tracked = (norm: string) => patterns.some((p) => norm.includes(p));
  const campName = new Map<string, string>();
  for (const c of input.campaigns) if (c.campaign_id && c.campaign_name != null) campName.set(c.campaign_id, campNorm(c.campaign_name));
  const lifeByAcct = new Map<string, CplLifetime[]>();
  for (const l of input.lifetime ?? []) {
    if (!campName.has(l.campaign_id) && l.campaign_name != null) campName.set(l.campaign_id, campNorm(l.campaign_name));
    if (!lifeByAcct.has(l.account_id)) lifeByAcct.set(l.account_id, []);
    lifeByAcct.get(l.account_id)!.push(l);
  }
  const byFamily = new Map<string, CplAccount[]>();
  for (const a of input.accounts) { const f = acctFamily(a.name); if (!f) continue; if (!byFamily.has(f)) byFamily.set(f, []); byFamily.get(f)!.push(a); }
  const daysByAcct = new Map<string, CplDay[]>();
  for (const d of input.days) { if (!daysByAcct.has(d.account_id)) daysByAcct.set(d.account_id, []); daysByAcct.get(d.account_id)!.push(d); }

  const rows = new Map<string, OldHistoryRow>();
  const skipped: { fam: string; why: string }[] = [];
  for (const r of input.rows) {
    const k1 = acctFamily(r.acct_key), k2 = acctFamily(r.ad_account_name);
    const key = k1 || k2;
    if (!key || rows.has(key)) continue;
    const sheet = Number(String(r.spent_all ?? "").replace(/[$,]/g, "")) || 0;
    const fam = byFamily.get(k1) ?? byFamily.get(k2);
    if (!fam?.length) { rows.set(key, { fam: key, sheet_total: round2(sheet), fb_total: null, extra: round2(sheet), through }); continue; }
    const fb = fbAllTime(input, fam, through, tracked, campName, lifeByAcct, daysByAcct);
    if (typeof fb === "string") { skipped.push({ fam: key, why: fb }); continue; }
    /* A gap of a few dollars is only the sheet and Facebook cutting the last day at a different hour: not history. */
    const gap = sheet - fb;
    rows.set(key, { fam: key, sheet_total: round2(sheet), fb_total: round2(fb), extra: gap > Math.max(OLD_HISTORY_MIN, sheet * 0.02) ? round2(gap) : 0, through });
  }
  return { rows: [...rows.values()], skipped };
}

export const usDate = (ymd: string) => `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}/${ymd.slice(0, 4)}`;

/* ── server side ── */
async function allRows<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/* The saved Facebook numbers change once a night: keep them 10 minutes per
   server instance. Rows, tracked patterns and the team's campaign switches
   are read fresh every time (a switch must show at once). */
type FbSaved = Pick<CplInput, "accounts" | "days" | "campaigns" | "lifetime" | "daysFrom" | "history">;
let saved: { at: number; data: FbSaved } | null = null;

async function loadSaved(svc: SupabaseClient): Promise<FbSaved> {
  if (saved && Date.now() - saved.at < 10 * 60_000) return saved.data;
  const since = new Date(Date.now() - 33 * 86400_000).toISOString().slice(0, 10);
  const [{ data: accounts, error }, days, campaigns, lifetime, history] = await Promise.all([
    svc.from("meta_ad_accounts").select("account_id, name, checked_at, lifetime_through, account_status"),
    allRows<CplDay>((a, b) => svc.from("meta_ad_daily").select("account_id, campaign_id, day, spend, leads").gte("day", since).order("ad_id").order("day").range(a, b)),
    allRows<CplCampaign>((a, b) => svc.from("meta_ad_status").select("campaign_id, account_id, campaign_name, campaign_status, campaign_daily_budget, adset_id, adset_status, adset_daily_budget, updated_at").order("ad_id").range(a, b)),
    allRows<CplLifetime>((a, b) => svc.from("meta_campaign_lifetime").select("campaign_id, account_id, campaign_name, spend").order("campaign_id").range(a, b)),
    /* No table yet, or it cannot be read: no saved history, Spent (All) keeps its old rule. */
    svc.from("ad_spend_old_history").select("fam, extra, through").then((r) => (r.error ? [] : (r.data ?? []) as CplHistory[]), () => [] as CplHistory[]),
  ]);
  if (error) throw new Error(error.message);
  const data: FbSaved = {
    accounts: (accounts ?? []) as CplAccount[],
    days: days.map((d) => ({ ...d, spend: Number(d.spend ?? 0), leads: d.leads == null ? null : Number(d.leads) })),
    campaigns,
    lifetime: lifetime.map((l) => ({ ...l, spend: Number(l.spend ?? 0) })),
    daysFrom: since,
    history: history.map((h) => ({ fam: String(h.fam), extra: Number(h.extra ?? 0), through: String(h.through).slice(0, 10) })),
  };
  saved = { at: Date.now(), data };
  return data;
}

/** The "no sheet" switch as the last cplByRow call read it. */
let lastNoSheet = false;
export const noSheetOn = () => lastNoSheet;

export async function cplByRow(svc: SupabaseClient): Promise<Map<number, RowCpl>> {
  const [fb, rows, pats, ovr, on] = await Promise.all([
    loadSaved(svc),
    svc.from("performance_overview").select("sheet_row, acct_key, ad_account_name, spent_all"),
    svc.from("tracked_campaigns").select("pattern"),
    svc.from("campaign_overrides").select("account_key, campaign_norm, include"),
    svc.from("app_settings").select("key, value").in("key", [LEADS_ON_KEY, SPENT_ALL_ON_KEY, NO_SHEET_KEY]),
  ]);
  const isOn = (k: string) => ((on.data ?? []) as { key: string; value: unknown }[]).some((s) => s.key === k && s.value === true);
  const err = rows.error ?? pats.error ?? ovr.error;
  if (err) throw new Error(err.message);
  const noSheet = isOn(NO_SHEET_KEY);
  lastNoSheet = noSheet;
  return computeCpl({
    ...fb, rows: ((rows.data ?? []) as CplRow[]).map((r) => (noSheet ? { ...r, spent_all: null } : r)),
    patterns: ((pats.data ?? []) as { pattern: string | null }[]).map((p) => String(p.pattern ?? "")),
    overrides: (ovr.data ?? []) as CplOverride[],
    leadsOn: isOn(LEADS_ON_KEY),
    allOn: isOn(SPENT_ALL_ON_KEY),
  });
}

/* For the boxes at the top of the Performance tab: when the nightly Facebook
   read last ran and how many ad accounts it reached in its last round (the
   last 26 hours: one night plus a little room, so the box does not turn red
   between midnight and the read itself). */
export type FbRead = { lastAt: string | null; total: number; recent: number };
export async function fbReadSummary(svc: SupabaseClient, now = Date.now()): Promise<FbRead> {
  const { accounts } = await loadSaved(svc);
  const times = accounts.map((a) => a.checked_at).filter((t): t is string => !!t).sort();
  return { lastAt: times[times.length - 1] ?? null, total: accounts.length, recent: times.filter((t) => now - Date.parse(t) <= 26 * 3_600_000).length };
}
