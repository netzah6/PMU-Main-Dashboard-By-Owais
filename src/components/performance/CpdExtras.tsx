"use client";
/* The old 💰 CPD tab, folded into Performance as extra column groups the
   owner turns on with "➕ More columns" (owner 12/07/2026: "merge the
   Performance tab with the CPD tab … by default Performance like it is
   right now, and all the other features of the cost per deposit a button
   that I can add on top of it"). Everything here is admin-only, like the
   old CPD tab, and loads only once a group (or a CPD sort) is turned on.
   Rows join Performance by Clients Master sheet row. */
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency, cn } from "@/lib/utils";
import { X, Loader2 } from "lucide-react";
import { toast } from "sonner";

export interface CpdRow {
  sheet_row: number;
  client_status: string | null;
  owner_name: string | null;
  version: string | null;
  original_price: string | null;
  discounted_price: string | null;
  deposit_amount: string | null;
  l14: number | null; l30: number | null; l3: number | null; l7: number | null;
  d3: number; d7: number; d14: number; d30: number;
  /* 60-day counts (deposit-overview-60d.sql); missing until that SQL runs. */
  d60?: number | null; l60?: number | null; leads_all?: number | null;
  spent7: number | string | null; spent14: number | string | null; spent30: number | string | null;
  cpd7: number | string | null; cpd14: number | string | null; cpd30: number | string | null;
}

/* ── Column groups ─────────────────────────────────────────────────────── */
export type CpdGroup = "sched" | "kill" | "prices" | "deposits" | "flags" | "leads";
export const CPD_GROUPS: { key: CpdGroup; label: string; tip: string; headers: string[] }[] = [
  { key: "deposits", label: "💰 Deposits & cost per deposit", tip: "Deposit $, deposits 30/14/7/3 days, paid %, cost per deposit, spent 30 days", headers: ["Deposit $", "D 30", "D 14", "D 7", "D 3", "Conv% 30", "Conv% 60", "CPD 30", "CPD 14", "CPD 7", "Spent 30"] },
  { key: "kill", label: "☎️ AI stopped (Kill Call / Kill Text)", tip: "How many qualified leads lost the AI after the artist called or texted them (V3, 14 days)", headers: ["Kill Call", "Kill Text"] },
  { key: "prices", label: "🏷️ Prices", tip: "Original and discounted price", headers: ["Original $", "Discounted $"] },
  { key: "sched", label: "📅 Schedule event", tip: "Facebook Schedule event installed on the deposit page", headers: ["Sched"] },
  { key: "flags", label: "🧭 Client flags", tip: "Dot by the name (needs attention / watch / good) and GHL data flags 🏷️ 📡", headers: [] },
  { key: "leads", label: "📋 Leads & conversations (in the drop-down)", tip: "When you open a client: her V3 leads and conversations", headers: [] },
];
export const CPD_ALL: CpdGroup[] = CPD_GROUPS.map((g) => g.key);
const LAST_IN_GROUP = new Set(["Spent 30", "Kill Text", "Discounted $", "Sched", "D 3", "Conv% 60", "CPD 7"]);
export const cpdDivider = (h: string) => LAST_IN_GROUP.has(h);

export type CpdSort = "normal" | "deposits" | "fh-best" | "fh-worst" | "kill-worst" | "killtext-worst" | "brief-worst";
export const CPD_SORTS: { key: CpdSort; label: string }[] = [
  { key: "normal", label: "Sort: normal order" },
  { key: "deposits", label: "Sort: most deposits (30 days)" },
  { key: "fh-best", label: "Funnel Health: best → worst" },
  { key: "fh-worst", label: "Funnel Health: worst → best" },
  { key: "kill-worst", label: "Kill Call: worst → best" },
  { key: "killtext-worst", label: "Kill Text: worst → best" },
  { key: "brief-worst", label: "🧭 Needs attention first" },
];

/* ── Helpers (same colors and limits as before) ─────────────────────────── */
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[$,]/g, ""));
  return isNaN(n) ? null : n;
};
type Vivid = { bg: string; fg: string };
const V = {
  green: { bg: "#33d15b", fg: "#0a3d18" }, yellow: { bg: "#ffe000", fg: "#5c4600" },
  orange: { bg: "#ff9f1a", fg: "#5c3200" }, red: { bg: "#ff4d40", fg: "#5c0000" }, gray: { bg: "#e3e8ec", fg: "#8a96a3" },
};
const depCellTone = (v: number, g: number, a: number, paused: boolean): Vivid =>
  paused ? (v !== 0 ? V.orange : V.gray) : v >= g ? V.green : v >= a ? V.yellow : V.red;
const cpdVivid = (v: number | null): Vivid =>
  v == null || v <= 0 ? V.gray : v < 75 ? V.green : v < 150 ? V.yellow : v < 250 ? V.orange : V.red;
const convTone = (v: number | null): Vivid =>
  v == null ? V.gray : v >= 10 ? V.green : v >= 5.5 ? V.yellow : v >= 3.3 ? V.orange : V.red;

/* Funnel Health: Leads/Dep 30+14 and Conv% 30+14, green=3 … red=0, averaged. */
export function funnelHealth(r: CpdRow | undefined): number | null {
  if (!r) return null;
  const ratio30 = r.d30 > 0 ? Math.round((r.l30 ?? 0) / r.d30) : null;
  const ratio14 = r.d14 > 0 ? Math.round((r.l14 ?? 0) / r.d14) : null;
  const conv30 = r.l30 && r.l30 > 0 ? (r.d30 / r.l30) * 100 : null;
  const conv14 = r.l14 && r.l14 > 0 ? (r.d14 / r.l14) * 100 : null;
  const ratioPts = (v: number | null, hasLeads: boolean): number | null =>
    v != null ? (v <= 10 ? 3 : v <= 18 ? 2 : v <= 30 ? 1 : 0) : hasLeads ? 0 : null;
  const convPts = (v: number | null): number | null => (v == null ? null : v >= 10 ? 3 : v >= 5.5 ? 2 : v >= 3.3 ? 1 : 0);
  const pts = [ratioPts(ratio30, (r.l30 ?? 0) > 0), ratioPts(ratio14, (r.l14 ?? 0) > 0), convPts(conv30), convPts(conv14)].filter((p): p is number => p != null);
  return pts.length ? pts.reduce((s, p) => s + p, 0) / pts.length : null;
}
export const healthTone = (s: number | null): Vivid =>
  s == null ? V.gray : s >= 2.5 ? V.green : s >= 1.5 ? V.yellow : s >= 0.75 ? V.orange : V.red;

function ExpandText({ value }: { value: string | null }) {
  const [open, setOpen] = useState(false);
  if (!value) return <span className="text-[#a6b3c4]">—</span>;
  if (value.length <= 14) return <span className="whitespace-nowrap">{value}</span>;
  return (
    <span onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} title={open ? "Click to collapse" : value}
      className={cn("cursor-pointer inline-block align-bottom", open ? "whitespace-normal break-words max-w-[220px]" : "max-w-[72px] truncate")}>
      {value}
    </span>
  );
}

/* The sheet writes alias forms and middle initials — index every spelling. */
function ownerKeys(ownerKey: string | null | undefined): string[] {
  const raw = String(ownerKey ?? "").toLowerCase().trim();
  if (!raw) return [];
  const keys = new Set<string>([raw]);
  const paren = raw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (paren) { keys.add(paren[1].trim()); keys.add(paren[2].trim()); }
  for (const base of [...keys]) {
    const words = base.split(/\s+/).filter(Boolean);
    if (words.length >= 3) keys.add(`${words[0]} ${words[words.length - 1]}`);
  }
  return [...keys].filter(Boolean);
}

type SchedFlag = { owner_name: string; schedule_installed_at: string | null; lead_status: string | null; notes: string | null };
/* noAi = AI off; noAiUnknown = the AI-off list failed to load (Max 12/16: grey, never a green 0%);
   notRead = her log was never read (no unpaid lead with a contact); notFull = last number kept, not fully read. */
type Kill = { qualified: number; called: number; dead: number; ignored: number; noAi?: boolean; noAiUnknown?: boolean; notRead?: boolean; notFull?: boolean };
type TextKillEvent = { contactId: string; name: string; at: string; message: string; ignored: boolean; reply?: string };
export type TextKill = { qualified: number; texted: number; dead: number; ignored: number; events: TextKillEvent[]; computed_at?: string };
type Brief = { status: "fix" | "watch" | "good"; headline: string };

export type CpdData = {
  bySheetRow: Map<number, CpdRow>;
  schedFlags: Map<string, SchedFlag> | null;
  killMap: Map<string, Kill> | null;
  textKillMap: Map<string, TextKill> | null;
  briefMap: Map<string, Brief> | null;
  ghlStatus: Map<string, "ok" | "untagged"> | null;
  killFixes: Record<string, { fixed_by: string | null; fixed_at: string }>;
  killSaving: string | null;
  toggleKillFix: (ownerKey: string, name: string) => Promise<void>;
};

/* Loads everything the old CPD tab showed, once `enabled` turns true. */
export function useCpdData(enabled: boolean): { data: CpdData | null; error: string | null } {
  const [bySheetRow, setBySheetRow] = useState<Map<number, CpdRow> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [schedFlags, setSchedFlags] = useState<Map<string, SchedFlag> | null>(null);
  const [killMap, setKillMap] = useState<Map<string, Kill> | null>(null);
  const [textKillMap, setTextKillMap] = useState<Map<string, TextKill> | null>(null);
  const [briefMap, setBriefMap] = useState<Map<string, Brief> | null>(null);
  const [ghlStatus, setGhlStatus] = useState<Map<string, "ok" | "untagged"> | null>(null);
  const [killFixes, setKillFixes] = useState<Record<string, { fixed_by: string | null; fixed_at: string }>>({});
  const [killSaving, setKillSaving] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (!enabled || started) return;
    setStarted(true);
    const supabase = createClient();
    fetch("/api/call-kill/fixed").then((r) => r.json()).then((j) => { if (j.fixes) setKillFixes(j.fixes); }).catch(() => {});
    (async () => {
      const [ovRes, bkRes, sfRes, obRes, kkRes] = await Promise.all([
        supabase.from("deposit_overview").select("*"),
        supabase.from("booking_stats").select("owner_key, leads_total, contacts_total"),
        supabase.from("funnel_tracking_flags").select("owner_name, schedule_installed_at, lead_status, notes"),
        supabase.from("onebox_active_clients").select("owner_name, slug"),
        supabase.from("call_kill_stats").select("slug, owner_key, qualified, called, dead, ignored"),
      ]);
      /* Studios where the AI wrote no text in 14 days (AI off): Kill Call has nothing to measure. */
      /* Read through the server: the saved list sits in an admin-only table. */
      const noAiRes = await fetch("/api/performance/call-kill-no-ai", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { slugs?: string[]; notRead?: string[]; notFull?: string[] } | null;
      const noAiUnknown = !noAiRes || !Array.isArray(noAiRes.slugs);
      const noAi = new Set<string>(noAiRes?.slugs ?? []);
      const notRead = new Set<string>(noAiRes?.notRead ?? []);
      const notFull = new Set<string>(noAiRes?.notFull ?? []);
      /* Kill stats are per funnel and carry GHL's owner name (on recycled
         sub-accounts the PREVIOUS owner) — index them under the Clients
         Master owner of that funnel too. */
      const ownersBySlug = new Map<string, string[]>();
      for (const o of (obRes.data ?? []) as { owner_name: string; slug: string }[]) {
        if (!o.slug || !o.owner_name) continue;
        ownersBySlug.set(o.slug, [...(ownersBySlug.get(o.slug) ?? []), o.owner_name]);
      }
      const keysFor = (slug: string, ownerKey: string) => {
        const owners = ownersBySlug.get(slug);
        return owners?.length ? [...new Set(owners.flatMap(ownerKeys))] : ownerKeys(ownerKey);
      };
      void supabase.from("cpd_briefs").select("slug, status, headline").then(({ data, error: e }) => {
        if (e || !data) return;
        setBriefMap(new Map((data as ({ slug: string } & Brief)[]).map((b) => [b.slug, { status: b.status, headline: b.headline }])));
      });
      void supabase.from("text_kill_stats").select("slug, owner_key, qualified, texted, dead, ignored, events, computed_at").then(({ data, error: e }) => {
        if (e || !data) return;
        const m = new Map<string, TextKill>();
        for (const k of data as (TextKill & { owner_key: string; slug: string })[]) for (const key of keysFor(k.slug, k.owner_key)) m.set(key, k);
        setTextKillMap(m);
      });
      if (ovRes.error) { setError(ovRes.error.message); return; }
      setBySheetRow(new Map(((ovRes.data ?? []) as CpdRow[]).map((r) => [r.sheet_row, r])));
      if (!sfRes.error && sfRes.data) setSchedFlags(new Map((sfRes.data as SchedFlag[]).map((f) => [f.owner_name.toLowerCase().trim(), f])));
      if (!kkRes.error && kkRes.data) {
        const m = new Map<string, Kill>();
        for (const k of kkRes.data as ({ slug: string; owner_key: string } & Kill)[]) {
          const v = { qualified: k.qualified, called: k.called, dead: k.dead, ignored: k.ignored, noAi: noAi.has(k.slug), noAiUnknown, notRead: notRead.has(k.slug), notFull: notFull.has(k.slug) };
          for (const key of keysFor(k.slug, k.owner_key)) m.set(key, v);
        }
        setKillMap(m);
      }
      /* leads_total > 0 → (v3)-tagged leads flowing; contacts but no tagged
         leads → tag workflow broken. On error keep null (never flag everyone). */
      if (!bkRes.error && bkRes.data) {
        setGhlStatus(new Map((bkRes.data as { owner_key: string; leads_total: number }[]).map((b) => [String(b.owner_key), (b.leads_total ?? 0) > 0 ? "ok" : "untagged"])));
      }
    })();
  }, [enabled, started]);

  const toggleKillFix = useCallback(async (ownerKey: string, name: string) => {
    if (killSaving) return;
    const isFixed = !!killFixes[ownerKey];
    if (isFixed && !window.confirm(`Mark ${name} as NOT fixed again?`)) return;
    setKillSaving(ownerKey);
    try {
      const r = await fetch("/api/call-kill/fixed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ownerKey, fixed: !isFixed }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't save");
      setKillFixes((m) => {
        const n = { ...m };
        if (j.fixed) n[ownerKey] = { fixed_by: j.fixed_by ?? null, fixed_at: j.fixed_at };
        else delete n[ownerKey];
        return n;
      });
      toast.success(j.fixed ? `${name}: marked fixed ✓` : `${name}: marked not fixed`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save");
    } finally { setKillSaving(null); }
  }, [killFixes, killSaving]);

  if (!bySheetRow) return { data: null, error };
  return { data: { bySheetRow, schedFlags, killMap, textKillMap, briefMap, ghlStatus, killFixes, killSaving, toggleKillFix }, error };
}

/* ── Sorting ───────────────────────────────────────────────────────────── */
export function cpdSortValue(mode: CpdSort, d: CpdData, sheetRow: number, ownerName: string | null, slug: string | undefined, spent14: unknown): number | null {
  const r = d.bySheetRow.get(sheetRow);
  const key = String(ownerName ?? "").toLowerCase().trim();
  if (mode === "deposits") return r ? -r.d30 : null;
  if (mode === "fh-best") { const h = funnelHealth(r); return h == null ? null : -h; }
  if (mode === "fh-worst") return funnelHealth(r);
  if (mode === "kill-worst" || mode === "killtext-worst") {
    const k = (mode === "kill-worst" ? d.killMap : d.textKillMap)?.get(key);
    return k && k.qualified > 0 ? -(k.dead / k.qualified) : null;
  }
  if (mode === "brief-worst") {
    const b = slug ? d.briefMap?.get(slug) : undefined;
    return b ? { fix: 0, watch: 1, good: 2 }[b.status] * 1e9 - Number(spent14 ?? 0) : null;
  }
  return null;
}

/* ── Marks by the client name ("🧭 Client flags", and the health dot in a health sort) ── */
const GHL_FLAG: Record<"untagged" | "none", { icon: string; title: string }> = {
  untagged: { icon: "🏷️", title: "GHL is connected but the leads are missing the (v3) tag — fix the (v3) tag workflow in this sub-account" },
  none: { icon: "📡", title: "No GHL data ingested for this client yet" },
};
export function CpdNameMarks({ d, sheetRow, ownerName, slug, flags, healthDot }: { d: CpdData; sheetRow: number; ownerName: string | null; slug?: string; flags: boolean; healthDot: boolean }) {
  const key = String(ownerName ?? "").toLowerCase().trim();
  const ghl = d.ghlStatus == null ? "ok" : d.ghlStatus.get(key) ?? "none";
  const b = flags && slug ? d.briefMap?.get(slug) : undefined;
  const h = healthDot ? funnelHealth(d.bySheetRow.get(sheetRow)) : null;
  return (
    <>
      {healthDot && <span className="inline-block w-2.5 h-2.5 rounded-full mr-1.5 align-[-1px] border border-black/10" style={{ background: healthTone(h).bg }}
        title={h == null ? "Funnel Health: no lead data" : `Funnel Health score: ${h.toFixed(1)} / 3`} />}
      {b && <span className="inline-block w-2 h-2 rounded-full mr-1.5 align-[-1px]" style={{ background: b.status === "fix" ? "#ef4444" : b.status === "watch" ? "#f59e0b" : "#22c55e" }} title={`🧭 ${b.headline}`} />}
      {flags && ghl !== "ok" && <span className="mr-1" title={GHL_FLAG[ghl].title}>{GHL_FLAG[ghl].icon}</span>}
    </>
  );
}

/* ── Cells for one group ───────────────────────────────────────────────── */
export function CpdCells({ group, d, spend, sheetRow, ownerName, version, paused, onTextKill }: {
  group: CpdGroup; d: CpdData | null; sheetRow: number;
  /** Facebook's spend per window (Task 40, 12/10/2026): a number wins over the sheet's, null = empty, undefined = the sheet's. */
  spend?: { s30?: number | null; s14?: number | null; s7?: number | null }; ownerName: string | null; version: string | null | undefined; paused: boolean;
  onTextKill: (name: string, k: TextKill) => void;
}) {
  const g = CPD_GROUPS.find((x) => x.key === group)!;
  if (!d) return <>{g.headers.map((h) => <td key={h} className="px-2 sm:px-3 py-1 text-center text-[#c3cdd9]">…</td>)}</>;
  const r = d.bySheetRow.get(sheetRow);
  const key = String(ownerName ?? "").toLowerCase().trim();
  const dash = <span className="text-[#a6b3c4]">—</span>;
  const isV3 = /v3/i.test(version ?? r?.version ?? "");

  if (group === "sched") {
    const f = d.schedFlags?.get(key);
    const cantFire = f?.lead_status === "no-pixel" || f?.lead_status === "v1-funnel";
    return (
      <td className="px-2 sm:px-3 py-1 text-center border-r-2 border-[#cbd5e1]">
        {!f || !f.schedule_installed_at ? <span className="text-[#c3cdd9]">—</span> : (
          <span className={cn("font-bold text-[13px] cursor-default", cantFire ? "text-[#d97706]" : "text-[#15803d]")}
            title={`Schedule event installed ${new Date(f.schedule_installed_at).toLocaleDateString("en-US")}${f.notes ? ` — ${f.notes}` : ""}`}>
            {cantFire ? "⚠" : "✓"}
          </span>
        )}
      </td>
    );
  }

  if (group === "kill") {
    const k = d.killMap?.get(key);
    const tk = d.textKillMap?.get(key);
    const tone = (pct: number) => (pct >= 15 ? { bg: "#fde3e3", fg: "#b91c1c" } : pct >= 7 ? { bg: "#fff3e0", fg: "#c2410c" } : { bg: "#e7f6ec", fg: "#15803d" });
    const notV3 = (what: string) => <span className="text-[#c3cdd9] cursor-default" title={`${what} is tracked for V3 accounts only (AI follow-up)`}>—</span>;
    const noLeads = <span className="text-[#8595a8] text-[10px] cursor-default" title="V3 account, tracked — no qualified leads in the last 14 days">no leads</span>;
    const call = (() => {
      if (!isV3) return notV3("Kill Call");
      if (!k || k.qualified === 0) return noLeads;
      if (k.notRead) return <span className="text-[#8595a8] text-[10px] cursor-default" title="Not enough data: none of her qualified leads in 14 days is still unpaid with a contact (all paid, or no contact), so her messages were not read.">0% · not enough data</span>;
      if (k.noAi) return <span className="text-[#8595a8] text-[10px] cursor-default" title="The AI sent no text to any lead in the last 14 days (AI off / not connected), so a call can't switch it off.">AI off</span>;
      // The AI-off list did not load: a 0% here could be an AI-off studio, so never show it green.
      if (k.noAiUnknown && k.dead === 0) return <span className="text-[#8595a8] text-[10px] cursor-default" title="Could not load the list of studios with the AI off, so 0% can't be trusted here. Reload the page.">? not loaded</span>;
      const pct = Math.round((k.dead / k.qualified) * 100);
      const t = tone(pct);
      const fix = d.killFixes[key];
      const saving = d.killSaving === key;
      const why = `${k.dead} of ${k.qualified} qualified leads (14d) lost the AI after an artist call — the artist called ${k.called} of them${k.ignored ? `, ${k.ignored} replied and got silence` : ""}. Dead = after her call the AI left the lead's text unanswered, or no AI or automatic text went out for 24 h. Counts every call GHL logged (12/15/2026). Cause: the outgoing-call workflow stops the CC- Funnel Survey flow while it's still active.`;
      const fixDate = fix ? new Date(fix.fixed_at) : null;
      const fixAgeDays = fixDate ? (Date.now() - fixDate.getTime()) / 864e5 : 0;
      const still = !!fix && fixAgeDays > 14 && k.dead > 0;
      const fixLabel = fixDate ? fixDate.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit" }) : "";
      return (
        <button type="button" onClick={(e) => { e.stopPropagation(); void d.toggleKillFix(key, ownerName ?? "this client"); }} disabled={saving}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:ring-2 hover:ring-[#15B7AE]/40 disabled:opacity-60" style={{ background: t.bg, color: t.fg }}
          title={fix
            ? `Workflow marked fixed by ${fix.fixed_by ?? "an admin"} on ${fixLabel}. ${still ? "⚠ Leads are STILL losing the AI after calls — the fix didn't hold." : fixAgeDays <= 14 ? "The % still includes kills from before the fix until 14 days have passed." : "No new kills since the fix."} Click to undo the mark.\n\n${why}`
            : `Click once the call workflow is fixed for this client (calling a lead won't stop the AI).\n\n${why}`}>
          {saving && <Loader2 size={11} className="animate-spin" />}
          {k.qualified < 3 ? `${k.dead}/${k.qualified}` : `${pct}%`}
          {k.notFull && <span className="text-[9px] font-bold text-[#8a6d00]" title="Not fully read on the last run (too many messages, a failed read, or time ran out). This is her last full number.">⚠ not fully read</span>}
          {fix && <span className={cn("text-[9px] font-bold uppercase", still ? "text-[#b91c1c]" : "opacity-70")}>{still ? "⚠ still" : `✓ ${fixLabel}`}</span>}
        </button>
      );
    })();
    const text = (() => {
      if (!isV3) return notV3("Kill Text");
      if (!d.textKillMap) return <span className="text-[#c3cdd9]">…</span>;
      if (!tk || tk.qualified === 0) return noLeads;
      const pct = Math.round((tk.dead / tk.qualified) * 100);
      const t = tone(pct);
      return (
        <button type="button" onClick={(e) => { e.stopPropagation(); onTextKill(ownerName ?? "Client", tk); }}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:ring-2 hover:ring-[#15B7AE]/40" style={{ background: t.bg, color: t.fg }}
          title={`${tk.dead} of ${tk.qualified} qualified leads (14d) lost the AI after the artist texted them herself${tk.ignored ? ` — ${tk.ignored} replied and got silence` : ""}. Click to see the messages.`}>
          {tk.qualified < 3 ? `${tk.dead}/${tk.qualified}` : `${pct}%`}
        </button>
      );
    })();
    return (
      <>
        <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap">{call}</td>
        <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap border-r-2 border-[#cbd5e1]">{text}</td>
      </>
    );
  }

  if (group === "prices") {
    return (
      <>
        <td className="px-2 sm:px-3 py-1 whitespace-nowrap text-[#8595a8] line-through">{r?.original_price || "—"}</td>
        <td className="px-2 sm:px-3 py-1 font-semibold text-[#0e8f88] border-r-2 border-[#cbd5e1]"><ExpandText value={r?.discounted_price ?? null} /></td>
      </>
    );
  }

  if (group === "deposits") {
    if (!r) return <>{g.headers.map((h) => <td key={h} className={cn("px-2 sm:px-3 py-1 text-center", cpdDivider(h) && "border-r-2 border-[#cbd5e1]")} title="No deposit numbers for this client">{dash}</td>)}</>;
    /* Spent from Facebook when the page passes it; cost per deposit = spent / deposits, as in deposit_overview. */
    const sp = (fb: number | null | undefined, sheet: unknown) => (fb === undefined ? num(sheet) : fb);
    const s30 = sp(spend?.s30, r.spent30), s14 = sp(spend?.s14, r.spent14), s7 = sp(spend?.s7, r.spent7);
    const per = (fb: number | null | undefined, s: number | null, dd: number, sheet: unknown) =>
      fb === undefined ? num(sheet) : s == null || !(dd > 0) ? null : Math.round((s / dd) * 100) / 100;
    const cpd30 = per(spend?.s30, s30, r.d30, r.cpd30), cpd14 = per(spend?.s14, s14, r.d14, r.cpd14), cpd7 = per(spend?.s7, s7, r.d7, r.cpd7);
    const conv30 = r.l30 && r.l30 > 0 ? (r.d30 / r.l30) * 100 : null;
    /* Conv% 60: same count as Conv% 30, over 60 days (owner 12/15/2026). */
    const has60 = r.d60 != null && r.l60 != null;
    const l60 = Number(r.l60 ?? 0), d60 = Number(r.d60 ?? 0);
    const conv60 = has60 && l60 > 0 ? (d60 / l60) * 100 : null;
    const young = has60 && l60 > 0 && Number(r.leads_all ?? 0) === l60;
    const conv60Title = !has60 ? "60-day numbers not ready yet" : conv60 == null ? "No leads in 60d"
      : `${d60} deposits / ${l60} leads (60d)${young ? " — all her leads so far (under 60 days with us)" : ""}`;
    const dep = (v: number, gd: number, a: number, last?: boolean) => {
      const t = depCellTone(v, gd, a, paused);
      return <td className={cn("px-2 sm:px-3 py-1 text-center font-bold", last && "border-r-2 border-[#cbd5e1]")} style={{ background: t.bg, color: t.fg }}>{v}</td>;
    };
    const cpd = (v: number | null, last?: boolean) => (
      <td className={cn("px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap", last && "border-r-2 border-[#cbd5e1]")} style={{ background: cpdVivid(v).bg, color: cpdVivid(v).fg }}>{v == null ? "—" : formatCurrency(v)}</td>
    );
    return (
      <>
        <td className="px-2 sm:px-3 py-1 whitespace-nowrap font-semibold text-[#1e2a3a]">{r.deposit_amount || dash}</td>
        {dep(r.d30, 8, 3)}{dep(r.d14, 5, 2)}{dep(r.d7, 3, 1)}{dep(r.d3, 2, 1, true)}
        <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap" style={{ background: convTone(conv30).bg, color: convTone(conv30).fg }} title={conv30 == null ? "No leads in 30d" : `${r.d30} deposits / ${r.l30} leads (30d)`}>{conv30 == null ? "—" : conv30.toFixed(1) + "%"}</td>
        <td className="px-2 sm:px-3 py-1 text-center font-semibold whitespace-nowrap border-r-2 border-[#cbd5e1]" style={{ background: convTone(conv60).bg, color: convTone(conv60).fg }} title={conv60Title}>{conv60 == null ? "—" : conv60.toFixed(1) + "%"}</td>
        {cpd(cpd30)}{cpd(cpd14)}{cpd(cpd7, true)}
        <td className="px-2 sm:px-3 py-1 text-[#1e2a3a] whitespace-nowrap border-r-2 border-[#cbd5e1]">{s30 != null ? formatCurrency(s30) : "—"}</td>
      </>
    );
  }
  return null;
}

/* Kill Text list: the leads the AI stopped on after the artist texted them. */
export function TextKillDialog({ name, k, onClose }: { name: string; k: TextKill; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const fmt = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3" onClick={onClose}>
      <div className="w-full max-w-xl max-h-[80vh] overflow-auto rounded-xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <div className="text-sm font-bold text-[#1f3559]">✍️ Kill Text — {name}</div>
            <div className="text-[11px] text-[#697a91]">
              {k.dead} of {k.qualified} qualified leads (last 14 days) lost the AI after the artist texted them herself
              {k.ignored ? <> · <b className="text-[#b91c1c]">{k.ignored} replied and got silence</b></> : null}
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-[#8595a8] hover:text-[#1f3559]" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="mt-3 space-y-2">
          {k.events.length === 0 && <div className="text-[12px] text-[#697a91]">No takeovers in the last 14 days.</div>}
          {k.events.map((e) => (
            <div key={e.contactId + e.at} className="rounded-lg border border-[#e4ebf2] p-2.5">
              <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[#697a91]">
                <b className="text-[#1f3559]">{e.name}</b>
                <span>{fmt(e.at)}</span>
                {e.ignored && <span className="rounded-full bg-[#fde3e3] px-1.5 py-px text-[10px] font-semibold text-[#b91c1c]">lead replied, no answer</span>}
              </div>
              <div className="mt-1 text-[12px] text-[#1e2a3a]"><span className="text-[#8595a8]">Artist wrote:</span> “{e.message}”</div>
              {e.reply && <div className="mt-0.5 text-[12px] text-[#56678a]"><span className="text-[#8595a8]">Lead then said:</span> “{e.reply}”</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* "➕ More columns" menu: one checkbox per group, plus add all / remove all. */
export function CpdColumnsMenu({ on, setOn }: { on: Set<CpdGroup>; setOn: (next: Set<CpdGroup>) => void }) {
  const [open, setOpen] = useState(false);
  const toggle = (k: CpdGroup) => { const n = new Set(on); if (n.has(k)) n.delete(k); else n.add(k); setOn(n); };
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} title="Add the CPD columns and tools on top of Performance"
        className={cn("px-3 py-2 border rounded-lg text-xs font-medium hover:border-[#15B7AE]",
          on.size ? "bg-[#e6f7f5] border-[#a7e3df] text-[#0e8f88]" : "bg-white border-[#e4ebf2] text-[#34568a]")}>
        ➕ More columns{on.size ? ` (${on.size})` : ""}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-50 mt-1 w-80 rounded-lg border border-[#e4ebf2] bg-white p-2 shadow-lg">
            {CPD_GROUPS.map((g) => (
              <label key={g.key} className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-[#f3f7fb]" title={g.tip}>
                <input type="checkbox" className="mt-0.5" checked={on.has(g.key)} onChange={() => toggle(g.key)} />
                <span className="text-xs text-[#1f3559]">{g.label}<span className="block text-[10px] text-[#8595a8]">{g.tip}</span></span>
              </label>
            ))}
            <div className="mt-1 flex gap-2 border-t border-[#eef3f8] px-2 pt-2">
              <button onClick={() => setOn(new Set(CPD_ALL))} className="text-xs font-medium text-[#0e8f88] hover:underline">Add all</button>
              <button onClick={() => setOn(new Set())} className="text-xs font-medium text-[#8595a8] hover:underline">Remove all</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
