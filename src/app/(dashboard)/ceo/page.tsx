"use client";

import { useEffect, useMemo, useState } from "react";
import { useUser } from "@/lib/hooks/useUser";
import { useTableData } from "@/lib/hooks/useTableData";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RoadPayload } from "@/components/ceo/RoadTo100k";
import { ClientFlow, type FlowMonth } from "@/components/ceo/ClientFlow";
import { Scorecard } from "@/components/ceo/Scorecard";
import { StrategyMap } from "@/components/ceo/StrategyMap";

// CEO view, rebuilt natively.
//
// It used to embed a standalone HTML page that fetched five Google Sheets from
// the browser against a hardcoded month list ending in May, so June onward were
// invisible and nothing could be cross-checked. Now:
//   Live vs Paused   -> clients_master (the Clients Master tab we mirror)
//   New vs recurring -> /api/ceo/finance, read server-side from the Financing
//                       workbook, every month tab, both layouts.
//   Joined vs left   -> /api/ceo/growth (loaded once here, shared by the Road
//                       table and the clients chart).
// A client is NEW the first month their name appears and recurring thereafter.

interface MonthFinance {
  label: string; ym: string;
  newClients: number; newCash: number;
  recurringClients: number; recurringCash: number;
  depositIncome: number; totalCash: number;
  ppaCash?: number; standardCash?: number; ppaFeeCash?: number; ppaFeeNew?: number;
  totalIncome: number | null; totalExpense: number | null; totalProfit: number | null;
  newNames: string[];
}

const money0 = (n: number | null | undefined) =>
  n == null ? "—" : "$" + Math.round(n).toLocaleString();

// One legend for the whole page: new cash, recurring, and the deposits the
// team collects from clients (the "… Deposits From Clients" rows).
const SERIES = {
  new:      { fill: "#15B7AE", label: "New cash" },
  recurring:{ fill: "#bfe6e3", label: "Recurring" },
  deposits: { fill: "#f0a83c", label: "Deposits from clients" },
  fee:      { fill: "#7c3aed", label: "Service fee" },
};

export default function CeoPage() {
  const { role, loading } = useUser();
  const { data: clients } = useTableData<Record<string, unknown>>({ table: "clients_master" });
  const [fin, setFin] = useState<MonthFinance[] | null>(null);
  const [finErr, setFinErr] = useState<string | null>(null);
  const [ym, setYm] = useState<string | null>(null);
  const [road, setRoad] = useState<RoadPayload | null>(null);

  useEffect(() => {
    if (role !== "admin") return;
    fetch("/api/ceo/finance")
      .then((r) => r.json())
      .then((j) => {
        if (j.error) return setFinErr(String(j.error));
        const months: MonthFinance[] = j.months ?? [];
        setFin(months);
        setYm((cur) => cur ?? months[months.length - 1]?.ym ?? null);
      })
      .catch((e) => setFinErr(String(e)));
  }, [role]);

  useEffect(() => {
    if (role !== "admin") return;
    fetch("/api/ceo/growth")
      .then((r) => r.json())
      .then((j) => setRoad(j))
      .catch((e) => setRoad({ error: String(e) }));
  }, [role]);

  // Column A of Clients Master holds the status but has no header cell, so the
  // sheet sync names it col_1.
  const st = useMemo(() => {
    const c = { live: 0, paused: 0, offboarded: 0, blank: 0 };
    for (const r of clients) {
      const s = String(r?.["col_1"] ?? "").trim().toLowerCase();
      if (s === "live") c.live++;
      else if (s === "paused") c.paused++;
      else if (s === "offboarded") c.offboarded++;
      else c.blank++;
    }
    return c;
  }, [clients]);

  const sel = fin?.find((m) => m.ym === ym) ?? null;
  const selIdx = fin && sel ? fin.indexOf(sel) : -1;
  const prev = fin && selIdx > 0 ? fin[selIdx - 1] : null;
  const delta = sel && prev ? sel.totalCash - prev.totalCash : null;
  const maxBar = Math.max(1, ...(fin ?? []).map((m) => m.totalCash));

  if (loading) return <div className="flex items-center justify-center h-full"><Loader2 className="animate-spin text-[#15B7AE]" /></div>;
  if (role !== "admin") return <div className="p-8 text-sm text-[#697a91]">Admins only.</div>;

  return (
    <div className="p-3 md:p-4 space-y-2.5">
      {/* ── Header + month selector ───────────────────────────────── */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-[#1f3559]">CEO</h1>
        <select
          value={ym ?? ""}
          onChange={(e) => setYm(e.target.value)}
          disabled={!fin}
          className="px-3 py-1.5 bg-white border border-[#e4ebf2] rounded-lg text-sm
                     text-[#1f3559] focus:outline-none focus:border-[#15B7AE] disabled:opacity-50"
        >
          {(fin ?? []).map((m) => (
            <option key={m.ym} value={m.ym}>{m.label} 2026</option>
          ))}
        </select>
      </div>

      {finErr && (
        <div className="rounded-lg border border-[#fcd9a8] bg-[#fff7ec] px-3 py-2 text-xs text-[#b45309]">
          Finance sheet unavailable: {finErr}
        </div>
      )}

      {/* ── Clients: joined vs left, and how many we had (owner, 12/04/2026) —
             the first thing on the page since 12/05/2026 (owner: "show me how
             many clients joined versus how many left at the top"). It also
             lists the month's new clients. ── */}
      <ClientFlow
        months={road ? ((road.months ?? []) as unknown as FlowMonth[]) : null}
        liveCount={road?.liveCount ?? null}
        ym={ym}
        onPick={setYm}
        error={road?.error ?? null}
      />

      {/* ── This month's plan, then the tracker behind it (owner, 2026-10-04) ── */}
      {/* 🎯 Road to $100k: ONE box since 12/21/2026 (chart + month-by-month table behind a click). */}
      <Scorecard road={road} />

      {/* ── One compact stat strip ────────────────────────────────── */}
      <div className="rounded-xl border border-[#e4ebf2] bg-white px-3 py-2.5 flex flex-wrap
                      items-center gap-x-6 gap-y-2 text-sm" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[12px] font-semibold uppercase tracking-wide text-[#8595a8]">Live</span>
          <span className="text-lg font-bold text-[#15803d] tabular-nums">{st.live}</span>
          <span className="text-[13px] text-[#8595a8]">· {st.paused} paused · {st.offboarded} offboarded
            {st.blank > 0 && <> · <span className="text-[#b45309]">{st.blank} no status</span></>}
          </span>
        </div>
        <div className="h-5 w-px bg-[#e4ebf2] hidden sm:block" />
        <div className="flex items-baseline gap-1.5">
          <span className="text-[12px] font-semibold uppercase tracking-wide text-[#8595a8]">
            {sel?.label ?? "Month"} cash
          </span>
          <span className="text-lg font-bold text-[#1f3559] tabular-nums">{money0(sel?.totalCash)}</span>
          {delta != null && prev && (
            <span className={cn("text-[13px] font-medium tabular-nums",
                                delta >= 0 ? "text-[#15803d]" : "text-[#dc2626]")}>
              {delta >= 0 ? "+" : ""}{money0(delta)} vs {prev.label}
            </span>
          )}
        </div>
        <div className="h-5 w-px bg-[#e4ebf2] hidden sm:block" />
        <div className="flex items-baseline gap-1.5">
          <span className="text-[12px] font-semibold uppercase tracking-wide text-[#8595a8]">Profit</span>
          <span className="text-lg font-bold text-[#0f8f88] tabular-nums">{money0(sel?.totalProfit)}</span>
          {sel?.totalExpense != null && (
            <span className="text-[13px] text-[#8595a8]">{money0(sel.totalExpense)} expenses</span>
          )}
        </div>
      </div>

      {/* ── Merged: bars carry the numbers, no second table ───────── */}
      <div className="rounded-xl border border-[#e4ebf2] bg-white p-3" style={{ boxShadow: "var(--shadow-sm)" }}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <h2 className="text-sm font-semibold text-[#1f3559]">New Cash vs Recurring Revenue</h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#697a91]">
            {Object.values(SERIES).map((s) => (
              <span key={s.label} className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: s.fill }} />
                {s.label}
              </span>
            ))}
          </div>
        </div>

        {!fin ? (
          <div className="py-8 text-center text-sm text-[#8595a8]">Reading the Financing sheet…</div>
        ) : (
          <>
            {/* column headings for the inline numbers */}
            <div className="hidden md:flex items-center gap-2 px-1 pb-1 text-[13px] font-semibold
                            uppercase tracking-wide text-[#8595a8]">
              <span className="w-16 shrink-0">Month</span>
              <span className="flex-1" />
              <span className="w-24 text-right">New</span>
              <span className="w-24 text-right">Recurring</span>
              <span className="w-20 text-right">Deposits</span>
              <span className="w-24 text-right">Total</span>
              <span className="w-24 text-right">Standard</span>
              <span className="w-24 text-right">Service fee</span>
            </div>

            <div className="space-y-1">
              {fin.map((m) => {
                const on = m.ym === ym;
                const pct = (v: number) => (m.totalCash > 0 ? (v / m.totalCash) * 100 : 0);
                return (
                  <button
                    key={m.ym}
                    onClick={() => setYm(m.ym)}
                    className={cn(
                      "w-full flex flex-wrap md:flex-nowrap items-center gap-2 rounded-md px-1 py-1 text-left transition-colors",
                      on ? "bg-[#f2fbfa]" : "hover:bg-[#f8fbfd]"
                    )}
                  >
                    <span className={cn("w-16 shrink-0 text-[13px]",
                                        on ? "font-bold text-[#0f8f88]" : "font-medium text-[#34568a]")}>
                      {m.label}
                    </span>

                    <span className="flex-1 min-w-[80px] h-5 rounded bg-[#f1f5f9] overflow-hidden">
                      <span className="h-full flex" style={{ width: `${(m.totalCash / maxBar) * 100}%` }}>
                        {/* The service fee rows sit inside new / recurring cash on the sheet: take them out
                            there and show them once, in purple, so the four parts add up to Total. */}
                        <span className="h-full" style={{ width: `${pct(m.newCash - (m.ppaFeeNew ?? 0))}%`, background: SERIES.new.fill }} />
                        <span className="h-full" style={{ width: `${pct(m.recurringCash - ((m.ppaFeeCash ?? 0) - (m.ppaFeeNew ?? 0)))}%`, background: SERIES.recurring.fill }} />
                        <span className="h-full" style={{ width: `${pct(m.depositIncome)}%`, background: SERIES.deposits.fill }} />
                        <span className="h-full" style={{ width: `${pct(m.ppaFeeCash ?? 0)}%`, background: SERIES.fee.fill }} />
                      </span>
                    </span>

                    <span className="w-24 text-right text-[14px] tabular-nums font-semibold text-[#0f8f88]">
                      {money0(m.newCash)}<span className="text-[#8595a8] font-normal"> ·{m.newClients}</span>
                    </span>
                    <span className="w-24 text-right text-[13px] tabular-nums text-[#34568a]">
                      {money0(m.recurringCash)}<span className="text-[#8595a8]"> ·{m.recurringClients}</span>
                    </span>
                    <span className="w-20 text-right text-[13px] tabular-nums"
                          style={{ color: m.depositIncome ? "#b4701a" : "#c3ccd6" }}>
                      {m.depositIncome ? money0(m.depositIncome) : "—"}
                    </span>
                    <span className="w-24 text-right text-[14px] tabular-nums font-bold text-[#1f3559]">
                      {money0(m.totalCash)}
                    </span>
                    {/* Cash by program (owner 12/21/2026): Standard + Service fee (purple, the artists' per-appointment
                        fee only) + Deposits (own column) = Total. */}
                    <span className="hidden md:block w-24 text-right text-[13px] tabular-nums text-[#1f3559]">{money0(m.standardCash)}</span>
                    <span className="hidden md:block w-24 text-right text-[13px] tabular-nums text-[#7c3aed]">{money0(m.ppaFeeCash)}</span>
                    {/* Phone: the two columns don't fit beside the row, so they go on a short line under it. */}
                    <span className="md:hidden w-full pl-[4.5rem] text-[12px] text-[#697a91] tabular-nums">
                      Standard <b className="text-[#1f3559]">{money0(m.standardCash)}</b> · Service fee <b className="text-[#7c3aed]">{money0(m.ppaFeeCash)}</b>
                    </span>
                  </button>
                );
              })}
            </div>

          </>
        )}
      </div>

      {/* ── The plan as a picture: Road to $225K — at the very bottom
             (owner, 12/04/2026; was the first card since 11/25/2026) ── */}
      <StrategyMap />
    </div>
  );
}
