import type { SupabaseClient } from "@supabase/supabase-js";
import { acctFamily } from "@/lib/ad-account-status";
import { isOurCampaign } from "@/lib/paused-spend-alert";
import { isV1Label } from "@/lib/client-program";

/* Alerts tab box (owner order 12/21/2026, via Max): "her campaign is live,
   it's active. There is no any payment problem, but the campaign is not
   spending money … if that happen, you have to bring it up to my alerts
   main menu tab." Found by hand that day for Envy Beauty PMU (our Ad Shark
   (FU) active at $20 a day, $0 since 12/12).

   Rule (one box per ad account):
     - OUR campaign ("Ad Shark" in its name) is on: campaign, ad set and at
       least one ad all ACTIVE in Facebook's last nightly read. The client's
       own old campaigns never count (they may have ended dates).
     - no payment problem: the ad account is in good standing (status 1).
       A blocked / unpaid account is the 📣 ad-problem box, not this one.
     - our campaigns spent $0 yesterday and today (24 hours or more).
     - the ad account was read in the last 36 hours (else we can't tell).
     - the client is Live on the client list and not V1; Paused, Grace,
       Offboarded and V1 clients are left out.
   It closes by itself when the spend comes back (or one of the above stops
   being true). Team dashboard only. Read only towards Facebook: it uses the
   nightly copy, no extra reads. */

type Svc = SupabaseClient;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const usDay = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const usd = (n: number) => `$${n.toFixed(n % 1 ? 2 : 0)}`;
const LOOKBACK = 45;

export type StatusRow = { account_id: string; campaign_id: string | null; campaign_name: string | null; status: string | null; adset_status: string | null; campaign_status: string | null; campaign_daily_budget: number | null; adset_daily_budget: number | null };
export type ClientRow = { status: string; version: string; biz: string; adNames: string[]; owner: string };
export type NoSpend = {
  accountId: string; accountName: string; client: string; owner: string;
  campaigns: { name: string; budget: number | null }[]; lastSpendDay: string | null; zeroSince: string; lastPerDay: number;
};

/** Is the client one the box applies to? Live wins over old rows; V1 / Grace out. */
export function clientVerdict(rows: ClientRow[]): { flag: boolean; row: ClientRow | null; why: string } {
  if (!rows.length) return { flag: false, row: null, why: "no client for this ad account" };
  const st = (r: ClientRow) => r.status.trim().toLowerCase();
  const live = rows.filter((r) => st(r) === "live");
  if (!live.length) return { flag: false, row: null, why: "client not Live" };
  if (rows.some((r) => st(r) === "grace")) return { flag: false, row: null, why: "grace" };
  const v3 = live.find((r) => !isV1Label(r.version));
  if (!v3) return { flag: false, row: null, why: "V1 client" };
  return { flag: true, row: v3, why: "" };
}

/** Our running campaigns in one ad account (campaign + ad set + ad all ACTIVE). */
export function runningOurs(rows: StatusRow[]): { id: string; name: string; budget: number | null }[] {
  const m = new Map<string, { id: string; name: string; budget: number | null }>();
  for (const r of rows) {
    if (!r.campaign_id || !isOurCampaign(r.campaign_name)) continue;
    if (r.status !== "ACTIVE" || r.adset_status !== "ACTIVE" || r.campaign_status !== "ACTIVE") continue;
    const prev = m.get(r.campaign_id);
    const budget = r.campaign_daily_budget ?? r.adset_daily_budget ?? null;
    m.set(r.campaign_id, { id: r.campaign_id, name: r.campaign_name ?? "Ad Shark", budget: prev?.budget ?? budget });
  }
  return [...m.values()];
}

/** $0 yesterday and today? Then since when (the day after the last spend). */
export function zeroRun(days: { day: string; spend: number }[], today: string): { lastSpendDay: string | null; zeroSince: string; lastPerDay: number } | null {
  const spent = days.filter((d) => d.spend > 0).sort((a, b) => a.day.localeCompare(b.day));
  const last = spent[spent.length - 1];
  if (last && last.day >= addDays(today, -1)) return null;
  const before = spent.filter((d) => last && d.day >= addDays(last.day, -6));
  return {
    lastSpendDay: last?.day ?? null,
    zeroSince: last ? addDays(last.day, 1) : addDays(today, -LOOKBACK),
    lastPerDay: before.length ? Math.round((before.reduce((s, d) => s + d.spend, 0) / before.length) * 100) / 100 : 0,
  };
}

export async function findNoSpend(svc: Svc, today = new Date().toISOString().slice(0, 10), now = Date.now()): Promise<{ findings: NoSpend[]; skipped: Record<string, number> }> {
  const clients: ClientRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("clients_master")
      .select("status:data->>col_1, version:data->>Version, biz:data->>\"Business Name\", ad1:data->>\"Ad account Name\", ad2:data->>\"Ad Account Name\", owner:data->>\"Owner Full Name\"")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<Record<string, string | null>>) {
      clients.push({ status: String(r.status ?? ""), version: String(r.version ?? ""), biz: String(r.biz ?? ""), adNames: [r.ad1, r.ad2].filter(Boolean) as string[], owner: String(r.owner ?? "") });
    }
    if (!data || data.length < 1000) break;
  }
  const byFam = new Map<string, ClientRow[]>();
  for (const c of clients) for (const n of new Set([c.biz, ...c.adNames].map(acctFamily).filter(Boolean))) byFam.set(n, [...(byFam.get(n) ?? []), c]);

  const status: StatusRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("meta_ad_status")
      .select("account_id, campaign_id, campaign_name, status, adset_status, campaign_status, campaign_daily_budget, adset_daily_budget")
      .eq("campaign_status", "ACTIVE").range(from, from + 999);
    if (error) throw new Error(error.message);
    status.push(...((data ?? []) as StatusRow[]));
    if (!data || data.length < 1000) break;
  }
  const byAcct = new Map<string, StatusRow[]>();
  for (const r of status) byAcct.set(r.account_id, [...(byAcct.get(r.account_id) ?? []), r]);

  const findings: NoSpend[] = []; const skipped: Record<string, number> = {};
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const accts = [...byAcct.keys()];
  const { data: acctRows } = await svc.from("meta_ad_accounts").select("account_id, name, account_status, checked_at").in("account_id", accts.length ? accts : ["-"]);
  const acctOf = new Map(((acctRows ?? []) as Array<{ account_id: string; name: string | null; account_status: number | null; checked_at: string | null }>).map((a) => [a.account_id, a]));

  for (const [acct, rows] of byAcct) {
    const ours = runningOurs(rows);
    if (!ours.length) { skip("no running Ad Shark campaign"); continue; }
    const a = acctOf.get(acct);
    if (!a) { skip("ad account not read"); continue; }
    if (Number(a.account_status ?? 1) !== 1) { skip("payment / account problem (📣 box)"); continue; }
    if (!a.checked_at || now - Date.parse(a.checked_at) > 36 * 3600_000) { skip("not read in the last 36 hours"); continue; }
    const name = String(a.name ?? "");
    const v = clientVerdict(byFam.get(acctFamily(name)) ?? []);
    if (!v.flag || !v.row) { skip(v.why); continue; }
    const { data: days, error } = await svc.from("meta_ad_daily").select("day, spend")
      .eq("account_id", acct).in("campaign_id", ours.map((c) => c.id)).gte("day", addDays(today, -LOOKBACK));
    if (error) throw new Error(error.message);
    const perDay = new Map<string, number>();
    for (const d of (days ?? []) as Array<{ day: string; spend: number }>) perDay.set(d.day, (perDay.get(d.day) ?? 0) + (Number(d.spend) || 0));
    const run = zeroRun([...perDay].map(([day, spend]) => ({ day, spend })), today);
    if (!run) { skip("spending"); continue; }
    findings.push({ accountId: acct, accountName: name, client: v.row.biz || name, owner: v.row.owner, campaigns: ours.map((c) => ({ name: c.name, budget: c.budget })), ...run });
  }
  return { findings: findings.sort((x, y) => x.zeroSince.localeCompare(y.zeroSince)), skipped };
}

export function boxText(f: NoSpend): { title: string; detail: string } {
  const camps = f.campaigns.map((c) => `${c.name}${c.budget ? ` (${usd(c.budget)} a day)` : ""}`).join(", ");
  return {
    title: `${f.client}: campaign is on but spends $0 since ${usDay(f.zeroSince)}`,
    detail: [
      `Our campaign: ${camps} — on in Facebook (campaign, ad set and ads all active), ad account "${f.accountName}" has no payment problem.`,
      f.lastSpendDay ? `Last spend: ${usDay(f.lastSpendDay)} (about ${usd(f.lastPerDay)} a day before that). $0 every day since.` : `No spend at all in the last ${LOOKBACK} days.`,
      `Client list: Live${f.owner ? ` (${f.owner})` : ""}.`,
      "",
      "What to do: the media buyer checks this campaign in Facebook (ad set dates, spending limit, audience, delivery). This box closes by itself when the spend comes back.",
    ].join("\n"),
  };
}

/** Open / update one box per ad account; close the ones no longer found. */
export async function syncNoSpendAlerts(svc: Svc, opts: { dry?: boolean } = {}): Promise<{ findings: NoSpend[]; skipped: Record<string, number>; opened: number; updated: number; closed: number }> {
  const { findings, skipped } = await findNoSpend(svc);
  let opened = 0, updated = 0, closed = 0;
  if (opts.dry) return { findings, skipped, opened, updated, closed };
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "ad_no_spend").eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: number; source_key: string }>).map((x) => [x.source_key, x.id]));
  const seen = new Set<string>();
  for (const f of findings) {
    const key = `nospend:${f.accountId}`; seen.add(key);
    const { title, detail } = boxText(f);
    const meta = { account_id: f.accountId, account_name: f.accountName, client: f.client, zero_since: f.zeroSince, last_spend_day: f.lastSpendDay, campaigns: f.campaigns };
    const id = openByKey.get(key);
    if (id) { await svc.from("alerts").update({ title, detail, meta }).eq("id", id); updated++; continue; }
    const { data: last } = await svc.from("alerts").select("muted").eq("type", "ad_no_spend").eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.muted) continue; // "don't show again"
    const { error } = await svc.from("alerts").insert({ type: "ad_no_spend", severity: "high", title, detail, source_key: key, meta });
    if (!error) opened++;
  }
  for (const [key, id] of openByKey) {
    if (seen.has(key)) continue;
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (spend came back, or campaign / client no longer on)", resolved_at: new Date().toISOString() }).eq("id", id);
    closed++;
  }
  return { findings, skipped, opened, updated, closed };
}
