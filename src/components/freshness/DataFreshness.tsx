"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { RefreshCw, Loader2 } from "lucide-react";
import { useUser } from "@/lib/hooks/useUser";

// The boxes at the top of the Performance tab: is every number column fresh
// today? (owner 12/09/2026: "the goal of those boxes is to let me know the
// daily refresh was synced properly and that all the data is accurate".)
//
// Since 12/08/2026 most numbers come from Facebook's own nightly read
// (src/lib/ad-cpl.ts); the Google Sheet is only the backup for the clients
// and columns Facebook cannot give yet. So each box follows the source MOST
// active clients get that column from:
//   - Facebook: green when the nightly read ran in the last 26 hours and
//     reached at least 9 in 10 ad accounts;
//   - Sheet: green when the sheet was pulled in the last 26 hours (it used
//     to be "today Pacific", which showed red every day from midnight Pacific
//     until the morning pull), is not paused and its
//     numbers moved in the last 2 days (the old rule).
// The box says the source and the time; clients still on the sheet number
// are counted on the box and named in the hover.
//
// Refresh now pulls the Google Sheet backup. The Facebook read runs by
// itself every night.

/* short = the word on a phone (owner 12/18/2026, Task 142: all chips in ONE line on mobile). */
const TABS: Array<{ key: string; label: string; short: string }> = [
  { key: "cpl_7days", label: "7 Days CPL", short: "7d" },
  { key: "cpl_14days", label: "14 Days CPL", short: "14d" },
  { key: "cpl_30days", label: "30 Days CPL", short: "30d" },
  { key: "campaign_spent", label: "Spent (All)", short: "Spent" },
];

const TZ = "America/Los_Angeles";
const dayOf = (d: Date) => d.toLocaleDateString("en-US", { timeZone: TZ });
const timeOf = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const dateOf = (d: Date) => d.toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" });

type FbRead = { lastAt: string | null; total: number; recent: number };
const ROUND_MS = 26 * 3_600_000; // one daily round plus a little room
type Sources = Record<string, { fb: number; sheet: string[] }>;

/* noSheet (Task 40, 12/10/2026): the Performance tab's "no sheet" switch is
   on, so every box is Facebook only and the sheet button is hidden. */
export function DataFreshness({ onRefreshed, fbRead, sources, noSheet }: { onRefreshed?: () => void; fbRead?: FbRead | null; sources?: Sources; noSheet?: boolean } = {}) {
  const { role } = useUser();
  type Row = { synced_at: string | null; source_status: string | null; source_note: string | null; data_changed_at: string | null };
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await createClient().from("data_freshness").select("key, synced_at, source_status, source_note, data_changed_at");
    const m: Record<string, Row> = {};
    for (const r of (data ?? []) as Array<{ key: string } & Row>) m[r.key] = { synced_at: r.synced_at, source_status: r.source_status, source_note: r.source_note, data_changed_at: r.data_changed_at };
    setRows(m);
  }, []);
  useEffect(() => { load(); }, [load]);

  const refresh = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/cron/sync-cpl");
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (j.skipped || !Array.isArray(j.results)) throw new Error(j.skipped ? String(j.skipped) : "the sync did not run");
      const bad = (j.results ?? []).filter((x: { status?: string }) => x.status !== "ok");
      const paused = (j.results ?? []).filter((x: { sourceStatus?: string }) => x.sourceStatus === "paused").map((x: { sheetName?: string }) => x.sheetName);
      setMsg(bad.length ? `⚠ ${bad.length} tab${bad.length === 1 ? "" : "s"} failed to sync`
        : paused.length ? `⚠ Pulled, but the Facebook report is PAUSED in the Google Sheet for ${paused.join(", ")} — open the sheet and press Refresh there.`
        : "All four tabs re-pulled from the sheet.");
      await load();
      onRefreshed?.();
    } catch (e) { setMsg(`Refresh failed: ${e instanceof Error ? e.message : "unknown"}`); }
    finally { setBusy(false); }
  };

  if (!Object.keys(rows).length) return null;
  const today = dayOf(new Date());
  const fbAt = fbRead?.lastAt ? new Date(fbRead.lastAt) : null;
  const inRound = (d: Date | null) => !!d && Date.now() - d.getTime() <= ROUND_MS;
  const fbOk = !!fbRead && inRound(fbAt) && fbRead.recent >= fbRead.total * 0.9;
  const fbWhy = !fbRead || !fbAt ? "Facebook was never read"
    : !inRound(fbAt) ? "Facebook was not read in the last day"
    : !fbOk ? `Facebook read only ${fbRead.recent} of ${fbRead.total} ad accounts in the last day` : "";
  const status = TABS.map((t) => {
    const r = rows[t.key];
    const at = r?.synced_at ? new Date(r.synced_at) : null;
    const changed = r?.data_changed_at ? new Date(r.data_changed_at) : null;
    const paused = r?.source_status === "paused";
    // Numbers that have not moved for 2+ days are frozen even if the pull is green.
    const frozen = !paused && !!changed && Date.now() - changed.getTime() > 2 * 86400_000;
    const pulledToday = inRound(at);
    const sheetWhy = paused ? `Facebook report PAUSED in the Google Sheet (${(r?.source_note ?? "").slice(0, 80)}) — open the sheet and press Refresh there`
      : frozen ? `numbers unchanged since ${dateOf(changed!)} — check the Google Sheet report`
      : !pulledToday ? "sheet not pulled in the last day" : "";
    const src = sources?.[t.key];
    const onFb = noSheet || (!!src && src.fb > 0 && src.fb >= src.sheet.length);
    const when = onFb ? fbAt : at;
    const why = onFb ? fbWhy : sheetWhy;
    const fresh = onFb ? fbOk : pulledToday && !paused && !frozen;
    const names = noSheet ? [] : src?.sheet ?? [];
    const hover = onFb
      ? `${t.label} — from Facebook for ${src?.fb ?? 0} active client${src?.fb === 1 ? "" : "s"}${noSheet ? " (Google Sheet switched off for this tab)" : ""}${when ? `, read ${dateOf(when)} at ${timeOf(when)} Pacific` : ""}${fbRead ? ` (${fbRead.recent} of ${fbRead.total} ad accounts read in the last day)` : ""}.${why ? ` Problem: ${why}.` : ""}${names.length ? ` Still on the Google Sheet number (${names.length}): ${names.slice(0, 25).join(", ")}${names.length > 25 ? "…" : ""}.` : ""}`
      : `${t.label} — from the Google Sheet${src && src.fb ? ` (Facebook gives it for ${src.fb} client${src.fb === 1 ? "" : "s"} only so far)` : ""}${when ? `, pulled ${dateOf(when)} at ${timeOf(when)} Pacific` : ", never pulled"}.${why ? ` Problem: ${why}.` : ""}`;
    return { ...t, at: when, fresh, why, onFb, sheetN: onFb ? names.length : 0, hover };
  });
  const stale = status.filter((s) => !s.fresh);
  const fbCols = status.filter((s) => s.onFb);
  const fbBox = fbCols.length ? (() => {
    const cpl = fbCols.filter((s) => s.key.startsWith("cpl_")).map((s) => s.short.replace("d", ""));
    const spent = fbCols.some((s) => s.key === "campaign_spent");
    const what = [cpl.length ? `CPL (${cpl.join("/")} days)` : "", spent ? "spent" : ""].filter(Boolean).join(" + ");
    const times = fbCols.map((s) => s.at?.getTime() ?? 0);
    const oldest = Math.min(...times);
    const at = oldest ? new Date(oldest) : null;
    const sheetN = Math.max(0, ...fbCols.map((s) => s.sheetN));
    return { what, at, fresh: fbCols.every((s) => s.fresh),
      hover: fbCols.map((s) => s.hover).join("\n") + (sheetN ? `\n${sheetN} client${sheetN === 1 ? "" : "s"} still on the Google Sheet number.` : "") };
  })() : null;

  return (
    <div className="flex flex-col gap-1.5 shrink-0">
      {/* One line only (user, 2026-09-15): a short warning chip when anything
          is stale, then ONE Facebook box (owner 12/22/2026) plus a box for any column still on the sheet. */}
      <div className="flex items-center gap-1.5 flex-nowrap sm:flex-wrap">
        {stale.length > 0 && (
          <span className="shrink-0 whitespace-nowrap inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-bold border bg-[#fde8ee] text-[#be123c] border-[#f5c2cf]"
            title={stale.map((s) => `${s.label} — ${s.why}${s.at ? ` (last pull ${dateOf(s.at)} ${timeOf(s.at)})` : ""}`).join(" · ")}>
            ⚠ <span className="sm:hidden">Not fresh</span><span className="hidden sm:inline">{stale.some((s) => s.onFb) ? "Facebook numbers not refreshed" : stale.some((s) => s.why.startsWith("Facebook report PAUSED")) ? "Sheet report paused — refresh it in Google Sheets" : stale.some((s) => s.why.startsWith("numbers unchanged")) ? "Sheet numbers not updating" : "Sheet not refreshed"}</span>
          </span>
        )}
        {/* Owner 12/22/2026 (#55): the Facebook columns are read all at once,
            so they are ONE box: what was updated + when. If their times ever
            differ the box shows the OLDEST one, and it is red if any is stale.
            A column still coming from the Google Sheet keeps its own box. */}
        {fbBox && (
          <span title={fbBox.hover}
            className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${
              fbBox.fresh ? "bg-[#e6f7ee] text-[#15803d] border-[#86efac]" : "bg-[#fde8ee] text-[#be123c] border-[#f5c2cf]"}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${fbBox.fresh ? "bg-[#22c55e]" : "bg-[#e11d48]"}`} />
            <span className="sm:hidden">Facebook</span><span className="hidden sm:inline">Facebook: {fbBox.what} · updated</span> {fbBox.at ? (dayOf(fbBox.at) === today ? timeOf(fbBox.at) : `${dateOf(fbBox.at)} ${timeOf(fbBox.at)}`) : "—"}
          </span>
        )}
        {status.filter((s) => !s.onFb).map((s) => (
          <span key={s.key}
            title={s.hover}
            className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${
              s.fresh ? "bg-[#e6f7ee] text-[#15803d] border-[#86efac]" : "bg-[#fde8ee] text-[#be123c] border-[#f5c2cf]"}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${s.fresh ? "bg-[#22c55e]" : "bg-[#e11d48]"}`} />
            <span className="sm:hidden">{s.short}{s.onFb ? "" : " sheet"}</span><span className="hidden sm:inline">{s.label} · {s.onFb ? "Facebook nightly" : "Sheet"}</span> {s.at ? (dayOf(s.at) === today ? timeOf(s.at) : `${dateOf(s.at)} ${timeOf(s.at)}`) : "—"}{s.sheetN > 0 ? <span className="hidden sm:inline">{` · ${s.sheetN} on sheet`}</span> : null}
          </span>
        ))}
        {/* Admins and media buyers — the buyers are the ones waiting on fresh CPL numbers (user, 2026-09-15). */}
        {!noSheet && (role === "admin" || role === "media_buyer") && (
          <button onClick={refresh} disabled={busy} title="Pull the Google Sheet backup right now (about 10 seconds). The Facebook numbers refresh by themselves every night."
            className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border border-[#d7e0ea] bg-white text-[#34568a] hover:bg-[#f6f9fc] disabled:opacity-60">
            {busy ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} <span className="hidden sm:inline">{busy ? "Pulling…" : "Refresh sheet"}</span>
          </button>
        )}
        {msg && <span className="shrink-0 whitespace-nowrap text-[11px] text-[#697a91]">{msg}</span>}
      </div>
    </div>
  );
}
