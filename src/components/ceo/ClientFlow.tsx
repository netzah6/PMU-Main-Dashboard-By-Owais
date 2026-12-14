"use client";
import { useEffect, useRef, useState } from "react";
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
   src/lib/ceo-growth.ts) — every client counts, pay-per-appointment too.
   12/14/2026 (owner: "make this more as a graph"): one real chart with axes
   and grid lines — clients as a line, joined / left as up / down bars, and
   the % who left as a line with the 5% goal. Same click-a-month behaviour. */

export type FlowMonth = {
  ym: string; label: string; partial: boolean;
  flow: { activePaid: number; activeCovered: number; joined: string[]; back: string[]; left: string[] };
};

const C = { paid: "#15B7AE", covered: "#bfe6e3", joined: "#22a35a", left: "#e5484d" };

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

      <FlowChart months={shown} ym={ym} onPick={onPick} total={total} joined={joined} left={left} leftPct={leftPct} />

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

/* ── The chart (12/14/2026) ────────────────────────────────────────────────
   Three stacked panels on one month axis, each with its own y-axis (never two
   scales on one panel): clients we had (line), joined / left (bars up / down
   from zero) and % of clients who left (line, green hairline = the 5% goal).
   Drawn in real pixels from the card width, so text never stretches. */

const INK = "#1f3559", MUTED = "#8595a8", GRID = "#eef2f6", AXIS = "#cbd5e1", PICK = "#f2fbfa";
const GOAL_PCT = 5; // owner's churn goal (12/07/2026: "churn down to 5%")

function niceStep(range: number, count: number) {
  const raw = Math.max(range, 1) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

// A bar with a 4px round end at the tip and a square end at the baseline.
function barPath(x: number, w: number, base: number, tip: number) {
  const up = tip < base;
  const h = Math.abs(base - tip);
  const r = Math.min(4, h, w / 2);
  const t = up ? tip + r : tip - r;
  return `M${x},${base} V${t} Q${x},${tip} ${x + r},${tip} H${x + w - r} Q${x + w},${tip} ${x + w},${t} V${base} Z`;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function FlowChart({ months, ym, onPick, total, joined, left, leftPct }: {
  months: FlowMonth[]; ym: string | null; onPick: (ym: string) => void;
  total: (m: FlowMonth) => number; joined: (m: FlowMonth) => number; left: (m: FlowMonth) => number;
  leftPct: (m: FlowMonth) => number | null;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const W = Math.max(300, width);
  const narrow = W < 520;
  const PAD_L = narrow ? 28 : 54, PAD_R = 8;
  const n = Math.max(1, months.length);
  const band = (W - PAD_L - PAD_R) / n;
  const cx = (i: number) => PAD_L + band * (i + 0.5);
  const fs = narrow ? 10 : 12;      // value labels
  const axisFs = narrow ? 9 : 11;   // axis ticks

  // Panel layout: a title line, then the plot (with room for labels inside).
  const TITLE = 20, GAP = 10;
  const A = { top: 0, h: narrow ? 96 : 110 };
  const B = { top: A.top + TITLE + A.h + GAP, h: narrow ? 120 : 136 };
  const Cp = { top: B.top + TITLE + B.h + GAP, h: narrow ? 84 : 100 };
  const X_AXIS = 22;
  const H = Cp.top + TITLE + Cp.h + X_AXIS;

  // A · clients we had — y from a round number below the lowest month.
  const tot = months.map(total);
  const aStep = niceStep(Math.max(...tot) - Math.min(...tot) || Math.max(...tot), 2);
  const aLo = Math.max(0, Math.floor(Math.min(...tot) / aStep) * aStep - aStep);
  const aHi = Math.ceil(Math.max(...tot) / aStep) * aStep;
  const aY0 = A.top + TITLE + 16, aY1 = A.top + TITLE + A.h; // 16px headroom for labels
  const ay = (v: number) => aY1 - ((v - aLo) / (aHi - aLo || 1)) * (aY1 - aY0);
  const aTicks: number[] = []; for (let v = aLo; v <= aHi + 1e-9; v += aStep) aTicks.push(v);

  // B · joined up / left down from one zero line.
  const maxMove = Math.max(1, ...months.map((m) => Math.max(joined(m), left(m))));
  const bStep = niceStep(maxMove, 2);
  const bHi = Math.ceil(maxMove / bStep) * bStep;
  const bMid = B.top + TITLE + B.h / 2;
  const bHalf = B.h / 2 - 16; // 16px for the tip labels
  const by = (v: number) => bMid - (v / bHi) * bHalf;
  const bTicks: number[] = []; for (let v = -bHi; v <= bHi + 1e-9; v += bStep) bTicks.push(v);
  const barW = Math.min(24, band * 0.42);

  // C · % of clients who left.
  const pcts = months.map(leftPct);
  const maxPct = Math.max(GOAL_PCT + 1, ...pcts.map((p) => p ?? 0));
  const cStep = niceStep(maxPct, 2);
  const cHi = Math.ceil(maxPct / cStep) * cStep;
  const cY0 = Cp.top + TITLE + 14, cY1 = Cp.top + TITLE + Cp.h;
  const cy = (v: number) => cY1 - (v / cHi) * (cY1 - cY0);
  const cTicks: number[] = []; for (let v = 0; v <= cHi + 1e-9; v += cStep) cTicks.push(v);

  const linePath = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
  const aPts = months.map((m, i) => ({ x: cx(i), y: ay(total(m)) }));
  const cPts = months.map((m, i) => (pcts[i] == null ? null : { x: cx(i), y: cy(pcts[i] as number) }));
  const cDrawn = cPts.filter((p): p is { x: number; y: number } => !!p);

  const title = (y: number, text: string) => (
    <text x={0} y={y + 13} fontSize={narrow ? 10 : 11} fontWeight={600} fill={MUTED} style={{ textTransform: "uppercase", letterSpacing: "0.04em" }}>{text}</text>
  );
  const gridLine = (y: number, label: string, key: string, strong = false) => (
    <g key={key}>
      <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke={strong ? AXIS : GRID} strokeWidth={1} />
      <text x={PAD_L - 6} y={y + 3.5} fontSize={axisFs} textAnchor="end" fill={MUTED} style={{ fontVariantNumeric: "tabular-nums" }}>{label}</text>
    </g>
  );

  const hm = hover != null ? months[hover] : null;
  const tipW = 200;
  // Beside the hovered month (right side, or left near the edge), never on top of its own marks.
  const tipLeft = hover == null ? 0
    : cx(hover) + band / 2 + tipW + 4 <= W ? cx(hover) + band / 2 + 4 : Math.max(0, cx(hover) - band / 2 - tipW - 4);

  return (
    <div ref={ref} className="relative w-full select-none">
      {width > 0 && (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img"
          aria-label={`Clients by month: ${months.map((m) => `${m.label} ${total(m)} clients, ${joined(m)} joined, ${left(m)} left`).join("; ")}`}
          onMouseLeave={() => setHover(null)}>
          {/* picked month */}
          {months.map((m, i) => m.ym === ym && (
            <rect key={`pick-${m.ym}`} x={cx(i) - band / 2 + 2} y={0} width={band - 4} height={H - 4} rx={6} fill={PICK} />
          ))}
          {hover != null && months[hover].ym !== ym && (
            <rect x={cx(hover) - band / 2 + 2} y={0} width={band - 4} height={H - 4} rx={6} fill="#f8fbfd" />
          )}

          {/* A · clients */}
          {title(A.top, "Clients we had")}
          {aTicks.map((v) => gridLine(ay(v), String(v), `a${v}`))}
          <path d={linePath(aPts)} fill="none" stroke={C.paid} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {months.map((m, i) => (
            <g key={`a-${m.ym}`}>
              <circle cx={aPts[i].x} cy={aPts[i].y} r={4} fill={m.partial ? "#fff" : C.paid} stroke={m.partial ? C.paid : "#fff"} strokeWidth={2} />
              <text x={aPts[i].x} y={aPts[i].y - 9} fontSize={fs} fontWeight={700} textAnchor="middle" fill={INK}>{total(m)}</text>
            </g>
          ))}

          {/* B · joined / left */}
          {title(B.top, "Joined (up) and left (down)")}
          {bTicks.map((v) => gridLine(by(v), String(Math.abs(v)), `b${v}`, v === 0))}
          {months.map((m, i) => {
            const j = joined(m), l = left(m), x = cx(i) - barW / 2;
            return (
              <g key={`b-${m.ym}`} opacity={m.partial ? 0.6 : 1}>
                {j > 0 && <path d={barPath(x, barW, bMid - 1, by(j))} fill={C.joined} />}
                {l > 0 && <path d={barPath(x, barW, bMid + 1, by(-l))} fill={C.left} />}
                <text x={cx(i)} y={by(j) - 5} fontSize={fs} fontWeight={700} textAnchor="middle" fill={INK}>+{j}</text>
                <text x={cx(i)} y={by(-l) + fs + 3} fontSize={fs} fontWeight={700} textAnchor="middle" fill={INK}>−{l}</text>
              </g>
            );
          })}

          {/* C · % who left, with the goal */}
          {title(Cp.top, `% of clients who left · goal ${GOAL_PCT}%`)}
          {cTicks.map((v) => gridLine(cy(v), `${v}%`, `c${v}`, v === 0))}
          {/* the goal line is named on the axis ("goal 5%"), so it never relies on its colour */}
          <line x1={PAD_L} x2={W - PAD_R} y1={cy(GOAL_PCT)} y2={cy(GOAL_PCT)} stroke={C.joined} strokeWidth={1.5} />
          <text x={PAD_L - 6} y={cy(GOAL_PCT) + 3.5} fontSize={axisFs} fontWeight={700} textAnchor="end" fill={INK}>{narrow ? `${GOAL_PCT}%` : `goal ${GOAL_PCT}%`}</text>
          {cDrawn.length > 1 && <path d={linePath(cDrawn)} fill="none" stroke={C.left} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {months.map((m, i) => cPts[i] && (
            <g key={`c-${m.ym}`}>
              <circle cx={cPts[i]!.x} cy={cPts[i]!.y} r={4} fill={m.partial ? "#fff" : C.left} stroke={m.partial ? C.left : "#fff"} strokeWidth={2} />
              <text x={cPts[i]!.x} y={cPts[i]!.y - 9} fontSize={fs} fontWeight={700} textAnchor="middle" fill={INK}>{pcts[i]}%</text>
            </g>
          ))}

          {/* months */}
          {months.map((m, i) => (
            <text key={`x-${m.ym}`} x={cx(i)} y={H - 6} fontSize={narrow ? 11 : 13} textAnchor="middle"
              fontWeight={m.ym === ym ? 700 : 500} fill={m.ym === ym ? "#0f8f88" : "#34568a"}>
              {m.label.slice(0, 3)}{m.partial ? "*" : ""}
            </text>
          ))}

          {/* click / hover areas, one per month, the full height */}
          {months.map((m, i) => (
            <rect key={`hit-${m.ym}`} x={cx(i) - band / 2} y={0} width={band} height={H} fill="transparent"
              className="cursor-pointer outline-none" role="button" tabIndex={0}
              aria-label={`${m.label}: ${total(m)} clients, ${joined(m)} joined, ${left(m)} left`}
              aria-pressed={m.ym === ym}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              onClick={() => onPick(m.ym)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(m.ym); } }} />
          ))}
        </svg>
      )}

      {/* hover card — every number is also on the chart, this only adds the paid split */}
      {hm && !narrow && (
        <div className="pointer-events-none absolute z-10 rounded-lg border border-[#e4ebf2] bg-white px-2.5 py-2 text-[12px] leading-snug"
          style={{ left: tipLeft, top: B.top + TITLE, width: tipW, boxShadow: "var(--shadow-md)" }}>
          <p className="font-semibold text-[#1f3559] mb-0.5">{hm.label}{hm.partial ? " (so far)" : ""}</p>
          <p><b className="text-[#1f3559]">{total(hm)}</b> <span className="text-[#697a91]">clients ({hm.flow.activePaid} paid, {hm.flow.activeCovered} no payment that month)</span></p>
          <p><b className="text-[#1f3559]">+{joined(hm)}</b> <span className="text-[#697a91]">joined{hm.flow.back.length ? ` (${hm.flow.back.length} came back)` : ""}</span></p>
          <p><b className="text-[#1f3559]">−{left(hm)}</b> <span className="text-[#697a91]">left{leftPct(hm) != null ? ` · ${leftPct(hm)}% of clients` : ""}</span></p>
          <p className="text-[#8595a8] mt-0.5">Click to see the names</p>
        </div>
      )}
    </div>
  );
}
