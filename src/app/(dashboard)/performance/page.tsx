"use client";
import { VersionChip } from "@/components/ui/VersionChip";
import { isNotInterested } from "@/lib/version-style";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { DataFreshness } from "@/components/freshness/DataFreshness";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency, userColor, cn } from "@/lib/utils";
import { Search, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useUser } from "@/lib/hooks/useUser";
import { ActivityLog } from "@/components/activity/ActivityLog";
import { ClientTasks } from "@/components/activity/ClientTasks";
import type { FbTrack } from "@/lib/fb-tracking";
import type { AdDataInfo, AdDataState } from "@/lib/ad-data-status";
import { AdCheckBar, type AdChecks } from "@/components/performance/AdCheckBar";
import { fbAdsManagerUrl, fbBillingUrl, type ResolvedStatus } from "@/lib/ad-account-status";
import { usDate, type CampItem, type CplCell, type FbRead, type RowCpl } from "@/lib/ad-cpl";
import { ClientWorthBox, WorthCell, matchWorth, worthValue, type Worth } from "@/components/performance/ClientWorthBox";
import type { RecentFees } from "@/lib/worth-recent";
import { overrideFor } from "@/lib/worth-overrides";
import { offerKind } from "@/lib/offer-kind";
import { offerOnly } from "@/lib/offer-text";
import { sortedKey } from "@/lib/ltv-keys";
import { CPD_ALL, CPD_GROUPS, CPD_SORTS, CpdCells, CpdColumnsMenu, CpdNameMarks, TextKillDialog, cpdDivider, cpdSortValue, useCpdData, type CpdGroup, type CpdSort, type TextKill } from "@/components/performance/CpdExtras";
import { LeadBreakdown } from "@/components/clients/LeadBreakdown";
import { AdsPanel } from "@/components/performance/AdsPanel";
import { PauseDates, type OpenPause } from "@/components/performance/PauseDates";
import { SwitchHistory } from "@/components/performance/SwitchHistory";
import { canSwitch } from "@/lib/switch-roles";

interface PerfRow {
  sheet_row: number;
  client_status: string | null;
  owner_name: string | null;
  ad_account_name: string | null;
  business_name: string | null;
  assigned: string | null;
  media_buyer: string | null;
  pmu_services: string | null;
  /* The ad account status every part of this screen uses. After load it is
     Facebook's own reading when that is fresh, else the sheet's value
     (src/lib/ad-account-status.ts); status_info says which, for the hover. */
  campaign_status: string | null;
  status_info?: ResolvedStatus;
  campaign_paused: boolean | null;
  daily_budget: number | string | null;
  booking_pct: number | string | null;
  l3: number; l7: number; l14: number; l30: number;
  /* CPL and Spent: after load these hold Facebook's own numbers when the
     whole window is saved (src/lib/ad-cpl.ts), else the sheet's. fb_cpl says
     which, per window, for the hover and the small "sheet" mark. */
  cpl30: number | string | null;
  cpl14: number | string | null;
  cpl7: number | string | null;
  spent14: number | string | null;
  spent7: number | string | null;
  fb_cpl?: RowCpl;
  /* Owner 12/09/2026: a client whose ad account Facebook's nightly read does
     not have shows EMPTY Facebook cells, not the old Google Sheet numbers.
     (Spent (All) stays until the old history is saved in our own data.) */
  not_connected?: boolean;
  /* Owner 12/10/2026 (Task 40): the "no sheet" switch is on, so a cell
     Facebook cannot fill is empty, never the Google Sheet's number. */
  no_sheet?: boolean;
  sheet_nums?: { cpl30: number | null; cpl14: number | null; cpl7: number | null; spent14: number | null; spent7: number | null; spent_all: number | null; l30: number; l14: number; l7: number; budget: number | null; paused: boolean; campaigns: number };
  spent_all: number | string | null;
  // acct: set only when the campaign belongs to a second account of the same
  // ad-account family (e.g. "Blossom Beauty" + "Blossom Beauty."), so its
  // toggle saves under that account instead of acct_key.
  campaigns: CampItem[] | null;
  acct_key: string | null;
}

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[$,]/g, ""));
  return isNaN(n) ? null : n;
};
// "$20" not "$20.00"; keeps decimals only when needed ("$22.5")
const money0 = (v: unknown) => {
  const n = num(v);
  return n == null ? "—" : "$" + +n.toFixed(2);
};

// ── vivid full-cell colors (spreadsheet style) ───────────────────────────────
type Vivid = { bg: string; fg: string };
const V = {
  green:  { bg: "#33d15b", fg: "#0a3d18" },
  yellow: { bg: "#ffe000", fg: "#5c4600" },
  orange: { bg: "#ff9f1a", fg: "#5c3200" },
  red:    { bg: "#ff4d40", fg: "#5c0000" },
  gray:   { bg: "#e3e8ec", fg: "#8a96a3" },
};
// Leads: higher is better (3 tiers, per the owner's thresholds)
const leadVivid = (v: number, g: number, a: number): Vivid => (v >= g ? V.green : v >= a ? V.yellow : V.red);
// Paused clients: gray when 0, orange when any leads still come in.
const leadCellTone = (v: number, g: number, a: number, paused: boolean): Vivid =>
  paused ? (v !== 0 ? V.orange : V.gray) : leadVivid(v, g, a);
// CPL: lower is better; $0/none = gray
const cplVivid = (v: number | null): Vivid =>
  v == null || v <= 0 ? V.gray : v < 6 ? V.green : v < 8 ? V.yellow : v < 10 ? V.orange : V.red;

// Spend vs expected (dailyBudget × days): too low → blue, too high → purple,
// in-range → no color. Needs a daily budget to judge; otherwise no color.
// e.g. $10/day over 7d = $70 expected: <$42 (0.6×) blue, >$105 (1.5×) purple.
const SPEND_BLUE: Vivid = { bg: "#3b82f6", fg: "#ffffff" };
const SPEND_PURPLE: Vivid = { bg: "#a855f7", fg: "#ffffff" };
function spendTone(spent: unknown, dailyBudget: unknown, days: number): Vivid | null {
  const s = num(spent), b = num(dailyBudget);
  if (s == null || b == null || b <= 0) return null;
  const expected = b * days;
  if (expected <= 0) return null;
  const ratio = s / expected;
  if (ratio < 0.6) return SPEND_BLUE; // too low
  if (ratio > 1.5) return SPEND_PURPLE; // too high
  return null; // in range — no color
}

// ── campaign status ──────────────────────────────────────────────────────────
function shortStatus(s: string | null): string {
  const u = (s ?? "").toUpperCase();
  if (!u) return "—";
  if (u.includes("GRACE")) return "GRACE";
  if (u.includes("UNSETTLED")) return "UNSETTLED";
  if (u.includes("ACTIVE")) return "ACTIVE";
  if (u.includes("PAUSE")) return "PAUSED";
  if (u.includes("DISABLE")) return "DISABLED";
  if (u.includes("REVIEW")) return "REVIEW";
  if (u.includes("PENDING")) return "PENDING";
  if (u.includes("CLOSED")) return "CLOSED";
  return s ?? "—";
}
function statusTone(s: string | null): string {
  const u = (s ?? "").toUpperCase();
  if (u.includes("ACTIVE")) return "bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df]";
  if (u.includes("GRACE") || u.includes("PENDING") || u.includes("REVIEW")) return "bg-[#fff7ec] text-[#d97706] border-[#fcd9a8]";
  if (u.includes("UNSETTLED") || u.includes("DISABLE") || u.includes("CLOSED")) return "bg-[#fde8ee] text-[#e11d48] border-[#f5c2cf]";
  return "bg-[#f1f5f9] text-[#64748b] border-[#d7e0ea]";
}

/* Status chip words (owner 12/17/2026: "Active" + "Paused" side by side was
   confusing). ONE chip: an ad account problem wins; otherwise whether any of
   our campaigns is on. Only the words and colors change — filters and alerts
   still use shortStatus() / campaign_paused as before. */
const ACCOUNT_PROBLEM_WORDS: Record<string, string> = {
  UNSETTLED: "Card problem", GRACE: "Payment due soon", DISABLED: "Account blocked",
  CLOSED: "Account closed", REVIEW: "Facebook review", PENDING: "Facebook pending",
};
function statusChip(status: string | null, campaignPaused: boolean | null | undefined): { word: string; tone: string; adsOff: boolean } {
  const ss = shortStatus(status);
  if (ss === "—") return { word: "—", tone: statusTone(null), adsOff: false };
  const problem = ACCOUNT_PROBLEM_WORDS[ss];
  if (problem) return { word: problem, tone: statusTone(status), adsOff: false };
  if (ss === "PAUSED" || (ss === "ACTIVE" && campaignPaused)) return { word: "Ads off", tone: "bg-[#f1f5f9] text-[#475569] border-[#cbd5e1]", adsOff: true };
  if (ss === "ACTIVE") return { word: "Ads running", tone: statusTone(status), adsOff: false };
  return { word: ss, tone: statusTone(status), adsOff: false };
}
const STATUS_HEAD_TIP = [
  "Ads running: the ad account is fine and at least one of our campaigns is on.",
  "Ads off: the ad account is fine, but none of our campaigns is on.",
  "Red or orange words (Card problem, Payment due soon, Account blocked…): Facebook has a problem with the ad account itself.",
].join("\n");

const NOT_CONNECTED_TIP = "No Facebook data: Facebook's nightly read has no ad account with this client's name (our reader has no access to her ad account, or her ads have been off for over 30 days). The cell is left empty on purpose; the old Google Sheet number is not shown.";

/* Hover text on the Status chip: where the status came from and when. */
function statusTitle(i: ResolvedStatus | undefined, noSheet = false): string {
  if (!i) return "From the Google Sheet (7-day Facebook export). Facebook's own reading could not be loaded.";
  if (i.source === "facebook") {
    const when = i.checkedAt ? new Date(i.checkedAt).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }) : "?";
    const sheet = i.sheet ? shortStatus(i.sheet) : "empty";
    return `From Facebook (ad account "${i.fbName ?? "?"}"), read ${when}.${!noSheet && sheet !== shortStatus(i.status) ? ` The Google Sheet says: ${sheet}.` : ""}`;
  }
  if (i.source === "sheet") return "From the Google Sheet (7-day Facebook export). No fresh Facebook reading for this ad account.";
  return "No status: Facebook has no fresh reading for this ad account, and the Google Sheet has no line for it (no spend in the last 7 days).";
}

/* Hover text on a CPL / Spent cell: the source and the dates. */
/* Deposit columns (Spent 30, cost per deposit 30/14/7): Facebook's spend
   when it has it (owner 12/10/2026, Task 40); undefined = the sheet's
   number, null = empty (the "no sheet" switch is on). */
function depSpend(r: PerfRow): { s30?: number | null; s14?: number | null; s7?: number | null } {
  const pick = (c: { spend: number } | null | undefined) => (c ? c.spend : r.no_sheet || r.not_connected ? null : undefined);
  return { s30: pick(r.fb_cpl?.w30), s14: pick(r.fb_cpl?.w14), s7: pick(r.fb_cpl?.w7) };
}
const NO_SHEET_TIP = "The Google Sheet is switched off for this tab, so this cell stays empty.";
function numTitle(r: PerfRow, w: 7 | 14 | 30, kind: "cpl" | "spent"): string {
  if (r.not_connected) return NOT_CONNECTED_TIP;
  const c: CplCell | null | undefined = r.fb_cpl?.[`w${w}`];
  if (fromFb(r, w, kind) && c) {
    const sheet = kind === "cpl" ? r.sheet_nums?.[`cpl${w}`] : w === 30 ? null : r.sheet_nums?.[`spent${w}`];
    return `From Facebook (ad account "${r.fb_cpl?.account ?? "?"}"), ${usDate(c.from)} to ${usDate(c.to)}: $${c.spend.toFixed(2)} spent${c.leads != null ? `, ${c.leads} leads (Facebook's count)` : ""}.${kind === "cpl" && c.leads === 0 ? " No leads, so no cost per lead." : ""}${sheet != null && !r.no_sheet ? ` The Google Sheet says: $${sheet.toFixed(2)}.` : ""}\nCounts our campaigns that are on now or spent money in these days, unless the team unticked them in the Campaigns column.`;
  }
  const why = r.fb_cpl?.why[`w${w}`] ?? "Facebook's numbers could not be loaded";
  if (r.no_sheet) return `No Facebook number for the last ${w} days: ${why}. ${NO_SHEET_TIP}`;
  return `From the Google Sheet (last ${w} days). Not from Facebook because: ${why}.`;
}
/* L 30 / 14 / 7 are our own lead records (leads_master: each studio's
   sub-account webhook, the booking page, and the GHL safety net), not the
   sheet. When they are clearly incomplete for a studio (under half of what
   Facebook itself counted, e.g. leads filed under another business name),
   the cell shows Facebook's count instead, marked "FB" (owner 12/08/2026:
   do not show a wrong low number). Needs Facebook's lead count for the
   window, so it starts once that is switched on. */
function leadsLow(r: PerfRow, w: 7 | 14 | 30): number | null {
  const fb = r.fb_cpl?.[`w${w}`]?.leads;
  const ours = r.sheet_nums?.[`l${w}`] ?? 0;
  return fb != null && fb >= (w === 7 ? 10 : 20) && ours < fb * 0.5 ? fb : null;
}
function leadTitle(r: PerfRow, w: 3 | 7 | 14 | 30): string {
  const low = w === 3 ? null : leadsLow(r, w);
  if (low != null) return `Facebook's own lead count for the last ${w} full days. Our lead records show only ${r.sheet_nums?.[`l${w as 7 | 14 | 30}`] ?? 0}, which looks incomplete (lead pipe not connected, or leads filed under another business name).`;
  return `Our own lead records, last ${w} days: leads that came in from this studio's sub-account and booking page.`;
}
function allTitle(r: PerfRow): string {
  const a = r.fb_cpl?.all;
  if (a && r.not_connected) return `Saved old history: all-time spend of our campaigns up to ${usDate(a.to)}, kept from the Google Sheet. Nothing is added after that day, because Facebook's nightly read has no ad account with this client's name.`;
  if (a) return `From Facebook (ad account "${r.fb_cpl?.account ?? "?"}"): all-time spend of our campaigns up to ${usDate(a.to)}.${a.old ? ` $${a.old.toFixed(2)} of it is old history that Facebook no longer gives (older than 37 months, or an old closed ad account), saved once from the Google Sheet.` : ""}${r.sheet_nums?.spent_all != null && !r.no_sheet ? ` The Google Sheet says: $${r.sheet_nums.spent_all.toFixed(2)}.` : ""}`;
  if (r.no_sheet) return `No Facebook all-time number: ${r.fb_cpl?.why.all ?? "Facebook's numbers could not be loaded"}. ${NO_SHEET_TIP}`;
  return `From the Google Sheet (all-time). Not from Facebook because: ${r.fb_cpl?.why.all ?? "Facebook's numbers could not be loaded"}.`;
}
const SMALL_MARK = "ml-0.5 text-[8px] font-bold opacity-60";

/* Is this cell's number Facebook's own? Spent needs the window's spend, CPL also its lead count. */
const fromFb = (r: PerfRow, w: 7 | 14 | 30, kind: "cpl" | "spent"): boolean => {
  const c = r.fb_cpl?.[`w${w}`];
  return !!c && (kind === "spent" || c.leads != null);
};
/* Daily Budget, "Paused" chip, Campaigns column: hover text saying where the value comes from. */
function campTitle(r: PerfRow, kind: "budget" | "paused" | "list") {
  const s = r.sheet_nums;
  if (r.not_connected) return NOT_CONNECTED_TIP;
  if (r.fb_cpl?.camp) {
    const acct = `From Facebook (ad account "${r.fb_cpl.account ?? "?"}"), last nightly read`;
    if (kind === "budget") return `${acct}: daily budgets of our campaigns that are Active now or spent in the last 7 days.${!r.no_sheet && s?.budget != null && Math.abs(s.budget - r.fb_cpl.camp.budget) >= 0.01 ? ` The Google Sheet says: ${money0(s.budget)}.` : ""}`;
    if (kind === "paused") return `${acct}: this client has our campaigns and none of them is Active.`;
    return `${acct}: our campaigns that are Active now, spent in the last 7 days, or were ticked on by the team.${!r.no_sheet && s && s.campaigns !== r.fb_cpl.camp.campaigns.length ? ` The Google Sheet lists ${s.campaigns}.` : ""}`;
  }
  if (r.no_sheet) return `No Facebook budget or campaigns: ${r.fb_cpl?.why.camp ?? "Facebook's numbers could not be loaded"}. ${NO_SHEET_TIP}`;
  return `From the Google Sheet (7-day Facebook export). Not from Facebook because: ${r.fb_cpl?.why.camp ?? "Facebook's numbers could not be loaded"}.`;
}
/* Small mark on a number that still comes from the sheet. */
const SheetMark = ({ r, w, kind }: { r: PerfRow; w: 7 | 14 | 30; kind: "cpl" | "spent" }) =>
  fromFb(r, w, kind) || r.not_connected || r.no_sheet ? null : <sup className="ml-0.5 text-[8px] font-bold opacity-60">sheet</sup>;

function UserCell({ name }: { name: string | null }) {
  if (!name) return <span className="text-[#a6b3c4]">—</span>;
  const c = userColor(name);
  return (
    <span
      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap border"
      style={{ background: c?.bg, color: c?.text, borderColor: c?.border }}
    >
      {name}
    </span>
  );
}

function PmuServicesCell({ value }: { value: string | null }) {
  const [open, setOpen] = useState(false);
  const items = String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && s.toLowerCase() !== "false");
  if (!items.length) return <span className="text-[#a6b3c4]">—</span>;
  return (
    <div className="min-w-[110px]">
      <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-xs font-medium text-[#0e8f88] hover:underline">
        Services ({items.length})
        <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-1 space-y-0.5">
          {items.map((s, i) => (
            <div key={i} className="text-xs text-[#34568a] bg-[#f1f5f9] rounded px-1.5 py-0.5 whitespace-nowrap">{s}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/* On/off switch per Facebook campaign (Task 71, src/lib/fb-campaign-switch.ts). Owner, admins, coaches, media buyers (#97). */
type SwitchState = { on: boolean; allowed: boolean };
const fbStatusWord = (s?: string | null) => (s === "ACTIVE" ? "On" : s === "PAUSED" ? "Off" : s ? s.toLowerCase() : "unknown");

function CampaignSwitch({ fb, campName, client, onChanged }: { fb: NonNullable<CampItem["fb"]>[number]; campName: string; client: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const to = fb.active ? "PAUSED" : "ACTIVE";
  async function go() {
    if (busy) return;
    const verb = fb.active ? "TURN OFF" : "TURN ON";
    if (!window.confirm(`Are you sure?\n\n${verb} this Facebook campaign:\n\nClient: ${client}\nCampaign: ${campName}\n\nOnly the campaign's on/off changes. Nothing else.`)) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/performance/campaign-switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ campaignId: fb.id, accountId: fb.account_id, to, client }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { setMsg({ ok: true, text: j.same ? `Already ${fbStatusWord(j.now)} on Facebook.` : `Done. Facebook now says: ${fbStatusWord(j.now)}.` }); onChanged(); }
      else setMsg({ ok: false, text: `${j.error ?? "Failed."}${j.now ? ` Facebook says now: ${fbStatusWord(j.now)}.` : ""}` });
    } catch { setMsg({ ok: false, text: "Could not reach the dashboard server. Nothing was sent." }); }
    setBusy(false);
  }
  return (
    <span className="inline-flex items-center gap-1">
      <button onClick={go} disabled={busy} title={fb.active ? "Turn this campaign OFF on Facebook" : "Turn this campaign ON on Facebook"}
        className={cn("px-1.5 py-0.5 rounded border text-[10px] font-semibold", fb.active ? "border-[#f5c2cf] text-[#be123c] hover:bg-[#fde8ee]" : "border-[#a7e3df] text-[#0e8f88] hover:bg-[#e6f7f5]", busy && "opacity-60")}>
        {busy ? "Working…" : fb.active ? "Turn off" : "Turn on"}
      </button>
      {msg && <span className={cn("text-[10px]", msg.ok ? "text-[#0e8f88]" : "text-[#be123c]")}>{msg.text}</span>}
    </span>
  );
}

function CampaignsCell({ campaigns, acctKey, onChanged, sw, client, sheetRow, pauses, onPauseChanged }: { campaigns: PerfRow["campaigns"]; acctKey: string | null; onChanged: () => void; sw?: SwitchState | null; client?: string; sheetRow?: number; pauses?: Map<string, OpenPause>; onPauseChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const list = campaigns ?? [];
  if (!list.length) return <span className="text-[#a6b3c4]">—</span>;
  const shown = list.filter((c) => c.included).length;

  async function toggle(norm: string, next: boolean, acct?: string) {
    const key = acct || acctKey;
    if (!key || saving) return;
    setSaving(true);
    const supabase = createClient();
    await supabase.from("campaign_overrides").upsert(
      { account_key: key, campaign_norm: norm, include: next, updated_at: new Date().toISOString() },
      { onConflict: "account_key,campaign_norm" }
    );
    setSaving(false);
    onChanged();
  }

  return (
    <div className="min-w-[120px]">
      <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-xs font-medium text-[#0e8f88] hover:underline">
        {shown}/{list.length} shown
        <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-1 space-y-1">
          {sw?.allowed && !sw.on && <div className="text-[10px] text-[#94a3b8]">On/off switch: waiting for Facebook&apos;s permission.</div>}
          {/* No Facebook key: open pauses still show, so they can be cancelled and left off. */}
          {sw?.allowed && !sw.on && sheetRow != null && list.flatMap((c) => (c.fb ?? []).filter((f) => pauses?.get(f.id)).map((f) => (
            <div key={`p${f.id}`} className="ml-5 text-[10px] whitespace-nowrap"><PauseDates fbOff fb={f} campName={c.name} client={client ?? ""} sheetRow={sheetRow} pause={pauses?.get(f.id) ?? null} onChanged={() => { onPauseChanged?.(); onChanged(); }} /></div>
          )))}
          {list.map((c, i) => (
            <div key={i}>
            <label className="flex items-center gap-1.5 text-xs whitespace-nowrap cursor-pointer">
              <input type="checkbox" checked={c.included} disabled={saving}
                onChange={(e) => toggle(c.norm, e.target.checked, c.acct)}
                className="w-3.5 h-3.5 accent-teal-500 flex-shrink-0" />
              <span className={cn("px-1.5 py-0.5 rounded text-[9px] font-bold uppercase", c.active ? "bg-[#e6f7f5] text-[#0e8f88]" : "bg-[#f1f5f9] text-[#94a3b8]")}>
                {c.active ? "Active" : "Paused"}
              </span>
              <span className="text-[#1f3559]">{c.name}</span>
              {c.budget != null && <span className="text-[#697a91]">${+Number(c.budget).toFixed(2)}/d</span>}
            </label>
            {sw?.allowed && sw.on && (c.fb ?? []).map((f) => (
              <div key={f.id} className="ml-5 mt-0.5 flex items-center gap-1.5 text-[10px] text-[#697a91] whitespace-nowrap">
                {(c.fb?.length ?? 0) > 1 && <span>…{f.id.slice(-4)} {fbStatusWord(f.active ? "ACTIVE" : "PAUSED")}</span>}
                <CampaignSwitch fb={f} campName={c.name} client={client ?? ""} onChanged={onChanged} />
                {sheetRow != null && <PauseDates fb={f} campName={c.name} client={client ?? ""} sheetRow={sheetRow} pause={pauses?.get(f.id) ?? null} onChanged={() => { onPauseChanged?.(); onChanged(); }} />}
              </div>
            ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* "FB Data" cell: can Facebook's server link reach this client's dataset?
   Short label, the what-to-do on hover (owner: screens short). When it
   can, the cell shows the dataset's name instead of "OK" and "No access"
   is blue, not red (owner, 11/11/2026). */
const FB_TRACK: Record<FbTrack, { label: string; cls: string; tip: string }> = {
  ok: { label: "OK", cls: "bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df]", tip: "Facebook gets every lead and deposit from the funnel." },
  no_access: { label: "No access", cls: "bg-[#e8f0fe] text-[#2563eb] border-[#bfd4fb]", tip: "Facebook refuses our 3 Business Managers for this client's dataset, so it gets browser events only (some are lost). Fix: share the dataset with one of our Business Managers and tick it in that token." },
  no_pixel: { label: "No pixel", cls: "bg-[#fde8ee] text-[#e11d48] border-[#f5c2cf]", tip: "The funnel has no pixel, so Facebook gets nothing. Fix: add the dataset ID their ads use to the funnel." },
  unchecked: { label: "?", cls: "bg-[#f1f5f9] text-[#64748b] border-[#d7e0ea]", tip: "Not checked yet: no lead since our tokens went live. It checks itself on the next lead." },
};
function FbTrackCell({ status, name }: { status?: FbTrack; name?: string }) {
  if (!status) return <span className="text-[#c3cdd9]" title="No one-box funnel">—</span>;
  const t = FB_TRACK[status];
  if (status === "ok" && name) {
    return <span className={cn("inline-block max-w-[140px] truncate align-middle px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-default", t.cls)} title={`Dataset: ${name}. ${t.tip}`}>{name}</span>;
  }
  return <span className={cn("inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border cursor-default", t.cls)} title={t.tip}>{t.label}</span>;
}

/* "Ad Data" dot (owner 12/07/2026: "a little dot … who is having the data
   from the campaign and who doesn't, so we will know to fix it"): can the
   dashboard read this client's ads (names, spend, budget, on/off)? */
const AD_DATA: Record<AdDataState, { dot: string; tip: string }> = {
  ok: { dot: "bg-[#10b981]", tip: "We read her ads every night: names, pictures, spend, budget and on/off show when you open her row." },
  no_access: { dot: "bg-[#ef4444]", tip: "Facebook won't let us read her ads. Fix: Business Settings → System users → AdsReader → Assign assets → add her ad account (View performance only). If her ad account is in another business, that business has to share it with PMU Bookings BM first." },
  waiting: { dot: "bg-[#f59e0b]", tip: "Not read yet: some of her ads were not read yet." },
  none: { dot: "bg-[#cbd5e1]", tip: "No lead from an ad link in the last 30 days, so there is nothing to read." },
  offboarded: { dot: "bg-[#94a3b8]", tip: "Client is offboarded: we don't read her ads any more. Nothing to fix." },
  by_choice: { dot: "bg-white border-2 border-[#94a3b8]", tip: "Not connected by choice: the owner decided not to connect her ad account, so we don't read her ads. Nothing to fix." },
};
function AdDataCell({ info, slug, onChecked }: { info?: AdDataInfo; slug?: string; onChecked?: (slug: string, info: AdDataInfo) => void }) {
  /* Owner 12/21/2026: red / orange dots are re-checked every hour in US
     business hours; "Check now" re-checks this one client right away. */
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!info) return <span className="text-[#c3cdd9]" title="No one-box funnel">—</span>;
  const t = AD_DATA[info.state];
  const acct = info.account ? ` Ad account: ${info.account}.` : "";
  const canCheck = !!slug && (info.state === "no_access" || info.state === "waiting");
  const check = async () => {
    if (!slug || busy) return;
    setBusy(true); setNote(null);
    try {
      const r = await fetch("/api/performance/ad-data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setNote(j.error ?? "Check failed");
      else if (j.info) { onChecked?.(slug, j.info); setNote(j.info.state === "ok" ? "✓ Approved" : j.stopped ? "Facebook said wait" : "Still no access"); }
    } catch { setNote("Check failed"); } finally { setBusy(false); }
  };
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("inline-block h-3 w-3 rounded-full align-middle cursor-default", t.dot)} title={`${t.tip}${acct}${canCheck ? " Re-checked every hour, Mon–Fri, 9 AM Eastern – 6 PM Pacific." : ""}`} />
      {canCheck && (
        <button type="button" onClick={check} disabled={busy} aria-label="Check now"
          className="text-[10px] font-semibold text-[#2563eb] hover:underline disabled:text-[#94a3b8]" title="Ask Facebook now if she gave us her ad account">
          {busy ? "Checking…" : "Check now"}
        </button>
      )}
      {note && !busy && <span className="text-[10px] text-[#475569]">{note}</span>}
    </span>
  );
}

const WORTH_H = "💰 Worth / mo";
/* Clients sheet version → program: "(V2.3)", "V2.2", "V2" → V2.3 (the same
   grouping as the 💎 worth box). "Not Interested" = a V1 artist who won't move
   to V2.3 / V3 → its own filter "V1 · not interested" (owner, 12/06/2026). */
const PROGRAMS = ["All", "V1", "V1NI", "V2.3", "V3", "None"];
/* Owner 12/06/2026: two filters, "V1" (plain V1) and "V1 · not interested"
   (the red V1s). The 💎 worth box still counts both as V1. */
const PROGRAM_LABEL: Record<string, string> = { All: "All programs", V1NI: "V1 · not interested", None: "No program" };
const programOf = (v: string | undefined) => {
  if (isNotInterested(v)) return "V1NI";
  const m = String(v ?? "").match(/V\s*(\d)/i);
  return !m ? "None" : m[1] === "2" ? "V2.3" : `V${m[1]}`;
};
/* Owner 12/06/2026: paused clients are left out of the worth column. */
const isPausedClient = (r: { client_status: string | null }) => String(r.client_status ?? "").trim().toLowerCase() === "paused";
const bizNorm = (t: unknown) => String(t ?? "").toLowerCase().replace(/\s*-\s*ad\s*account.*$/i, "")
  .replace(/\b(llc|pllc|inc|co|corp|ltd|the)\b/g, " ").replace(/[^a-z0-9]/g, "");
const OFFER_H = "Offer";
/* Offer column shows the words only (owner 12/06/2026: no emojis, same font). */
const noEmoji = (t: string) => t.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\s{2,}/g, " ").trim();
const HEADERS = ["Owner Name", "Business Name", "Version", "Daily Budget", "Assigned", "Media Buyer", "1-Box", "PMU Services", "FB Data", "Ad Data", "Status", "L 30", "L 14", "L 7", "L 3", "CPL 30", "CPL 14", "CPL 7", "Spent 14", "Spent 7", "Spent (All)", "Campaigns"];

/* UNSETTLED ad account → one click texts the client, from PMU Bookings On
   Demand (the teammate's own number there when they have one), to ask their
   bank to approve the Facebook charge (owner, 2026-10-02). The server builds
   the exact text and checks the contact; the confirm shows both first. */
function AdSpendNudge({ sheetRow, lastAskedAt, onSent }: { sheetRow: number; lastAskedAt?: string; onSent: (at: string) => void }) {
  const [busy, setBusy] = useState(false);
  const ago = (iso: string) => {
    const h = (Date.now() - Date.parse(iso)) / 3_600_000;
    return h < 1 ? "just now" : h < 24 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`;
  };
  const go = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const pr = await fetch(`/api/performance/ad-spend-nudge?sheetRow=${sheetRow}`);
      const pj = await pr.json();
      if (!pr.ok) throw new Error(pj.error || "Couldn't prepare the text");
      const ok = window.confirm(`Text ${pj.to}\nfrom ${pj.from}:\n\n"${pj.message}"${pj.lastAskedAt ? `\n\n(Last asked ${ago(pj.lastAskedAt)})` : ""}`);
      if (!ok) return;
      const r = await fetch("/api/performance/ad-spend-nudge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sheetRow, contactId: pj.contactId, ownerKey: pj.ownerKey }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Send failed");
      toast.success(`Sent to ${pj.to}`);
      onSent(j.sentAt);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
    } finally { setBusy(false); }
  };
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <button onClick={() => void go()} disabled={busy}
        title="Text the client to ask their bank to approve the Facebook ad spend"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#f5c2cf] bg-white text-[10px] font-semibold text-[#e11d48] hover:bg-[#fde8ee] disabled:opacity-60">
        {busy ? <Loader2 size={10} className="animate-spin" /> : "💳"} Ask to approve
      </button>
      {lastAskedAt && <span className="text-[10px] text-[#8595a8]" title={new Date(lastAskedAt).toLocaleString()}>asked {ago(lastAskedAt)}</span>}
    </span>
  );
}

/* One Performance tab (owner 12/07/2026): the old 💰 CPD tab is now the
   "➕ More columns" menu on top of it (admin only); the old /cost-per-deposit
   link and ?view=cpd open Performance with all those columns on. */
export default function PerformancePage() {
  const { role } = useUser();
  return <PerformanceView canWorth={role === "admin"} canUseSwitch={canSwitch(role)} />;
}

function PerformanceView({ canWorth = false, canUseSwitch = false }: { canWorth?: boolean; canUseSwitch?: boolean }) {
  /* Owner 11/28/2026: a button to hide the worth box + column; the choice is
     remembered on this computer. */
  const [hideWorth, setHideWorth] = useState(false);
  useEffect(() => { try { setHideWorth(localStorage.getItem("perf:hideWorth") === "1"); } catch {} }, []);
  const toggleWorth = () => setHideWorth((h) => { try { localStorage.setItem("perf:hideWorth", h ? "0" : "1"); } catch {} return !h; });
  const showWorth = canWorth && !hideWorth;
  /* Owner 12/07/2026: the Offer column is hidden by default; a button shows it. */
  const [showOfferCol, setShowOfferCol] = useState(false);
  const [switchState, setSwitchState] = useState<SwitchState | null>(null);
  /* Pause dates (#96): open pauses by Facebook campaign id. */
  const [pauses, setPauses] = useState<Map<string, OpenPause>>(new Map());
  const loadPauses = useCallback(() => {
    fetch("/api/performance/campaign-pause").then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j?.pauses) setPauses(new Map((j.pauses as OpenPause[]).map((p) => [p.campaign_id, p]))); }).catch(() => {});
  }, []);
  useEffect(() => { try { setShowOfferCol(localStorage.getItem("perf:showOffer") === "1"); } catch {} }, []);
  const toggleOfferCol = () => setShowOfferCol((v) => { try { localStorage.setItem("perf:showOffer", v ? "0" : "1"); } catch {} return !v; });
  const showOffer = canWorth && showOfferCol;
  /* CPD column groups + CPD sorts (admin only), remembered on this computer. */
  const [cpdOn, setCpdOnState] = useState<Set<CpdGroup>>(new Set());
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get("view") === "cpd") { setCpdOnState(new Set(CPD_ALL)); return; }
      const saved = JSON.parse(localStorage.getItem("perf:cpdGroups") ?? "[]") as CpdGroup[];
      setCpdOnState(new Set(saved.filter((k) => CPD_ALL.includes(k))));
    } catch {}
  }, []);
  const setCpdOn = (n: Set<CpdGroup>) => { setCpdOnState(n); try { localStorage.setItem("perf:cpdGroups", JSON.stringify([...n])); } catch {} };
  const [cpdSort, setCpdSort] = useState<CpdSort>("normal");
  const cpdShow = useMemo(() => (canWorth ? cpdOn : new Set<CpdGroup>()), [canWorth, cpdOn]);
  const { data: cpd, error: cpdErr } = useCpdData(canWorth && (cpdOn.size > 0 || cpdSort !== "normal"));
  const [textKillOpen, setTextKillOpen] = useState<{ name: string; k: TextKill } | null>(null);
  const [rows, setRows] = useState<PerfRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [assignee, setAssignee] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  /* Owner 12/06/2026: admin-only filter by program (V1 / V2 / V3). */
  const [programFilter, setProgramFilter] = useState("All");
  /* Owner 12/06/2026: admin-only filter Standard vs Pay per appointment
     (same list as the PPS Billing tab). */
  const [payFilter, setPayFilter] = useState("All");
  /* Owner 12/06/2026: money-off offers ($150 OFF…) vs free-value offers
     (Free Consultation + Aftercare Kit…). Clients Master row → offer text. */
  const [offerFilter, setOfferFilter] = useState("All");
  const [offers, setOffers] = useState<Map<number, string>>(new Map());
  const [fbRead, setFbRead] = useState<FbRead | null>(null);
  const [noSheet, setNoSheet] = useState(false);
  const [boxOffers, setBoxOffers] = useState<Record<string, { offer: string; status: string; names?: string[] }> | null>(null);
  /* On/off switch + Pause dates: owner, admins, coaches, media buyers (src/lib/switch-roles.ts); the server checks the role again. */
  useEffect(() => {
    if (!canUseSwitch) return;
    fetch("/api/performance/campaign-switch").then((r) => (r.ok ? r.json() : null)).then((j) => setSwitchState(j ? { on: !!j.on, allowed: !!j.allowed } : null)).catch(() => {});
    loadPauses();
  }, [canUseSwitch, loadPauses]);
  useEffect(() => {
    if (!canWorth) return;
    fetch("/api/performance/onebox-offers").then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => setBoxOffers(j.bySlug ?? {})).catch(() => {});
  }, [canWorth]);
  const [pps, setPps] = useState<{ owners: Set<string>; businesses: Set<string> } | null>(null);
  useEffect(() => {
    if (!canWorth) return;
    fetch("/api/performance/pps-roster").then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => setPps({ owners: new Set(j.owners ?? []), businesses: new Set(j.businesses ?? []) })).catch(() => {});
  }, [canWorth]);
  const [openRow, setOpenRow] = useState<string | null>(null);

  /* owner (lowercased) → one-box funnel status — same source and same ✓/⏸
     cell as Cost/Deposit (user request 2026-09-15). */
  const [oneboxMap, setOneboxMap] = useState<Map<string, { status: string; business: string; slug?: string }> | null>(null);
  /* one-box slug → can Facebook's server link reach its dataset (owner
     11/11/2026: "show me which clients we don't have the data"). */
  const [fbTrack, setFbTrack] = useState<Record<string, FbTrack>>({});
  // Clients Master row → "Version" ((V3), (V2.3), (V1)…), same row as performance_overview.sheet_row.
  const [versions, setVersions] = useState<Map<number, string>>(new Map());
  const [fbName, setFbName] = useState<Record<string, string>>({});
  const [adData, setAdData] = useState<Record<string, AdDataInfo>>({});
  const [adChecks, setAdChecks] = useState<AdChecks | null>(null);
  useEffect(() => {
    fetch("/api/performance/ad-data").then((r) => r.json()).then((j) => { setAdData(j.bySlug ?? {}); setAdChecks(j.checks ?? null); }).catch(() => {});
    fetch("/api/performance/fb-tracking").then((r) => r.json()).then((j) => { setFbTrack(j.bySlug ?? {}); setFbName(j.nameBySlug ?? {}); }).catch(() => {});
  }, []);
  // "Ask to approve" texts: who may send them, and when each client was last asked.
  const { role } = useUser();
  const canNudge = role === "admin" || role === "editor" || role === "media_buyer";
  const [nudged, setNudged] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!canNudge) return;
    fetch("/api/performance/ad-spend-nudge?recent=1").then((r) => r.json()).then((j) => setNudged(j.last ?? {})).catch(() => {});
  }, [canNudge]);
  const load = useCallback(async () => {
    const supabase = createClient();
    let ns = false; // the "no sheet" switch, from the Facebook numbers answer
    const [{ data, error }, obRes, verRes, fbStatus, fbCpl] = await Promise.all([
      supabase.from("performance_overview").select("*"),
      supabase.from("onebox_active_clients").select("owner_name, business_name, onebox_status, slug"),
      supabase.from("clients_master").select("sheet_row, version:data->>Version, offer:data->>Offer, owner:data->\"Owner Full Name\", biz:data->\"Business Name\""),
      // Facebook's own ad account status per row (if this fails the sheet's status stays).
      fetch("/api/performance/account-status").then((r) => (r.ok ? r.json() : null)).then((j) => (j?.byRow ?? null) as Record<string, ResolvedStatus> | null).catch(() => null),
      // Facebook's own spend and lead count per row (if this fails the sheet's numbers stay, marked).
      fetch("/api/performance/fb-cpl").then((r) => (r.ok ? r.json() : null)).then((j) => { setFbRead((j?.read ?? null) as FbRead | null); setNoSheet(j?.noSheet === true); ns = j?.noSheet === true; return (j?.byRow ?? null) as Record<string, RowCpl> | null; }).catch(() => null),
    ]);
    // The offer live in each studio's GHL settings (synced daily) wins over the sheet's.
    const liveOffers = await supabase.from("client_offers").select("owner_key, offer");
    if (error) { setError(error.message); setLoading(false); return; }
    setRows(((data as PerfRow[]) ?? []).map((r0) => {
      const info = fbStatus?.[String(r0.sheet_row)];
      const r: PerfRow = info ? { ...r0, campaign_status: info.status, status_info: info } : { ...r0 };
      const f = fbCpl?.[String(r.sheet_row)];
      r.sheet_nums = { cpl30: num(r.cpl30), cpl14: num(r.cpl14), cpl7: num(r.cpl7), spent14: num(r.spent14), spent7: num(r.spent7), spent_all: num(r.spent_all), l30: r.l30, l14: r.l14, l7: r.l7, budget: num(r.daily_budget), paused: !!r.campaign_paused, campaigns: r.campaigns?.length ?? 0 };
      if (f) {
        r.fb_cpl = f;
        if (f.w30 && f.w30.leads != null) r.cpl30 = f.w30.cpl;
        if (f.w14) { r.spent14 = f.w14.spend; if (f.w14.leads != null) r.cpl14 = f.w14.cpl; }
        if (f.w7) { r.spent7 = f.w7.spend; if (f.w7.leads != null) r.cpl7 = f.w7.cpl; }
        if (f.all) r.spent_all = f.all.spend;
        // Daily Budget, the "Paused" chip and the Campaigns list: Facebook's nightly read when it is fresh.
        if (f.camp) { r.daily_budget = f.camp.budget; r.campaign_paused = f.camp.paused; r.campaigns = f.camp.campaigns; }
        for (const w of [30, 14, 7] as const) { const low = leadsLow(r, w); if (low != null) r[`l${w}`] = low; }
        if (f.connected === false) {
          r.not_connected = true;
          r.cpl30 = r.cpl14 = r.cpl7 = r.spent14 = r.spent7 = r.daily_budget = null;
          r.campaign_status = null; r.campaign_paused = false; r.campaigns = [];
        }
      }
      if (ns) {
        // No Google Sheet number anywhere on this tab: what Facebook cannot give stays empty.
        r.no_sheet = true;
        if (!(f?.w30 && f.w30.leads != null)) r.cpl30 = null;
        if (!(f?.w14 && f.w14.leads != null)) r.cpl14 = null;
        if (!(f?.w7 && f.w7.leads != null)) r.cpl7 = null;
        if (!f?.w14) r.spent14 = null;
        if (!f?.w7) r.spent7 = null;
        if (!f?.all) r.spent_all = null;
        if (!f?.camp) { r.daily_budget = null; r.campaign_paused = false; r.campaigns = []; }
        if (info?.source !== "facebook") r.campaign_status = null;
      }
      return r;
    }));
    if (!verRes.error && verRes.data) {
      setVersions(new Map((verRes.data as { sheet_row: number; version: string | null }[]).map((v) => [v.sheet_row, v.version ?? ""])));
      const live = new Map(((liveOffers.data ?? []) as { owner_key: string; offer: string | null }[])
        .filter((o) => o.offer?.trim()).map((o) => [o.owner_key.trim().toLowerCase(), o.offer as string]));
      setOffers(new Map((verRes.data as { sheet_row: number; offer: string | null; owner: string | null; biz: string | null }[]).map((v) => [v.sheet_row,
        live.get(String(v.owner ?? "").trim().toLowerCase()) ?? live.get(String(v.biz ?? "").trim().toLowerCase()) ?? v.offer ?? ""])));
    }
    if (!obRes.error && obRes.data) {
      const m = new Map<string, { status: string; business: string; slug?: string }>();
      for (const o of obRes.data as { owner_name: string; business_name: string; onebox_status: string; slug?: string }[]) {
        m.set(o.owner_name.toLowerCase().trim(), { status: o.onebox_status, business: o.business_name, slug: o.slug });
      }
      setOneboxMap(m);
    }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  // Admin only: what each client is worth to us per month (owner, 11/27/2026).
  const [worth, setWorth] = useState<Worth | null>(null);
  const [worthErr, setWorthErr] = useState(false);
  useEffect(() => {
    if (!showWorth) return;
    fetch("/api/ltv/worth").then((r) => (r.ok ? r.json() : Promise.reject())).then(setWorth).catch(() => setWorthErr(true));
    // Real monthly fees (Square + dashboard charges), last 6 months.
    fetch("/api/ltv/worth-recent").then((r) => (r.ok ? r.json() : Promise.reject())).then(setFees).catch(() => setFeesErr(true));
  }, [showWorth]);
  /* Owner 12/05/2026: checkbox in each 💰 cell to leave a client out of the
     averages. Saves, then reloads the box so its numbers follow. */
  const toggleWorthClient = useCallback(async (key: string, off: boolean) => {
    setWorth((w) => (w ? { ...w, overrides: { ...w.overrides, [key]: { ...w.overrides?.[key], off } } } : w));
    const r = await fetch("/api/ltv/worth-overrides", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, off }) });
    if (!r.ok) { alert("Couldn't save. Try again."); }
    fetch("/api/ltv/worth").then((x) => (x.ok ? x.json() : Promise.reject())).then(setWorth).catch(() => {});
  }, []);
  const [fees, setFees] = useState<RecentFees | null>(null);
  const [feesErr, setFeesErr] = useState(false);
  const worthMatch = useMemo(() => (worth ? matchWorth(worth.perClient) : null), [worth]);
  const headers = useMemo(() => {
    const g = (k: CpdGroup) => (cpdShow.has(k) ? CPD_GROUPS.find((x) => x.key === k)!.headers : []);
    const at = (h: string) => HEADERS.indexOf(h) + 1;
    return [...HEADERS.slice(0, 3), ...(showOffer ? [OFFER_H] : []), ...(showWorth ? [WORTH_H] : []), ...g("prices"),
      ...HEADERS.slice(3, at("Ad Data")), ...g("sched"), ...g("kill"),
      ...HEADERS.slice(at("Ad Data"), at("CPL 7")), ...g("deposits"), ...HEADERS.slice(at("CPL 7"))];
  }, [showOffer, showWorth, cpdShow]);
  /* Owner 12/05/2026: sort by 💰 Worth / mo to see who is worth the most.
     Admin only, like the column (only the owner sees the money). Click the
     column title: highest first → lowest first → normal order. */
  const [worthSort, setWorthSort] = useState<"none" | "desc" | "asc">("none");
  const cycleWorthSort = () => { setCpdSort("normal"); setWorthSort((s) => (s === "none" ? "desc" : s === "desc" ? "asc" : "none")); };
  const worthFor = useCallback((r: PerfRow): number | null => {
    if (!worth || !fees) return null;
    const c = worthMatch?.(r.business_name, r.owner_name, r.ad_account_name);
    const f = fees.byKey[sortedKey(r.owner_name)] ?? c?.nameKeys.map((k) => fees.byKey[k]).find(Boolean);
    const ov = overrideFor(worth.overrides, [sortedKey(r.owner_name), ...(c?.nameKeys ?? [])]);
    return worthValue(c, f, ov?.o, isPausedClient(r));
  }, [worth, fees, worthMatch]);

  /* The offer on her one-box booking page; no page → the offer from her
     studio's settings / sign-up sheet, marked as not from a page. */
  // Business name → page, when the owner name doesn't line up ("Eye Select Beauty LLC" = "Eye Select Beauty").
  const boxByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const [slug, b] of Object.entries(boxOffers ?? {})) for (const n of b.names ?? []) { const k = bizNorm(n); if (k && !m.has(k)) m.set(k, slug); }
    return m;
  }, [boxOffers]);
  const offerFor = useCallback((r: PerfRow): { text: string; onPage: boolean } => {
    const slug = oneboxMap?.get(String(r.owner_name ?? "").toLowerCase().trim())?.slug
      ?? boxByName.get(bizNorm(r.business_name)) ?? boxByName.get(bizNorm(r.ad_account_name));
    const b = slug ? boxOffers?.[slug] : undefined;
    if (b?.offer) return { text: b.offer, onPage: true };
    return { text: offerOnly(offers.get(r.sheet_row) ?? "").trim(), onPage: false };
  }, [oneboxMap, boxOffers, offers, boxByName]);
  const assignees = useMemo(
    () => ["All", ...Array.from(new Set(rows.map((r) => r.assigned).filter(Boolean) as string[])).sort()],
    [rows]
  );
  const UNSETTLED_EMPTY = "Unsettled / No status";
  const PAUSED_CAMPAIGNS = "Paused campaigns";
  const statuses = ["All", "Active", PAUSED_CAMPAIGNS, UNSETTLED_EMPTY];

  const filtered = useMemo(() => {
    const list = rows.filter((r) => {
      if (assignee !== "All" && r.assigned !== assignee) return false;
      if (canWorth && offerFilter !== "All" && offerKind(offerFor(r).text) !== offerFilter) return false;
      if (canWorth && programFilter !== "All" && programOf(versions.get(r.sheet_row)) !== programFilter) return false;
      if (canWorth && payFilter !== "All" && pps) {
        const isPps = pps.owners.has(String(r.owner_name ?? "").trim().toLowerCase())
          || pps.businesses.has(String(r.business_name ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""));
        if ((payFilter === "PPS") !== isPps) return false;
      }
      const ss = shortStatus(r.campaign_status);
      if (statusFilter === UNSETTLED_EMPTY) {
        if (!(ss === "UNSETTLED" || ss === "—")) return false;
        // Unsettled/no-status should surface active clients only, not paused ones.
        if (String(r.client_status ?? "").toLowerCase() === "paused") return false;
      } else if (statusFilter === "Active") {
        if (ss !== "ACTIVE") return false;
      } else if (statusFilter === PAUSED_CAMPAIGNS) {
        if (!r.campaign_paused) return false;
      }
      if (search) {
        const q = search.toLowerCase();
        if (!`${r.owner_name ?? ""} ${r.ad_account_name ?? ""} ${r.business_name ?? ""}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
    // Active clients first, Paused at the bottom; master order within each group.
    const rank = (s: string | null) => (String(s ?? "").toLowerCase() === "paused" ? 1 : 0);
    const normal = (a: PerfRow, b: PerfRow) => rank(a.client_status) - rank(b.client_status) || (a.sheet_row ?? 0) - (b.sheet_row ?? 0);
    if (showWorth && worthSort !== "none" && worth && fees) {
      const v = new Map(list.map((r) => [r, worthFor(r)]));
      const dir = worthSort === "desc" ? -1 : 1;
      // Clients with no number (left out, no payments) always go last.
      return list.sort((a, b) => {
        const x = v.get(a) ?? null, y = v.get(b) ?? null;
        if (x == null || y == null) return x == null && y == null ? normal(a, b) : x == null ? 1 : -1;
        return (x - y) * dir || normal(a, b);
      });
    }
    if (canWorth && cpdSort !== "normal" && cpd) {
      const slugOf = (r: PerfRow) => oneboxMap?.get(String(r.owner_name ?? "").toLowerCase().trim())?.slug;
      const v = new Map(list.map((r) => [r, cpdSortValue(cpdSort, cpd, r.sheet_row, r.owner_name, slugOf(r), r.spent14)]));
      // Paused at the bottom; clients with no number last in their group.
      return list.sort((a, b) => {
        const pr = rank(a.client_status) - rank(b.client_status);
        if (pr) return pr;
        const x = v.get(a) ?? null, y = v.get(b) ?? null;
        if (x == null || y == null) return x == null && y == null ? normal(a, b) : x == null ? 1 : -1;
        return x - y || normal(a, b);
      });
    }
    return list.sort(normal);
  }, [rows, search, assignee, statusFilter, offerFilter, offerFor, programFilter, payFilter, pps, canWorth, versions, showWorth, worthSort, worth, fees, worthFor, cpdSort, cpd, oneboxMap]);

  /* Top boxes: for each number column, how many active clients get it from
     Facebook's nightly read and which ones still show the sheet number. Active
     = not paused, with spend in the column (a client with no ads has nothing
     to refresh). */
  const sources = useMemo(() => {
    const cols = [
      { key: "cpl_7days", fb: (f?: RowCpl) => !!f?.w7 && f.w7.leads != null, has: (r: PerfRow) => (num(r.spent7) ?? 0) > 0 },
      { key: "cpl_14days", fb: (f?: RowCpl) => !!f?.w14 && f.w14.leads != null, has: (r: PerfRow) => (num(r.spent14) ?? 0) > 0 },
      { key: "cpl_30days", fb: (f?: RowCpl) => !!f?.w30 && f.w30.leads != null, has: (r: PerfRow) => (num(r.cpl30) ?? 0) > 0 },
      { key: "campaign_spent", fb: (f?: RowCpl) => !!f?.all, has: (r: PerfRow) => (num(r.spent_all) ?? 0) > 0 },
    ];
    const out: Record<string, { fb: number; sheet: string[] }> = {};
    for (const c of cols) {
      const o = { fb: 0, sheet: [] as string[] };
      for (const r of rows) {
        if (isPausedClient(r) || !c.has(r)) continue;
        if (c.fb(r.fb_cpl)) o.fb++; else o.sheet.push(r.business_name || r.owner_name || r.ad_account_name || "?");
      }
      out[c.key] = o;
    }
    return out;
  }, [rows]);

  return (
    <div className="p-3 md:p-4 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="min-w-0 w-full sm:w-auto">
          {/* Phone (owner 12/18/2026, Task 142): the green chips + Switch history + Low deposits sit in ONE
              line with short words, side scroll if needed; the title gets its own line. */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 sm:flex-wrap">
            <h1 className="text-lg font-semibold text-[#1f3559]">Performance</h1>
            <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap overflow-x-auto sm:overflow-visible sm:flex-wrap -mx-3 px-3 sm:mx-0 sm:px-0 pb-0.5 sm:pb-0 max-w-[100vw]">
              <DataFreshness onRefreshed={() => { void load(); }} fbRead={fbRead} sources={sources} noSheet={noSheet} />
              {canWorth && <SwitchHistory />}
              {canWorth && <Link href="/low-deposits" className="shrink-0 whitespace-nowrap px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-lg border border-[#f0c98f] bg-[#fff4e5] text-[11px] sm:text-xs font-semibold text-[#8a4b00] hover:bg-[#ffe9cc]">📉<span className="sm:hidden"> Low</span><span className="hidden sm:inline"> Low deposits</span></Link>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
            <input type="text" placeholder="Search owner or ad account…" value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 pr-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE] w-60" />
          </div>
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}
            className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
            {assignees.map((a) => <option key={a} value={a}>{a === "All" ? "All assigned" : a}</option>)}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
            {statuses.map((s) => <option key={s} value={s}>{s === "All" ? "All statuses" : s}</option>)}
          </select>
          {canWorth && <select value={offerFilter} onChange={(e) => setOfferFilter(e.target.value)}
            title="Only you see this filter. The offer on each studio's booking page. Money off = $ off, voucher or a special price (also when a free gift comes with it). Free value = free consultation, aftercare kit or other."
            className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
            <option value="All">All offers</option>
            <option value="discount">Money off</option>
            <option value="value">Free value</option>
            <option value="none">No offer set</option>
          </select>}
          {canWorth && (
            <select value={programFilter} onChange={(e) => setProgramFilter(e.target.value)} title="Only you see this filter"
              className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
              {PROGRAMS.map((p) => <option key={p} value={p}>{PROGRAM_LABEL[p] ?? p}</option>)}
            </select>
          )}
          {canWorth && (
            <select value={payFilter} onChange={(e) => setPayFilter(e.target.value)} disabled={!pps}
              title="Only you see this filter. Pay per appointment = marked PPS on the payment sheet this month (same list as PPS Billing)."
              className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE] disabled:opacity-50">
              <option value="All">Standard + Pay per appt</option>
              <option value="Standard">Standard only</option>
              <option value="PPS">Pay per appointment only</option>
            </select>
          )}
          <span className="text-xs text-[#697a91]">{filtered.length} shown</span>
          {canWorth && (
            <button onClick={toggleWorth} title={hideWorth ? "Show what each client is worth to you" : "Hide the client worth box and column"}
              className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-xs font-medium text-[#34568a] hover:border-[#15B7AE]">
              💎 {hideWorth ? "Show worth" : "Hide worth"}
            </button>
          )}
          {canWorth && (
            <button onClick={toggleOfferCol} title={showOfferCol ? "Hide the Offer column" : "Show each studio's offer"}
              className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-xs font-medium text-[#34568a] hover:border-[#15B7AE]">
              🏷️ {showOfferCol ? "Hide offer" : "Show offer"}
            </button>
          )}
          {canWorth && (
            <select value={cpdSort} onChange={(e) => { setCpdSort(e.target.value as CpdSort); setWorthSort("none"); }}
              title="Funnel Health = combined score of Leads/Dep 30, Leads/Dep 14, Conv% 30 and deposits per 100 leads over 14 days (same color bands as the cells)"
              className={cn("px-3 py-2 border rounded-lg text-sm focus:outline-none focus:border-[#15B7AE]",
                cpdSort === "normal" ? "bg-white border-[#e4ebf2] text-[#34568a]" : "bg-[#e6f7f5] border-[#a7e3df] text-[#0e8f88] font-semibold")}>
              {CPD_SORTS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          )}
          {canWorth && <CpdColumnsMenu on={cpdOn} setOn={setCpdOn} />}
        </div>
      </div>

      {showWorth && !worthErr && <ClientWorthBox w={worth} />}
      {canWorth && <AdCheckBar checks={adChecks} adData={adData} onDone={(bySlug, checks) => { setAdData(bySlug); setAdChecks(checks); void load(); }} />}

      {error ? (
        <div className="px-4 py-3 rounded-lg border border-[#f5c2cf] bg-[#fde8ee] text-[#e11d48] text-sm">
          <strong>Error:</strong> {error}
        </div>
      ) : loading ? (
        <div className="text-sm text-[#697a91] py-12 text-center">Loading performance data…</div>
      ) : (
        <>
        {/* One table on every screen — the columns line up, and the client
            column stays pinned while the numbers scroll sideways on a phone. */}
        <div className="rounded-[14px] border border-[#e4ebf2] bg-white overflow-auto max-h-[calc(100vh-260px)] md:max-h-[calc(100vh-180px)]" style={{ boxShadow: "var(--shadow-sm)" }}>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr>
                {headers.map((h, idx) => {
                  const divider = h === "Status" || h === "L 3" || h === "CPL 7" || cpdDivider(h);
                  return (
                    <th
                      key={h}
                      className={cn(
                        "sticky top-0 px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider whitespace-nowrap text-white",
                        idx === 0 || idx === 1 ? "z-30" : "z-20",
                        divider && "border-r-2 border-[#9fb0c4]"
                      )}
                      style={{
                        background: "#2d4c79",
                        ...(idx === 0 && { left: 0, width: 180, minWidth: 180, maxWidth: 180 }),
                        ...(idx === 1 && { left: 180, width: 160, minWidth: 160, maxWidth: 160, boxShadow: "2px 0 0 0 #cbd5e1, 6px 0 8px -6px rgba(0,0,0,0.30)" }),
                      }}
                    >
                      {h === WORTH_H ? (
                        <button onClick={cycleWorthSort} className="inline-flex items-center gap-1 uppercase hover:underline"
                          title={worthSort === "desc" ? "Highest first. Click for lowest first." : worthSort === "asc" ? "Lowest first. Click for the normal order." : "Click to sort: highest worth first"}>
                          {h} <span className="text-[11px] leading-none">{worthSort === "desc" ? "▼" : worthSort === "asc" ? "▲" : "⇅"}</span>
                        </button>
                      ) : h === "Status" ? (
                        <span className="inline-flex items-center gap-1 cursor-help" title={STATUS_HEAD_TIP}>
                          {h} <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-white/70 text-[9px] leading-none normal-case">?</span>
                        </span>
                      ) : h}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r, i) => {
                const cpl30 = num(r.cpl30), cpl14 = num(r.cpl14), cpl7 = num(r.cpl7);
                const sp14 = spendTone(r.spent14, r.daily_budget, 14);
                const sp7 = spendTone(r.spent7, r.daily_budget, 7);
                const paused = String(r.client_status ?? "").toLowerCase() === "paused";
                const rowBgClass = paused ? "bg-[#e2e5ea] text-[#7c8794]" : i % 2 ? "bg-[#fafcfe]" : "bg-white";
                const rowId = String(r.sheet_row ?? i);
                const isOpen = openRow === rowId;
                return (
                  <Fragment key={rowId}>
                  <tr className={cn("group border-b border-[#eef3f8]", rowBgClass, "hover:bg-[#a7e3df]")}>
                    <td className={cn("sticky left-0 z-10 px-3 py-1 text-[#1f3559] font-medium whitespace-nowrap overflow-hidden text-ellipsis group-hover:bg-[#a7e3df] cursor-pointer select-none", rowBgClass)}
                      style={{ left: 0, width: 180, minWidth: 180, maxWidth: 180 }} title="Click to view / add activity"
                      onClick={() => setOpenRow(isOpen ? null : rowId)}>
                      <ChevronRight size={13} className={cn("inline-block -ml-0.5 mr-0.5 text-[#94a3b8] transition-transform align-[-2px]", isOpen && "rotate-90")} />
                      {cpd && (cpdShow.has("flags") || cpdSort === "fh-best" || cpdSort === "fh-worst") && (
                        <CpdNameMarks d={cpd} sheetRow={r.sheet_row} ownerName={r.owner_name} slug={oneboxMap?.get((r.owner_name ?? "").toLowerCase().trim())?.slug}
                          flags={cpdShow.has("flags")} healthDot={cpdSort === "fh-best" || cpdSort === "fh-worst"} />
                      )}
                      {r.owner_name || "—"}
                      {paused && <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-[#fff7ec] text-[#d97706] border border-[#fcd9a8]">Paused</span>}
                    </td>
                    <td className={cn("sticky z-10 px-3 py-1 text-[#34568a] whitespace-nowrap overflow-hidden text-ellipsis group-hover:bg-[#a7e3df]", rowBgClass)}
                      style={{ left: 180, width: 160, minWidth: 160, maxWidth: 160, boxShadow: "2px 0 0 0 #cbd5e1, 6px 0 8px -6px rgba(0,0,0,0.20)" }} title={r.ad_account_name && r.ad_account_name !== r.business_name ? `Ad account: ${r.ad_account_name}` : (r.business_name ?? "")}>{r.business_name || r.ad_account_name || "—"}</td>
                    <td className="px-2 sm:px-3 py-1 text-center"><VersionChip version={versions.get(r.sheet_row)} /></td>
                    {showOffer && <td className="px-2 sm:px-3 py-1">{(() => {
                      const o = offerFor(r);
                      const k = offerKind(o.text);
                      const shown = noEmoji(o.text);
                      if (!shown) return <span className="text-[#c3cdd9]" title="No offer set">—</span>;
                      return (
                        <span className="block max-w-[130px] truncate"
                          title={`${shown}\n${k === "discount" ? "Money off" : "Free value"}${o.onPage ? " · from her booking page" : " · no booking page — from her studio settings / sign-up sheet"}`}>
                          {shown}
                        </span>
                      );
                    })()}</td>}
                    {showWorth && <td className="px-2 sm:px-3 py-1 whitespace-nowrap">{(() => {
                      const c = worthMatch?.(r.business_name, r.owner_name, r.ad_account_name);
                      const f = fees ? (fees.byKey[sortedKey(r.owner_name)] ?? c?.nameKeys.map((k) => fees.byKey[k]).find(Boolean)) : undefined;
                      const ov = overrideFor(worth?.overrides, [sortedKey(r.owner_name), ...(c?.nameKeys ?? [])]);
                      return <WorthCell c={c} fees={f} ov={ov?.o} clientPaused={isPausedClient(r)} loading={(!worth && !worthErr) || (!fees && !feesErr)} failed={feesErr}
                        onToggle={worth ? () => toggleWorthClient(ov?.key ?? c?.nameKeys[0] ?? sortedKey(r.owner_name), !ov?.o.off) : undefined} />;
                    })()}</td>}
                    {cpdShow.has("prices") && <CpdCells group="prices" d={cpd} sheetRow={r.sheet_row} ownerName={r.owner_name} version={versions.get(r.sheet_row)} paused={paused} onTextKill={(name, k) => setTextKillOpen({ name, k })} />}
                    <td className="px-2 sm:px-3 py-1 text-[#1e2a3a] whitespace-nowrap" title={campTitle(r, "budget")}>{money0(r.daily_budget)}{!r.fb_cpl?.camp && !r.no_sheet && (num(r.daily_budget) ?? 0) > 0 && <sup className={SMALL_MARK}>sheet</sup>}</td>
                    <td className="px-3 py-1"><UserCell name={r.assigned} /></td>
                    <td className="px-3 py-1"><UserCell name={r.media_buyer} /></td>
                    <td className="px-3 py-1 text-center">
                      {(() => {
                        const ob = oneboxMap?.get((r.owner_name ?? "").toLowerCase().trim());
                        if (!ob) return <span className="text-[#c3cdd9]">—</span>;
                        const live = ob.status === "live";
                        return (
                          <span className="inline-flex items-center gap-1">
                            <span className={cn("font-bold text-[13px] cursor-default", live ? "text-[#0e9c9c]" : "text-[#8595a8]")}
                              title={live ? `One-box funnel LIVE (${ob.business}) — traffic runs on the one-box` : `One-box funnel exists but is paused (${ob.business})`}>
                              {live ? "✓" : "⏸"}
                            </span>
                            {/* Same 👁 as Cost/Deposit (owner 10/30/2026) — read-only preview, no lead. */}
                            {ob.slug && (
                              <a href={`https://book.pmu-care.com/f/${ob.slug}?preview=booking`} target="_blank" rel="noopener"
                                onClick={(e) => e.stopPropagation()}
                                title={`See ${ob.business}'s booking page (preview — no lead is created)`}
                                className="inline-flex items-center justify-center rounded-full border border-[#cbd5e1] bg-white px-1.5 py-px text-[12px] leading-none hover:bg-[#e2f6f4] hover:border-[#0e9c9c]">
                                👁
                              </a>
                            )}
                          </span>
                        );
                      })()}
                    </td>
                    {/* Owner 12/07/2026: PMU Services sits before FB Data. */}
                    <td className="px-2 sm:px-3 py-1 align-top"><PmuServicesCell value={r.pmu_services} /></td>
                    <td className="px-2 sm:px-3 py-1 text-center whitespace-nowrap">
                      {(() => { const slug = oneboxMap?.get((r.owner_name ?? "").toLowerCase().trim())?.slug; return <FbTrackCell status={slug ? fbTrack[slug] : undefined} name={slug ? fbName[slug] : undefined} />; })()}
                    </td>
                    <td className="px-2 sm:px-3 py-1 text-center whitespace-nowrap">
                      {(() => { const slug = oneboxMap?.get((r.owner_name ?? "").toLowerCase().trim())?.slug; return <AdDataCell info={slug ? adData[slug] : undefined} slug={slug} onChecked={(sl, inf) => setAdData((m) => ({ ...m, [sl]: inf }))} />; })()}
                    </td>
                    {cpdShow.has("sched") && <CpdCells group="sched" d={cpd} sheetRow={r.sheet_row} ownerName={r.owner_name} version={versions.get(r.sheet_row)} paused={paused} onTextKill={(name, k) => setTextKillOpen({ name, k })} />}
                    {cpdShow.has("kill") && <CpdCells group="kill" d={cpd} sheetRow={r.sheet_row} ownerName={r.owner_name} version={versions.get(r.sheet_row)} paused={paused} onTextKill={(name, k) => setTextKillOpen({ name, k })} />}
                    <td className="px-2 py-1 whitespace-nowrap border-r-2 border-[#cbd5e1]">
                      <div className="flex flex-col items-start gap-0.5">
                      {/* Owner 12/15/2026: the Facebook link sits on the SAME line, right of the status chip, so rows keep their height. */}
                      <div className="flex items-center gap-1">
                      {(() => {
                        const noFb = r.not_connected || (r.no_sheet && r.status_info?.source !== "facebook");
                        const chip = statusChip(r.campaign_status, r.campaign_paused);
                        const offTip = r.campaign_paused ? `\n${campTitle(r, "paused")}` : "";
                        return (
                          <span title={r.not_connected ? NOT_CONNECTED_TIP : noFb ? `No fresh Facebook status for this ad account. ${NO_SHEET_TIP}` : `${statusTitle(r.status_info, r.no_sheet)}${offTip}`}
                            className={cn("inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase border cursor-default", noFb ? statusTone(null) : chip.tone)}>
                            {noFb ? "No FB data" : chip.word}
                          </span>
                        );
                      })()}
                      {r.status_info?.source === "facebook" && /^\d{5,25}$/.test(r.status_info.accountId ?? "") && (
                        shortStatus(r.campaign_status) === "UNSETTLED" ? (
                          <a href={fbBillingUrl(r.status_info.accountId!)} target="_blank" rel="noopener noreferrer"
                            title={`Opens the payment page of ad account "${r.status_info.fbName ?? r.status_info.accountId}" on Facebook in a new tab. Only a link: the dashboard pays or changes nothing.`}
                            aria-label="Open Facebook payment page"
                            className="inline-block px-1 py-0.5 rounded border text-[10px] leading-none font-semibold border-[#f5c2cf] text-[#be123c] hover:bg-[#fde8ee]">
                            💳↗
                          </a>
                        ) : (
                          <a href={fbAdsManagerUrl(r.status_info.accountId!)} target="_blank" rel="noopener noreferrer"
                            title={`Opens ad account "${r.status_info.fbName ?? r.status_info.accountId}" on Facebook in a new tab.`}
                            aria-label="Open ad account on Facebook"
                            className="inline-block px-1 py-0.5 rounded border text-[10px] leading-none font-semibold border-[#cbd5e1] text-[#0e8f88] hover:bg-[#e2f6f4] hover:border-[#0e9c9c]">
                            ↗
                          </a>
                        )
                      )}
                      </div>
                      {canNudge && shortStatus(r.campaign_status) === "UNSETTLED" && (
                        <AdSpendNudge sheetRow={r.sheet_row} lastAskedAt={nudged[(r.owner_name ?? "").trim().toLowerCase()]}
                          onSent={(at) => setNudged((m) => ({ ...m, [(r.owner_name ?? "").trim().toLowerCase()]: at }))} />
                      )}
                      </div>
                    </td>
                    <td className="px-2 sm:px-3 py-1 text-center font-bold" title={leadTitle(r, 30)} style={{ background: leadCellTone(r.l30, 86, 65, paused).bg, color: leadCellTone(r.l30, 86, 65, paused).fg }}>{r.l30}{leadsLow(r, 30) != null && <sup className={SMALL_MARK}>FB</sup>}</td>
                    <td className="px-2 sm:px-3 py-1 text-center font-bold" title={leadTitle(r, 14)} style={{ background: leadCellTone(r.l14, 43, 33, paused).bg, color: leadCellTone(r.l14, 43, 33, paused).fg }}>{r.l14}{leadsLow(r, 14) != null && <sup className={SMALL_MARK}>FB</sup>}</td>
                    <td className="px-2 sm:px-3 py-1 text-center font-bold" title={leadTitle(r, 7)} style={{ background: leadCellTone(r.l7, 22, 17, paused).bg, color: leadCellTone(r.l7, 22, 17, paused).fg }}>{r.l7}{leadsLow(r, 7) != null && <sup className={SMALL_MARK}>FB</sup>}</td>
                    <td className="px-2 sm:px-3 py-1 text-center font-bold border-r-2 border-[#cbd5e1]" title={leadTitle(r, 3)} style={{ background: leadCellTone(r.l3, 11, 8, paused).bg, color: leadCellTone(r.l3, 11, 8, paused).fg }}>{r.l3}</td>
                    <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap" title={numTitle(r, 30, "cpl")} style={{ background: cplVivid(cpl30).bg, color: cplVivid(cpl30).fg }}>{cpl30 == null ? (r.not_connected || (r.no_sheet && !r.fb_cpl?.w30) ? "—" : "$0.00") : formatCurrency(cpl30)}<SheetMark r={r} w={30} kind="cpl" /></td>
                    <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap" title={numTitle(r, 14, "cpl")} style={{ background: cplVivid(cpl14).bg, color: cplVivid(cpl14).fg }}>{cpl14 == null ? (r.not_connected || (r.no_sheet && !r.fb_cpl?.w14) ? "—" : "$0.00") : formatCurrency(cpl14)}<SheetMark r={r} w={14} kind="cpl" /></td>
                    <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap border-r-2 border-[#cbd5e1]" title={numTitle(r, 7, "cpl")} style={{ background: cplVivid(cpl7).bg, color: cplVivid(cpl7).fg }}>{cpl7 == null ? (r.not_connected || (r.no_sheet && !r.fb_cpl?.w7) ? "—" : "$0.00") : formatCurrency(cpl7)}<SheetMark r={r} w={7} kind="cpl" /></td>
                    {cpdShow.has("deposits") && <CpdCells group="deposits" d={cpd} spend={depSpend(r)} sheetRow={r.sheet_row} ownerName={r.owner_name} version={versions.get(r.sheet_row)} paused={paused} onTextKill={(name, k) => setTextKillOpen({ name, k })} />}
                    <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap"
                      style={sp14 ? { background: sp14.bg, color: sp14.fg } : undefined}
                      title={`${sp14 === SPEND_BLUE ? "Spend too low vs daily budget × 14. " : sp14 === SPEND_PURPLE ? "Spend too high vs daily budget × 14. " : ""}${numTitle(r, 14, "spent")}`}>
                      {num(r.spent14) == null ? <span className="text-[#a6b3c4]">—</span> : formatCurrency(num(r.spent14))}<SheetMark r={r} w={14} kind="spent" />
                    </td>
                    <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap"
                      style={sp7 ? { background: sp7.bg, color: sp7.fg } : undefined}
                      title={`${sp7 === SPEND_BLUE ? "Spend too low vs daily budget × 7. " : sp7 === SPEND_PURPLE ? "Spend too high vs daily budget × 7. " : ""}${numTitle(r, 7, "spent")}`}>
                      {num(r.spent7) == null ? <span className="text-[#a6b3c4]">—</span> : formatCurrency(num(r.spent7))}<SheetMark r={r} w={7} kind="spent" />
                    </td>
                    <td className="px-2 sm:px-3 py-1 text-[#1e2a3a] whitespace-nowrap" title={allTitle(r)}>{num(r.spent_all) ? formatCurrency(num(r.spent_all)) : "—"}{!r.fb_cpl?.all && !r.no_sheet && <sup className={SMALL_MARK}>sheet</sup>}</td>
                    <td className="px-2 sm:px-3 py-1 align-top" title={campTitle(r, "list")}><CampaignsCell campaigns={r.campaigns} acctKey={r.acct_key} onChanged={load} sw={switchState} client={r.business_name || r.owner_name || ""} sheetRow={r.sheet_row} pauses={pauses} onPauseChanged={loadPauses} />{!r.fb_cpl?.camp && !r.no_sheet && !!r.campaigns?.length && <sup className={SMALL_MARK}>sheet</sup>}</td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-[#f3f7fb]">
                      <td colSpan={headers.length} className="p-0 border-b border-[#e4ebf2]">
                        <div className="sticky left-0 p-3" style={{ width: "min(1240px, 100vw - 2rem)" }}>
                          {/* Log on the left, this client's tasks on the right (stacks on small screens). */}
                          <div className="grid gap-3 lg:grid-cols-3">
                            {cpdShow.has("leads") && (
                              <div className="lg:col-span-3 rounded-xl border border-[#e4ebf2] bg-white p-4 shadow-sm">
                                <h3 className="text-sm font-semibold text-[#1f3559] mb-2">V3 Leads &amp; Conversations</h3>
                                <LeadBreakdown ownerKey={(r.owner_name ?? "").toLowerCase().trim()} />
                              </div>
                            )}
                            <div className="lg:col-span-3">
                              <AdsPanel slug={oneboxMap?.get((r.owner_name ?? "").toLowerCase().trim())?.slug} biz={r.business_name} acct={r.ad_account_name || r.business_name} sheetRow={r.sheet_row} pauses={pauses} onPauseChanged={loadPauses} />
                            </div>
                            <div className="lg:col-span-2">
                              <ActivityLog clientKey={(r.owner_name ?? "").toLowerCase().trim()} clientLabel={r.owner_name ?? undefined} />
                            </div>
                            <ClientTasks clientLabel={r.owner_name ?? ""} />
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={headers.length} className="px-4 py-12 text-center text-[#8595a8]">No live clients match.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        </>
      )}
      {cpdErr && <div className="px-4 py-2 rounded-lg border border-[#f5c2cf] bg-[#fde8ee] text-[#e11d48] text-xs">Couldn&apos;t load the extra columns: {cpdErr}</div>}
      {textKillOpen && <TextKillDialog name={textKillOpen.name} k={textKillOpen.k} onClose={() => setTextKillOpen(null)} />}
    </div>
  );
}

// Mobile card for one performance row — carries EVERY data point the desktop
// table shows (all lead/CPL/spend windows always visible; status, services,
// sessions & strategy in the card too), so nothing is missing on a phone.