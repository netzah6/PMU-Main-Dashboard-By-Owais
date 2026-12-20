"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/* 📉 Low deposit studios (owner 12/15/2026, task #76). Read-only list: it
   shows which V3 studios' leads pay much less than the rest, with the cause
   we found, the fix, who does it and its status. Short rows; the detail opens
   on a tap. Rules and counting: src/lib/low-deposits.ts. */

type Status = "open" | "waiting" | "done";
type Note = { short: string; cause: string; fix: string; who: string; status: Status; fixedAt?: string | null; before?: number | null; seeded?: boolean; updated_by?: string; updated_at?: string };
type Count = { leads: number; paid: number; per100: number | null };
type Row = { slug: string; name: string; now: Count; after: (Count & { since: string }) | null; note: Note | null; zero14?: Count | null };
type List = { rule: { minLeads: number; minAgeDays: number; maxAgeDays: number; joinBelow: number; leaveAt: number; afterMinLeads: number; zeroMinLeads?: number }; fleet: Count; studios: number; low: Row[]; fixed: Row[]; drop?: Drop[]; dropRule?: { lagDays: number; nowDays: number; beforeDays: number; minBefore: number; maxShare: number; minLeads: number; liveDays: number }; dropWindow?: { before: string; from: string; to: string }; countedAt: string; window: { from: string; to: string } };

type Drop = { slug: string; name: string; before: Count; now: Count };

/* 📉 Big drop row (Task 143): was good, fell sharply. Tap = that studio's page history on Funnels › Timeline. */
function DropRow({ row }: { row: Drop }) {
  return (
    <Link href={`/funnels/timeline?q=${encodeURIComponent(row.name)}`} className="flex items-center gap-2 px-3 py-2 min-h-[52px] border-b border-[#eef1f5] last:border-0 hover:bg-[#fbfcfd]">
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-[#1e2a3a] truncate">{row.name}</div>
        <div className="text-[11px] text-[#556274]">{row.before.paid} of {row.before.leads} → {row.now.paid} of {row.now.leads} · page history ›</div>
      </div>
      <div className="shrink-0 text-right whitespace-nowrap">
        <span className="text-sm font-semibold text-[#1d6b40]">{num(row.before.per100)}</span>
        <span className="text-[#697a91]"> → </span>
        <span className="text-base font-bold text-[#b42318]">{num(row.now.per100)}</span>
      </div>
    </Link>
  );
}

type CheckColor = "red" | "orange" | "green" | "grey";
type Check = { key: string; label: string; color: CheckColor; value: string; how: string; group?: "lead" | "page" };
/* null = still checking, "failed" = the checks could not load, undefined = none for this studio */
type ChecksBySlug = Map<string, Check[]> | null | "failed";
type RowChecks = Check[] | null | "failed" | undefined;
const DOT: Record<CheckColor, string> = { red: "bg-[#ef4444]", orange: "bg-[#f59e0b]", green: "bg-[#22c55e]", grey: "bg-[#cbd5e1]" };
const NOT_COUNTED_N = 8;
const PAGE_NOT_COUNTED_N = 6;
const PAGE_NOT_COUNTED = "Leads live too far away · lead wants a service she doesn't offer · open times that don't fit her leads · her own Google listing · price vs our studios near her · page speed";
const GROUPS = [
  { g: "lead" as const, short: "leads", title: "Why is she low? Her leads (checked by the computer)", n: NOT_COUNTED_N, nc: () => NOT_COUNTED },
  { g: "page" as const, short: "page", title: "Her booking page (checked by the computer)", n: PAGE_NOT_COUNTED_N, nc: () => PAGE_NOT_COUNTED },
];
const inGroup = (c: Check, g: "lead" | "page") => (c.group ?? "lead") === g;
const NOT_COUNTED = "Artist calls leads (count being fixed) · AI talks to her leads · leads on the right route · photo texts arrive · name in first text · booked with no deposit · AI price = page price · her own site or phone in her texts";

function Dots({ checks }: { checks: RowChecks }) {
  if (checks === null) return <span className="inline-flex items-center gap-1 text-[11px] text-[#697a91]"><Loader2 size={11} className="animate-spin" /> Checking…</span>;
  if (checks === "failed") return <span className="text-[11px] text-[#697a91]">Checks did not load</span>;
  if (!checks) return null;
  return (
    <span className="flex flex-col gap-0.5">
      {GROUPS.map(({ g, short, n }) => {
        const cs = checks.filter((c) => inGroup(c, g));
        if (!cs.length) return null;
        return (
          <span key={g} className="inline-flex items-center gap-[3px]" aria-label={`${short}: ` + cs.map((c) => `${c.label}: ${c.value}`).join(", ")}>
            <span className="w-[34px] text-[10.5px] text-[#8595a8]">{short}</span>
            {cs.map((c) => <i key={c.key} className={cn("inline-block w-[9px] h-[9px] rounded-full", DOT[c.color])} />)}
            <span className="ml-1 text-[10.5px] text-[#8595a8]">+{n} not counted yet</span>
          </span>
        );
      })}
    </span>
  );
}

function CheckList({ checks }: { checks: RowChecks }) {
  if (checks === null) return <div className="flex items-center gap-2 text-xs text-[#556274]"><Loader2 size={13} className="animate-spin" /> Checking…</div>;
  if (checks === "failed") return <div className="text-xs text-[#556274]">Checks could not load. Tap ↻ to try again.</div>;
  if (!checks) return null;
  return (
    <div className="space-y-2">
      {GROUPS.map(({ g, title, nc }) => {
        const cs = checks.filter((c) => inGroup(c, g));
        if (!cs.length) return null;
        return (
          <div key={g}>
            <div className="text-[11px] font-bold uppercase text-[#556274]">{title}</div>
            {cs.map((c) => (
              <div key={c.key} className="flex gap-2 py-1 border-t border-dashed border-[#eef1f5] first:border-t-0">
                <i className={cn("mt-[5px] shrink-0 inline-block w-[9px] h-[9px] rounded-full", DOT[c.color])} />
                <div className="min-w-0"><div className="text-sm text-[#1e2a3a]"><b className="font-semibold">{c.label}</b> — {c.value}</div><div className="text-[11.5px] text-[#556274]">{c.how}</div></div>
              </div>
            ))}
            <div className="mt-1 rounded-lg bg-[#f3f5f8] px-2 py-1.5 text-[11.5px] text-[#556274]"><b>Not counted yet</b> (green above does not mean she is fine): {nc()}.</div>
          </div>
        );
      })}
    </div>
  );
}

const STATUS: Record<Status, { label: string; cls: string }> = {
  waiting: { label: "Your yes", cls: "bg-[#fff4e5] text-[#8a4b00]" },
  open: { label: "We work on it", cls: "bg-[#e8f1fd] text-[#1d4ed8]" },
  done: { label: "Done", cls: "bg-[#e8f5ee] text-[#1d6b40]" },
};
const usDay = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-"); return `${m}/${d}/${y}`; };
const num = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(1));

function Editor({ row, onSaved }: { row: Row; onSaved: () => void }) {
  const n = row.note;
  const [f, setF] = useState({ short: n?.short ?? "", cause: n?.cause ?? "", fix: n?.fix ?? "", who: n?.who ?? "", status: (n?.status ?? "open") as Status, fixedAt: n?.fixedAt ?? new Date().toISOString().slice(0, 10) });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/low-deposits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: row.slug, ...f }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't save");
      toast.success(`${row.name}: saved`);
      onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't save"); } finally { setBusy(false); }
  };
  const box = "w-full border border-[#e4ebf2] rounded-lg px-2 py-1.5 text-sm text-[#1c2b3a] bg-white";
  return (
    <div className="space-y-2 pt-1">
      <label className="block text-[11px] font-semibold text-[#556274]">One line<input className={box} value={f.short} onChange={set("short")} /></label>
      <label className="block text-[11px] font-semibold text-[#556274]">What we found<textarea rows={3} className={box} value={f.cause} onChange={set("cause")} /></label>
      <label className="block text-[11px] font-semibold text-[#556274]">The fix<textarea rows={2} className={box} value={f.fix} onChange={set("fix")} /></label>
      <div className="flex gap-2 flex-wrap">
        <label className="flex-1 min-w-[140px] text-[11px] font-semibold text-[#556274]">Who<input className={box} value={f.who} onChange={set("who")} /></label>
        <label className="flex-1 min-w-[140px] text-[11px] font-semibold text-[#556274]">Status
          <select className={box} value={f.status} onChange={set("status")}>
            <option value="waiting">Waiting for your yes</option>
            <option value="open">We work on it</option>
            <option value="done">Done (fixed)</option>
          </select>
        </label>
        {f.status === "done" && <label className="flex-1 min-w-[140px] text-[11px] font-semibold text-[#556274]">Fixed on<input type="date" className={box} value={f.fixedAt} onChange={set("fixedAt")} /></label>}
      </div>
      <button onClick={save} disabled={busy} className="w-full min-h-[44px] rounded-xl bg-[#0b6b66] text-white text-sm font-semibold disabled:opacity-60 inline-flex items-center justify-center gap-2">
        {busy ? <><Loader2 size={15} className="animate-spin" /> Saving…</> : "Save"}
      </button>
    </div>
  );
}

function StudioRow({ row, minAfter, onSaved, checks }: { row: Row; minAfter: number; onSaved: () => void; checks?: RowChecks }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const n = row.note;
  const st = n ? STATUS[n.status] : null;
  const done = n?.status === "done";
  const afterReady = row.after && row.after.leads >= minAfter;
  return (
    <div className="border-t border-[#eef1f5] first:border-t-0">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full min-h-[52px] flex items-center gap-3 px-3 py-2 text-left hover:bg-[#fafcfd]">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-[#1e2a3a] truncate">{row.name}</div>
          <div className="text-xs text-[#556274] truncate">{n?.short || "Not checked yet"}</div>
          <div className="mt-0.5"><Dots checks={checks} /></div>
        </div>
        <div className="text-right shrink-0">
          {done
            ? <div className="text-sm font-bold whitespace-nowrap"><span className="text-[#b42318]">{num(n?.before)}</span> → <span className={afterReady ? "text-[#1d6b40]" : "text-[#556274]"}>{afterReady ? num(row.after!.per100) : "…"}</span></div>
            : <div className="text-[15px] font-bold text-[#b42318]">{num(row.now.per100)}</div>}
          {!done && row.zero14 && <div className="text-[11px] font-semibold text-[#b42318] whitespace-nowrap">0 of {row.zero14.leads} in 14 days</div>}
          {st && <div className={cn("inline-block mt-0.5 rounded px-1.5 text-[11px] font-semibold", st.cls)}>{st.label}</div>}
        </div>
        <ChevronDown size={14} className={cn("shrink-0 text-[#697a91] transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="px-3 pb-3 bg-[#fbfcfd] space-y-2">
          <div className="flex gap-2">
            <div className="flex-1 rounded-lg bg-[#fdecea] px-2.5 py-1.5">
              <div className="text-[11px] text-[#7a2a20]">{done ? `Before (${usDay(n!.fixedAt ?? "")})` : "Now"}</div>
              <div className="text-base font-bold text-[#b42318]">{num(done ? n?.before : row.now.per100)}</div>
              {!done && <div className="text-[11px] text-[#7a2a20]">{row.now.paid} paid of {row.now.leads} leads</div>}
            </div>
            <div className="flex-1 rounded-lg bg-[#eef1f5] px-2.5 py-1.5">
              <div className="text-[11px] text-[#556274]">After</div>
              {done && afterReady
                ? <><div className="text-base font-bold text-[#1d6b40]">{num(row.after!.per100)}</div><div className="text-[11px] text-[#556274]">{row.after!.paid} paid of {row.after!.leads} leads since the fix</div></>
                : <div className="text-xs font-semibold text-[#3d4a5c] leading-5">{done ? `Too early: ${row.after?.leads ?? 0} leads since the fix (needs ${minAfter})` : "Shows when the fix is done"}</div>}
            </div>
          </div>
          <CheckList checks={checks} />
          {!edit && (
            <>
              <div><div className="text-[11px] font-bold uppercase text-[#556274]">What we found</div><div className="text-sm text-[#1e2a3a]">{n?.cause || "Not checked yet."}</div></div>
              <div><div className="text-[11px] font-bold uppercase text-[#556274]">The fix</div><div className="text-sm text-[#1e2a3a]">{n?.fix || "—"}</div></div>
              <div className="text-xs text-[#556274]">Who: <b className="text-[#1e2a3a]">{n?.who || "—"}</b>{n?.seeded ? " · from the 12/15 check, not saved yet" : n?.updated_at ? ` · saved ${usDay(n.updated_at)}` : ""}</div>
              <button onClick={() => setEdit(true)} className="min-h-[44px] px-4 rounded-xl border border-[#cbd5e1] text-sm font-semibold text-[#1e2a3a] bg-white">Edit</button>
            </>
          )}
          {edit && <Editor row={row} onSaved={() => { setEdit(false); onSaved(); }} />}
        </div>
      )}
    </div>
  );
}

export default function LowDepositsPage() {
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/low-deposits", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't load");
      setList(j as List); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't load"); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  /* "Why is she low" checks load after the list (they read each calendar live).
     They run again only on ↻ or when the list of studios changes — saving a
     note does not re-read every calendar (Max review 12/16). */
  const [checks, setChecks] = useState<ChecksBySlug>(null);
  const [checksRun, setChecksRun] = useState(0);
  const slugKey = list?.low.map((r) => r.slug).join(",") ?? "";
  useEffect(() => {
    if (!slugKey) return;
    let gone = false;
    setChecks(null);
    fetch(`/api/low-deposits?checks=${encodeURIComponent(slugKey)}`, { cache: "no-store" })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j as { checks: Array<{ slug: string; checks: Check[] }> }; })
      .then((j) => { if (!gone) setChecks(new Map(j.checks.map((c) => [c.slug, c.checks]))); })
      .catch(() => { if (!gone) setChecks("failed"); });
    return () => { gone = true; };
  }, [slugKey, checksRun]);
  const checksFor = (slug: string): RowChecks => (checks === null || checks === "failed" ? checks : checks.get(slug));

  const waiting = list?.low.filter((r) => r.note?.status === "waiting").length ?? 0;
  return (
    <div className="p-3 md:p-4 max-w-[720px] space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <Link href="/performance" className="text-xs text-[#0b6b66]">← Performance</Link>
          <h1 className="text-lg font-semibold text-[#1f3559]">📉 Low deposit studios</h1>
          <p className="text-xs text-[#3d4a5c]">Paid deposits per 100 leads. Goal: 10.{list ? ` All V3 studios: ${num(list.fleet.per100)}.` : ""}</p>
        </div>
        <button onClick={() => { void load(); setChecksRun((n) => n + 1); }} disabled={loading} aria-label="Count again" className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[#e4ebf2] bg-white text-[#34568a] disabled:opacity-60">
          {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
        </button>
      </div>

      {error && <div className="rounded-xl border border-[#f3c2bd] bg-[#fdecea] px-3 py-2 text-sm text-[#7a2a20]">{error}</div>}
      {!list && loading && <div className="flex items-center gap-2 text-sm text-[#556274] py-6"><Loader2 size={16} className="animate-spin" /> Counting leads and deposits…</div>}

      {list && (
        <>
          <div className="flex gap-2">
            <div className="flex-1 rounded-xl bg-[#fff4e5] px-3 py-2"><div className="text-xl font-bold text-[#8a4b00]">{list.low.length}</div><div className="text-[11px] text-[#6b4a1f]">on the list</div></div>
            <div className="flex-1 rounded-xl bg-[#fff4e5] px-3 py-2"><div className="text-xl font-bold text-[#8a4b00]">{waiting}</div><div className="text-[11px] text-[#6b4a1f]">wait for your yes</div></div>
            <div className="flex-1 rounded-xl bg-[#e8f5ee] px-3 py-2"><div className="text-xl font-bold text-[#1d6b40]">{list.fixed.length}</div><div className="text-[11px] text-[#2f5c44]">fixed</div></div>
          </div>

          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#556274] pt-1">Low now</div>
          <div className="rounded-xl border border-[#e3e7ee] bg-white overflow-hidden">
            {list.low.length === 0 && <div className="px-3 py-4 text-sm text-[#556274]">No studio is low right now.</div>}
            {list.low.map((r) => <StudioRow key={r.slug} row={r} minAfter={list.rule.afterMinLeads} onSaved={() => void load()} checks={checksFor(r.slug)} />)}
          </div>

          {list.drop && (
            <>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#556274] pt-1">Big drop: was good, fell fast (before → now)</div>
              <div className="rounded-xl border border-[#e3e7ee] bg-white overflow-hidden">
                {list.drop.length === 0 && <div className="px-3 py-4 text-sm text-[#556274]">No studio fell sharply.</div>}
                {list.drop.map((r) => <DropRow key={r.slug} row={r} />)}
              </div>
            </>
          )}

          {list.fixed.length > 0 && (
            <>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#556274] pt-1">Fixed: before → after</div>
              <div className="rounded-xl border border-[#e3e7ee] bg-white overflow-hidden">
                {list.fixed.map((r) => <StudioRow key={r.slug} row={r} minAfter={list.rule.afterMinLeads} onSaved={() => void load()} />)}
              </div>
            </>
          )}

          <p className="text-[11px] leading-4 text-[#556274] flex flex-wrap gap-x-3 gap-y-1">
            <span><i className={cn("inline-block w-2 h-2 rounded-full mr-1", DOT.red)} />reason found</span>
            <span><i className={cn("inline-block w-2 h-2 rounded-full mr-1", DOT.orange)} />close to the line</span>
            <span><i className={cn("inline-block w-2 h-2 rounded-full mr-1", DOT.green)} />checked, fine</span>
            <span><i className={cn("inline-block w-2 h-2 rounded-full mr-1", DOT.grey)} />not enough data</span>
          </p>
          <p className="text-[11px] leading-4 text-[#556274]">
            <b>What red means on the page row</b> (fixed lines, from all V3 studios on 12/16/2026 — red is about the worst 1 in 10, orange the worst 1 in 4): visitors fill the form under 7% (orange under 8%) · leads pick a time under 48% (orange under 55%) · form turns away 20%+ (orange 15%+). Needs 200 visitors / 30 leads in 14 days, else grey.
          </p>
          <p className="text-[11px] leading-4 text-[#556274]">
            Leads {list.rule.minAgeDays}–{list.rule.maxAgeDays} days old ({usDay(list.window.from)}–{usDay(list.window.to)}), one per phone. Paid = the booking page’s paid mark or a deposit with her email or name, the same count as the ads panel on Performance. A studio joins at {list.rule.minLeads}+ leads and under {list.rule.joinBelow} per 100, and leaves at {list.rule.leaveAt}+. Also on it: 0 paid of {list.rule.zeroMinLeads ?? 30}+ leads in the last 14 days (same days as Big drop). Live V3 only; Alluring, Yeni, paused, form-only and free booking are left out. {list.dropRule && list.dropWindow && <> <b>Big drop:</b> now = leads {usDay(list.dropWindow.from)}–{usDay(list.dropWindow.to)} ({list.dropRule.lagDays}+ days old, so they had time to pay), before = the {list.dropRule.beforeDays} days before. Joins when now is half of before or less, before was {list.dropRule.minBefore}+ per 100, {list.dropRule.minLeads}+ leads in each, and her page has had leads {Math.round(list.dropRule.liveDays / 7)}+ weeks. Only her live days count: leads from days her ads were off (paused) are left out of both. A studio on Low now shows only there.</>} Counted {new Date(list.countedAt).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })}.
          </p>
        </>
      )}
    </div>
  );
}
