"use client";
import React, { useState } from "react";
import { budgetRuleError, usd } from "@/lib/budget-rules";

/* Performance row panel → "Budget $40.00/day ✎" (Task 125, src/lib/fb-budget-change.ts).
   Type the new daily amount, see old → new (+%), type it again, Save. The
   server checks everything again (people, limits, Facebook's real amount) and
   reads the budget back from Facebook. */
export type BudgetLimits = { maxDaily: number; stepPct: number };

export function BudgetEdit({ campaignId, accountId, sheetRow, client, campaign, daily, limits, onDone }: {
  campaignId: string; accountId: string; sheetRow: number; client: string; campaign: string; daily: number; limits: BudgetLimits; onDone: (now: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const next = Number(val.replace(/[$,\s]/g, ""));
  const rule = val.trim() ? budgetRuleError(daily, next, limits) : null;
  const pct = daily > 0 && Number.isFinite(next) ? Math.round(((next - daily) / daily) * 100) : 0;
  const same = again.trim() !== "" && Math.round(Number(again.replace(/[$,\s]/g, "")) * 100) === Math.round(next * 100);
  const canSave = !!val.trim() && !rule && same && !busy;

  async function save() {
    if (!canSave) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/performance/campaign-budget", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId, accountId, sheetRow, newDaily: next, confirm: again, shownDaily: daily }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { setMsg({ ok: true, text: `Done. Facebook now says ${usd(j.now)}/day.` }); setOpen(false); setVal(""); setAgain(""); onDone(j.now); }
      else setMsg({ ok: false, text: `${j.error ?? "Failed."}${j.now != null && !String(j.error ?? "").includes(usd(j.now)) ? ` Facebook says now: ${usd(j.now)}/day.` : ""}` });
    } catch { setMsg({ ok: false, text: "Could not reach the dashboard server. Nothing was sent." }); }
    setBusy(false);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button onClick={() => { setOpen((o) => !o); setMsg(null); }} title={`Change this campaign's daily budget on Facebook (max ${limits.stepPct}% per change, top ${usd(limits.maxDaily)}/day, one change per hour)`}
        aria-label="Edit budget"
        className="px-1 py-0.5 rounded border border-[#dbe4ee] text-[10px] text-[#3b4a5e] hover:bg-[#f1f5f9]">✏️ Budget</button>
      {open && (
        <span className="inline-flex flex-wrap items-center gap-1 rounded border border-[#dbe4ee] bg-[#f8fafc] px-1.5 py-1 text-[10px]">
          <span>New $/day</span>
          <input value={val} onChange={(e) => setVal(e.target.value)} inputMode="decimal" placeholder={daily.toFixed(2)} className="w-16 rounded border border-[#cbd5e1] px-1 py-0.5" />
          {val.trim() && !rule && <span className="font-semibold">{usd(daily)} → {usd(next)} ({pct > 0 ? "+" : ""}{pct}%)</span>}
          {rule && <span className="text-[#be123c]">{rule}</span>}
          {val.trim() && !rule && (
            <>
              <span>Type it again</span>
              <input value={again} onChange={(e) => setAgain(e.target.value)} inputMode="decimal" className="w-16 rounded border border-[#cbd5e1] px-1 py-0.5" />
              <button onClick={save} disabled={!canSave} title={`${client} — ${campaign}`}
                className={`px-1.5 py-0.5 rounded border font-semibold ${canSave ? "border-[#0e8f88] text-[#0e8f88] hover:bg-[#e6f7f5]" : "border-[#cbd5e1] text-[#94a3b8]"}`}>
                {busy ? "Working…" : "Save on Facebook"}
              </button>
            </>
          )}
          <button onClick={() => { setOpen(false); setVal(""); setAgain(""); }} className="text-[#64748b] underline">cancel</button>
        </span>
      )}
      {msg && <span className={`text-[10px] ${msg.ok ? "text-[#0e8f88]" : "text-[#be123c]"}`}>{msg.text}</span>}
    </span>
  );
}
