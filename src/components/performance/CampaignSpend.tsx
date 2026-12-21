"use client";
import React, { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { PRESETS, presetRange, validRange, type SpendPreset } from "@/lib/campaign-spend";

/* Performance row panel → campaign → "📊 Spend by day" (owner 12/21/2026,
   src/lib/campaign-spend.ts). Pick a range (presets like Facebook's, or your
   own dates): spend per day as small bars + the total. From our nightly ad
   read; today = only what Facebook had counted at that read. */
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayLabel = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "2-digit", day: "2-digit", timeZone: "UTC" });
const usDate = (s: string) => `${s.slice(5, 7)}/${s.slice(8, 10)}/${s.slice(0, 4)}`;
const readTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" });
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function CampaignSpend({ campaignId, campaign, onClose }: { campaignId: string; campaign: string; onClose: () => void }) {
  const today = useMemo(localToday, []);
  const [preset, setPreset] = useState<SpendPreset | "custom">("this_month");
  const [custom, setCustom] = useState(() => presetRange("this_month", today));
  const range = preset === "custom" ? custom : presetRange(preset, today);
  const bad = validRange(range.from, range.to);
  const [data, setData] = useState<{ days: { day: string; spend: number }[]; total: number; readAt: string | null; live: { day: string; spend: number; at: string } | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (bad) return;
    let alive = true;
    setLoading(true); setErr(null);
    fetch(`/api/performance/campaign-spend?campaignId=${campaignId}&from=${range.from}&to=${range.to}${range.to >= today ? "&live=1" : ""}`)
      .then((r) => r.json()).then((j) => { if (!alive) return; if (j.error) setErr(j.error); else setData(j); })
      .catch(() => alive && setErr("Could not load"))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [campaignId, range.from, range.to, bad, today]);

  const max = Math.max(0.01, ...(data?.days ?? []).map((d) => d.spend));
  const days = [...(data?.days ?? [])].reverse();

  return (
    <div className="mb-3 rounded-lg border border-[#dbe4ee] bg-[#f8fafc] p-2.5 text-xs">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="font-semibold">📊 Spend by day · <span className="font-normal">{campaign}</span></div>
        <button onClick={onClose} className="text-[11px] text-[#64748b] underline">close</button>
      </div>
      <div className="mb-2 flex flex-wrap gap-1">
        {PRESETS.map((p) => (
          <button key={p.id} onClick={() => setPreset(p.id)}
            className={`rounded-full border px-2 py-0.5 text-[11px] ${preset === p.id ? "border-[#0e8f88] bg-[#e6f7f5] font-semibold text-[#0e8f88]" : "border-[#dbe4ee] bg-white text-[#3b4a5e]"}`}>{p.label}</button>
        ))}
        <button onClick={() => { if (preset !== "custom") setCustom(range); setPreset("custom"); }}
          className={`rounded-full border px-2 py-0.5 text-[11px] ${preset === "custom" ? "border-[#0e8f88] bg-[#e6f7f5] font-semibold text-[#0e8f88]" : "border-[#dbe4ee] bg-white text-[#3b4a5e]"}`}>Pick dates</button>
      </div>
      {preset === "custom" && (
        <div className="mb-2 flex flex-wrap items-center gap-1 text-[11px]">
          <input type="date" value={custom.from} max={today} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} aria-label="Start date" className="rounded border border-[#cbd5e1] bg-white px-1 py-0.5" />
          <span>to</span>
          <input type="date" value={custom.to} max={today} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} aria-label="End date" className="rounded border border-[#cbd5e1] bg-white px-1 py-0.5" />
        </div>
      )}
      {bad ? <div className="text-[#be123c]">{bad}</div> : err ? <div className="text-[#be123c]">Could not load: {err}</div> : !data ? (
        <div className="flex items-center gap-2 text-[#8595a8]"><Loader2 size={14} className="animate-spin" /> Counting…</div>
      ) : (
        <div className={loading ? "opacity-60" : ""}>
          <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
            <span className="text-base font-bold text-[#1e293b]">{money(data.total)}</span>
            <span className="text-[11px] text-[#5b6b80]">total · {usDate(range.from)} – {usDate(range.to)}</span>
          </div>
          <div className="max-h-64 space-y-0.5 overflow-y-auto pr-1">
            {days.map((d) => (
              <div key={d.day} className="grid grid-cols-[78px_1fr_64px] items-center gap-1.5">
                <span className="text-[11px] text-[#5b6b80]">{dayLabel(d.day)}{data.live?.day === d.day ? " ·live" : d.day === today ? "*" : ""}</span>
                <span className="h-2.5 rounded-sm bg-[#e2e8f0]"><span className="block h-2.5 rounded-sm bg-[#0e8f88]" style={{ width: `${(d.spend / max) * 100}%` }} /></span>
                <span className="text-right tabular-nums">{money(d.spend)}</span>
              </div>
            ))}
          </div>
          <div className="mt-1.5 text-[10px] text-[#8595a8]">
            From our nightly Facebook read{data.readAt ? ` (last read ${readTime(data.readAt)})` : ""}.
            {data.live ? ` Today: live from Facebook at ${readTime(data.live.at)}.` : range.to >= today ? " * Today = only what Facebook had counted at that read." : ""}
          </div>
        </div>
      )}
    </div>
  );
}
