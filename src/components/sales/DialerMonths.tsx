"use client";

import { Fragment, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { MonthTable } from "@/lib/dialer-months";
import type { MonthResult } from "@/lib/setter-results";

// Sales → Power Dialer → Activity → "📅 Calls & results per month" (owner yes 12/21/2026;
// then "make it more clear about her KPI's every month").
// Closed until clicked; then reads GHL live: the call log piece by piece, and the
// sales calendars for the picked person. One row per month; a click on a row
// shows how it is counted.

type Piece = { table: MonthTable; names: Record<string, string>; nextCursor: string | null; reached: string | null; done: boolean; from: string; error?: string };

const monthLabel = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }).replace(" ", " ’");
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

export default function DialerMonths() {
  const [table, setTable] = useState<MonthTable | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [reached, setReached] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, Record<string, MonthResult>>>({});
  const [resErr, setResErr] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);

  async function load() {
    if (busy) return;
    setBusy(true); setErr(null); setDone(false); setReached(null);
    const t: MonthTable = {}; const n: Record<string, string> = {};
    let cursor: string | null = null;
    try {
      for (let i = 0; i < 300; i++) {
        // One retry per piece: GHL is sometimes slow.
        let j: Piece | null = null;
        for (let tryNo = 0; tryNo < 2 && !j; tryNo++) {
          const r = await fetch(`/api/dialer/months${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" });
          const body = (await r.json().catch(() => ({ error: `server answered ${r.status}` }))) as Piece;
          if (r.ok) j = body;
          else if (tryNo === 1) throw new Error(body.error || "failed");
        }
        if (!j) throw new Error("failed");
        for (const [u, months] of Object.entries(j.table)) {
          for (const [ym, c] of Object.entries(months)) {
            const row = ((t[u] ??= {})[ym] ??= { dials: 0, talks: 0, incoming: 0 });
            row.dials += c.dials; row.talks += c.talks; row.incoming += c.incoming;
          }
        }
        Object.assign(n, j.names);
        setTable({ ...t }); setNames({ ...n }); setReached(j.reached);
        if (j.done || !j.nextCursor) { setDone(true); break; }
        cursor = j.nextCursor;
      }
    } catch (e) { setErr(e instanceof Error ? e.message : "failed"); }
    setBusy(false);
  }

  const total = (u: string) => Object.values(table?.[u] ?? {}).reduce((a, c) => a + c.dials, 0);
  // Current GHL users who dialed (at least 20 calls in the whole time), most calls first.
  const people = Object.keys(table ?? {}).filter((u) => names[u] && total(u) >= 20).sort((a, b) => total(b) - total(a));
  const jen = people.find((u) => /^jennifer/i.test(names[u] ?? ""));
  const pick = who && people.includes(who) ? who : jen ?? people[0] ?? "";
  const rows = Object.entries(table?.[pick] ?? {}).sort((a, b) => b[0].localeCompare(a[0]));
  const res = results[pick];

  // The picked person's results from the sales calendars (once per person).
  useEffect(() => {
    if (!pick || results[pick]) return;
    let off = false;
    setResErr(null);
    fetch(`/api/dialer/results?user=${encodeURIComponent(pick)}`, { cache: "no-store" })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "failed"); return j as { months: Record<string, MonthResult> }; })
      .then((j) => { if (!off) setResults((p) => ({ ...p, [pick]: j.months })); })
      .catch((e) => { if (!off) setResErr(e instanceof Error ? e.message : "failed"); });
    return () => { off = true; };
  }, [pick, results]);

  const chip = (on: boolean) => `px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${on ? "bg-[#0e8f88] text-white border-[#0e8f88]" : "bg-white text-[#34568a] border-[#e4ebf2]"}`;
  const th = "text-right font-bold px-0.5";

  return (
    <details className="rounded-xl border border-[#e4ebf2] bg-white px-3 py-2" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !table) void load(); }}>
      <summary className="cursor-pointer text-sm font-bold text-[#1f3559]">📅 Calls &amp; results per month</summary>
      <div className="mt-2 space-y-2">
        <div className="text-[10px] text-[#8595a8]">
          Live from GHL. Calls: talks = 1 minute or more. Disc. = her discovery calls, held = not marked no-show, cancelled or invalid. Demos = demos she booked. Show = her demos that happened. Click a month for details.
        </div>
        {err && <div className="text-xs text-red-600">❌ {err}</div>}
        {people.length > 0 && (
          <div className="flex gap-1.5 flex-wrap">
            {people.map((u) => <button key={u} onClick={() => { setWho(u); setOpenRow(null); }} className={chip(u === pick)}>{(names[u] ?? "?").split(" ")[0]}</button>)}
          </div>
        )}
        {rows.length > 0 && (
          <table className="w-full text-xs tabular-nums">
            <thead>
              <tr className="text-[9px] uppercase text-[#697a91] border-b border-[#e4ebf2]">
                <th className="text-left py-1 font-bold">Month</th>
                <th className={th}>Dials</th><th className={th}>Talks</th>
                <th className={`${th} pl-1.5`}>Disc.</th><th className={th}>Held</th>
                <th className={`${th} pl-1.5`}>Demos</th><th className={th}>Show</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([ym, c], i) => {
                const r = res?.[ym];
                const open = openRow === ym;
                const fuzzy = !!r && r.discDue > 0 && r.discInvalid / r.discDue >= 0.2; // old months: many marked "invalid"
                return (
                  <Fragment key={ym}>
                    <tr onClick={() => setOpenRow(open ? null : ym)} className={`border-b border-[#f1f4f8] text-[#1f3559] cursor-pointer ${open ? "bg-[#f6f9fc]" : ""}`}>
                      <td className="py-1 whitespace-nowrap">{monthLabel(ym)}{i === 0 && !busy ? <span className="text-[#8595a8]"> ·so far</span> : ""}{busy && ym === reached ? <span className="text-[#8595a8]"> …</span> : ""}</td>
                      <td className="text-right font-semibold px-0.5">{c.dials}</td>
                      <td className="text-right text-[#15803d] font-semibold px-0.5">{c.talks}</td>
                      <td className="text-right pl-1.5 pr-0.5">{r ? r.discBooked : "…"}</td>
                      <td className="text-right px-0.5">{r ? <>{r.discHeld}{fuzzy ? <span className="text-[#b45309]">*</span> : ""}</> : "…"}</td>
                      <td className="text-right font-semibold pl-1.5 pr-0.5">{r ? r.demosBooked : "…"}</td>
                      <td className="text-right px-0.5">{r ? pct(r.demoDue - r.demoNoShow - r.demoCancelled, r.demoDue) : "…"}</td>
                    </tr>
                    {open && (
                      <tr className="bg-[#f6f9fc]">
                        <td colSpan={7} className="px-1 pb-1.5 text-[10px] text-[#495a72] space-y-0.5">
                          <div>📞 {c.dials} calls out · {c.talks} talks of 1 min+ · {c.incoming} calls in</div>
                          {r ? (<>
                            <div>🗓️ {r.discBooked} discovery calls booked · {r.discDue} already past: {r.discHeld} held{r.discInvalid ? `, ${r.discInvalid} marked invalid` : ""}{r.discDue - r.discHeld - r.discInvalid > 0 ? `, ${r.discDue - r.discHeld - r.discInvalid} no-show or cancelled` : ""}</div>
                            <div>🎯 {r.demosBooked} demos she booked this month · {r.demoDue} of her demos were due: {r.demoNoShow} no-show, {r.demoCancelled} cancelled → {pct(r.demoDue - r.demoNoShow - r.demoCancelled, r.demoDue)} showed</div>
                            {fuzzy && <div className="text-[#b45309]">* Back then many discovery calls were marked &ldquo;invalid&rdquo; instead of held or no-show, so &ldquo;held&rdquo; looks low.</div>}
                          </>) : <div>Results still loading…</div>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        {rows.some(([ym]) => { const r = res?.[ym]; return !!r && r.discDue > 0 && r.discInvalid / r.discDue >= 0.2; }) && (
          <div className="text-[10px] text-[#b45309]">* Many discovery calls that month were marked &ldquo;invalid&rdquo;, so &ldquo;held&rdquo; looks lower than it was.</div>
        )}
        {resErr && <div className="text-xs text-red-600">❌ Results: {resErr}</div>}
        {busy && (
          <div className="flex items-center gap-1.5 text-xs text-[#8595a8]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Reading the call log{reached ? `, back to ${monthLabel(reached)}` : ""}… (about 10 min — you can leave this tab open)
          </div>
        )}
        {done && !busy && <button onClick={() => { setResults({}); void load(); }} className="text-[11px] text-[#34568a] underline">Read again</button>}
      </div>
    </details>
  );
}
