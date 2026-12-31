import { onlyUnfinished, partialSwitch } from "@/lib/partial-leads";
import type { SupabaseClient } from "@supabase/supabase-js";

/* Per-ad leads and deposits for one client (owner 12/01/2026: "which ad
   brings the most purchases" — Facebook only credits a deposit made within
   7 days of the click, so its per-ad numbers fill in very slowly).

   How a deposit reaches an ad, with no day limit:
   - the ad's link carries campaign / ad set / ad numbers (utm_campaign,
     utm_term, utm_content); the one-box saves them with the lead (`click`,
     since 11/10/2026);
   - the lead counts as paid when the one-box stamped `paid_at`, or a
     deposit at the same business carries her email or full name, dated
     from the day before the lead on.
   Leads without ad numbers (organic, Instagram bio, old links) are one
   "no ad info" line. Spend per ad is not known here (the spend sheet is per
   campaign), so this ranks ads by deposits, not cost. */

export const AD_TRACKING_SINCE = "2026-11-10T00:00:00Z";
export const NAMES_KEY = "meta_ad_names";

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const email = (s: unknown) => String(s ?? "").trim().toLowerCase();

export type AdLine = {
  adId: string | null; adsetId: string | null; campaignId: string | null;
  name: string | null; adsetName: string | null; campaignName: string | null; picture?: string | null;
  leads: number; deposits: number;
  /* From the nightly Facebook read (src/lib/ad-stats.ts); null = not read yet. */
  spend?: number | null; status?: string | null; issues?: string | null;
  /* Facebook's OWN count for this ad (Task 135b): website leads and purchases it credits to the ad
     (she clicked it in the last 7 days or saw it in the last day). null = not read yet. */
  fbLeads?: number | null; fbDeposits?: number | null;
  /* Of our leads on this ad: how many came back later through a non-ad link (credited by their FIRST ad click). */
  returned?: number;
};
export type CampaignLine = {
  campaignId: string; accountId?: string | null; name: string | null; status: string | null;
  dailyBudget: number | null; lifetimeBudget: number | null; spend: number; leads: number; deposits: number;
  fbLeads?: number | null; fbDeposits?: number | null;
  /* true = the daily budget sits on the campaign itself (only then it can be changed on the Performance tab, Task 125). */
  budgetOnCampaign?: boolean;
  /* #369: the ad account's own name, and true when Facebook has that account off (disabled, closed, unpaid…), so an old account's campaign can be told apart and hidden. */
  accountName?: string | null; accountOff?: boolean;
  /* #429 (owner yes 12/31/2026): women who came from Facebook (the visit carried Facebook's click id) but
     with NO ad name, on a day this studio's ad account ran exactly ONE campaign. Shown apart as
     "from Facebook, not the ad link" — never added to leads / deposits above. */
  fbOnlyLeads?: number; fbOnlyDeposits?: number;
};
export type AdBreakdown = {
  since: string; trackedSince: string; leads: number; deposits: number; ads: AdLine[]; namesFound: boolean;
  campaigns: CampaignLine[]; spendFound: boolean; spendUpdatedAt: string | null;
  /* true = client has no one-box funnel: spend, budget and status only, no leads / deposits per ad. */
  spendOnly?: boolean;
};

type Lead = { id: number; slug: string; phone: string | null; created_at: string; full_name: string | null; answers: Record<string, unknown> | null; paid_at: string | null; click: Record<string, string> | null };

async function allRows<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/* "DD/MM/YYYY" (the deposits sheet) → epoch ms at midnight UTC. */
function depDay(s: unknown): number | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? "").trim());
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : null;
}

/* Shared with the 📉 Low deposit studios list (src/lib/low-deposits.ts), so
   both count a paid lead the same way. */
export type PaidLead = { id: number; phone: string | null; created_at: string; full_name: string | null; answers: Record<string, unknown> | null; paid_at: string | null };
export type DepRow = { email: string; name: string; day: number | null };
export const depRow = (d: Record<string, unknown>): DepRow => ({ email: email(d["Email"]), name: norm(d["Full Name"]), day: depDay(d["Date"]) });
export const bizKey = norm;

/* One person = one lead (12/01/2026): a woman who fills the form twice
   has two rows, and the page's paid stamp lands on every row with her
   phone, so counting rows counted her deposit twice (395 paid rows vs
   347 people since 11/10). Keep one row per phone: the last form she
   filled before paying, or her last form if she never paid. */
export function onePerPerson<T extends PaidLead>(leads: T[]): T[] {
  const person = new Map<string, T>();
  for (const l of leads) {
    const ph = String(l.phone ?? "").replace(/\D/g, "").slice(-10);
    const k = ph || `id:${l.id}`;
    const cur = person.get(k);
    const paidAt = l.paid_at ?? cur?.paid_at ?? null;
    const before = (x: T) => !paidAt || Date.parse(x.created_at) <= Date.parse(paidAt) + 60_000;
    if (!cur || (before(l) && (!before(cur) || l.created_at > cur.created_at))) person.set(k, { ...l, paid_at: paidAt });
    else if (paidAt && !cur.paid_at) cur.paid_at = paidAt;
  }
  return [...person.values()];
}

/* Paid = the one-box stamped paid_at (not on free-booking funnels), or a
   deposit at the same business carries her email or full name, dated from
   the day before the lead on. */
export function leadPaid(l: PaidLead, deps: DepRow[], freeBooking: boolean): boolean {
  const leadDay = Date.parse(l.created_at.slice(0, 10) + "T00:00:00Z") - 86400_000;
  const em = email(l.answers?.email);
  const nm = norm(l.full_name);
  return (!freeBooking && !!l.paid_at) || deps.some((d) => (d.day == null || d.day >= leadDay) && ((em && d.email === em) || (nm && d.name === nm)));
}

const isAd = (v: unknown): v is string => /^\d{6,}$/.test(String(v ?? ""));
/* The click that credits an ad: her own if it carries an ad; else her first ad click
   (an earlier row with her phone, or the first ad visit the page remembered). */
export function adClick(own: Record<string, string>, earlier?: Record<string, string>): Record<string, string> {
  if (isAd(own.utm_content)) return own;
  if (earlier && isAd(earlier.utm_content)) return earlier;
  if (isAd(own.first_utm_content)) return { utm_content: own.first_utm_content, utm_term: own.first_utm_term ?? "", utm_campaign: own.first_utm_campaign ?? "" };
  return own;
}

export async function adBreakdown(svc: SupabaseClient, slug: string, days: number, extraBiz: string[] = []): Promise<AdBreakdown> {
  const since = new Date(Math.max(Date.now() - days * 86400_000, Date.parse(AD_TRACKING_SINCE))).toISOString();

  const { data: client } = await svc.from("onebox_clients").select("client_name, config, extras").eq("slug", slug).maybeSingle();
  /* Free-booking funnels stamp "paid" on a $0 booking (12/07/2026: 119 such
     bookings since 11/10 at one studio): there only a real deposit counts. */
  const freeBooking = !!(client?.extras as Record<string, unknown> | null)?.freeBooking;
  const bizKeys = new Set([client?.client_name, (client?.config as Record<string, unknown> | null)?.biz, ...extraBiz].map(norm).filter(Boolean));

  const leads = await allRows<Lead>((a, b) => svc.from("onebox_leads")
    .select("id, slug, phone, created_at, full_name, answers, paid_at, click")
    .eq("slug", slug).gte("created_at", since).order("id").range(a, b));

  /* Deposits at this business, paid from the day before the window on. */
  const depSince = new Date(Date.parse(since) - 86400_000);
  const deps = (await allRows<{ data: Record<string, unknown> }>((a, b) => svc.from("deposits")
    .select("data").gte("synced_at", depSince.toISOString()).order("id").range(a, b)))
    .map((r) => r.data ?? {})
    .filter((d) => bizKeys.has(norm(d["Business Name"])))
    .map(depRow);

  /* Phone-step leads with no finished form (Task 135), only while the owner's
     "count" switch is on: their lead and a later deposit (matched by name)
     land on the right ad. */
  const sw = await partialSwitch(svc).catch(() => ({ save: false, count: false }));
  if (sw.count) {
    const partials = await allRows<Omit<Lead, "paid_at">>((a, b) => svc.from("onebox_partial_leads")
      .select("id, slug, phone, created_at, full_name, answers, click")
      .eq("slug", slug).gte("created_at", since).order("id").range(a, b)).catch(() => [] as Omit<Lead, "paid_at">[]);
    const finishedAll = await allRows<{ phone: string | null }>((a, b) => svc.from("onebox_leads").select("phone").eq("slug", slug).order("id").range(a, b)).catch(() => leads);
    for (const p of onlyUnfinished(partials, finishedAll)) leads.push({ ...p, id: -p.id, paid_at: null });
  }
  /* FIRST ad click per woman (Task 135b): a woman who clicked an ad, left, and came back days later
     through her page or a post still credits the ad. From (a) her own earlier rows with an ad mark
     (same phone), (b) the first ad click the page remembered in her browser (click.first_*). */
  const firstAd = new Map<string, Record<string, string>>();
  const phoneKey = (p: unknown) => String(p ?? "").replace(/\D/g, "").slice(-10);
  for (const l of [...leads].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const k = phoneKey(l.phone);
    if (k && !firstAd.has(k) && isAd(l.click?.utm_content)) firstAd.set(k, l.click!);
  }
  const people = onePerPerson(leads);

  const byAd = new Map<string, AdLine>();
  let paidTotal = 0;
  const noName: NoName[] = [];
  for (const l of people) {
    const own = l.click ?? {};
    const c = adClick(own, firstAd.get(phoneKey(l.phone)));
    const returned = c !== own;
    const adId = isAd(c.utm_content) ? c.utm_content : null;
    const key = adId ?? "none";
    let line = byAd.get(key);
    if (!line) {
      line = {
        adId, adsetId: adId && /^\d{6,}$/.test(c.utm_term ?? "") ? c.utm_term : null,
        campaignId: adId && /^\d{6,}$/.test(c.utm_campaign ?? "") ? c.utm_campaign : null,
        name: null, adsetName: null, campaignName: null, leads: 0, deposits: 0,
      };
      byAd.set(key, line);
    }
    line.leads++;
    if (returned && adId) line.returned = (line.returned ?? 0) + 1;
    const paid = leadPaid(l, deps, freeBooking);
    if (paid) { line.deposits++; paidTotal++; }
    if (!adId && own.fbclid) noName.push({ at: l.created_at, paid });
  }

  const ads = [...byAd.values()];
  const namesFound = await fillAdNames(svc, ads);
  const { campaigns, spendFound, spendUpdatedAt } = await fillAdStats(svc, ads, since);
  await creditOneCampaign(svc, campaigns, noName).catch((e) => console.error("[ad-breakdown] one-campaign credit failed:", e instanceof Error ? e.message : e));
  ads.sort((a, b) => (a.adId ? 0 : 1) - (b.adId ? 0 : 1) || b.deposits - a.deposits || b.leads - a.leads || (b.spend ?? 0) - (a.spend ?? 0));
  return { since, trackedSince: AD_TRACKING_SINCE, leads: people.length, deposits: paidTotal, ads, namesFound, campaigns, spendFound, spendUpdatedAt };
}

/* #429: a woman whose visit came from Facebook (Facebook's click id on the page address) but with no
   ad name can't be tied to an ad. 12/31/2026, Brows Beauty & Beyond: 3 of 4 deposits in 30 days, while
   the studio ran one campaign. So: when the studio's ad account(s) spent on exactly ONE campaign on her
   day, that campaign gets her, in its own "from Facebook" count. Her day = the UTC date of the form and
   the day before (the ad account's own day is US time), and both must show that one campaign only.
   Two campaigns, or no spend read for those days → nobody is credited (never a guess). */
export type NoName = { at: string; paid: boolean };
const dayOf = (iso: string, back = 0) => new Date(Date.parse(iso.slice(0, 10) + "T00:00:00Z") - back * 86400_000).toISOString().slice(0, 10);
export function oneCampaignFor(at: string, spentByDay: Map<string, Set<string>>): string | null {
  const camps = new Set<string>();
  for (const d of [dayOf(at), dayOf(at, 1)]) for (const c of spentByDay.get(d) ?? []) camps.add(c);
  return camps.size === 1 ? [...camps][0] : null;
}
async function creditOneCampaign(svc: SupabaseClient, campaigns: CampaignLine[], noName: NoName[]): Promise<void> {
  const accts = [...new Set(campaigns.map((c) => c.accountId).filter((x): x is string => !!x))];
  if (!noName.length || !accts.length) return;
  const days = [...new Set(noName.flatMap((n) => [dayOf(n.at), dayOf(n.at, 1)]))];
  const rows = await allRows<{ campaign_id: string | null; day: string; spend: number | null }>((a, b) => svc.from("meta_ad_daily")
    .select("campaign_id, day, spend").in("account_id", accts).in("day", days).gt("spend", 0).order("ad_id").order("day").range(a, b));
  const spentByDay = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.campaign_id) continue;
    const d = String(r.day).slice(0, 10);
    if (!spentByDay.has(d)) spentByDay.set(d, new Set());
    spentByDay.get(d)!.add(r.campaign_id);
  }
  const byId = new Map(campaigns.map((c) => [c.campaignId, c]));
  for (const n of noName) {
    const c = byId.get(oneCampaignFor(n.at, spentByDay) ?? "");
    if (!c) continue;
    c.fbOnlyLeads = (c.fbOnlyLeads ?? 0) + 1;
    if (n.paid) c.fbOnlyDeposits = (c.fbOnlyDeposits ?? 0) + 1;
  }
}

/* Names and pictures come only from the saved list that the nightly job
   fills (src/lib/ad-names.ts). Opening the panel never calls Facebook
   (owner 12/06/2026: "be very careful with it"). */
type NameEntry = { n?: string; s?: string; c?: string; p?: string };
async function fillAdNames(svc: SupabaseClient, ads: AdLine[]): Promise<boolean> {
  if (!ads.some((a) => a.adId)) return false;
  const { data } = await svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle();
  const cache = ((data?.value ?? {}) as Record<string, NameEntry>);
  let any = false;
  for (const a of ads) {
    const e = a.adId ? cache[a.adId] : undefined;
    if (e?.n) { a.name = e.n; a.adsetName = e.s ?? null; a.campaignName = e.c ?? null; a.picture = e.p ?? null; any = true; }
  }
  return any;
}

/* Spend, status and budgets from the nightly Facebook read. Opening the
   panel never calls Facebook. Ads in this client's campaigns that spent
   money but brought no funnel lead are added as 0-lead lines: they cost
   money too. */
type StatusRow = {
  ad_id: string; account_id?: string | number | null; ad_name: string | null; status: string | null; issues: string | null; adset_id: string | null; adset_name: string | null;
  adset_status: string | null; adset_daily_budget: number | null; adset_lifetime_budget: number | null; campaign_id: string | null;
  campaign_name: string | null; campaign_status: string | null; campaign_daily_budget: number | null; campaign_lifetime_budget: number | null; updated_at: string;
};
async function fillAdStats(svc: SupabaseClient, ads: AdLine[], since: string, extraCampIds: string[] = []): Promise<{ campaigns: CampaignLine[]; spendFound: boolean; spendUpdatedAt: string | null }> {
  const campIds = [...new Set([...ads.map((a) => a.campaignId), ...extraCampIds].filter((x): x is string => !!x))];
  if (!campIds.length) return { campaigns: [], spendFound: false, spendUpdatedAt: null };
  const sinceDay = since.slice(0, 10);
  const [{ data: st }, daily] = await Promise.all([
    svc.from("meta_ad_status").select("*").in("campaign_id", campIds),
    allRows<{ ad_id: string; campaign_id: string | null; adset_id: string | null; spend: number; leads: number | null; purchases: number | null }>((a, b) => svc.from("meta_ad_daily")
      .select("ad_id, campaign_id, adset_id, spend, leads, purchases").in("campaign_id", campIds).gte("day", sinceDay).order("ad_id").order("day").range(a, b)),
  ]);
  const status = new Map(((st ?? []) as StatusRow[]).map((r) => [r.ad_id, r]));
  const spendByAd = new Map<string, number>();
  const fbByAd = new Map<string, { l: number; p: number }>();
  const adCamp = new Map<string, { c: string | null; s: string | null }>();
  for (const d of daily) {
    spendByAd.set(d.ad_id, (spendByAd.get(d.ad_id) ?? 0) + Number(d.spend ?? 0));
    const f = fbByAd.get(d.ad_id) ?? { l: 0, p: 0 };
    f.l += Number(d.leads ?? 0); f.p += Number(d.purchases ?? 0);
    fbByAd.set(d.ad_id, f);
    adCamp.set(d.ad_id, { c: d.campaign_id, s: d.adset_id });
  }
  const spendFound = status.size > 0 || daily.length > 0;
  if (!spendFound) return { campaigns: [], spendFound, spendUpdatedAt: null };

  const listed = new Set(ads.map((a) => a.adId).filter(Boolean));
  for (const [adId, sp] of spendByAd) {
    if (listed.has(adId) || sp <= 0) continue;
    const r = status.get(adId);
    ads.push({ adId, adsetId: adCamp.get(adId)?.s ?? r?.adset_id ?? null, campaignId: adCamp.get(adId)?.c ?? r?.campaign_id ?? null,
      name: r?.ad_name ?? null, adsetName: r?.adset_name ?? null, campaignName: r?.campaign_name ?? null, leads: 0, deposits: 0 });
  }
  for (const a of ads) {
    if (!a.adId) continue;
    const r = status.get(a.adId);
    a.spend = spendByAd.get(a.adId) ?? (r ? 0 : null);
    const f = fbByAd.get(a.adId);
    a.fbLeads = f ? f.l : r ? 0 : null;
    a.fbDeposits = f ? f.p : r ? 0 : null;
    a.status = r?.status ?? null;
    a.issues = r?.issues ?? null;
    if (r) { a.name ??= r.ad_name; a.adsetName ??= r.adset_name; a.campaignName ??= r.campaign_name; }
  }

  const campaigns: CampaignLine[] = campIds.map((cid) => {
    const rows = [...status.values()].filter((r) => r.campaign_id === cid);
    const r0 = rows[0];
    /* Campaign budget, else the sum of its ad sets' budgets (each ad set once). */
    const adsets = new Map(rows.filter((r) => r.adset_id).map((r) => [r.adset_id!, r]));
    const sum = (f: (r: StatusRow) => number | null) => { const v = [...adsets.values()].map(f).filter((x): x is number => x != null); return v.length ? v.reduce((p, x) => p + Number(x), 0) : null; };
    const mine = ads.filter((a) => a.campaignId === cid);
    return {
      campaignId: cid, accountId: r0?.account_id != null ? String(r0.account_id) : null, name: r0?.campaign_name ?? mine.find((a) => a.campaignName)?.campaignName ?? null, status: r0?.campaign_status ?? null,
      dailyBudget: r0?.campaign_daily_budget != null ? Number(r0.campaign_daily_budget) : sum((r) => r.adset_daily_budget),
      lifetimeBudget: r0?.campaign_lifetime_budget != null ? Number(r0.campaign_lifetime_budget) : sum((r) => r.adset_lifetime_budget),
      budgetOnCampaign: r0?.campaign_daily_budget != null && Number(r0.campaign_daily_budget) > 0 && !(r0?.campaign_lifetime_budget != null && Number(r0.campaign_lifetime_budget) > 0),
      spend: daily.filter((d) => d.campaign_id === cid).reduce((p, d) => p + Number(d.spend ?? 0), 0),
      leads: mine.reduce((p, a) => p + a.leads, 0), deposits: mine.reduce((p, a) => p + a.deposits, 0),
      fbLeads: daily.filter((d) => d.campaign_id === cid).reduce((p, d) => p + Number(d.leads ?? 0), 0),
      fbDeposits: daily.filter((d) => d.campaign_id === cid).reduce((p, d) => p + Number(d.purchases ?? 0), 0),
    };
  }).sort((a, b) => b.spend - a.spend || b.leads - a.leads);
  /* #369: account name + on/off from the nightly account read (1 = active). */
  const acctIds = [...new Set(campaigns.map((c) => c.accountId).filter((x): x is string => !!x))];
  if (acctIds.length) {
    const { data: accts } = await svc.from("meta_ad_accounts").select("account_id, name, account_status").in("account_id", acctIds);
    const byId = new Map(((accts ?? []) as { account_id: string | number; name: string | null; account_status: number | null }[]).map((a) => [String(a.account_id), a]));
    for (const c of campaigns) {
      const a = c.accountId ? byId.get(c.accountId) : undefined;
      if (!a) continue;
      c.accountName = a.name ?? null;
      c.accountOff = a.account_status != null && Number(a.account_status) !== 1;
    }
  }
  const spendUpdatedAt = [...status.values()].map((r) => r.updated_at).sort().pop() ?? null;
  return { campaigns, spendFound, spendUpdatedAt };
}

/* Owner 12/07/2026: clients with no one-box funnel still get their campaigns
   and ads (spend, budget, on/off, problems) from the nightly Facebook read;
   leads and deposits per ad stay empty because their ad links don't reach
   our funnel. The ad account is found by name (the Performance row's ad
   account name), ignoring case, punctuation, LLC/Inc and "- Ad Account". */
const acctNorm = (t: unknown) => String(t ?? "").toLowerCase().replace(/\s*-\s*ad\s*account.*$/i, "")
  .replace(/\b(llc|pllc|inc|co|corp|ltd|the)\b/g, " ").replace(/[^a-z0-9]/g, "");
export async function adAccountBreakdown(svc: SupabaseClient, acctName: string, days: number): Promise<AdBreakdown> {
  const since = new Date(Math.max(Date.now() - days * 86400_000, Date.parse(AD_TRACKING_SINCE))).toISOString();
  const empty: AdBreakdown = { since, trackedSince: AD_TRACKING_SINCE, leads: 0, deposits: 0, ads: [], namesFound: false, campaigns: [], spendFound: false, spendUpdatedAt: null, spendOnly: true };
  const want = acctNorm(acctName);
  if (!want) return empty;
  const { data: accts } = await svc.from("meta_ad_accounts").select("account_id, name");
  const ids = (accts ?? []).filter((a) => acctNorm(a.name) === want).map((a) => String(a.account_id));
  if (!ids.length) return empty;
  /* Campaigns that spent in the last 90 days or are running now. */
  const since90 = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
  const [spent, { data: running }] = await Promise.all([
    allRows<{ campaign_id: string | null }>((a, b) => svc.from("meta_ad_daily").select("campaign_id").in("account_id", ids).gte("day", since90).gt("spend", 0).order("ad_id").order("day").range(a, b)),
    svc.from("meta_ad_status").select("campaign_id").in("account_id", ids).eq("campaign_status", "ACTIVE"),
  ]);
  const campIds = [...new Set([...spent, ...(running ?? [])].map((r) => r.campaign_id).filter((x): x is string => !!x))];
  if (!campIds.length) return { ...empty, spendFound: true };
  const ads: AdLine[] = [];
  const { campaigns, spendFound, spendUpdatedAt } = await fillAdStats(svc, ads, since, campIds);
  await fillAdNames(svc, ads);
  ads.sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0));
  return { ...empty, ads, campaigns, spendFound, spendUpdatedAt, namesFound: ads.some((a) => a.name) };
}
