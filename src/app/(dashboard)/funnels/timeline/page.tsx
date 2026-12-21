"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useUser } from "@/lib/hooks/useUser";
import { cn } from "@/lib/utils";
import { MIN_LEADS, bookingRate, changeText, goBackWhy, rate, type DayCounts, type TimelineBoard, type TimelineDetail, type TimelineRow, type TimelineVersion } from "@/lib/funnel-timeline-view";
import { ChevronDown, ExternalLink, Loader2, Search } from "lucide-react";
import { StudioTimeline } from "@/components/funnels/StudioTimeline";
import { versionStyle } from "@/lib/version-style";
import { artistTip, failMap, nextStep, type FailReason } from "@/lib/funnel-failed";
import { CheckList, Dots, type Check, type RowChecks } from "@/components/low-deposits/CheckDots";
import type { LowDepList } from "@/lib/low-deposits";

/* ONE page (owner 12/20/2026): search, a "Failed" button, and every funnel. Tap a
   studio = her deposit chart with every change, then her saved pages (go back).
   Failed uses the Low deposits counting (src/lib/funnel-failed.ts), so this page and
   the Low deposits list always name the same studios. */

const BASE = "https://book.pmu-care.com";
const PAGE = 30;
type Filter = "all" | "failed" | "dropped";
/* Owner 12/20/2026: Failed = low now (always low); Dropped = was higher before and fell now. */
const inFilter = (f: FailReason[], filter: Filter) => filter === "all" || f.some((x) => (filter === "failed" ? x.kind === "low" : x.kind !== "low"));

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Los_Angeles" }) : "";
const pct = (r: number | null) => (r == null ? "—" : `${r}%`);
function SavedPages({ row, version, stamp }: { row: TimelineRow; version: TimelineVersion; stamp: number }) {
  const link = (key: string) => `${BASE}/f/${row.slug}?preview=${key}&fzv=${version.id}&fzs=${version.previewSig}`;
  const pages = [{ key: "survey", label: "Survey" }];
  if (row.version !== "(V1)") pages.push({ key: "booking", label: "Calendar" });
  if (row.version !== "(V1)" && !row.freeBooking) pages.push({ key: "deposit", label: "Deposit" });
  return (
    <div className="mt-2 flex gap-3 overflow-x-auto pb-1">
      {pages.map((p) => (
        <div key={p.key} className="shrink-0">
          <a href={link(p.key)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-xs font-semibold text-[#0e9c9c] hover:underline mb-1">
            {p.label} <ExternalLink className="w-3 h-3" />
          </a>
          <div className="relative overflow-hidden rounded-[18px] border-4 border-[#1f2937] bg-white" style={{ width: 218, height: 430 }}>
            <div className="absolute inset-0 flex items-center justify-center text-[#697a91]"><Loader2 className="w-5 h-5 animate-spin" /></div>
            <iframe title={`${row.business} ${p.label} page saved ${fmtDate(version.savedAt)}`} src={`${link(p.key)}&pv=${stamp}`} loading="lazy"
              style={{ position: "relative", width: 390, height: 770, border: 0, transform: "scale(0.5385)", transformOrigin: "0 0" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

const windowLine = (label: string, c: DayCounts, noCalendar: boolean) =>
  `${label}: ${c.l} leads · ${noCalendar ? "" : `booking ${pct(bookingRate(c))} (${c.p}) · `}deposit ${pct(rate(c.d, c.l))} (${c.d})`;

function History({ row, stamp, reload, onLocked, onLoaded }: { row: TimelineRow; stamp: number; reload: number; onLocked: (slug: string, at: string | null) => void; onLoaded: (slug: string, newest: TimelineVersion | undefined) => void }) {
  const [detail, setDetail] = useState<TimelineDetail | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");

  const load = () => fetch(`/api/onebox/timeline?slug=${encodeURIComponent(row.slug)}`)
    .then(async (r) => {
      const j = await r.json();
      if (r.ok) { setDetail(j as TimelineDetail); setError(""); onLoaded(row.slug, (j as TimelineDetail).versions[0]); } else setError(j.error ?? "Couldn't load");
    })
    .catch(() => setError("Couldn't load"));
  useEffect(() => { void load(); }, [row.slug, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const goBack = async (v: TimelineVersion) => {
    setBusy(`goback:${v.id}`);
    setMessage("");
    try {
      const res = await fetch("/api/onebox/timeline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "goback", slug: row.slug, versionId: v.id }) });
      const j = await res.json();
      if (!res.ok) { setMessage(j.error ?? "That didn't work"); return; }
      onLocked(row.slug, j.lockedAt);
      setMessage(`Done. This funnel now shows the page saved ${fmtDate(v.savedAt)}. Visitors see it within about 3 minutes.${j.drift?.length ? ` GHL still has newer values, so the AI may say something different: ${j.drift.join(", ")}.` : ""}${j.warning ? ` ${j.warning}` : ""}`);
      setConfirm(null);
      await load();
    } catch {
      setMessage("That didn't work. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  };

  const unlock = async () => {
    setBusy("unlock");
    setMessage("");
    try {
      const res = await fetch("/api/onebox/freeze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "unfreeze", slug: row.slug }) });
      const j = await res.json();
      if (!res.ok) { setMessage(j.error ?? "That didn't work"); return; }
      onLocked(row.slug, null);
      setMessage("Done. This funnel is back on the live page. Visitors see it within about 3 minutes.");
      await load();
    } catch {
      setMessage("That didn't work. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  };

  const addNote = async () => {
    if (!note.trim()) return;
    setBusy("note");
    setMessage("");
    try {
      const res = await fetch("/api/onebox/timeline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "note", slug: row.slug, note }) });
      const j = await res.json();
      if (!res.ok) { setMessage(j.error ?? "That didn't work"); return; }
      setDetail((d) => d && { ...d, notes: [j.note, ...d.notes] });
      setNote("");
    } catch {
      setMessage("That didn't work. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  };

  if (!detail) {
    return error
      ? <p className="mt-2 text-xs text-[#b91c1c]">{error}</p>
      : <div className="mt-2 flex items-center gap-2 text-xs text-[#697a91]"><Loader2 className="w-3.5 h-3.5 animate-spin" />Loading the history…</div>;
  }
  const noCalendar = row.version === "(V1)";

  type Entry = { kind: "version"; at: string; v: TimelineVersion } | { kind: "note"; at: string; text: string; allFunnels: boolean; id: number };
  const entries: Entry[] = [
    ...detail.versions.map((v): Entry => ({ kind: "version", at: v.savedAt, v })),
    ...detail.notes.map((n): Entry => ({ kind: "note", at: n.at, text: n.note, allFunnels: n.allFunnels, id: n.id })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <div className="mt-3 border-t border-[#e4ebf2] pt-3">
      {row.lockedAt && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[#1d4ed8]">
          <span>🧊 Locked since {fmtDate(row.lockedAt)}. New page changes skip this funnel.</span>
          <button type="button" disabled={!!busy} onClick={() => void unlock()} className="inline-flex items-center gap-1 font-semibold rounded-lg border border-[#bfdbfe] bg-white px-2 py-0.5 hover:bg-[#eef6ff] disabled:opacity-60">
            {busy === "unlock" && <Loader2 className="w-3 h-3 animate-spin" />}Back to the live page
          </button>
        </div>
      )}
      {message && <p className="mb-2 text-xs text-[#b45309]">{message}</p>}
      {error && <p className="mb-2 text-xs text-[#b91c1c]">{error}</p>}
      <div className="mb-3 flex gap-2">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note: AI change, ad change…" maxLength={500}
          className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-[#e4ebf2] rounded-lg text-xs focus:outline-none focus:border-[#15B7AE]" />
        <button type="button" disabled={!!busy || !note.trim()} onClick={() => void addNote()} className="inline-flex items-center gap-1 text-xs font-semibold rounded-lg border border-[#cbd5e1] bg-white text-[#34568a] px-2.5 py-1.5 hover:bg-[#f1f5f9] disabled:opacity-50">
          {busy === "note" && <Loader2 className="w-3 h-3 animate-spin" />}Add
        </button>
      </div>
      {!entries.length && <p className="text-xs text-[#697a91]">Nothing saved yet. It saves on its own every 6 hours, or press Save now at the top.</p>}
      <ol className="flex flex-col gap-2.5">
        {entries.map((e) => e.kind === "note" ? (
          <li key={`n${e.id}`} className="text-xs text-[#34568a]">
            <span className="text-[#697a91] tabular-nums">{fmtDate(e.at)}</span> · 📝 {e.text}{e.allFunnels ? " (all funnels)" : ""}
          </li>
        ) : (
          <li key={`v${e.v.id}`} className={cn("rounded-lg border p-2.5", e.v.isNow ? "border-[#0e9c9c]" : "border-[#e4ebf2]")}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span className="font-semibold text-[#1c2b3a] tabular-nums">{fmtDate(e.v.savedAt)}</span>
              {e.v.isNow && <span className="rounded-full bg-[#e8f7f6] text-[#0b7a7a] px-1.5 text-[10px] font-bold">Now</span>}
              {row.goBack?.versionId === e.v.id && !row.lockedAt && <span className="rounded-full bg-[#e8f7f6] text-[#0b7a7a] px-1.5 text-[10px] font-bold">⭐ I suggest this page</span>}
              <span className="text-[#697a91]">Page version {e.v.engine}</span>
            </div>
            <p className="mt-1 text-xs text-[#34568a]">{e.v.changes.length ? e.v.changes.map(changeText).join("; ") : "First save."}</p>
            {e.v.windows ? (
              <div className="mt-1 text-[11px] text-[#697a91] tabular-nums">
                {e.v.changes.length > 0 && <div>{windowLine("14 days before", e.v.windows.before, noCalendar)}</div>}
                <div>
                  {windowLine(e.v.windows.afterDays >= 14 ? "14 days after" : `After, ${e.v.windows.afterDays} ${e.v.windows.afterDays === 1 ? "day" : "days"} so far`, e.v.windows.after, noCalendar)}
                  {e.v.windows.after.l < MIN_LEADS ? " · too few leads to judge" : ""}
                </div>
              </div>
            ) : (
              <div className="mt-1 text-[11px] text-[#697a91]">Couldn&apos;t count the rates just now. Try again in a minute.</div>
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setPreview(preview === e.v.id ? null : e.v.id)} className="inline-flex items-center gap-1 text-xs rounded-lg border border-[#e4ebf2] px-2 py-1 text-[#34568a] hover:bg-[#f6f9fc]">
                👁 See this page <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", preview === e.v.id && "rotate-180")} />
              </button>
              {e.v.samePageAsNow && !e.v.isNow && <span className="text-xs text-[#697a91]">Same page as now.</span>}
              {!e.v.samePageAsNow && !e.v.engineSaved && <span className="text-xs text-[#697a91]">This page version wasn&apos;t saved, so it can&apos;t come back.</span>}
              {!e.v.samePageAsNow && e.v.engineSaved && !noCalendar && (confirm === e.v.id ? (
                <>
                  <span className="text-xs text-[#b45309]">Change the live page to this one? Deposit, phone, address, calendar and checkout stay as they are now.</span>
                  <button type="button" disabled={!!busy} onClick={() => void goBack(e.v)} className="inline-flex items-center gap-1 text-xs font-semibold rounded-lg bg-[#0e9c9c] text-white px-2 py-1 hover:bg-[#0b8383] disabled:opacity-60">
                    {busy === `goback:${e.v.id}` && <Loader2 className="w-3 h-3 animate-spin" />}Yes, go back
                  </button>
                  <button type="button" disabled={!!busy} onClick={() => setConfirm(null)} className="text-xs text-[#697a91] hover:underline">No</button>
                </>
              ) : (
                <button type="button" disabled={!!busy} onClick={() => setConfirm(e.v.id)} className="text-xs font-semibold rounded-lg border border-[#0e9c9c] text-[#0b7a7a] px-2 py-1 hover:bg-[#e8f7f6] disabled:opacity-60">↩ Go back to this</button>
              ))}
            </div>
            {preview === e.v.id && <SavedPages row={row} version={e.v} stamp={stamp} />}
          </li>
        ))}
      </ol>
    </div>
  );
}

const BADGE: Record<FailReason["kind"], string> = {
  low: "bg-[#fef2f2] text-[#b91c1c] border-[#fecaca]",
  drop: "bg-[#fff7ed] text-[#b45309] border-[#f0c48a]",
  pick: "bg-[#fefce8] text-[#a16207] border-[#fde68a]",
};

export default function TimelinePage() {
  const { role, loading: userLoading } = useUser();
  const [board, setBoard] = useState<TimelineBoard | null>(null);
  const [low, setLow] = useState<LowDepList | null>(null);
  const [lowError, setLowError] = useState(false);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState("");
  const [reload, setReload] = useState(0);
  const [fleetNote, setFleetNote] = useState("");
  const [noting, setNoting] = useState(false);
  const [stamp] = useState(() => Date.now());
  /* The Low deposits tab's check dots, for the failed studios only (they read calendars live). */
  /* Saved pages load only when asked (owner 12/20/2026). */
  const [pastOpen, setPastOpen] = useState<Set<string>>(new Set());
  const [checks, setChecks] = useState<Map<string, Check[]> | null | "failed">(null);

  const load = () => fetch("/api/onebox/timeline")
    .then(async (r) => {
      const j = await r.json();
      if (!r.ok) { setError(j.error ?? "Couldn't load"); return; }
      setError("");
      setBoard(j as TimelineBoard);
    })
    .catch(() => setError("Couldn't load"));
  const loadLow = () => fetch("/api/low-deposits")
    .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(); setLow(j as LowDepList); setLowError(false); })
    .catch(() => setLowError(true));
  useEffect(() => { if (role === "admin") { void load(); void loadLow(); } }, [role]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setShown(PAGE), [q, filter]);
  /* Links from Performance → Low deposits (?q=name) and old ?studio= links fill the search and open her. */
  const [want, setWant] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const name = p.get("q"); const studio = p.get("studio");
    if (name) setQ(name);
    if (studio) setWant(studio);
  }, []);

  const rows = board?.rows;
  const fails = useMemo(() => failMap(rows ?? [], low), [rows, low]);
  const failKey = useMemo(() => [...fails.keys()].sort().join(","), [fails]);
  useEffect(() => {
    if (!failKey || !low) return;
    let gone = false;
    const slugs = failKey.split(",");
    const parts: string[][] = [];
    for (let i = 0; i < slugs.length; i += 40) parts.push(slugs.slice(i, i + 40));
    Promise.all(parts.map((p) => fetch(`/api/low-deposits?checks=${encodeURIComponent(p.join(","))}`, { cache: "no-store" })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return (j.checks ?? []) as Array<{ slug: string; checks: Check[] }>; })))
      .then((all) => { if (!gone) setChecks(new Map(all.flat().map((c) => [c.slug, c.checks]))); })
      .catch(() => { if (!gone) setChecks("failed"); });
    return () => { gone = true; };
  }, [failKey, low]);
  const checksFor = (slug: string): RowChecks => (!fails.has(slug) ? undefined : checks === null || checks === "failed" ? checks : checks.get(slug));
  useEffect(() => {
    if (!rows?.length) return;
    if (want) { const r = rows.find((x) => x.slug === want); if (r) { setQ(r.business); setOpen(r.slug); } setWant(null); return; }
  }, [rows, want]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const per = (r: TimelineRow) => rate(r.last14.d, r.last14.l) ?? -1;
    const rank = (r: TimelineRow) => (fails.get(r.slug) ?? []).reduce((m, f) => Math.min(m, f.kind === "low" ? 0 : f.kind === "drop" ? 1 : 2), 9);
    return (rows ?? [])
      .filter((r) => !s || `${r.business} ${r.owner} ${(r.owners ?? []).join(" ")} ${r.slug}`.toLowerCase().includes(s))
      .filter((r) => inFilter(fails.get(r.slug) ?? [], filter))
      .sort((a, b) => rank(a) - rank(b) || per(a) - per(b) || a.business.localeCompare(b.business));
  }, [rows, q, filter, fails]);
  /* Only one studio matches the search: open her at once. */
  useEffect(() => { if (q.trim() && list.length === 1) setOpen(list[0].slug); }, [q, list]);

  const setLocked = (slug: string, at: string | null) =>
    setBoard((b) => b && { ...b, rows: b.rows.map((r) => (r.slug === slug ? { ...r, lockedAt: at } : r)) });
  const setNewest = (slug: string, newest: TimelineVersion | undefined) => {
    if (!newest) return;
    setBoard((b) => b && { ...b, rows: b.rows.map((r) => (r.slug === slug ? { ...r, lastChange: { at: newest.savedAt, changes: newest.changes } } : r)) });
  };

  const saveNow = async () => {
    setSaving(true);
    setSaveNote("");
    try {
      const res = await fetch("/api/onebox/timeline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save" }) });
      const j = await res.json();
      if (!res.ok) { setSaveNote(j.error ?? "That didn't work"); return; }
      setSaveNote(`Saved. ${j.changed ?? 0} funnels changed, ${j.saved ?? 0} new saves.${j.failed?.length ? ` ${j.failed.length} failed.` : ""}${j.engineCopyError ? ` The page version file wasn't saved: ${j.engineCopyError}` : ""}`);
      await load();
      setReload((n) => n + 1);
    } catch {
      setSaveNote("That didn't work. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const addFleetNote = async () => {
    if (!fleetNote.trim()) return;
    setNoting(true);
    setSaveNote("");
    try {
      const res = await fetch("/api/onebox/timeline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "note", note: fleetNote }) });
      const j = await res.json();
      if (!res.ok) { setSaveNote(j.error ?? "That didn't work"); return; }
      setFleetNote("");
      setSaveNote("Note added to all funnels.");
      setReload((n) => n + 1);
    } catch {
      setSaveNote("That didn't work. Check your connection and try again.");
    } finally {
      setNoting(false);
    }
  };

  if (userLoading) return <div className="flex items-center gap-2 text-sm text-[#697a91] p-8"><Loader2 className="w-4 h-4 animate-spin" />Loading…</div>;
  if (role !== "admin") return <div className="p-8 text-[#697a91]">Admins only.</div>;

  const failedCount = (rows ?? []).filter((r) => inFilter(fails.get(r.slug) ?? [], "failed")).length;
  const droppedCount = (rows ?? []).filter((r) => inFilter(fails.get(r.slug) ?? [], "dropped")).length;

  return (
    <div className="p-3 md:p-6 max-w-[1100px] mx-auto">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Link href="/funnels" className="text-sm text-[#0e9c9c] hover:underline">← Funnels</Link>
        <h1 className="text-base sm:text-lg font-semibold text-[#1c2b3a]">🕒 Funnel timeline</h1>
        <button type="button" disabled={saving} onClick={() => void saveNow()} title="Save every funnel's page now (it also saves by itself every 6 hours)" className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-[#cbd5e1] bg-white text-[#34568a] px-2.5 py-1 hover:bg-[#f1f5f9] disabled:opacity-60">
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{saving ? "Saving…" : "Save now"}
        </button>
      </div>

      <div className="relative mb-2">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a studio…" aria-label="Search a studio"
          className="w-full pl-9 pr-3 py-2.5 bg-white border border-[#d5dde6] rounded-xl text-sm focus:outline-none focus:border-[#0e9c9c]" />
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {([["all", `All${board ? ` (${rows?.length ?? 0})` : ""}`], ["failed", `⚠ Failed${board && low ? ` (${failedCount})` : ""}`], ["dropped", `📉 Dropped${board && low ? ` (${droppedCount})` : ""}`]] as [Filter, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={cn("text-sm font-semibold rounded-full border px-3.5 py-1", filter === k ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#f1f5f9]")}>
            {label}
          </button>
        ))}
        {filter === "failed" && <span className="text-[11px] text-[#697a91]">Always low: under 3 paid per 100 leads, or 0 paid in the last 14 days. Same counting as Low deposits (Live V3, only days her ads were on).</span>}
        {filter === "dropped" && <span className="text-[11px] text-[#697a91]">Was higher before and fell now: deposits fell to half or less, or fewer women pick a time (Live V3 + V2.3).</span>}
      </div>

      {saveNote && <p className="text-xs text-[#b45309] mb-2">{saveNote}</p>}
      {lowError && <p className="text-xs text-[#b91c1c] mb-2">Couldn&apos;t count the low-deposit studios just now, so Failed may miss some. Reload in a minute.</p>}
      {board?.suggestionsFailed && <p className="text-xs text-[#b91c1c] mb-2">Couldn&apos;t check for go-back suggestions just now. Reload in a minute.</p>}
      {error && <div className="text-sm text-[#b91c1c] py-4">{error}</div>}
      {!board && !error && <div className="flex items-center gap-2 text-sm text-[#697a91] py-8"><Loader2 className="w-4 h-4 animate-spin" />Counting every funnel&apos;s leads and deposits…</div>}
      {board && filter !== "all" && !low && !lowError && <div className="flex items-center gap-2 text-xs text-[#697a91] mb-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Counting low-deposit studios…</div>}
      {board && list.length === 0 && <div className="text-sm text-[#697a91] py-4">No studio matches.</div>}

      <div className="flex flex-col gap-2">
        {list.slice(0, shown).map((r) => {
          const f = fails.get(r.slug) ?? [];
          const isOpen = open === r.slug;
          const lowNote = f.find((x): x is Extract<FailReason, { kind: "low" }> => x.kind === "low")?.note;
          return (
            <div key={r.slug} className={cn("rounded-xl border bg-white", f.length ? "border-[#f0c48a]" : "border-[#e4ebf2]")}>
              {/* A div, not a button: her page links sit inside it (owner 12/20/2026) and must not open or close the box. */}
              <div role="button" tabIndex={0} onClick={() => setOpen(isOpen ? null : r.slug)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(isOpen ? null : r.slug); } }} className="flex w-full cursor-pointer items-start gap-2 p-3 text-left">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-[#1c2b3a] truncate">{r.business}</span>
                    {/* Artist full name(s) from the Clients Master (owner 12/20/2026); nothing when no match. */}
                    {!!r.owners?.length && <span className="min-w-0 truncate text-[11px] text-[#697a91]">{r.owners.join(" & ")}</span>}
                    {r.version && (() => { const vs = versionStyle(r.version); return <span className="shrink-0 rounded-full border px-1.5 py-px text-[10px] font-bold" style={{ background: vs.bg, color: vs.text, borderColor: vs.border }}>{r.version.replace(/[()]/g, "")}</span>; })()}
                    {/* Her live pages, team view (?preview=): no visit, no lead, no pixel, no test split. */}
                    <a href={`${BASE}/f/${r.slug}?preview=survey`} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} title="Opens her live page. Not counted as a visit or a lead." className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-semibold rounded-md border border-[#0e9c9c] text-[#0b7a7a] px-1.5 py-px hover:bg-[#e8f7f6]">Survey <ExternalLink className="w-2.5 h-2.5" /></a>
                    {r.version !== "(V1)" && <a href={`${BASE}/f/${r.slug}?preview=booking`} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} title="Opens her live page. Not counted as a visit or a lead." className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-semibold rounded-md border border-[#0e9c9c] text-[#0b7a7a] px-1.5 py-px hover:bg-[#e8f7f6]">Booking <ExternalLink className="w-2.5 h-2.5" /></a>}
                  </div>
                  <div className="text-[11px] text-[#697a91] tabular-nums" title="Leads who paid a deposit, by period">{([["14d", r.last14], ["30d", r.last30], ["60d", r.last60], ["90d", r.last90]] as const).filter(([, c]) => c).map(([k, c]) => <span key={k} title={`${c!.d} of ${c!.l} leads paid`}>{k !== "14d" && " · "}{k} {pct(rate(c!.d, c!.l))}</span>)}{r.clientStatus && r.clientStatus !== "live" ? ` · ${r.clientStatus}` : ""}</div>
                  {(f.length > 0 || r.lockedAt) && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {f.map((x) => <span key={x.kind} className={cn("rounded-full border px-2 py-px text-[11px] font-bold", BADGE[x.kind])}>{x.text}</span>)}
                      {r.lockedAt && <span className="rounded-full border px-2 py-px text-[11px] font-bold bg-[#eef6ff] text-[#1d4ed8] border-[#bfdbfe]">🧊 Old page since {fmtDate(r.lockedAt)}</span>}
                    </div>
                  )}
                  {lowNote && <div className="mt-1 text-[11px] text-[#34568a]">Why: {lowNote}</div>}
                  {f.length > 0 && <div className="mt-1"><Dots checks={checksFor(r.slug)} /></div>}
                  {f.length > 0 && (() => {
                    const cs = Array.isArray(checksFor(r.slug)) ? checksFor(r.slug) as Check[] : null;
                    const tip = artistTip(cs);
                    return <>
                      {tip && <div className="mt-1 text-xs font-semibold text-[#b45309]">📅 For the artist: {tip}</div>}
                      <div className="mt-1 text-xs font-semibold text-[#0b7a7a]">Next: {nextStep(f, cs, { skipOpen: !!tip })}</div>
                    </>;
                  })()}
                </div>
                <ChevronDown className={cn("w-4 h-4 mt-1 shrink-0 text-[#697a91] transition-transform", isOpen && "rotate-180")} />
              </div>
              {isOpen && (
                <div className="border-t border-[#e4ebf2] p-3">
                  <div className="text-sm font-semibold text-[#1c2b3a] mb-1">Her deposits and every change we made</div>
                  <StudioTimeline key={r.slug} slug={r.slug} />
                  {f.length > 0 && <div className="mt-4"><CheckList checks={checksFor(r.slug)} /></div>}
                  {r.goBack && !r.lockedAt && (
                    <p className="mt-3 text-xs font-semibold text-[#0b7a7a]">
                      ⭐ I suggest going back to the page saved {fmtDate(r.goBack.savedAt)}: {goBackWhy(r.goBack)} after we changed this on {fmtDate(r.goBack.changeAt)}: {r.goBack.changes.slice(0, 3).map(changeText).join("; ")}{r.goBack.changes.length > 3 ? `; and ${r.goBack.changes.length - 3} more` : ""}. It could still be chance.
                    </p>
                  )}
                  {pastOpen.has(r.slug)
                    ? <><div className="mt-4 text-sm font-semibold text-[#1c2b3a]">Past pages</div>
                      <History row={r} stamp={stamp} reload={reload} onLocked={setLocked} onLoaded={setNewest} /></>
                    : <button type="button" onClick={() => setPastOpen((s) => new Set(s).add(r.slug))} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold rounded-lg border border-[#cbd5e1] bg-white text-[#34568a] px-3 py-1.5 hover:bg-[#f1f5f9]">🕒 Show past pages</button>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {shown < list.length && (
        <div className="text-center my-6">
          <button type="button" onClick={() => setShown((n) => n + PAGE)} className="text-sm font-semibold rounded-lg border border-[#cbd5e1] bg-white px-4 py-2 hover:bg-[#f1f5f9]">
            Show {Math.min(PAGE, list.length - shown)} more ({list.length - shown} left)
          </button>
        </div>
      )}

      <div className="mt-6 flex gap-2">
        <input value={fleetNote} onChange={(e) => setFleetNote(e.target.value)} placeholder="Note for all funnels: AI change, ad change…" maxLength={500}
          className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-[#e4ebf2] rounded-lg text-xs focus:outline-none focus:border-[#15B7AE]" />
        <button type="button" disabled={noting || !fleetNote.trim()} onClick={() => void addFleetNote()} className="inline-flex items-center gap-1 text-xs font-semibold rounded-lg border border-[#cbd5e1] bg-white text-[#34568a] px-2.5 py-1.5 hover:bg-[#f1f5f9] disabled:opacity-50">
          {noting && <Loader2 className="w-3 h-3 animate-spin" />}Add
        </button>
      </div>
    </div>
  );
}
