"use client";
import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import type { Card, QsOutreach as Data } from "@/lib/qs-outreach";

/* Sales tab (owner order #282, 12/27/2026): every outreach automation that
   leads to a Quick Start call — the texts in order, who gets it and when, and
   live GHL numbers. View only. Closed by default; numbers load on open. */

const STATE: Record<Card["state"], [string, string]> = {
  running: ["#16a34a", "running"],
  waiting: ["#d97706", "starts later"],
  finished: ["#9aa8b8", "finished"],
  stopped: ["#9aa8b8", "stopped"],
  off: ["#9aa8b8", "off"],
};
const n = (x: number | null | undefined) => (x === null || x === undefined ? "—" : x.toLocaleString("en-US"));

function Stat({ label, value, note }: { label: string; value: number | null; note?: string }) {
  return (
    <div className="min-w-[78px] rounded-md bg-[#f6f9fc] px-2 py-1" title={note}>
      <div className="text-[15px] font-bold text-[#1f3559]">{n(value)}</div>
      <div className="text-[10px] leading-tight text-[#697a91]">{label}</div>
    </div>
  );
}

function CardView({ c }: { c: Card }) {
  const [col, word] = STATE[c.state];
  return (
    <details className="border-b border-[#eef2f7] last:border-0">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 text-[12px] text-[#1f3559]">
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: col }} />
        <span className="font-medium">{c.name}</span>
        <span className="ml-auto shrink-0 text-[10px] text-[#8a99ab]">
          {word} · {c.messages.length} msgs · in it {n(c.inNow)} · waiting {n(c.waiting)} · replied {n(c.replied)} · booked {n(c.booked)}
        </span>
      </summary>
      <div className="mb-2 ml-3.5 space-y-2 text-[11px] text-[#46607f]">
        <div>{c.stateNote}</div>
        {c.versionOk === false && <div className="rounded border border-[#f2d48a] bg-[#fff8e6] px-2 py-1 text-[#8a6100]">⚠ This automation was edited in GHL after these texts were copied (12/27). The texts below may be out of date.</div>}
        {c.ghlStatus.some((s) => s !== "published") && <div className="text-[#a3616b]">GHL status: {c.ghlStatus.join(", ")}</div>}

        <div className="flex flex-wrap gap-1.5">
          <Stat label="in it now" value={c.inNow} note={c.inNowNote} />
          <Stat label="waiting to go in" value={c.waiting} note={c.waitingNote} />
          <Stat label="started" value={c.started} />
          <Stat label="finished" value={c.finished} />
          <Stat label="replied" value={c.replied} note="wrote back after our first text (read in her chat)" />
          <Stat label="booked a QS call" value={c.booked} note="has the 'quick start booked' label" />
        </div>
        {(c.inNowNote || c.waitingNote || c.notFound > 0) && (
          <div className="text-[10px] text-[#8a99ab]">
            {c.inNowNote && <>In it now = {c.inNowNote}. </>}
            {c.waitingNote && <>Waiting: {c.waitingNote}. </>}
            {c.notFound > 0 && <>{c.notFound} chat{c.notFound === 1 ? "" : "s"} where our first text was not found (not counted as replied).</>}
          </div>
        )}

        <div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#8a99ab]">Who gets it</div>
          {c.groups.map((g, i) => (
            <div key={i} className="flex gap-2">
              <span className="flex-1">{g.who}{g.note && <span className="text-[#8a99ab]"> · {g.note}</span>}</span>
              <span className="shrink-0 text-[#34568a]">{g.when}</span>
              {g.count !== undefined && <span className="w-10 shrink-0 text-right font-semibold text-[#1f3559]">{n(g.count)}</span>}
            </div>
          ))}
        </div>

        <div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#8a99ab]">The messages, in order</div>
          <ol className="space-y-1">
            {c.messages.map((m, i) => (
              <li key={i} className="rounded-md border border-[#eef2f7] px-2 py-1">
                <div className="text-[10px] font-semibold text-[#34568a]">{i + 1}. {m.day} · {m.ch === "email" ? "✉ email" : "💬 text"}{m.subject ? ` · "${m.subject}"` : ""}</div>
                <div className="text-[#1f3559]">{m.text}</div>
              </li>
            ))}
          </ol>
          {c.branchNote && <div className="mt-1 text-[10px] text-[#8a99ab]">{c.branchNote}</div>}
        </div>
      </div>
    </details>
  );
}

export function QsOutreach({ initial = null }: { initial?: Data | null } = {}) {
  const [d, setD] = useState<Data | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = async () => {
    setBusy(true); setErr(null);
    try { const r = await fetch("/api/sales/qs-outreach"); const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); setD(j); }
    catch (e) { setErr(e instanceof Error ? e.message : "failed"); } finally { setBusy(false); }
  };
  return (
    <details className="group rounded-lg border border-[#e4ebf2] bg-white px-3 py-1.5" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !d && !busy) load(); }}>
      <summary className="cursor-pointer list-none text-[12px] font-semibold text-[#34568a]">
        <span className="inline-block transition-transform group-open:rotate-90">▸</span> 📨 Quick Start outreach · {d ? `${d.cards.length} automations` : "texts + live numbers"}
        {d && <span className="font-normal text-[#8a99ab]"> · read live from GHL {new Date(d.checkedAt).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" })}</span>}
      </summary>
      <div className="mt-1">
        {busy && <div className="flex items-center gap-2 py-2 text-[12px] text-[#697a91]"><Loader2 size={13} className="animate-spin" /> Reading every chat live from GHL… about a minute.</div>}
        {err && <div className="my-1 rounded border border-[#f5c2cf] bg-[#fde8ee] px-2 py-1 text-[12px] text-[#be123c]">{err}</div>}
        {d && (
          <>
            {d.errors.map((e, i) => <div key={i} className="text-[11px] text-[#a3616b]">{e}</div>)}
            {d.cards.map((c) => <CardView key={c.key} c={c} />)}
            <div className="mt-1 text-[10px] text-[#8a99ab]">
              Not shown: the old-leads series (parked by the owner). Built but nobody enters it: {d.off.map((o) => `${o.name} (${o.note})`).join("; ")}.
              <button onClick={load} disabled={busy} className="ml-2 inline-flex items-center gap-1 font-semibold text-[#34568a] disabled:opacity-50"><RefreshCw size={10} /> Read again</button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
