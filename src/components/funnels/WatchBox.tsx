"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { VIDEO_SEC, type WatchSummary } from "@/lib/onebox-watch";

/* Funnels → the artist page card: where artists stop (owner 01/01/2027,
   INBOX 467). Closed by default; the numbers are read when it opens. */

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : "–");
const RANGES = [[7, "Last 7 days"], [30, "Last 30 days"], [0, "All"]] as const;

function Steps({ title, rows }: { title: string; rows: Array<[label: string, n: number, of: number]> }) {
  const top = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="min-w-0">
      <div className="text-xs font-semibold text-[#1c2b3a] mb-1.5">{title}</div>
      <div className="space-y-1">
        {rows.map(([label, n, of], i) => (
          <div key={label} className="grid grid-cols-[minmax(0,9.5rem)_1fr_4.75rem] items-center gap-2 text-xs"
            title={i ? `${n} of ${of} (${pct(n, of)})` : String(n)}>
            <span className="text-[#425466] leading-tight">{label}</span>
            <span className="h-3 block">
              {n > 0 && <span className="block h-full rounded-r bg-[#0e9c9c]" style={{ width: `${Math.max(1.5, (100 * n) / top)}%` }} />}
            </span>
            <span className="text-right tabular-nums text-[#1c2b3a]"><b>{n}</b>{i > 0 && <span className="text-[#697a91]"> · {pct(n, of)}</span>}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function MinuteChart({ minutes }: { minutes: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  /* Drawn at the real screen width, so the words stay readable on a phone. */
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.min(760, Math.round(el.clientWidth)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const start = minutes[0] ?? 0;
  const H = 190, L = 38, R = 14, T = 20, B = 26;
  const end = VIDEO_SEC / 60;
  const x = (m: number) => L + ((W - L - R) * m) / end;
  const y = (share: number) => T + (H - T - B) * (1 - share);
  const share = (m: number) => (start ? minutes[m] / start : 0);
  const line = minutes.map((_, m) => `${m ? "L" : "M"}${x(m).toFixed(1)},${y(share(m)).toFixed(1)}`).join("");
  const last = minutes.length - 1;
  const tip = hover === null ? null : { m: hover, n: minutes[hover], left: minutes[Math.max(0, hover - 1)] - minutes[hover] };
  return (
    <div ref={box}>
      <div className="text-xs font-semibold text-[#1c2b3a]">Still watching, minute by minute</div>
      <div className="text-[11px] text-[#697a91] min-h-4">
        {tip ? <>Minute {tip.m}: <b className="text-[#1c2b3a]">{tip.n} of {start}</b> still watching ({pct(tip.n, start)}){tip.m > 0 && <> · {tip.left} just stopped</>}</>
          : <>Of the {start} who pressed play. Tap a minute to see the number.</>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block touch-pan-y" role="img" aria-label="Share of artists still watching at each minute of the video"
        onPointerLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((s) => (
          <g key={s}>
            <line x1={L} x2={W - R} y1={y(s)} y2={y(s)} stroke="#e4ebf2" strokeWidth={1} />
            <text x={L - 6} y={y(s) + 4} textAnchor="end" fontSize={11} fill="#697a91">{s * 100}%</text>
          </g>
        ))}
        <line x1={x(9)} x2={x(9)} y1={T} y2={H - B} stroke="#97a5b8" strokeWidth={1} strokeDasharray="3 3" />
        <text x={x(9)} y={T - 7} textAnchor="middle" fontSize={11} fill="#425466">9:00 call times open</text>
        <path d={`${line}L${x(last).toFixed(1)},${y(0)}L${x(0)},${y(0)}Z`} fill="#0e9c9c" opacity={0.12} />
        <path d={line} fill="none" stroke="#0e9c9c" strokeWidth={2} strokeLinejoin="round" />
        {hover !== null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#425466" strokeWidth={1} />
            <circle cx={x(hover)} cy={y(share(hover))} r={5} fill="#0e9c9c" stroke="#fff" strokeWidth={2} />
          </>
        )}
        {minutes.map((_, m) => (
          <g key={m}>
            <text x={x(m)} y={H - 9} textAnchor="middle" fontSize={11} fill="#697a91">{m}</text>
            <rect x={x(m) - (W - L - R) / end / 2} y={0} width={(W - L - R) / end} height={H} fill="transparent"
              onPointerEnter={() => setHover(m)} onPointerDown={() => setHover(m)} />
          </g>
        ))}
      </svg>
    </div>
  );
}

export function WatchBox({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<number>(7);
  const [d, setD] = useState<WatchSummary | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const load = useCallback(async (n: number, alive: () => boolean) => {
    setState("busy");
    try {
      const r = await fetch(`/api/onebox/watch?slug=${encodeURIComponent(slug)}&days=${n}`, { cache: "no-store" });
      if (!r.ok) throw new Error();
      const j = (await r.json()) as WatchSummary;
      if (alive()) { setD(j); setState("idle"); }
    } catch { if (alive()) { setD(null); setState("error"); } }
  }, [slug]);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!open) return;
    let on = true;
    void load(days, () => on);
    return () => { on = false; };
  }, [open, days, again, load]);
  const q = d?.quick;
  return (
    <div className="mt-2 border border-[#9fd8d4] rounded-lg bg-white">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full flex items-center gap-2 px-3 py-2 text-left">
        <span className="text-sm font-medium text-[#1c2b3a]">🎬 Quick Start video page: where artists stop</span>
        {state === "busy" && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#697a91]" />}
        <span className="ml-auto text-[#697a91] text-xs">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          <div className="flex flex-wrap items-center gap-1 mb-3">
            {RANGES.map(([n, label]) => (
              <button key={n} onClick={() => setDays(n)} aria-pressed={days === n}
                className={`text-[11px] rounded-md px-2 py-1 border ${days === n ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "border-[#e4ebf2] text-[#425466] hover:bg-[#f6f9fc]"}`}>{label}</button>
            ))}
            <button onClick={() => setAgain(again + 1)} className="text-[11px] text-[#697a91] hover:underline ml-1">Refresh</button>
          </div>
          {state === "error" && <div className="text-xs text-[#b42318]">Could not read the numbers. Press Refresh.</div>}
          {d && !d.visitors && <div className="text-xs text-[#697a91]">No visitors counted yet in this time.</div>}
          {d && q && d.visitors > 0 && (
            <div className={state === "busy" ? "opacity-50" : ""}>
              <div className="grid gap-5 md:grid-cols-2">
                <div className="space-y-4">
                  <Steps title="Everyone" rows={[
                    ["Opened the page", d.visitors, 0],
                    ["Finished the questions", d.survey, d.visitors],
                  ]} />
                  <Steps title="$500 and up, or no eyebrows" rows={[
                    ["Sent to Discovery Call", d.discovery.total, 0],
                    ["Booked", d.discovery.booked, d.discovery.total],
                  ]} />
                </div>
                <Steps title="Eyebrows under $500: video page" rows={[
                  ["Opened the video page", q.video, 0],
                  ["Pressed play", q.play, q.video],
                  ["Watched 25% (3:26)", q.p25, q.video],
                  ["Watched 50% (6:52)", q.p50, q.video],
                  ["Reached 9:00 (times open)", q.open, q.video],
                  ["Watched 75% (10:17)", q.p75, q.video],
                  ["Booked Quick Start Call", q.booked, q.video],
                ]} />
              </div>
              <div className="mt-4">
                {q.play ? <MinuteChart minutes={d.minutes} /> : <div className="text-xs text-[#697a91]">Nobody pressed play yet in this time.</div>}
              </div>
              <div className="mt-2 text-[11px] text-[#697a91]">
                % = share of the first line of each group. One person = one phone or computer. Counted from 01/01/2027, when the counter started. Tests are left out, and our own phones too once we mark them (open the page link once with ?me=1).
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
