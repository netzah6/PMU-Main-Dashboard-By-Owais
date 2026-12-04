"use client";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/* "Clients: joined vs left" (owner, 12/04/2026: "I see new clients in October,
   but I don't see the clients that we also lost… and how many active clients
   we have"). One column per month: how many clients we had (top), who joined
   (green, up) and who left (red, down). Click a month for the names.
   Data: `flow` on each month of /api/ceo/growth (see monthRoster in
   src/lib/ceo-growth.ts) — every client counts, pay-per-appointment too. */

export type FlowMonth = {
  ym: string; label: string; partial: boolean;
  flow: { activePaid: number; activeCovered: number; joined: string[]; back: string[]; left: string[] };
};

const C = { paid: "#15B7AE", covered: "#bfe6e3", joined: "#22a35a", left: "#e5484d" };
const ACTIVE_H = 104; // px, the tallest "clients we had" bar
const MOVE_H = 40;    // px, the tallest joined / left bar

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
            <span className="text-[13px] text-[#8595a8]">left</span>
          </span>
          <span className={cn("px-2 py-0.5 rounded-full text-[13px] font-bold", net >= 0 ? "bg-[#e7f6ec] text-[#15803d]" : "bg-[#fde8ee] text-[#b91c1c]")}>
            {net >= 0 ? `+${net}` : `−${Math.abs(net)}`} net
          </span>
          {liveCount != null && <span className="ml-auto text-[13px] text-[#8595a8]">Live on the Clients list today: <b className="text-[#15803d]">{liveCount}</b></span>}
        </div>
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
        </div>
        {shown.map((m) => {
          const on = m.ym === ym;
          return (
            <button
              key={m.ym}
              onClick={() => onPick(m.ym)}
              aria-pressed={on}
              title={`${m.label}: ${total(m)} clients (${m.flow.activePaid} paid, ${m.flow.activeCovered} no payment that month) · ${joined(m)} joined · ${left(m)} left`}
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
        still count as clients.
        {shown.some((m) => m.partial) && <> * = this month is still filling in.</>}
      </p>
    </div>
  );
}
