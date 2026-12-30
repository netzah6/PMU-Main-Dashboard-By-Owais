"use client";
import { useEffect, useState } from "react";
import { groupBookingWomen, type CalendarWoman } from "@/lib/booking-women";
import { formatDate, formatCurrency, sortNewestFirst, cn } from "@/lib/utils";

export type Range = "7" | "14" | "30" | "all";

// Parse DD/MM/YYYY, MM/DD/YYYY, or ISO dates into a timestamp for range filtering.
function parseMs(s: string): number {
  const str = s.trim();
  if (!str) return NaN;
  const m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const a = +m[1], b = +m[2], y = +m[3];
    let day: number, mon: number;
    if (a > 12) { day = a; mon = b; }
    else if (b > 12) { mon = a; day = b; }
    else { day = a; mon = b; }
    const dt = new Date(y, mon - 1, day);
    return isNaN(dt.getTime()) ? NaN : dt.getTime();
  }
  const dt = new Date(str);
  return isNaN(dt.getTime()) ? NaN : dt.getTime();
}

interface ActivityTabsProps {
  clientName: string;
  /** Owner Full Name — finds her GHL calendar for the Bookings box. */
  ownerName?: string;
  deposits: Record<string, unknown>[];
  bookings: Record<string, unknown>[];
  leads: Record<string, unknown>[];
  calls: Record<string, unknown>[];
  /** Parent-owned range (then the picker is not rendered here). */
  range?: Range;
  onRangeChange?: (r: Range) => void;
}

/* The 7/14/30/All buttons. Rendered by ActivityTabs itself unless the parent
   owns the range (then it sits in the section's title line — owner request
   2026-10-15: one line instead of two). */
export function RangePicker({ range, onChange }: { range: Range; onChange: (r: Range) => void }) {
  return (
    <div className="flex gap-1.5">
      {([["7", "7 Days"], ["14", "14 Days"], ["30", "30 Days"], ["all", "All Time"]] as const).map(([val, label]) => (
        <button key={val} onClick={() => onChange(val)}
          className={cn("px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors",
            range === val ? "bg-[#15B7AE] text-white border-[#15B7AE]" : "bg-white text-[#697a91] border-[#e4ebf2] hover:bg-[#f1f5f9]")}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ActivityTabs({ clientName, ownerName, deposits, bookings, leads, calls, range: outerRange, onRangeChange }: ActivityTabsProps) {
  const [innerRange, setInnerRange] = useState<Range>("all");
  const range = outerRange ?? innerRange;
  const setRange = onRangeChange ?? setInnerRange;
  const normalize = (name: string) => name.toLowerCase().trim();
  const cn2 = normalize(clientName);

  const now = Date.now();
  const inRange = (dateStr: unknown) => {
    if (range === "all") return true;
    const ms = parseMs(String(dateStr ?? ""));
    if (isNaN(ms)) return false;
    const days = (now - ms) / 86400000;
    return days <= Number(range) && days >= -1;
  };

  const dDeposits = sortNewestFirst(deposits.filter((r) => normalize(String(r.client_name ?? "")) === cn2 && inRange(r.date)));
  // Bookings: one line per woman, checked against her real calendar (owner 12/30/2026, INBOX 390).
  const [cal, setCal] = useState<{ state: "loading" | "ok" | "failed"; women: CalendarWoman[] }>({ state: "loading", women: [] });
  useEffect(() => {
    if (!ownerName) { setCal({ state: "failed", women: [] }); return; }
    let live = true;
    setCal({ state: "loading", women: [] });
    fetch(`/api/clients/calendar-women?owner=${encodeURIComponent(ownerName)}`)
      .then((r) => r.json())
      .then((j: { ok?: boolean; women?: CalendarWoman[] }) => { if (live) setCal(j.ok ? { state: "ok", women: j.women ?? [] } : { state: "failed", women: [] }); })
      .catch(() => { if (live) setCal({ state: "failed", women: [] }); });
    return () => { live = false; };
  }, [ownerName]);
  const bw = groupBookingWomen(
    bookings.filter((r) => normalize(String(r.client_name ?? "")) === cn2 && inRange(r.date)),
    parseMs, cal.state === "ok" ? cal.women : null);
  const dBookings = sortNewestFirst(bw.rows);
  const dLeads = sortNewestFirst(leads.filter((r) => normalize(String(r.business ?? r.name ?? "")) === cn2 && inRange(r.date)));
  const dCalls = sortNewestFirst(calls.filter((r) => normalize(String(r.client_name ?? "")) === cn2 && inRange(r.date)));

  const depositTotal = dDeposits.reduce((s, r) => {
    const v = parseFloat(String(r.amount ?? "").replace(/[$,]/g, ""));
    return s + (isNaN(v) ? 0 : v);
  }, 0);

  return (
    <div className="space-y-3">
      {/* Date-range filter (only when the parent doesn't show it in its title line) */}
      {outerRange === undefined && <RangePicker range={range} onChange={setRange} />}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Column
        label="Deposits"
        color="#0e8f88"
        count={dDeposits.length}
        rows={dDeposits}
        empty="No deposits matched."
        action={
          // Owner request 2026-10-16: date + full name only, never the amount.
          <CopyButton
            disabled={!dDeposits.length}
            text={() => dDeposits
              .map((r) => `${formatDate(String(r.date ?? ""))} - ${String(r.name ?? r.client_name ?? "").trim()}`)
              .join("\n")}
          />
        }
        subtitle={
          dDeposits.length ? (
            <>
              <strong className="text-[#0e8f88]">{formatCurrency(depositTotal)}</strong> total
            </>
          ) : null
        }
        render={(r) => (
          <>
            <span className="text-[#697a91] whitespace-nowrap">{formatDate(String(r.date ?? ""))}</span>
            <span className="flex-1 text-[#1f3559] truncate px-2">{String(r.name ?? r.client_name ?? "—")}</span>
            <span className="text-[#0e8f88] font-medium whitespace-nowrap">{formatCurrency(String(r.amount ?? ""))}</span>
          </>
        )}
      />

      <Column
        label="Bookings"
        color="#3a5a8c"
        count={dBookings.length}
        rows={dBookings}
        empty="No bookings matched."
        subtitle={
          <span title="Our list gets a new row each time a booking is made or changed. Each woman is shown once. With her calendar read: women whose every booking was cancelled are left out, and the number is her kept bookings.">
            One line per woman
            {cal.state === "loading" ? " · checking her calendar…"
              : cal.state === "failed" ? " · calendar not checked"
              : bw.cancelledOnly > 0 ? ` · ${bw.cancelledOnly} left out (only cancelled)` : " · checked with her calendar"}
          </span>
        }
        render={(r) => (
          <>
            <span className="text-[#697a91] whitespace-nowrap">{formatDate(String(r.date ?? ""))}</span>
            <span className="flex-1 text-[#1f3559] truncate px-2">{String(r.name ?? "—")}</span>
            <span className="text-[#697a91] whitespace-nowrap">
              {Number(r.bookings ?? 1)} {Number(r.bookings ?? 1) === 1 ? "booking" : "bookings"}
            </span>
          </>
        )}
      />

      <Column
        label="Leads"
        color="#7e22ce"
        count={dLeads.length}
        rows={dLeads}
        empty="No leads matched."
        render={(r) => (
          <>
            <span className="text-[#697a91] whitespace-nowrap">{formatDate(String(r.date ?? ""))}</span>
            <span className="flex-1 text-[#1f3559] truncate px-2">{String(r.name ?? "—")}</span>
          </>
        )}
      />

      <Column
        label="Outgoing Calls"
        color="#c2410c"
        count={dCalls.length}
        rows={dCalls}
        empty="No calls matched."
        render={(r) => (
          <>
            <span className="text-[#697a91] whitespace-nowrap">{formatDate(String(r.date ?? ""))}</span>
            <span className="flex-1 text-[#1f3559] truncate px-2">{String(r.name ?? r.client_name ?? "—")}</span>
          </>
        )}
      />
      </div>
    </div>
  );
}

function CopyButton({ text, disabled }: { text: () => string; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1500);
  };
  return (
    <button onClick={copy} disabled={disabled}
      className={cn("px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors disabled:opacity-40",
        state === "copied" ? "bg-[#15B7AE] text-white border-[#15B7AE]"
          : state === "failed" ? "bg-[#fef2f2] text-[#b91c1c] border-[#fecaca]"
          : "bg-white text-[#697a91] border-[#e4ebf2] hover:bg-[#f1f5f9]")}>
      {state === "copied" ? "Copied ✓" : state === "failed" ? "Copy failed" : "Copy"}
    </button>
  );
}

function Column({
  label, color, count, rows, empty, subtitle, action, render,
}: {
  label: string;
  color: string;
  count: number;
  rows: Record<string, unknown>[];
  empty: string;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  render: (row: Record<string, unknown>) => React.ReactNode;
}) {
  return (
    <div className="flex flex-col h-80 rounded-xl border border-[#e4ebf2] bg-white overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-[#eef3f8]">
        <span className="text-xs font-bold uppercase tracking-wide" style={{ color }}>{label}</span>
        <span className="flex items-center gap-2">
          {action}
          <span className="text-sm font-semibold" style={{ color }}>{count}</span>
        </span>
      </div>

      {subtitle && (
        <div className="px-3 py-2 text-xs text-[#697a91] border-b border-[#eef3f8]">{subtitle}</div>
      )}

      {/* Scrollable list */}
      <div className="flex-1 overflow-y-auto p-2">
        {rows.length === 0 ? (
          <p className="text-xs text-[#8595a8] px-1 py-2">{empty}</p>
        ) : (
          <div className="rounded-lg border border-[#eef3f8] divide-y divide-[#eef3f8]">
            {rows.map((r, i) => (
              <div key={i} className="flex items-center gap-1 px-2 py-1.5 text-xs">
                {render(r)}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
