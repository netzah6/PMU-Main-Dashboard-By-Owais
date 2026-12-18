"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";

/* Owner/admins: every campaign / ad on/off change — who (and their role), when, client,
   campaign / ad, from → to, Facebook's answer (#97). Reads /api/performance/campaign-switch. */
type Row = { created_at: string; kind: string | null; who: string | null; who_role: string | null; client: string | null; campaign_name: string | null; ad_name: string | null; from_status: string | null; to_status: string | null; result: string | null; read_back: string | null; error: string | null };
const word = (s: string | null) => (s === "ACTIVE" ? "ON" : s === "PAUSED" ? "OFF" : (s ?? "?").toLowerCase());
const roleWord = (r: string | null) => (r === "admin" ? "admin" : r === "editor" ? "coach" : r === "media_buyer" ? "media buyer" : r ? r : "");
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" });

export function SwitchHistory() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function show() {
    setOpen(true); setErr(null);
    try {
      const r = await fetch("/api/performance/campaign-switch?limit=200");
      const j = await r.json();
      setRows(j.log ?? []);
    } catch { setErr("Could not load the history."); }
  }
  return (
    <>
      <button onClick={show} className="shrink-0 whitespace-nowrap px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-lg border border-[#d5dde8] bg-white text-[11px] sm:text-xs font-semibold text-[#34568a] hover:bg-[#f1f5f9]">🔌<span className="sm:hidden"> History</span><span className="hidden sm:inline"> Switch history</span></button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,23,42,0.35)] p-3" onClick={() => setOpen(false)}>
          <div className="w-full max-w-3xl bg-white rounded-2xl p-4 shadow-xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="text-base font-bold text-[#1f2a37]">Campaign & ad on/off — who did what</div>
              <button onClick={() => setOpen(false)} className="text-sm text-[#94a3b8]">✕</button>
            </div>
            <div className="text-xs text-[#5b6b80] mt-0.5">Last 200 changes, newest first. Every change is written down before Facebook is asked.</div>
            {err && <div className="text-xs text-[#be123c] mt-2">{err}</div>}
            {!rows && !err && <div className="text-xs text-[#94a3b8] mt-3">Loading…</div>}
            {rows && !rows.length && <div className="text-xs text-[#94a3b8] mt-3">No changes yet.</div>}
            {rows && rows.length > 0 && (
              <table className="w-full text-xs mt-3">
                <thead><tr className="text-left text-[#5b6b80] border-b border-[#e5e9f0]">
                  <th className="py-1 pr-2">When</th><th className="py-1 pr-2">Who</th><th className="py-1 pr-2">Client</th><th className="py-1 pr-2">Campaign / ad</th><th className="py-1 pr-2">Change</th><th className="py-1">Result</th>
                </tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-b border-[#f1f5f9] align-top">
                      <td className="py-1 pr-2 whitespace-nowrap">{when(r.created_at)}</td>
                      <td className="py-1 pr-2">{r.who}{roleWord(r.who_role) && <span className="text-[#94a3b8]"> · {roleWord(r.who_role)}</span>}</td>
                      <td className="py-1 pr-2">{r.client}</td>
                      <td className="py-1 pr-2">{r.kind === "ad" ? <>Ad: {r.ad_name}<div className="text-[#94a3b8]">{r.campaign_name}</div></> : r.kind === "budget" ? <>Budget: {r.campaign_name}</> : r.campaign_name}</td>
                      <td className="py-1 pr-2 whitespace-nowrap">{word(r.from_status)} → <b>{word(r.to_status)}</b></td>
                      <td className={cn("py-1", r.result === "done" ? "text-[#0e8f88]" : "text-[#be123c]")} title={r.error ?? ""}>{r.result === "done" ? "Done" : r.result}{r.error ? ` — ${r.error.slice(0, 80)}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </>
  );
}
