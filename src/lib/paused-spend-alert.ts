import type { SupabaseClient } from "@supabase/supabase-js";
import { acctFamily } from "@/lib/ad-account-status";

/* Alerts tab box (owner yes 12/19/2026, Task 144): "Our ads are spending for
   a client who is paused or off." Found by hand that day for Beauty By Ari
   (our Ad Shark (FU) back on since 12/15 while she was Paused); the owner
   wants findings like this on the Alerts tab, not in his chat.

   Rule:
     - OUR campaign only: its name says "Ad Shark" (any spelling: "Ad.Shark",
       "AD Shark (FU)", "Ad. Shark (FU V2)"). Spend from the client's own
       campaigns in the same ad account never counts (Snow Belles, 12/19).
     - spend in the last 2 days (today + yesterday, Facebook's own day)
     - the client list says Paused or Offboarded, and NO row for that ad
       account / business says Live or Onboarding (a returning client keeps
       her old rows: one Live row wins)
     - Grace clients are left out (client list status or the month's pay
       status says Grace)
   The box closes by itself when the spend stops or she is Live again.
   Team dashboard only: no texts, no emails. Read only towards Facebook. */

type Svc = SupabaseClient;
export const isOurCampaign = (name: string | null | undefined) => /ad\s*\.?\s*shark/i.test(String(name ?? ""));
const nk = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type ClientRow = { status: string; biz: string; adNames: string[]; owner: string; pay: string | null };
export type DayRow = { day: string; spend: number; leads: number; buys: number };
export type Finding = {
  accountId: string; accountName: string; client: string; owner: string; status: string; campaigns: string[];
  since: string; total: number; perDay: number; leads: number; paid: number; last2: number;
};

/** Which client an ad account belongs to, and whether the box applies. */
export function verdict(rows: ClientRow[]): { flag: boolean; row: ClientRow | null; why: string } {
  if (!rows.length) return { flag: false, row: null, why: "no client for this ad account" };
  const st = (r: ClientRow) => r.status.trim().toLowerCase();
  if (rows.some((r) => st(r) === "live" || st(r) === "onboarding")) return { flag: false, row: null, why: "client is live" };
  if (rows.some((r) => st(r) === "grace" || /grace/i.test(r.pay ?? ""))) return { flag: false, row: null, why: "grace" };
  const off = rows.filter((r) => st(r) === "paused" || st(r) === "offboarded");
  if (!off.length) return { flag: false, row: null, why: "status not paused / off" };
  return { flag: true, row: off.find((r) => st(r) === "paused") ?? off[0], why: "" };
}

/** Spend run: from the first day of the latest run (3+ days with no spend
 *  break it) to today. Per day = average of the full days (today left out). */
export function spendRun(days: DayRow[], today: string): Omit<Finding, "accountId" | "accountName" | "client" | "owner" | "status" | "campaigns"> | null {
  const spent = days.filter((d) => d.spend > 0).sort((a, b) => a.day.localeCompare(b.day));
  if (!spent.length) return null;
  const last2 = spent.filter((d) => d.day >= addDays(today, -1)).reduce((s, d) => s + d.spend, 0);
  if (last2 <= 0) return null;
  let start = spent.length - 1;
  while (start > 0 && spent[start - 1].day >= addDays(spent[start].day, -3)) start--; // up to 2 empty days in between = same run
  const run = spent.slice(start);
  const full = run.filter((d) => d.day < today);
  const total = run.reduce((s, d) => s + d.spend, 0);
  return {
    since: run[0].day, total: Math.round(total * 100) / 100,
    perDay: Math.round(((full.length ? full.reduce((s, d) => s + d.spend, 0) / full.length : total)) * 100) / 100,
    leads: Math.round(run.reduce((s, d) => s + d.leads, 0)), paid: Math.round(run.reduce((s, d) => s + d.buys, 0)),
    last2: Math.round(last2 * 100) / 100,
  };
}

const usd = (n: number) => `$${n.toFixed(n % 1 ? 2 : 0)}`;
const usDay = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

export async function findPausedSpend(svc: Svc, today = new Date().toISOString().slice(0, 10)): Promise<{ findings: Finding[]; skipped: Record<string, number> }> {
  // Client list: status, business, ad account names, owner.
  const clients: ClientRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("clients_master")
      .select("status:data->>col_1, biz:data->>\"Business Name\", ad1:data->>\"Ad account Name\", ad2:data->>\"Ad Account Name\", owner:data->>\"Owner Full Name\"")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<Record<string, string | null>>) {
      clients.push({ status: String(r.status ?? ""), biz: String(r.biz ?? ""), adNames: [r.ad1, r.ad2].filter(Boolean) as string[], owner: String(r.owner ?? ""), pay: null });
    }
    if (!data || data.length < 1000) break;
  }
  const { data: pays } = await svc.from("client_payments").select("owner_key, payment_status, updated_at").order("updated_at", { ascending: false }).limit(5000);
  const payOf = new Map<string, string>();
  for (const p of (pays ?? []) as Array<{ owner_key: string; payment_status: string | null }>) if (!payOf.has(nk(p.owner_key))) payOf.set(nk(p.owner_key), String(p.payment_status ?? ""));
  const byFam = new Map<string, ClientRow[]>();
  for (const c of clients) {
    c.pay = payOf.get(nk(c.owner)) ?? null;
    for (const n of new Set([c.biz, ...c.adNames].map(acctFamily).filter(Boolean))) byFam.set(n, [...(byFam.get(n) ?? []), c]);
  }

  // Our campaigns and their daily spend (45 days is enough to find the restart).
  const names = new Map<string, string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("meta_ad_status").select("campaign_id, campaign_name").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ campaign_id: string | null; campaign_name: string | null }>) if (r.campaign_id && r.campaign_name) names.set(r.campaign_id, r.campaign_name);
    if (!data || data.length < 1000) break;
  }
  const ours = [...names.entries()].filter(([, n]) => isOurCampaign(n)).map(([id]) => id);
  const rows: Array<{ account_id: string; campaign_id: string; day: string; spend: number; leads: number | null; purchases: number | null }> = [];
  for (let i = 0; i < ours.length; i += 300) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await svc.from("meta_ad_daily").select("account_id, campaign_id, day, spend, leads, purchases")
        .in("campaign_id", ours.slice(i, i + 300)).gte("day", addDays(today, -45)).range(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...((data ?? []) as typeof rows));
      if (!data || data.length < 1000) break;
    }
  }
  const byAcct = new Map<string, Map<string, DayRow>>();
  const campsOf = new Map<string, Set<string>>();
  for (const r of rows) {
    const m = byAcct.get(r.account_id) ?? new Map<string, DayRow>(); byAcct.set(r.account_id, m);
    const d = m.get(r.day) ?? { day: r.day, spend: 0, leads: 0, buys: 0 }; m.set(r.day, d);
    d.spend += Number(r.spend) || 0; d.leads += Number(r.leads) || 0; d.buys += Number(r.purchases) || 0;
    if (Number(r.spend) > 0 && r.day >= addDays(today, -1)) { const s = campsOf.get(r.account_id) ?? new Set(); s.add(names.get(r.campaign_id) ?? "?"); campsOf.set(r.account_id, s); }
  }
  const { data: accts } = await svc.from("meta_ad_accounts").select("account_id, name").in("account_id", [...byAcct.keys()].length ? [...byAcct.keys()] : ["-"]);
  const acctName = new Map(((accts ?? []) as Array<{ account_id: string; name: string | null }>).map((a) => [a.account_id, String(a.name ?? "")]));

  const findings: Finding[] = []; const skipped: Record<string, number> = {};
  for (const [acct, dayMap] of byAcct) {
    const run = spendRun([...dayMap.values()], today);
    if (!run) continue;
    const name = acctName.get(acct) ?? "";
    const v = verdict(byFam.get(acctFamily(name)) ?? []);
    if (!v.flag || !v.row) { skipped[v.why] = (skipped[v.why] ?? 0) + 1; continue; }
    findings.push({ accountId: acct, accountName: name, client: v.row.biz || name, owner: v.row.owner, status: v.row.status, campaigns: [...(campsOf.get(acct) ?? [])], ...run });
  }
  return { findings: findings.sort((a, b) => b.total - a.total), skipped };
}

/** Open / update one box per ad account; close the ones no longer found. */
export async function syncPausedSpendAlerts(svc: Svc, opts: { dry?: boolean } = {}): Promise<{ findings: Finding[]; skipped: Record<string, number>; opened: number; updated: number; closed: number }> {
  const { findings, skipped } = await findPausedSpend(svc);
  let opened = 0, updated = 0, closed = 0;
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "paused_spend").eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: number; source_key: string }>).map((a) => [a.source_key, a.id]));
  const seen = new Set<string>();
  for (const f of findings) {
    const key = `paused_spend:${f.accountId}`; seen.add(key);
    const title = `${f.client}: our ads are spending while the client is ${f.status}`;
    const detail = [
      `Our campaign: ${f.campaigns.join(", ") || "Ad Shark"} (ad account "${f.accountName}")`,
      `Spending since ${usDay(f.since)}: about ${usd(f.perDay)} a day, ${usd(f.total)} in total`,
      `Leads since then: ${f.leads} · paid: ${f.paid} (Facebook's count)`,
      `Client list says: ${f.status}${f.owner ? ` (${f.owner})` : ""}`,
      "",
      "What to do: ask her coach if she should be Live. If not, turn our campaign off. This box closes by itself when the spend stops or she is Live again.",
      "Grace clients are never shown: if she is on Grace, write Grace as her pay status on the money sheet (or as her status on the client list) and this box closes on the next check.",
    ].join("\n");
    const meta = { account_id: f.accountId, account_name: f.accountName, client: f.client, since: f.since, per_day: f.perDay, total: f.total, leads: f.leads, paid: f.paid, campaigns: f.campaigns };
    if (opts.dry) continue;
    const id = openByKey.get(key);
    if (id) { await svc.from("alerts").update({ title, detail, meta }).eq("id", id); updated++; continue; }
    const { data: last } = await svc.from("alerts").select("muted").eq("type", "paused_spend").eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.muted) continue; // "don't show again"
    const { error } = await svc.from("alerts").insert({ type: "paused_spend", severity: "high", title, detail, source_key: key, meta });
    if (!error) opened++;
  }
  if (!opts.dry) {
    for (const [key, id] of openByKey) {
      if (seen.has(key)) continue;
      await svc.from("alerts").update({ status: "resolved", resolved_by: "system (our ads stopped, or she is Live / Grace now)", resolved_at: new Date().toISOString() }).eq("id", id);
      closed++;
    }
  }
  return { findings, skipped, opened, updated, closed };
}
