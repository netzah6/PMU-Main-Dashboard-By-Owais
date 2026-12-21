"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { MonthTable } from "@/lib/dialer-months";

// Sales → Power Dialer → Activity → "📅 Calls per month" (owner yes 12/21/2026).
// Closed until clicked; then reads the GHL call log live, piece by piece.
// One row per person per month: dials, talks of 1 minute or more, incoming.

type Piece = { table: MonthTable; names: Record<string, string>; nextCursor: string | null; reached: string | null; done: boolean; from: string; error?: string };

const monthLabel = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export default function DialerMonths() {
  const [table, setTable] = useState<MonthTable | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [reached, setReached] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);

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
  const chip = (on: boolean) => `px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${on ? "bg-[#0e8f88] text-white border-[#0e8f88]" : "bg-white text-[#34568a] border-[#e4ebf2]"}`;

  return (
    <details className="rounded-xl border border-[#e4ebf2] bg-white px-3 py-2" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !table) void load(); }}>
      <summary className="cursor-pointer text-sm font-bold text-[#1f3559]">📅 Calls per month</summary>
      <div className="mt-2 space-y-2">
        <div className="text-[10px] text-[#8595a8]">
          Live from the GHL call log. Talks = calls of 1 minute or more. Voicemail drops are not counted as dials. Pacific months.
        </div>
        {err && <div className="text-xs text-red-600">❌ {err}</div>}
        {people.length > 0 && (
          <div className="flex gap-1.5 flex-wrap">
            {people.map((u) => <button key={u} onClick={() => setWho(u)} className={chip(u === pick)}>{(names[u] ?? "?").split(" ")[0]}</button>)}
          </div>
        )}
        {rows.length > 0 && (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[10px] uppercase text-[#697a91] border-b border-[#e4ebf2]">
                <th className="text-left py-1 font-bold">Month</th><th className="text-right font-bold">Dials</th><th className="text-right font-bold">Talks 1 min+</th><th className="text-right font-bold">Incoming</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([ym, c], i) => (
                <tr key={ym} className="border-b border-[#f1f4f8] text-[#1f3559]">
                  <td className="py-1">{monthLabel(ym)}{i === 0 && !busy ? <span className="text-[#8595a8]"> · so far</span> : ""}{busy && ym === reached ? <span className="text-[#8595a8]"> · reading…</span> : ""}</td>
                  <td className="text-right font-semibold">{c.dials}</td>
                  <td className="text-right text-[#15803d] font-semibold">{c.talks}</td>
                  <td className="text-right">{c.incoming}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {busy && (
          <div className="flex items-center gap-1.5 text-xs text-[#8595a8]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Reading the call log{reached ? `, back to ${monthLabel(reached)}` : ""}… (about 5 min)
          </div>
        )}
        {done && !busy && <button onClick={() => void load()} className="text-[11px] text-[#34568a] underline">Read again</button>}
      </div>
    </details>
  );
}
