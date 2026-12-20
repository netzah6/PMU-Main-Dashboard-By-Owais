import type { SupabaseClient } from "@supabase/supabase-js";
import { NAMES_KEY } from "@/lib/ad-breakdown";
import { adsReadTokens } from "@/lib/ad-names";
import { acctFamily } from "@/lib/ad-account-status";

/* Spend per ad per day, ad / ad set / campaign status and budgets, and ad
   account health, for the Performance "Which ad brings deposits" panel and
   the 📣 ad-problem alert (owner 12/06/2026: "cost per lead for each ad …
   the campaign budget … if the ads are actually active and running and if
   there is maybe any issue with the ads").

   Same care as the name job (src/lib/ad-names.ts):
   - once a night only (a few runs right after each other, each stops after
     ~4 minutes and the next one picks up where it stopped);
   - only ad accounts that our funnel leads came from, plus (owner
     12/07/2026, to replace the Google Sheet spend numbers) every ad account
     AdsReader holds that spent money in the last 30 days — the list is read
     once a day (1 read per 100 accounts);
   - plus (owner 12/10/2026, Task 40: the Performance tab with no Google
     Sheet at all) every ad account AdsReader holds that belongs to a Live
     or Paused client (same name family as the client list's "Ad account
     Name" or "Business Name"), even with no spend: its status and all-time
     spend then come from Facebook, not the sheet. Found in the same daily
     list read, no extra reads for the list;
   - 2 reads per ad account (account + its ads in one, spend in the other),
     more only when Facebook splits a long answer into pages;
   - 2.5 seconds between reads, the read-only AdsReader key only;
   - stops at once on any "slow down" or "key not valid" answer.
   Spend: the first time an ad account is read, every day since 11/10/2026
   (when the funnel started saving ad numbers); after that the last 3 days
   (Facebook still corrects recent days).
   Leads (owner 12/08/2026: cost per lead from Facebook, not the sheet):
   the same spend read also carries Facebook's own website lead count per ad
   per day (meta_ad_daily.leads; the same number as the sheet's "Website
   leads" column). The first night after this was added each account is read
   once more from 11/10/2026 so the older days get their lead count too
   (state.leadsFilled remembers which accounts are done).
   All-time spend (owner 12/08/2026: "take the spent (all) as well from
   Facebook"): our saved days start 11/10/2026, so once every account was
   read for the night, the time that is left in the run reads the lifetime
   spend per campaign (1 read per ad account, plus pages) for the accounts
   whose lifetime number is older than 6 days, oldest first. Saved in
   meta_campaign_lifetime + meta_ad_accounts.lifetime_through (the last day
   the number covers). The days after that come from meta_ad_daily. This
   step never runs before the nightly read is complete. */

const GRAPH = "https://graph.facebook.com/v25.0";
const STATE_KEY = "meta_ad_stats_state";
const GAP_MS = 2500;
const RUN_BUDGET_MS = 230_000;
const SINCE = "2026-11-10";
const STOP_CODES = new Set([4, 17, 32, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014, 613, 190, 102, 368]);
const LIFETIME_EVERY_MS = 6 * 86400_000;
/* Facebook keeps numbers for 37 months; ask for a little less so the range is always accepted. */
const LIFETIME_DAYS = 36 * 30;
const AD_STATES = ["ACTIVE", "PAUSED", "ADSET_PAUSED", "CAMPAIGN_PAUSED", "DISAPPROVED", "WITH_ISSUES", "PENDING_REVIEW", "IN_PROCESS", "PREAPPROVED", "PENDING_BILLING_INFO"];
/* Ad account states that mean the ads can't run (Meta's account_status). */
const ACCOUNT_BAD: Record<number, string> = {
  2: "the ad account is disabled", 3: "the ad account has an unpaid bill", 7: "the ad account is under review by Facebook",
  8: "the ad account is waiting for a payment to settle", 9: "the ad account is in a grace period (payment problem)", 100: "the ad account is being closed",
};
const AD_BAD: Record<string, string> = { DISAPPROVED: "rejected by Facebook", WITH_ISSUES: "has a problem", PENDING_BILLING_INFO: "waiting for payment details" };

/* Facebook's name for "Website leads" (a lead counted by the pixel on the booking page). */
const LEAD_ACTION = "offsite_conversion.fb_pixel_lead";
/* Facebook's own "website purchases" = our deposits as Facebook counts them (Task 135b, owner yes 12/19/2026):
   pixel + our server Purchase, credited to an ad she clicked in the last 7 days or saw in the last day. */
const PURCHASE_ACTION = "offsite_conversion.fb_pixel_purchase";
export const websitePurchases = (r: { actions?: { action_type?: string; value?: string }[] }): number =>
  (r.actions ?? []).filter((a) => a.action_type === PURCHASE_ACTION).reduce((n, a) => n + (Number(a.value) || 0), 0);
type InsightRow = { ad_id?: string; adset_id?: string; campaign_id?: string; date_start?: string; spend?: string; impressions?: string; clicks?: string; actions?: { action_type?: string; value?: string }[] };
export const websiteLeads = (r: { actions?: { action_type?: string; value?: string }[] }): number =>
  (r.actions ?? []).filter((a) => a.action_type === LEAD_ACTION).reduce((n, a) => n + (Number(a.value) || 0), 0);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const money = (v: unknown) => (v == null || v === "" ? null : Number(v) / 100);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

class StopError extends Error {}

type Graph = Record<string, unknown> & { error?: { code?: number; message?: string }; paging?: { next?: string }; data?: unknown[] };

async function graphGet(url: string, token: string): Promise<Graph> {
  const r = await fetch(`${url}${url.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`, { cache: "no-store", signal: AbortSignal.timeout(20000) });
  const j = (await r.json().catch(() => ({}))) as Graph;
  const code = Number(j?.error?.code ?? 0);
  if (STOP_CODES.has(code)) throw new StopError(`Facebook said stop (code ${code})`);
  if (!r.ok) throw new Error(`HTTP ${r.status} code ${code || "?"}`);
  return j;
}
/* Meta's "next page" link carries the key it was asked with: strip it, add ours. */
const stripToken = (u: string) => u.replace(/([?&])access_token=[^&]*&?/, "$1").replace(/[?&]$/, "");

type AdRow = {
  id: string; name?: string; effective_status?: string;
  issues_info?: { error_message?: string; error_summary?: string }[];
  ad_review_feedback?: { global?: Record<string, string> };
  adset?: { id?: string; name?: string; effective_status?: string; daily_budget?: string; lifetime_budget?: string };
  campaign?: { id?: string; name?: string; effective_status?: string; daily_budget?: string; lifetime_budget?: string };
  creative?: { thumbnail_url?: string };
};

export async function refreshAdStats(svc: SupabaseClient): Promise<Record<string, unknown>> {
  const started = Date.now();
  statusByFamily = null; // fresh client-list statuses every run
  const tokens = adsReadTokens();
  if (!tokens.length) return { skipped: "no read-ads key yet" };

  /* Ad accounts = the ones the name job found for our funnel ads … */
  const { data: namesRow } = await svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle();
  const names = (namesRow?.value ?? {}) as Record<string, { a?: string }>;
  const funnelAccounts = new Set(Object.values(names).map((e) => e.a).filter((a): a is string => !!a && a !== "?"));

  const today = ymd(new Date());
  const { data: stRow } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  let state = (stRow?.value ?? {}) as { day?: string; done?: string[]; tokenFor?: Record<string, number>; spending?: string[]; quiet?: string[]; leadsFilled?: string[]; buysFilled?: string[] };
  if (state.day !== today) state = { day: today, done: [], tokenFor: state.tokenFor ?? {}, leadsFilled: state.leadsFilled ?? [], buysFilled: state.buysFilled ?? [] };
  const done = new Set(state.done ?? []);
  const tokenFor = state.tokenFor ?? {};
  /* Accounts whose days since 11/10/2026 already carry Facebook's lead count. */
  const leadsFilled = new Set(state.leadsFilled ?? []);
  /* Accounts whose older days already carry Facebook's purchase count (read once more from 11/10/2026 the first night). */
  const buysFilled = new Set(state.buysFilled ?? []);
  const saveState = () => svc.from("app_settings").upsert({ key: STATE_KEY, value: { ...state, done: [...done], tokenFor, leadsFilled: [...leadsFilled], buysFilled: [...buysFilled] }, updated_at: new Date().toISOString() });

  let calls = 0, stopped: string | null = null, accountsRead = 0, failed = 0, adsSaved = 0, daysSaved = 0;

  /* … plus every account AdsReader holds that spent in the last 30 days, and
     the quiet ones of our Live / Paused clients (list read once a day). */
  if (!state.spending) {
    const spending: string[] = [], quiet: string[] = [];
    try {
      const clientFams = await clientFamilies(svc);
      for (const t of tokens) {
        for (let url: string | undefined = `${GRAPH}/me/adaccounts?fields=account_id,name,insights.date_preset(last_30d){spend}&limit=100`; url; ) {
          if (calls) await sleep(GAP_MS);
          calls++;
          const page = await graphGet(url, t);
          for (const a of (page.data ?? []) as { account_id: string; name?: string; insights?: { data?: { spend?: string }[] } }[]) {
            if (Number(a.insights?.data?.[0]?.spend ?? 0) > 0) spending.push(String(a.account_id));
            else if (clientFams.has(acctFamily(a.name))) quiet.push(String(a.account_id));
          }
          url = page.paging?.next ? stripToken(page.paging.next) : undefined;
        }
      }
      state.spending = [...new Set(spending)];
      state.quiet = [...new Set(quiet)].filter((a) => !state.spending!.includes(a));
      await saveState();
    } catch (e) {
      if (e instanceof StopError) { await saveState(); return { stopped: e.message, calls }; }
      state.spending = []; // list failed today: read the funnel accounts only
    }
  }

  const { data: known } = await svc.from("meta_ad_accounts").select("account_id, first_filled_at, checked_at, lifetime_checked_at");
  const filled = new Map((known ?? []).map((k) => [String(k.account_id), k.first_filled_at as string | null]));
  const checked = new Map((known ?? []).map((k) => [String(k.account_id), (k.checked_at as string | null) ?? ""]));
  /* Least recently read first, so if one night runs out of time no account is skipped two nights in a row. */
  const accounts = [...new Set([...funnelAccounts, ...(state.spending ?? []), ...(state.quiet ?? [])])]
    .sort((a, b) => (checked.get(a) ?? "").localeCompare(checked.get(b) ?? "") || a.localeCompare(b));
  if (!accounts.length) return { skipped: "no ad accounts known yet" };
  const call = async (url: string, acct: string): Promise<Graph> => {
    /* The key that worked for this account last time first, then the rest. */
    const order = [...tokens.keys()].sort((a, b) => (a === tokenFor[acct] ? -1 : b === tokenFor[acct] ? 1 : a - b));
    let last: unknown = null;
    for (const i of order) {
      if (calls) await sleep(GAP_MS);
      calls++;
      try { const j = await graphGet(url, tokens[i]); tokenFor[acct] = i; return j; }
      catch (e) { if (e instanceof StopError) throw e; last = e; }
    }
    throw last instanceof Error ? last : new Error("no key could read this account");
  };

  for (const acct of accounts) {
    if (done.has(acct)) continue;
    if (Date.now() - started > RUN_BUDGET_MS) break;
    try {
      /* 1) account health + its ads with status, ad set and campaign budgets. */
      const adFields = "id,name,effective_status,issues_info,ad_review_feedback,adset{id,name,effective_status,daily_budget,lifetime_budget},campaign{id,name,effective_status,daily_budget,lifetime_budget},creative{thumbnail_url}";
      const first = await call(`${GRAPH}/act_${acct}?fields=name,account_status,disable_reason,ads.limit(200).effective_status(${JSON.stringify(AD_STATES)}){${adFields}}`, acct);
      const ads: AdRow[] = [];
      const edge = (first.ads ?? {}) as Graph;
      ads.push(...((edge.data ?? []) as AdRow[]));
      for (let next = edge.paging?.next; next; ) {
        const page = await call(stripToken(next), acct);
        ads.push(...((page.data ?? []) as AdRow[]));
        next = page.paging?.next;
      }
      const now = new Date().toISOString();
      await svc.from("meta_ad_accounts").upsert({
        account_id: acct, name: first.name ?? null, account_status: first.account_status ?? null,
        disable_reason: first.disable_reason ?? null, first_filled_at: filled.get(acct) ?? null, checked_at: now,
      });
      const statusRows = ads.map((a) => ({
        ad_id: String(a.id), account_id: acct, ad_name: a.name ?? null, status: a.effective_status ?? null,
        issues: [
          ...(a.issues_info ?? []).map((x) => x.error_summary || x.error_message).filter(Boolean),
          ...Object.values(a.ad_review_feedback?.global ?? {}),
        ].join(" · ").slice(0, 1000) || null,
        adset_id: a.adset?.id ?? null, adset_name: a.adset?.name ?? null, adset_status: a.adset?.effective_status ?? null,
        adset_daily_budget: money(a.adset?.daily_budget), adset_lifetime_budget: money(a.adset?.lifetime_budget),
        campaign_id: a.campaign?.id ?? null, campaign_name: a.campaign?.name ?? null, campaign_status: a.campaign?.effective_status ?? null,
        campaign_daily_budget: money(a.campaign?.daily_budget), campaign_lifetime_budget: money(a.campaign?.lifetime_budget),
        thumb_url: a.creative?.thumbnail_url ?? null,
        updated_at: now,
      }));
      for (let i = 0; i < statusRows.length; i += 500) await svc.from("meta_ad_status").upsert(statusRows.slice(i, i + 500));
      adsSaved += statusRows.length;

      /* 2) spend and website leads per ad per day. */
      const since = filled.get(acct) && leadsFilled.has(acct) && buysFilled.has(acct) ? ymd(new Date(Date.now() - 3 * 86400_000)) : SINCE;
      const range = encodeURIComponent(JSON.stringify({ since, until: today }));
      const rows: InsightRow[] = [];
      for (let url: string | undefined = `${GRAPH}/act_${acct}/insights?level=ad&fields=ad_id,adset_id,campaign_id,spend,impressions,clicks,actions&time_increment=1&time_range=${range}&limit=500`; url; ) {
        const page = await call(url, acct);
        rows.push(...((page.data ?? []) as InsightRow[]));
        url = page.paging?.next ? stripToken(page.paging.next) : undefined;
      }
      const daily = rows.filter((r) => r.ad_id && r.date_start).map((r) => ({
        ad_id: r.ad_id, day: r.date_start, account_id: acct, campaign_id: r.campaign_id ?? null, adset_id: r.adset_id ?? null,
        spend: Number(r.spend ?? 0), impressions: Number(r.impressions ?? 0), clicks: Number(r.clicks ?? 0), leads: websiteLeads(r), purchases: websitePurchases(r), updated_at: now,
      }));
      for (let i = 0; i < daily.length; i += 500) {
        const { error } = await svc.from("meta_ad_daily").upsert(daily.slice(i, i + 500));
        if (error) throw new Error(`saving spend: ${error.message}`);
      }
      daysSaved += daily.length;
      leadsFilled.add(acct);
      buysFilled.add(acct);
      if (!filled.get(acct)) { await svc.from("meta_ad_accounts").update({ first_filled_at: now }).eq("account_id", acct); filled.set(acct, now); }

      await syncAdProblemAlert(svc, acct, String(first.name ?? ""), Number(first.account_status ?? 1), statusRows);
      accountsRead++;
      done.add(acct);
    } catch (e) {
      if (e instanceof StopError) { stopped = e.message; break; }
      failed++;
      done.add(acct); // can't read it today: try again tomorrow
    }
    await saveState();
  }
  await saveState();

  /* Lifetime spend per campaign, only with the time left after every account was read. */
  let lifetimeRead = 0, lifetimeFailed = 0;
  if (!stopped && accounts.every((a) => done.has(a))) {
    const lifeAt = new Map((known ?? []).map((k) => [String(k.account_id), (k.lifetime_checked_at as string | null) ?? ""]));
    const due = accounts.filter((a) => !lifeAt.get(a) || Date.now() - Date.parse(lifeAt.get(a)!) > LIFETIME_EVERY_MS)
      .sort((a, b) => (lifeAt.get(a) ?? "").localeCompare(lifeAt.get(b) ?? "") || a.localeCompare(b));
    const until = ymd(new Date(Date.now() - 86400_000)); // yesterday: the last full day
    const range = encodeURIComponent(JSON.stringify({ since: ymd(new Date(Date.now() - LIFETIME_DAYS * 86400_000)), until }));
    /* Also campaigns that were archived or deleted since (their old spend still counts). */
    const everyState = encodeURIComponent(JSON.stringify([{ field: "campaign.effective_status", operator: "IN", value: ["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"] }]));
    for (const acct of due) {
      if (Date.now() - started > RUN_BUDGET_MS) break;
      try {
        const read = async (extra: string) => {
          const rows: { campaign_id?: string; campaign_name?: string; spend?: string }[] = [];
          for (let url: string | undefined = `${GRAPH}/act_${acct}/insights?level=campaign&fields=campaign_id,campaign_name,spend&time_range=${range}&limit=500${extra}`; url; ) {
            const page = await call(url, acct);
            rows.push(...((page.data ?? []) as typeof rows));
            url = page.paging?.next ? stripToken(page.paging.next) : undefined;
          }
          return rows;
        };
        let rows: Awaited<ReturnType<typeof read>>;
        try { rows = await read(`&filtering=${everyState}`); }
        catch (e) { if (e instanceof StopError) throw e; rows = await read(""); } // filter refused: running + paused campaigns only
        const now = new Date().toISOString();
        const life = rows.filter((r) => r.campaign_id).map((r) => ({ campaign_id: String(r.campaign_id), account_id: acct, campaign_name: r.campaign_name ?? null, spend: Number(r.spend ?? 0), updated_at: now }));
        for (let i = 0; i < life.length; i += 500) {
          const { error } = await svc.from("meta_campaign_lifetime").upsert(life.slice(i, i + 500));
          if (error) throw new Error(`saving lifetime spend: ${error.message}`);
        }
        const { error } = await svc.from("meta_ad_accounts").update({ lifetime_checked_at: now, lifetime_through: until }).eq("account_id", acct);
        if (error) throw new Error(`saving lifetime date: ${error.message}`);
        lifetimeRead++;
      } catch (e) {
        if (e instanceof StopError) { stopped = e.message; break; }
        lifetimeFailed++;
      }
    }
    await saveState(); // which key worked for which account
  }
  return { accounts: accounts.length, accountsRead, failed, doneToday: done.size, calls, adsSaved, daysSaved, lifetimeRead, lifetimeFailed, stopped, seconds: Math.round((Date.now() - started) / 1000) };
}

/* Client-list statuses by ad account name family (one read per run). */
let statusByFamily: Promise<Map<string, string[]>> | null = null;
async function offboardedOnly(svc: SupabaseClient, acctName: string): Promise<boolean> {
  statusByFamily ??= (async () => {
    const m = new Map<string, string[]>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await svc.from("clients_master").select("status:data->>col_1, ad1:data->>\"Ad account Name\", ad2:data->>\"Ad Account Name\", biz:data->>\"Business Name\"").range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as { status: string | null; ad1: string | null; ad2: string | null; biz: string | null }[]) {
        for (const f of new Set([r.ad1, r.ad2, r.biz].map(acctFamily).filter(Boolean))) m.set(f, [...(m.get(f) ?? []), String(r.status ?? "").trim().toLowerCase()]);
      }
      if (!data || data.length < 1000) return m;
    }
  })().catch((e) => { statusByFamily = null; throw e; });
  const st = (await statusByFamily).get(acctFamily(acctName)) ?? [];
  return st.length > 0 && st.every((x) => x === "offboarded");
}

/* One 📣 box per ad account when its ads can't run as they should: the ad
   account itself is blocked / unpaid, or an ad in a running campaign and
   ad set is rejected or has a problem. Closes by itself on the next night
   with no such problem. */
async function syncAdProblemAlert(
  svc: SupabaseClient, acct: string, acctName: string, accountStatus: number,
  ads: { ad_name: string | null; status: string | null; issues: string | null; adset_status: string | null; campaign_status: string | null; campaign_name: string | null }[],
): Promise<void> {
  const key = `adprob:${acct}`;
  /* An ad account whose client is Offboarded (every client-list row) is not
     ours to fix (owner 12/20/2026: no alerts for wiped / offboarded accounts). */
  if (await offboardedOnly(svc, acctName)) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (client is Offboarded)", resolved_at: new Date().toISOString() })
      .eq("type", "ad_problem").eq("source_key", key).eq("status", "open");
    return;
  }
  const problems: string[] = [];
  if (ACCOUNT_BAD[accountStatus]) problems.push(`The whole ad account: ${ACCOUNT_BAD[accountStatus]}. No ads can run until this is fixed.`);
  for (const a of ads) {
    const why = a.status ? AD_BAD[a.status] : undefined;
    if (!why || a.campaign_status !== "ACTIVE" || a.adset_status !== "ACTIVE") continue;
    problems.push(`Ad "${a.ad_name ?? "?"}" (campaign "${a.campaign_name ?? "?"}"): ${why}${a.issues ? ` — Facebook says: ${a.issues}` : ""}`);
  }
  const { data: open } = await svc.from("alerts").select("id").eq("type", "ad_problem").eq("source_key", key).eq("status", "open").maybeSingle();
  if (!problems.length) {
    if (open) await svc.from("alerts").update({ status: "resolved", resolved_by: "system (Facebook shows no problem now)", resolved_at: new Date().toISOString() }).eq("id", open.id);
    return;
  }
  const detail = `${problems.slice(0, 15).join("\n")}${problems.length > 15 ? `\n…and ${problems.length - 15} more` : ""}\n\nWhat to do: open this ad account in Ads Manager and fix it there. This box closes by itself the next night Facebook shows no problem.`;
  if (open) { await svc.from("alerts").update({ detail }).eq("id", open.id); return; }
  const { data: twin } = await svc.from("alerts").select("muted").eq("type", "ad_problem").eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (twin?.muted) return;
  await svc.from("alerts").insert({
    type: "ad_problem", severity: "high",
    title: `${acctName || `Ad account ${acct}`}: Facebook ad problem`,
    detail, source_key: key, meta: { account_id: acct, account_name: acctName },
  });
}

/* Which ad accounts AdsReader holds, with their spend in the last 30 days
   and whether one of our live funnels got a lead from them (owner
   12/07/2026: AdsReader holds about 50 ad accounts at most; find the old
   ones so they can be swapped for missing clients). One read, plus pages. */
/* Name families of every Live / Paused client (client list "Ad account Name"
   and "Business Name"), to pick the quiet ad accounts worth reading. */
async function clientFamilies(svc: SupabaseClient): Promise<Set<string>> {
  const out = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("clients_master").select("status:data->>col_1, ad1:data->>\"Ad account Name\", ad2:data->>\"Ad Account Name\", biz:data->>\"Business Name\"").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { status: string | null; ad1: string | null; ad2: string | null; biz: string | null }[]) {
      if (!["live", "paused"].includes(String(r.status ?? "").trim().toLowerCase())) continue;
      for (const n of [r.ad1, r.ad2, r.biz]) { const f = acctFamily(n); if (f) out.add(f); }
    }
    if (!data || data.length < 1000) return out;
  }
}

export async function listAssignedAdAccounts(svc: SupabaseClient): Promise<Record<string, unknown>> {
  const tokens = adsReadTokens();
  if (!tokens.length) return { skipped: "no read-ads key yet" };
  const { data: namesRow } = await svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle();
  const names = (namesRow?.value ?? {}) as Record<string, { a?: string }>;
  const adAcct = new Map(Object.entries(names).filter(([, e]) => e.a && e.a !== "?").map(([id, e]) => [id, e.a!]));
  /* account → live funnels that got an ad lead from it in the last 30 days */
  const { data: live } = await svc.from("onebox_clients").select("slug, client_name").eq("status", "live");
  const liveName = new Map((live ?? []).map((c) => [String(c.slug), String(c.client_name)]));
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const leadClients = new Map<string, Set<string>>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("onebox_leads").select("slug, click").gte("created_at", since).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const l of data ?? []) {
      const a = adAcct.get(String((l.click as Record<string, string> | null)?.utm_content ?? ""));
      if (!a || !liveName.has(l.slug)) continue;
      if (!leadClients.has(a)) leadClients.set(a, new Set());
      leadClients.get(a)!.add(liveName.get(l.slug)!);
    }
    if (!data || data.length < 1000) break;
  }
  const out: Record<string, unknown>[] = [];
  for (const [ti, t] of tokens.entries()) {
    for (let url: string | undefined = `${GRAPH}/me/adaccounts?fields=account_id,name,account_status,insights.date_preset(last_30d){spend}&limit=100`; url; ) {
      if (out.length || ti) await sleep(GAP_MS);
      const page = await graphGet(url, t);
      for (const a of (page.data ?? []) as { account_id: string; name?: string; account_status?: number; insights?: { data?: { spend?: string }[] } }[]) {
        out.push({
          key: ti + 1, id: a.account_id, name: a.name ?? null, status: a.account_status ?? null,
          spend30: Number(a.insights?.data?.[0]?.spend ?? 0),
          liveClientsWithAdLeads: [...(leadClients.get(a.account_id) ?? [])],
        });
      }
      url = page.paging?.next ? stripToken(page.paging.next) : undefined;
    }
  }
  return { count: out.length, accounts: out };
}
