"use client";
import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AdBreakdown } from "@/lib/ad-breakdown";
import { PauseDates, type OpenPause } from "@/components/performance/PauseDates";
import { BudgetEdit, type BudgetLimits, type BudgetTargetView } from "@/components/performance/BudgetEdit";
import { isExcluded } from "@/lib/budget-rules";
import { CampaignSpend } from "@/components/performance/CampaignSpend";

/* Performance → open a client: leads and deposits per ad, counted by us
   with no 7-day limit (owner 12/01/2026). See src/lib/ad-breakdown.ts.
   Owner 12/07/2026: 7, 14, 30 and 90 days all show at once (no switching). */
const RANGES = [7, 14, 30, 90] as const;
const usd = (n: number) => `$${n >= 100 ? Math.round(n).toLocaleString("en-US") : n.toFixed(2)}`;
/* Facebook's status words in plain words (owner 12/06/2026: "are the ads actually running, any issue"). */
const STATUS: Record<string, { t: string; c: string }> = {
  /* Owner 12/18/2026 (Task 136): on/off clear at a glance — solid green ON, grey OFF. */
  ACTIVE: { t: "ON", c: "bg-emerald-600 text-white border-emerald-600 font-bold" },
  PAUSED: { t: "OFF", c: "bg-slate-200 text-slate-600 border-slate-300 font-bold" },
  ADSET_PAUSED: { t: "OFF (ad set)", c: "bg-slate-200 text-slate-600 border-slate-300 font-bold" },
  CAMPAIGN_PAUSED: { t: "OFF (campaign)", c: "bg-slate-200 text-slate-600 border-slate-300 font-bold" },
  DISAPPROVED: { t: "Rejected", c: "bg-red-50 text-red-700 border-red-200" },
  WITH_ISSUES: { t: "Problem", c: "bg-red-50 text-red-700 border-red-200" },
  PENDING_BILLING_INFO: { t: "Payment needed", c: "bg-red-50 text-red-700 border-red-200" },
  PENDING_REVIEW: { t: "In review", c: "bg-amber-50 text-amber-700 border-amber-200" },
  IN_PROCESS: { t: "In review", c: "bg-amber-50 text-amber-700 border-amber-200" },
  PREAPPROVED: { t: "In review", c: "bg-amber-50 text-amber-700 border-amber-200" },
};
function StatusChip({ status, issues }: { status: string | null; issues?: string | null }) {
  if (!status) return <span className="text-[#8595a8]">—</span>;
  const s = STATUS[status] ?? { t: status.toLowerCase().replace(/_/g, " "), c: "bg-slate-50 text-slate-600 border-slate-200" };
  return <span title={issues ?? undefined} className={cn("inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px]", s.c)}>{s.t}{issues ? " ⓘ" : ""}</span>;
}
/* Off = not running for any reason we show as OFF; on ads/campaigns first, off last (owner 12/18/2026, Task 136). */
const isOff = (s: string | null | undefined) => s === "PAUSED" || s === "ADSET_PAUSED" || s === "CAMPAIGN_PAUSED";
export const onOffRank = (s: string | null | undefined, hasId = true) => (!hasId ? 3 : s === "ACTIVE" ? 0 : isOff(s) ? 2 : 1);
export function onFirst<T>(list: T[], status: (x: T) => string | null | undefined, hasId: (x: T) => boolean = () => true): T[] {
  return list.map((x, i) => ({ x, i, k: onOffRank(status(x), hasId(x)) })).sort((a, b) => a.k - b.k || a.i - b.i).map((e) => e.x);
}
const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "UTC" });

type Ranges = Record<Range, AdBreakdown>;
type Range = (typeof RANGES)[number];
/* leads / deposits null = client has no one-box funnel: shown as "—". */
/* fbLeads / fbDeposits: Facebook's OWN count for the same ad and days (Task 135b, owner 12/19/2026), shown small under ours. */
type Nums = { spend: number | null; leads: number | null; deposits: number | null; fbLeads?: number | null; fbDeposits?: number | null; fbOnlyLeads?: number; fbOnlyDeposits?: number };
const FB_TIP = "FB = Facebook's own count: it credits the ad when she clicked it in the last 7 days or saw it in the last day, even if she came back later through the studio's page or a post. Our number = the woman's own ad click (her first one counts too).";
const Fb = ({ v }: { v?: number | null }) => (v == null ? null : <div className="text-[9px] font-normal text-[#8595a8]" title={FB_TIP}>FB {Math.round(v)}</div>);
const ZERO: Nums = { spend: null, leads: 0, deposits: 0 };
/* #429 (owner yes 12/31/2026): deposits from women who came from Facebook with no ad name, on a day the studio ran this one campaign only. Apart from our sure count. */
const FB_ONLY_TIP = "From Facebook, not the ad link: she came from the Facebook app, but the link had no ad name, so she can't be tied to an ad. The studio ran only this campaign that day, so she is shown here — apart from the sure count, never added to it.";
const FbOnly = ({ d, l }: { d?: number; l?: number }) => (!d ? null
  : <div className="text-[9px] font-semibold text-[#b45309]" title={`${FB_ONLY_TIP} (${l ?? d} lead${(l ?? d) === 1 ? "" : "s"}, ${d} deposit${d === 1 ? "" : "s"})`}>+{d} from Facebook, not the ad link</div>);

/* Same colors and limits as the Performance and Cost/Deposit tables
   (owner 12/07/2026: "add colors so we know when it's high, when it's okay"). */
type Vivid = { bg: string; fg: string };
const V = {
  green: { bg: "#33d15b", fg: "#0a3d18" }, yellow: { bg: "#ffe000", fg: "#5c4600" },
  orange: { bg: "#ff9f1a", fg: "#5c3200" }, red: { bg: "#ff4d40", fg: "#5c0000" },
};
const cplTone = (v: number | null): Vivid | null => (v == null || v <= 0 ? null : v < 6 ? V.green : v < 8 ? V.yellow : v < 10 ? V.orange : V.red);
const cpdTone = (v: number | null): Vivid | null => (v == null || v <= 0 ? null : v < 75 ? V.green : v < 150 ? V.yellow : v < 250 ? V.orange : V.red);
const paidTone = (v: number | null): Vivid | null => (v == null ? null : v >= 10 ? V.green : v >= 5.5 ? V.yellow : v >= 3.3 ? V.orange : V.red);
const paint = (t: Vivid | null) => (t ? { background: t.bg, color: t.fg } : undefined);

/* One row per time range: Spent, Leads, Per lead, Deposits, Per deposit, Paid %. */
function NumCells({ n }: { n: Nums }) {
  const td = "py-0.5 px-2 text-right";
  const cpl = n.spend != null && n.leads ? n.spend / n.leads : null;
  const cpd = n.spend != null && n.deposits ? n.spend / n.deposits : null;
  const paid = n.leads && n.deposits != null ? (n.deposits / n.leads) * 100 : null;
  return (
    <>
      <td className={td}>{n.spend != null ? usd(n.spend) : "—"}</td>
      <td className={td}>{n.leads ?? "—"}<Fb v={n.fbLeads} /></td>
      <td className={cn(td, cpl != null && "font-semibold")} style={paint(cplTone(cpl))}>{cpl != null ? usd(cpl) : "—"}</td>
      <td className={cn(td, "font-bold text-[#0e8f88]")}>{n.deposits ?? "—"}<Fb v={n.fbDeposits} /><FbOnly d={n.fbOnlyDeposits} l={n.fbOnlyLeads} /></td>
      <td className={cn(td, cpd != null && "font-semibold")} style={paint(cpdTone(cpd))}>{cpd != null ? usd(cpd) : "—"}</td>
      <td className={cn("py-0.5 px-2 text-right", paid != null && "font-semibold")} style={paint(paidTone(paid))}>{paid != null ? `${Math.round(paid)}%` : n.leads == null ? "—" : "0%"}</td>
    </>
  );
}
function Cols() {
  return (
    <colgroup>
      <col className="w-[34%]" /><col className="w-[9%]" />
      {[0, 1, 2, 3, 4, 5].map((i) => <col key={i} className="w-[9.5%]" />)}
    </colgroup>
  );
}
function NumHead({ first }: { first: string }) {
  const th = "py-1 px-2 font-medium text-right";
  return (
    <tr className="text-left text-[#8595a8] border-b border-[#eef3f8]">
      <th className="py-1 pr-2 font-medium">{first}</th>
      <th className="py-1 px-2 font-medium">Days</th>
      <th className={th}>Spent</th>
      <th className={th}>Leads</th>
      <th className={th}>Per lead</th>
      <th className={th}>Deposits</th>
      <th className={th}>Per deposit</th>
      <th className="py-1 px-2 font-medium text-right">Paid %</th>
    </tr>
  );
}
/* Four rows (7 / 14 / 30 / 90 days) under one ad or campaign; the name cell spans them. */
function RangeRows({ label, get, off = false }: { label: React.ReactNode; get: (r: Range) => Nums; off?: boolean }) {
  return (
    <tbody className={cn("border-b border-[#e3eaf2] last:border-0", off && "opacity-60 bg-slate-50")}>
      {RANGES.map((r, i) => (
        <tr key={r} className={cn(r === 30 && "bg-[#f4fbfa]")}>
          {i === 0 && <td rowSpan={RANGES.length} className="py-1 pr-2 align-top text-[#1f3559]">{label}</td>}
          <td className="py-0.5 px-2 text-[#8595a8] whitespace-nowrap">{r} days</td>
          <NumCells n={get(r)} />
        </tr>
      ))}
    </tbody>
  );
}

/* On/off switch for ONE ad (Task 71 add-on, src/lib/fb-campaign-switch.ts switchAd). Owner, admins, coaches, media buyers (#97; the server decides); off until the switch key exists. */
const adOwnStatus = (s: string | null | undefined): "ACTIVE" | "PAUSED" | null =>
  s === "ACTIVE" || s === "CAMPAIGN_PAUSED" || s === "ADSET_PAUSED" ? "ACTIVE" : s === "PAUSED" ? "PAUSED" : null;
const onOff = (s?: string | null) => (s === "ACTIVE" ? "On" : s === "PAUSED" ? "Off" : s ? s.toLowerCase().replace(/_/g, " ") : "unknown");

function AdSwitch({ adId, status, sheetRow, client, campaign, ad, onDone }: { adId: string; status: string | null | undefined; sheetRow: number; client: string; campaign: string; ad: string; onDone: (s: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const own = adOwnStatus(status);
  if (!own) return null;
  const to = own === "ACTIVE" ? "PAUSED" : "ACTIVE";
  async function go() {
    if (busy) return;
    if (!window.confirm(`Are you sure?\n\n${own === "ACTIVE" ? "TURN OFF" : "TURN ON"} this Facebook ad:\n\nClient: ${client}\nCampaign: ${campaign || "?"}\nAd: ${ad}\n\nOnly this ad's on/off changes. Its campaign, ad set, budget and audience are not touched.`)) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/performance/campaign-switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "ad", adId, sheetRow, to }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { setMsg({ ok: true, text: `${j.same ? "Already" : "Done. Facebook now says:"} ${onOff(j.now)}.${j.note ? ` ${j.note}` : ""}` }); onDone(j.effective ?? j.now); }
      else setMsg({ ok: false, text: `${j.error ?? "Failed."}${j.now ? ` Facebook says now: ${onOff(j.now)}.` : ""}` });
    } catch { setMsg({ ok: false, text: "Could not reach the dashboard server. Nothing was sent." }); }
    setBusy(false);
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button onClick={go} disabled={busy} title={own === "ACTIVE" ? "Turn this ad OFF on Facebook" : "Turn this ad ON on Facebook"}
        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${own === "ACTIVE" ? "border-[#f5c2cf] text-[#be123c] hover:bg-[#fde8ee]" : "border-[#a7e3df] text-[#0e8f88] hover:bg-[#e6f7f5]"} ${busy ? "opacity-60" : ""}`}>
        {busy ? "Working…" : own === "ACTIVE" ? "Turn off" : "Turn on"}
      </button>
      {msg && <span className={`text-[10px] ${msg.ok ? "text-[#0e8f88]" : "text-[#be123c]"}`}>{msg.text}</span>}
    </span>
  );
}

/* Owner 12/15/2026: "what if I want to turn off the whole campaign?" — the whole-campaign switch, here in the
   opened row panel too (same server checks as the Campaigns column: admin only, log first, read back). */
function CampaignPanelSwitch({ campaignId, accountId, status, sheetRow, client, campaign, onDone }: { campaignId: string; accountId: string; status: string | null; sheetRow: number; client: string; campaign: string; onDone: (s: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (status !== "ACTIVE" && status !== "PAUSED") return null;
  const to = status === "ACTIVE" ? "PAUSED" : "ACTIVE";
  async function go() {
    if (busy) return;
    const text = status === "ACTIVE"
      ? `Are you sure?\n\nTURN OFF THE WHOLE CAMPAIGN on Facebook:\n\nClient: ${client}\nCampaign: ${campaign}\n\nALL ads in this campaign stop running. Budget, ads and audiences are not changed.`
      : `Are you sure?\n\nTURN ON THE WHOLE CAMPAIGN on Facebook:\n\nClient: ${client}\nCampaign: ${campaign}\n\nThe ads in this campaign that are on will start running again (and spending its budget).`;
    if (!window.confirm(text)) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/performance/campaign-switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ campaignId, accountId, to, client, sheetRow }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { setMsg({ ok: true, text: `${j.same ? "Already" : "Done. Facebook now says:"} ${onOff(j.now)}.` }); onDone(j.now); }
      else setMsg({ ok: false, text: `${j.error ?? "Failed."}${j.now ? ` Facebook says now: ${onOff(j.now)}.` : ""}` });
    } catch { setMsg({ ok: false, text: "Could not reach the dashboard server. Nothing was sent." }); }
    setBusy(false);
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button onClick={go} disabled={busy} title={status === "ACTIVE" ? "Turn the WHOLE campaign OFF on Facebook (all its ads stop)" : "Turn the WHOLE campaign ON on Facebook"}
        aria-label={status === "ACTIVE" ? "Turn off campaign" : "Turn on campaign"}
        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${status === "ACTIVE" ? "border-[#f5c2cf] text-[#be123c] hover:bg-[#fde8ee]" : "border-[#a7e3df] text-[#0e8f88] hover:bg-[#e6f7f5]"} ${busy ? "opacity-60" : ""}`}>
        {/* Short label + emoji (owner 12/18/2026); full words stay in the hover text and aria-label. */}
        {busy ? "Working…" : status === "ACTIVE" ? "⛔ Off" : "▶️ On"}
      </button>
      {msg && <span className={`text-[10px] ${msg.ok ? "text-[#0e8f88]" : "text-[#be123c]"}`}>{msg.text}</span>}
    </span>
  );
}

/* pauses + onPauseChanged: the Performance tab's open pauses, so "Pause dates…" here and in the Campaigns column stay the same (owner 12/16: he looks here). */
export function AdsPanel({ slug, biz, acct, sheetRow, pauses, onPauseChanged }: { slug?: string; biz?: string | null; acct?: string | null; sheetRow?: number; pauses?: Map<string, OpenPause>; onPauseChanged?: () => void }) {
  const [data, setData] = useState<Ranges | null>(null);
  const [sw, setSw] = useState<{ on: boolean; allowed: boolean } | null>(null);
  const [adStatus, setAdStatus] = useState<Record<string, string>>({});
  const [campStatus, setCampStatus] = useState<Record<string, string>>({});
  /* Task 125: budget ✎ — on only when switched on AND this person may (the server checks both again). */
  const [bud, setBud] = useState<BudgetLimits | null>(null);
  const [campBudget, setCampBudget] = useState<Record<string, number>>({});
  /* Owner 12/21: open budget targets ("Going to $10 · next step …"). */
  const [targets, setTargets] = useState<Record<string, BudgetTargetView>>({});
  const [tick, setTick] = useState(0);
  /* Owner 12/21: "📊 Spend by day" for one campaign at a time. */
  const [spendFor, setSpendFor] = useState<{ id: string; name: string } | null>(null);
  /* #369 (coach Stephanie, 12/29): show ONE campaign and its ads only, e.g. to hide an old disabled ad account's twin campaign. null = all. */
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/performance/campaign-switch").then((r) => (r.ok ? r.json() : null)).then((j) => setSw(j ? { on: !!j.on, allowed: !!j.allowed } : null)).catch(() => {});
    fetch("/api/performance/campaign-budget").then((r) => (r.ok ? r.json() : null)).then((j) => setBud(j?.on && j?.allowed ? { maxDaily: Number(j.maxDaily), stepPct: Number(j.stepPct) } : null)).catch(() => {});
  }, []);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!slug && !acct) return;
    let alive = true;
    setLoading(true); setErr(null);
    fetch(slug ? `/api/performance/ads?slug=${encodeURIComponent(slug)}&days=all&biz=${encodeURIComponent(biz ?? "")}`
      : `/api/performance/ads?acct=${encodeURIComponent(acct ?? "")}&days=all`)
      .then((r) => r.json())
      .then((j) => { if (!alive) return; if (j.error) setErr(j.error); else setData(j.ranges as Ranges); })
      .catch(() => alive && setErr("Could not load"))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [slug, biz, acct]);

  const campIds = (data?.[90]?.campaigns ?? []).map((c) => c.campaignId).join(",");
  useEffect(() => {
    if (!bud || !campIds) return;
    fetch(`/api/performance/campaign-budget?targets=${campIds}`).then((r) => (r.ok ? r.json() : null))
      .then((j) => setTargets(Object.fromEntries(((j?.targets ?? []) as (BudgetTargetView & { campaignId: string })[]).map((t) => [t.campaignId, t])))).catch(() => {});
  }, [bud, campIds, tick]);

  /* The 90-day list holds every ad and campaign of the shorter ranges too. */
  const all = data?.[90];
  const picked = pick && all?.campaigns.some((c) => c.campaignId === pick) ? pick : null;
  const campsShown = all ? all.campaigns.filter((c) => !picked || c.campaignId === picked) : [];
  const adsShown = all ? all.ads.filter((a) => !picked || a.campaignId === picked) : [];
  /* Same campaign name twice (old + new ad account): say which account each is. */
  const nameCount = new Map<string, number>();
  for (const c of all?.campaigns ?? []) { const k = (c.name ?? "").trim().toLowerCase(); nameCount.set(k, (nameCount.get(k) ?? 0) + 1); }
  const offAcctCamp = new Set((all?.campaigns ?? []).filter((c) => c.accountOff).map((c) => c.campaignId));
  const campLabel = (c: { name: string | null; campaignId: string }) => c.name ?? `Campaign …${c.campaignId.slice(-6)}`;
  const acctNote = (c: { name: string | null; accountName?: string | null; accountOff?: boolean }) =>
    c.accountOff ? `old ad account${c.accountName ? ` “${c.accountName}”` : ""}, off on Facebook`
      : (nameCount.get((c.name ?? "").trim().toLowerCase()) ?? 0) > 1 && c.accountName ? `ad account “${c.accountName}”` : null;
  const adNums = (r: Range, key: string | null): Nums => {
    const a = data?.[r].ads.find((x) => x.adId === key);
    if (all?.spendOnly) return { spend: a?.spend ?? (a ? 0 : null), leads: null, deposits: null };
    return a ? { spend: a.spend ?? null, leads: a.leads, deposits: a.deposits, fbLeads: a.fbLeads, fbDeposits: a.fbDeposits } : ZERO;
  };
  const campNums = (r: Range, id: string): Nums => {
    const c = data?.[r].campaigns.find((x) => x.campaignId === id);
    if (all?.spendOnly) return { spend: c?.spend ?? 0, leads: null, deposits: null };
    return c ? { spend: c.spend, leads: c.leads, deposits: c.deposits, fbLeads: c.fbLeads, fbDeposits: c.fbDeposits, fbOnlyLeads: c.fbOnlyLeads, fbOnlyDeposits: c.fbOnlyDeposits } : { ...ZERO, spend: 0 };
  };

  return (
    <div className="rounded-lg border border-[#dbe4ee] bg-white p-3">
      {!slug && !acct ? (
        <div className="text-xs text-[#8595a8]">This client has no one-box funnel, so we can&apos;t see which ad each lead came from.</div>
      ) : loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-[#8595a8]"><Loader2 size={14} className="animate-spin" /> Counting…</div>
      ) : err ? (
        <div className="text-xs text-[#c2410c]">Could not load: {err}</div>
      ) : data && all ? (
        <div>
          {all.campaigns.length > 1 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[#5b6b80]">Show:</span>
              {[null, ...onFirst(all.campaigns, (c) => (c.accountOff ? "PAUSED" : c.status)).map((c) => c.campaignId)].map((id) => {
                const c = id ? all.campaigns.find((x) => x.campaignId === id) : null;
                const note = c ? acctNote(c) : null;
                return (
                  <button key={id ?? "all"} onClick={() => setPick(id)} aria-pressed={picked === id}
                    className={cn("rounded border px-2 py-0.5", picked === id ? "border-[#1e3a5f] bg-[#1e3a5f] text-white" : "border-[#dbe4ee] bg-white text-[#3b4a5e] hover:bg-[#f1f5f9]")}>
                    {c ? <>{campLabel(c)}{note ? <span className={picked === id ? "text-white/80" : "text-[#8595a8]"}> · {note}</span> : null}</> : "All campaigns"}
                  </button>
                );
              })}
            </div>
          )}
          {all.campaigns.length > 0 && (
            <div className="overflow-x-auto mb-3">
              <table className="w-full min-w-[640px] table-fixed text-xs">
                <Cols />
                <thead><NumHead first="Campaign" /></thead>
                {onFirst(campsShown, (c) => (c.accountOff ? "PAUSED" : c.status)).map((c) => (
                  <RangeRows key={c.campaignId} off={!!c.accountOff || isOff(campStatus[c.campaignId] ?? c.status)} get={(r) => campNums(r, c.campaignId)} label={
                    <div className="space-y-0.5">
                      <div className="font-semibold">{c.name ?? `Campaign …${c.campaignId.slice(-6)}`}</div>
                      {acctNote(c) && <div className={cn("text-[10px]", c.accountOff ? "text-[#b91c1c]" : "text-[#8595a8]")}>{acctNote(c)}</div>}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {c.accountOff
                          ? <span title="Facebook has this whole ad account off (disabled). Its campaign may still say ON inside, but nothing runs." className="inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] bg-slate-200 text-slate-600 border-slate-300 font-bold">OFF (ad account)</span>
                          : <StatusChip status={campStatus[c.campaignId] ?? c.status} />}
                        {sw?.allowed && sw.on && sheetRow != null && c.accountId && !c.accountOff && (
                          <CampaignPanelSwitch campaignId={c.campaignId} accountId={c.accountId} status={campStatus[c.campaignId] ?? c.status} sheetRow={sheetRow}
                            client={biz ?? ""} campaign={c.name ?? `Campaign …${c.campaignId.slice(-6)}`}
                            onDone={(st) => setCampStatus((m) => ({ ...m, [c.campaignId]: st }))} />
                        )}
                        {/* ⏸ Pause dates… next to "Turn off campaign" — same picker, same people (the server checks the role). With no Facebook key only an open pause shows, to cancel and leave it off. */}
                        {sw?.allowed && sheetRow != null && c.accountId && !c.accountOff && pauses && (sw.on || pauses.has(c.campaignId)) && (
                          <PauseDates fbOff={!sw.on} fb={{ id: c.campaignId, account_id: c.accountId, active: (campStatus[c.campaignId] ?? c.status) === "ACTIVE" }}
                            campName={c.name ?? `Campaign …${c.campaignId.slice(-6)}`} client={biz ?? ""} sheetRow={sheetRow}
                            pause={pauses.get(c.campaignId) ?? null} onChanged={() => onPauseChanged?.()} />
                        )}
                        <span className="text-[10px] text-[#5b6b80]" title={c.lifetimeBudget != null && !c.budgetOnCampaign ? "Total (lifetime) budget: shown only, can't be changed here." : c.dailyBudget != null && !c.budgetOnCampaign ? "This budget is set on the campaign's ad sets: change it in Facebook." : undefined}>Budget <b>{campBudget[c.campaignId] != null ? `${usd(campBudget[c.campaignId])}/day` : c.dailyBudget != null ? `${usd(c.dailyBudget)}/day` : c.lifetimeBudget != null ? `${usd(c.lifetimeBudget)} total` : "—"}</b>{c.dailyBudget != null && !c.budgetOnCampaign && c.lifetimeBudget == null ? " (ad sets)" : ""}</span>
                        {bud && sheetRow != null && c.accountId && !c.accountOff && c.budgetOnCampaign && c.dailyBudget != null && !isExcluded(biz, acct) && (
                          <BudgetEdit campaignId={c.campaignId} accountId={c.accountId} sheetRow={sheetRow} client={biz ?? ""} campaign={c.name ?? `Campaign …${c.campaignId.slice(-6)}`}
                            daily={campBudget[c.campaignId] ?? c.dailyBudget} limits={bud} target={targets[c.campaignId] ?? null}
                            onDone={(now) => { if (now != null) setCampBudget((m) => ({ ...m, [c.campaignId]: now })); setTick((t) => t + 1); }} />
                        )}
                        <button onClick={() => setSpendFor((s) => (s?.id === c.campaignId ? null : { id: c.campaignId, name: c.name ?? `Campaign …${c.campaignId.slice(-6)}` }))}
                          aria-label="Spend by day" className="px-1 py-0.5 rounded border border-[#dbe4ee] text-[10px] text-[#3b4a5e] hover:bg-[#f1f5f9]">📊 Spend by day</button>
                      </div>
                    </div>
                  } />
                ))}
              </table>
            </div>
          )}
          {spendFor && <CampaignSpend key={spendFor.id} campaignId={spendFor.id} campaign={spendFor.name} onClose={() => setSpendFor(null)} />}
          {adsShown.length === 0 ? (
            <div className="text-xs text-[#8595a8]">{all.spendOnly
              ? "No ad spend found for this client's ad account yet. Every ad account AdsReader can see is read once a night; check again tomorrow."
              : picked ? "No ads with spend or leads in this campaign in the last 90 days." : "No funnel leads in the last 90 days."}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] table-fixed text-xs">
                <Cols />
                <thead><NumHead first="Ad" /></thead>
                {onFirst(adsShown, (a) => (a.campaignId && offAcctCamp.has(a.campaignId) ? "PAUSED" : a.status), (a) => !!a.adId).map((a) => (
                  <RangeRows key={a.adId ?? "none"} off={!!a.adId && (offAcctCamp.has(a.campaignId ?? "") || isOff(adStatus[a.adId] ?? a.status))} get={(r) => adNums(r, a.adId)} label={a.adId ? (
                    <div className="flex items-start gap-2" title={`Ad number ${a.adId}${a.adsetId ? ` · ad set ${a.adsetId}` : ""}${a.campaignId ? ` · campaign ${a.campaignId}` : ""}`}>
                      {a.picture && (
                        <a href={a.picture} target="_blank" rel="noreferrer" className="shrink-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={a.picture} alt="" className="h-12 w-12 rounded object-cover border border-[#eef3f8]" />
                        </a>
                      )}
                      <div className="space-y-0.5">
                        <div className="font-medium">{a.name ?? `Ad …${a.adId.slice(-6)}`}</div>
                        {(a.campaignName || a.adsetName) && (
                          <div className="text-[10px] text-[#8595a8]">{[a.campaignName, a.adsetName].filter(Boolean).join(" › ")}</div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {offAcctCamp.has(a.campaignId ?? "")
                            ? <span title="This ad is in an old ad account that Facebook has off (disabled). Nothing runs there." className="inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] bg-slate-200 text-slate-600 border-slate-300 font-bold">OFF (old ad account)</span>
                            : <StatusChip status={adStatus[a.adId] ?? a.status ?? null} issues={a.issues ?? null} />}
                          {sw?.allowed && sw.on && sheetRow != null && !offAcctCamp.has(a.campaignId ?? "") && (
                            <AdSwitch adId={a.adId} status={adStatus[a.adId] ?? a.status} sheetRow={sheetRow} client={biz ?? ""} campaign={a.campaignName ?? ""} ad={a.name ?? `Ad …${a.adId.slice(-6)}`}
                              onDone={(s) => setAdStatus((m) => ({ ...m, [a.adId!]: s }))} />
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <span className="text-[#8595a8]" title="These leads came with no ad name on the page link, so they can't be tied to one ad. Many came from the Facebook app (owner 12/31/2026: all campaigns are paid ads); when the studio ran one campaign that day, the campaign row shows them as “from Facebook, not the ad link”. Others came with no Facebook mark at all (her bio, a text, a typed address).">No ad name on the link</span>
                  )} />
                ))}
              </table>
            </div>
          )}
          {all.spendOnly && all.ads.length > 0 && (
            <div className="mt-2 text-[10px] text-[#8595a8]">This client has no one-box funnel, so leads and deposits per ad can&apos;t be counted. Spend, budget and on/off come from Facebook.</div>
          )}
          {!all.spendFound && all.ads.some((a) => a.adId) && (
            <div className="mt-2 text-[10px] text-[#8595a8]">Spend, budget and on/off come from Facebook once a night. They will show here after the next night.</div>
          )}
          {sw?.allowed && !sw.on && all.ads.some((a) => a.adId) && (
            <div className="mt-2 text-[10px] text-[#94a3b8]">On/off switch per ad: waiting for Facebook&apos;s permission.</div>
          )}
          {all.spendUpdatedAt && (
            <div className="mt-2 text-[10px] text-[#8595a8]">Spend and status from Facebook, last read {usDate(all.spendUpdatedAt)}.{all.spendOnly ? "" : " Leads and deposits are our own count; the small \"FB\" number under them is Facebook's own count for the same days."}</div>
          )}
          {all.ads.some((a) => a.adId && !a.name) && (
            <div className="mt-2 text-[10px] text-[#8595a8]">New ad names and pictures are added once a night. Until then, hover an ad to see its number.</div>
          )}
        </div>
      ) : null}
    </div>
  );
}
