import type { SupabaseClient } from "@supabase/supabase-js";
import { FB_FRESH_MS, acctFamily } from "@/lib/ad-account-status";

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
     (campaign_overrides), else when it is ACTIVE on Facebook now.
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
export type CplLifetime = { campaign_id: string; account_id: string; campaign_name: string | null; spend: number };
export type AllCell = { spend: number; to: string };

export const FB_DATA_SINCE = "2026-11-10"; // first day the nightly read saved (ad-stats.ts SINCE)
export const CPL_WINDOWS = [7, 14, 30] as const;
export type CplWindow = (typeof CPL_WINDOWS)[number];
export const LEADS_ON_KEY = "fb_cpl_leads_on";
/** leads = null: Facebook's lead count is not usable for this window (see why), so no Facebook CPL. */
export type CplCell = { spend: number; leads: number | null; cpl: number | null; from: string; to: string };
export type RowCpl = { [K in `w${CplWindow}`]: CplCell | null } & { all: AllCell | null; account: string | null; why: { [K in `w${CplWindow}` | "all"]?: string } };

export type CplAccount = { account_id: string; name: string | null; checked_at: string | null; lifetime_through?: string | null };
export type CplDay = { account_id: string; campaign_id: string | null; day: string; spend: number; leads: number | null };
export type CplCampaign = { campaign_id: string; account_id: string; campaign_name: string | null; campaign_status: string | null };
export type CplOverride = { account_key: string; campaign_norm: string; include: boolean };
export type CplRow = { sheet_row: number; acct_key: string | null; ad_account_name: string | null; spent_all?: number | string | null };
export type CplInput = { rows: CplRow[]; accounts: CplAccount[]; days: CplDay[]; campaigns: CplCampaign[]; patterns: string[]; overrides: CplOverride[]; leadsOn?: boolean; lifetime?: CplLifetime[]; allOn?: boolean; daysFrom?: string };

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

  const out = new Map<number, RowCpl>();
  for (const r of input.rows) {
    const res: RowCpl = { w7: null, w14: null, w30: null, all: null, account: null, why: {} };
    out.set(r.sheet_row, res);
    const fam = byFamily.get(acctFamily(r.acct_key)) ?? byFamily.get(acctFamily(r.ad_account_name));
    const all = (k: string) => { for (const w of CPL_WINDOWS) res.why[`w${w}`] = k; res.why.all = k; };
    if (!fam?.length) { all("Facebook has no ad account with this name in our nightly read"); continue; }
    const isFresh = (a: CplAccount) => !!a.checked_at && now - Date.parse(a.checked_at) <= FB_FRESH_MS;
    const fresh = fam.filter(isFresh);
    res.account = (fresh[0] ?? fam[0]).name;
    if (!fresh.length) { all("Facebook was not read for this ad account in the last 36 hours"); continue; }
    /* Last full day = the day before the oldest of the fresh reads. */
    const end = addDays(fresh.map((a) => String(a.checked_at).slice(0, 10)).sort()[0], -1);

    /* Spent (All). */
    res.why.all = (() => {
      if (input.allOn !== true) return "Facebook's all-time spend is being checked against the sheet first";
      if (fam.some((a) => !a.lifetime_through)) return "Facebook's all-time spend was not read yet for this ad account";
      if (input.daysFrom && fam.some((a) => addDays(String(a.lifetime_through), 1) < input.daysFrom!)) return "Facebook's all-time spend was read too long ago";
      let total = 0, unknown = 0;
      for (const a of fam) {
        for (const l of lifeByAcct.get(a.account_id) ?? []) if (tracked(campNorm(l.campaign_name))) total += l.spend;
        for (const d of daysByAcct.get(a.account_id) ?? []) {
          if (d.day <= String(a.lifetime_through) || d.day > end) continue;
          const norm = d.campaign_id ? campName.get(d.campaign_id) : undefined;
          if (norm == null) unknown += d.spend; else if (tracked(norm)) total += d.spend;
        }
      }
      if (unknown > Math.max(1, total * 0.01)) return "some spend is on a campaign whose name we could not read";
      const sheet = Number(String(r.spent_all ?? "").replace(/[$,]/g, "")) || 0;
      if (total < sheet * 0.95) return "Facebook gives less history than the sheet for this client (an old closed ad account, or campaigns older than 37 months)";
      res.all = { spend: round2(total), to: end };
      return undefined;
    })();
    if (!res.why.all) delete res.why.all;

    for (const w of CPL_WINDOWS) {
      const from = addDays(end, -(w - 1));
      if (from < FB_DATA_SINCE) { res.why[`w${w}`] = `Facebook numbers are saved from ${usDate(FB_DATA_SINCE)} only; the full ${w} days are there from ${usDate(addDays(FB_DATA_SINCE, w))}`; continue; }
      let spend = 0, leads = 0, noLeadCount = 0, unknown = 0, staleSpend = 0;
      for (const a of fam) {
        const key = String(a.name ?? "").trim().toLowerCase();
        for (const d of daysByAcct.get(a.account_id) ?? []) {
          if (d.day < from || d.day > end) continue;
          const norm = d.campaign_id ? campName.get(d.campaign_id) : undefined;
          if (norm == null) { unknown += d.spend; continue; }
          if (!tracked(norm)) continue;
          if (!(override.get(`${key}|${norm}`) ?? activeNow.has(`${a.account_id}|${norm}`))) continue;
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
type FbSaved = Pick<CplInput, "accounts" | "days" | "campaigns" | "lifetime" | "daysFrom">;
let saved: { at: number; data: FbSaved } | null = null;

async function loadSaved(svc: SupabaseClient): Promise<FbSaved> {
  if (saved && Date.now() - saved.at < 10 * 60_000) return saved.data;
  const since = new Date(Date.now() - 33 * 86400_000).toISOString().slice(0, 10);
  const [{ data: accounts, error }, days, campaigns, lifetime] = await Promise.all([
    svc.from("meta_ad_accounts").select("account_id, name, checked_at, lifetime_through"),
    allRows<CplDay>((a, b) => svc.from("meta_ad_daily").select("account_id, campaign_id, day, spend, leads").gte("day", since).order("ad_id").order("day").range(a, b)),
    allRows<CplCampaign>((a, b) => svc.from("meta_ad_status").select("campaign_id, account_id, campaign_name, campaign_status").order("ad_id").range(a, b)),
    allRows<CplLifetime>((a, b) => svc.from("meta_campaign_lifetime").select("campaign_id, account_id, campaign_name, spend").order("campaign_id").range(a, b)),
  ]);
  if (error) throw new Error(error.message);
  const data: FbSaved = {
    accounts: (accounts ?? []) as CplAccount[],
    days: days.map((d) => ({ ...d, spend: Number(d.spend ?? 0), leads: d.leads == null ? null : Number(d.leads) })),
    campaigns,
    lifetime: lifetime.map((l) => ({ ...l, spend: Number(l.spend ?? 0) })),
    daysFrom: since,
  };
  saved = { at: Date.now(), data };
  return data;
}

export async function cplByRow(svc: SupabaseClient): Promise<Map<number, RowCpl>> {
  const [fb, rows, pats, ovr, on] = await Promise.all([
    loadSaved(svc),
    svc.from("performance_overview").select("sheet_row, acct_key, ad_account_name, spent_all"),
    svc.from("tracked_campaigns").select("pattern"),
    svc.from("campaign_overrides").select("account_key, campaign_norm, include"),
    svc.from("app_settings").select("key, value").in("key", [LEADS_ON_KEY, SPENT_ALL_ON_KEY]),
  ]);
  const isOn = (k: string) => ((on.data ?? []) as { key: string; value: unknown }[]).some((s) => s.key === k && s.value === true);
  const err = rows.error ?? pats.error ?? ovr.error;
  if (err) throw new Error(err.message);
  return computeCpl({
    ...fb, rows: (rows.data ?? []) as CplRow[],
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
