"use client";
import React, { useState } from "react";
import { budgetTargetError, usd } from "@/lib/budget-rules";

/* Performance row panel → "✏️ Budget" (Task 125, src/lib/fb-budget-change.ts).
   Owner 12/21/2026: type the TARGET once (any size, up or down), Save. We move
   the real budget there step by step (max stepPct per change, one change per
   hour — src/lib/budget-target.ts). A status line shows where it is going and
   the next step; "cancel" stops it (the budget stays where it is). */
export type BudgetLimits = { maxDaily: number; stepPct: number };
export type BudgetTargetView = { target: number; nextAmount: number | null; nextAt: string | null; stopped?: boolean; lastError?: string | null };

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function BudgetEdit({ campaignId, accountId, sheetRow, client, campaign, daily, limits, target, onDone }: {
  campaignId: string; accountId: string; sheetRow: number; client: string; campaign: string; daily: number; limits: BudgetLimits;
  target?: BudgetTargetView | null; onDone: (now: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const next = Number(val.replace(/[$,\s]/g, ""));
  const rule = val.trim() ? budgetTargetError(daily, next, limits) : null;
  const canSave = !!val.trim() && !rule && !busy;

  async function save() {
    if (!canSave) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/performance/campaign-budget", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "target", campaignId, accountId, sheetRow, target: next, shownDaily: daily, client, campaign }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) {
        const st = j.step ?? {};
        setMsg({ ok: true, text: st.result === "reached" ? `Done. Facebook now says ${usd(st.now)}/day.`
          : st.result === "moved" ? `Saved. First step done: ${usd(st.now)}/day.`
          : st.result === "wait" ? "Saved. First step after the 1-hour wait."
          : `Saved, but the first step failed: ${st.error ?? "unknown"}. We try again next hour.` });
        setOpen(false); setVal(""); onDone(typeof st.now === "number" ? st.now : null);
      } else setMsg({ ok: false, text: j.error ?? "Failed." });
    } catch { setMsg({ ok: false, text: "Could not reach the dashboard server. Nothing was sent." }); }
    setBusy(false);
  }

  async function cancel() {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(`/api/performance/campaign-budget?campaignId=${campaignId}`, { method: "DELETE" });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { setMsg({ ok: true, text: `Stopped. Budget stays ${usd(daily)}/day.` }); onDone(null); }
      else setMsg({ ok: false, text: j.error ?? "Failed." });
    } catch { setMsg({ ok: false, text: "Could not reach the dashboard server." }); }
    setBusy(false);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button onClick={() => { setOpen((o) => !o); setMsg(null); }} title={`Set a new daily budget. Big changes go in steps: max ${limits.stepPct}% per change, one change per hour, top ${usd(limits.maxDaily)}/day.`}
        aria-label="Edit budget"
        className="px-1 py-0.5 rounded border border-[#dbe4ee] text-[10px] text-[#3b4a5e] hover:bg-[#f1f5f9]">✏️ Budget</button>
      {target && (
        <span className={`inline-flex flex-wrap items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${target.stopped ? "bg-[#fff1f2] text-[#be123c]" : "bg-[#ecfdf5] text-[#047857]"}`}>
          {target.stopped
            ? <span>Stopped going to {usd(target.target)}: {target.lastError ?? "Facebook refused"}</span>
            : <span>Going to <b>{usd(target.target)}</b>{target.nextAmount != null && target.nextAt ? <> · next step {usd(target.nextAmount)} at {time(target.nextAt)}</> : null}
                {target.lastError ? <span className="text-[#be123c]"> · last try failed: {target.lastError}</span> : null}</span>}
          <button onClick={cancel} disabled={busy} className="underline">{busy ? "…" : "cancel"}</button>
        </span>
      )}
      {open && (
        <span className="inline-flex flex-wrap items-center gap-1 rounded border border-[#dbe4ee] bg-[#f8fafc] px-1.5 py-1 text-[10px]">
          <span>New $/day</span>
          <input value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); }} inputMode="decimal" placeholder={daily.toFixed(2)} aria-label="New daily budget in dollars" className="w-16 rounded border border-[#cbd5e1] px-1 py-0.5" />
          <button onClick={save} disabled={!canSave} title={`${client} — ${campaign}`}
            className={`px-1.5 py-0.5 rounded border font-semibold ${canSave ? "border-[#0e8f88] text-[#0e8f88] hover:bg-[#e6f7f5]" : "border-[#cbd5e1] text-[#94a3b8]"}`}>
            {busy ? "Working…" : "Save"}
          </button>
          <button onClick={() => { setOpen(false); setVal(""); }} className="text-[#64748b] underline">close</button>
          {rule && <span className="basis-full text-[#be123c]">{rule}</span>}
          {!rule && val.trim() && Math.abs(next - daily) > daily * limits.stepPct / 100 + 0.005 && (
            <span className="basis-full text-[#5b6b80]">Big change: we move it in steps of up to {limits.stepPct}%, one per hour.</span>
          )}
        </span>
      )}
      {msg && <span className={`text-[10px] ${msg.ok ? "text-[#0e8f88]" : "text-[#be123c]"}`}>{msg.text}</span>}
    </span>
  );
}
