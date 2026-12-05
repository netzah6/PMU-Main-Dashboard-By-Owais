"use client";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/* "Clients: joined vs left" (owner, 12/04/2026: "I see new clients in October,
   but I don't see the clients that we also lost… and how many active clients
   we have"). One column per month: how many clients we had (top), who joined
   (green, up) and who left (red, down). Click a month for the names.
   12/05/2026 (owner: "show it at the top… on a better view"): first card on
   the CEO page, taller joined / left bars, and the share of clients who left
   each month (left ÷ clients the month before) with the average month.
   Data: `flow` on each month of /api/ceo/growth (see monthRoster in
   src/lib/ceo-growth.ts) — every client counts, pay-per-appointment too. */

export type FlowMonth = {
  ym: string; label: string; partial: boolean;
  flow: { activePaid: number; activeCovered: number; joined: string[]; back: string[]; left: string[] };
};

const C = { paid: "#15B7AE", covered: "#bfe6e3", joined: "#22a35a", left: "#e5484d" };
const ACTIVE_H = 72; // px, the tallest "clients we had" bar
const MOVE_H = 52;   // px, the tallest joined / left bar

export function ClientFlow({ months, liveCount, ym, onPick, error }: {
  months: FlowMonth[] | null; liveCount: number | null; ym: string | null; onPick: (ym: string) => void; error?: string | null;
}) {
  if (error && !months?.length) {
    return <div className="rounded-lg border border-[#fcd9a8] bg-[#fff7ec] px-3 py-2 text-xs text-[#b45309]">Clients chart unavailable: {error}</div>;
  }
  if (!months) {
    return <div className="rounded-xl border border-[#e4ebf2] bg-white p-3 text-xs text-[#8595a8] flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Loading clients chart…</div>;
  }

  const shown = months.filter((m) => m.flow).slice(-9);
  const total = (m: FlowMonth) => m.flow.activePaid + m.flow.activeCovered;
  const joined = (m: FlowMonth) => m.flow.joined.length + m.flow.back.length;
  const left = (m: FlowMonth) => m.flow.left.length;
  const maxActive = Math.max(1, ...shown.map(total));
  const maxMove = Math.max(1, ...shown.map((m) => Math.max(joined(m), left(m))));
  const sel = shown.find((m) => m.ym === ym) ?? null;
  const net = sel ? joined(sel) - left(sel) : 0;
  // Share of clients who left = left ÷ clients the month before. The first
  // month we hold has no month before it, so it shows no share.
  const withFlow = months.filter((m) => m.flow);
  const before = (m: FlowMonth) => { const i = withFlow.indexOf(m); return i > 0 ? total(withFlow[i - 1]) : null; };
  const leftPct = (m: FlowMonth) => { const b = before(m); return b ? Math.round((left(m) / b) * 100) : null; };
  // The average finished month (the running month is still filling in).
  const done = withFlow.filter((m) => !m.partial && before(m));
  const avg = done.length ? {
    from: done[0].label.slice(0, 3), to: done[done.length - 1].label.slice(0, 3),
    joined: Math.round(done.reduce((t, m) => t + joined(m), 0) / done.length),
    left: Math.round(done.reduce((t, m) => t + left(m), 0) / done.length),
    pct: Math.round((done.reduce((t, m) => t + left(m), 0) / done.reduce((t, m) => t + (before(m) ?? 0), 0)) * 100),
  } : null;

  return (
    <div className="rounded-xl border border-[#e4ebf2] bg-white p-3" style={{ boxShadow: "var(--shadow-sm)" }}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 className="text-sm font-semibold text-[#1f3559]">👥 Clients: joined vs left</h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#697a91]">
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: C.joined }} />Joined</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: C.left }} />Left</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: C.paid }} />Paid that month</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: C.covered }} />No payment that month, still a client</span>
        </div>
      </div>

      {/* The picked month in three numbers */}
      {sel && (
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 mb-2">
          <span className="text-[13px] font-semibold text-[#1f3559]">{sel.label}{sel.partial ? " (so far)" : ""}</span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold tabular-nums text-[#1f3559]">{total(sel)}</span>
            <span className="text-[13px] text-[#8595a8]">clients</span>
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold tabular-nums text-[#15803d]">+{joined(sel)}</span>
            <span className="text-[13px] text-[#8595a8]">joined</span>
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold tabular-nums text-[#b91c1c]">−{left(sel)}</span>
            <span className="text-[13px] text-[#8595a8]">left{leftPct(sel) != null && <> ({leftPct(sel)}% of clients)</>}</span>
          </span>
          <span className={cn("px-2 py-0.5 rounded-full text-[13px] font-bold", net >= 0 ? "bg-[#e7f6ec] text-[#15803d]" : "bg-[#fde8ee] text-[#b91c1c]")}>
            {net >= 0 ? `+${net}` : `−${Math.abs(net)}`} net
          </span>
          {liveCount != null && <span className="ml-auto text-[13px] text-[#8595a8]">Live on the Clients list today: <b className="text-[#15803d]">{liveCount}</b></span>}
        </div>
      )}

      {avg && (
        <p className="text-[13px] text-[#697a91] mb-2">
          An average month ({avg.from}–{avg.to}): <b className="text-[#15803d]">+{avg.joined}</b> joined
          {" · "}<b className="text-[#b91c1c]">−{avg.left}</b> left
          {" · "}<b className="text-[#1f3559]">{avg.pct}%</b> of clients leave
        </p>
      )}

      {/* One column per month */}
      <div className="flex items-stretch gap-1">
        {/* what each band means */}
        <div className="w-14 shrink-0 flex flex-col text-[12px] font-semibold uppercase tracking-wide text-[#8595a8]">
          <span className="h-5 mt-1" />
          <span className="flex items-center" style={{ height: ACTIVE_H }}>Clients</span>
          <span className="h-5 mt-2" />
          <span className="flex items-center text-[#15803d]" style={{ height: MOVE_H }}>Joined</span>
          <span className="h-px" />
          <span className="flex items-center text-[#b91c1c]" style={{ height: MOVE_H }}>Left</span>
          <span className="h-5" />
          <span className="h-4 flex items-center normal-case text-[#b91c1c]">% left</span>
        </div>
        {shown.map((m) => {
          const on = m.ym === ym;
          return (
            <button
              key={m.ym}
              onClick={() => onPick(m.ym)}
              aria-pressed={on}
              title={`${m.label}: ${total(m)} clients (${m.flow.activePaid} paid, ${m.flow.activeCovered} no payment that month) · ${joined(m)} joined · ${left(m)} left${leftPct(m) != null ? ` (${leftPct(m)}% of the clients the month before)` : ""}`}
              className={cn("flex-1 min-w-0 flex flex-col items-center rounded-md px-0.5 pt-1 pb-1.5 transition-colors",
                on ? "bg-[#f2fbfa] ring-1 ring-[#bfe6e3]" : "hover:bg-[#f8fbfd]", m.partial && "opacity-70")}
            >
              <span className="h-5 text-[13px] font-bold tabular-nums text-[#1f3559]">{total(m)}</span>
              <span className="w-full flex items-end justify-center" style={{ height: ACTIVE_H }}>
                <span className="w-[72%] max-w-[40px] flex flex-col rounded-t overflow-hidden" style={{ height: `${(total(m) / maxActive) * 100}%` }}>
                  <span style={{ flex: m.flow.activeCovered, background: C.covered }} />
                  <span style={{ flex: m.flow.activePaid, background: C.paid }} />
                </span>
              </span>
              <span className="h-5 mt-2 text-[13px] font-bold tabular-nums text-[#15803d]">+{joined(m)}</span>
              <span className="w-full flex items-end justify-center" style={{ height: MOVE_H }}>
                <span className="w-[44%] max-w-[22px] rounded-t" style={{ height: `${(joined(m) / maxMove) * 100}%`, background: C.joined }} />
              </span>
              <span className="w-full h-px bg-[#cbd5e1]" />
              <span className="w-full flex items-start justify-center" style={{ height: MOVE_H }}>
                <span className="w-[44%] max-w-[22px] rounded-b" style={{ height: `${(left(m) / maxMove) * 100}%`, background: C.left }} />
              </span>
              <span className="h-5 text-[13px] font-bold tabular-nums text-[#b91c1c]">−{left(m)}</span>
              <span className="h-4 text-[12px] tabular-nums text-[#b91c1c]">{leftPct(m) != null ? `${leftPct(m)}%` : ""}</span>
              <span className={cn("mt-0.5 text-[13px]", on ? "font-bold text-[#0f8f88]" : "font-medium text-[#34568a]")}>
                {m.label.slice(0, 3)}{m.partial ? "*" : ""}
              </span>
            </button>
          );
        })}
      </div>

      {/* Names for the picked month */}
      {sel ? (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div>
            <p className="text-[13px] font-semibold text-[#15803d] mb-1.5">Joined in {sel.label} · {joined(sel)}</p>
            {joined(sel) === 0 ? <p className="text-[13px] text-[#8595a8]">Nobody yet.</p> : (
              <div className="flex flex-wrap gap-1.5">
                {sel.flow.joined.map((n) => (
                  <span key={n} className="px-2 py-0.5 rounded text-[13px] font-medium bg-[#e7f6ec] text-[#15803d] border border-[#bfe3cb]">{n}</span>
                ))}
                {sel.flow.back.map((n) => (
                  <span key={`back-${n}`} className="px-2 py-0.5 rounded text-[13px] font-medium bg-white text-[#15803d] border border-dashed border-[#7cc79a]">{n} · came back</span>
                ))}
              </div>
            )}
          </div>
          <div>
            <p className="text-[13px] font-semibold text-[#b91c1c] mb-1.5">Left in {sel.label} · {left(sel)}</p>
            {left(sel) === 0 ? <p className="text-[13px] text-[#8595a8]">Nobody.</p> : (
              <div className="flex flex-wrap gap-1.5">
                {sel.flow.left.map((n) => (
                  <span key={n} className="px-2 py-0.5 rounded text-[13px] font-medium bg-[#fde8ee] text-[#b91c1c] border border-[#f5c2cc]">{n}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-[#8595a8]">Click a month to see the names. This chart starts in April.</p>
      )}

      <p className="text-[12px] text-[#8595a8] mt-2 leading-snug">
        Joined = first month as a client, or back after 2+ months away. Left = a client the month before, now paused or
        gone from the Financing sheet, and not back the month after. Free month, prepaid and pay-per-appointment clients
        still count as clients. % left = left ÷ the clients we had the month before.
        {shown.some((m) => m.partial) && <> * = this month is still filling in.</>}
      </p>
    </div>
  );
}
