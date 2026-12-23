"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardFlow as Flow, StageKey, Kind } from "@/lib/board-flow";
import { OFFER_NAMES, type OfferKey } from "@/lib/board-flow-names";
import { StageInfo, STAGE_INFO_CSS } from "./StageInfo";

/* Sales tab "Sales board as a map" (owner 12/23/2026, INBOX #113): the same live
   sales board (app_settings "board_flow", Ben's src/lib/board-flow.ts) drawn
   like the CloseBot canvas: stage boxes joined by lines to where people can go
   next. Green = a good step, red = a bad step, grey dashed = her follow-up ends
   and the automation moves her on by itself. Drag the paper to move around,
   drag a box to move it (only on this screen, nothing is saved), wheel / pinch /
   + − to zoom. A click on a number lists the people, exactly like the list view.
   12/23/2026 (#119): discovery call booked/confirmed can go to Disqualified (not a fit)
   and straight to Quick Start (under $400); Strategy call comes only after the demo
   (no-show there → Long term follow-up).
   VIEW ONLY: reads, sends nothing, moves nobody. The list view stays one click
   away (BoardViews below).

   Where the lines come from:
     - Ben's board arrows (the main road and the side roads);
     - the "moved to" steps in the live automations (STAGE_TEXTS, read 12/23/2026):
       every follow-up that ends hands her to Long term follow-up, Call held no
       demo hands her to Short term follow-up, Hot Leads go to Long term after 3 days;
     - the stage goals (rebook the call, rebook the demo, book the call): those
       lines show where she goes when the goal is met. */

const LOC = "SfpNMJ5YU9lBkxss47lK";
const BW = 270, BH = 152;
type Box = { k: StageKey; ic: string; nm: string; goal: string; ai: "y" | "n" | "q"; x: number; y: number; kind: "main" | "side" | "end" | "out"; wide?: boolean };
const BOXES: Box[] = [
  { k: "new", ic: "🚨", nm: "New Leads", goal: "Book the discovery call", ai: "y", x: 0, y: 0, kind: "main" },
  { k: "req", ic: "👀", nm: "Discovery call booked", goal: "She confirms", ai: "n", x: 360, y: 0, kind: "main" },
  { k: "conf", ic: "📞", nm: "Discovery call confirmed", goal: "She shows up", ai: "n", x: 720, y: 0, kind: "main" },
  { k: "demo", ic: "✅", nm: "Demo booked", goal: "She shows up", ai: "n", x: 1080, y: 0, kind: "main" },
  { k: "paid", ic: "💰", nm: "Paid deposit", goal: "She signs", ai: "n", x: 1440, y: 0, kind: "main" },
  { k: "closed", ic: "🎉", nm: "Signed client", goal: "Done ✔", ai: "n", x: 1800, y: 0, kind: "end" },
  { k: "short", ic: "⏳", nm: "Short term follow-up", goal: "Book the discovery call", ai: "y", x: 0, y: 270, kind: "side" },
  { k: "dns", ic: "👎", nm: "Missed discovery call", goal: "Rebook the call", ai: "y", x: 360, y: 270, kind: "side" },
  { k: "dconv", ic: "☹️", nm: "Call held, no demo", goal: "Book the demo", ai: "y", x: 720, y: 270, kind: "side" },
  { k: "mns", ic: "👎", nm: "Missed demo", goal: "Rebook the demo", ai: "y", x: 1080, y: 270, kind: "side" },
  { k: "sdc", ic: "😭", nm: "Showed, didn't sign", goal: "Close the sale", ai: "q", x: 1440, y: 270, kind: "side" },
  { k: "qs", ic: "⚡", nm: "Quick Start call booked", goal: "She shows up", ai: "n", x: 1080, y: -260, kind: "side" },
  { k: "hot", ic: "🔥", nm: "Hot Leads", goal: "Book the discovery call", ai: "y", x: 0, y: 540, kind: "side" },
  { k: "dcan", ic: "❌", nm: "Cancelled discovery call", goal: "Rebook the call", ai: "y", x: 360, y: 540, kind: "side" },
  { k: "mcan", ic: "❌", nm: "Cancelled demo", goal: "Rebook the demo", ai: "y", x: 1080, y: 540, kind: "side" },
  { k: "dcfu", ic: "🫠", nm: "Didn't sign · follow-up", goal: "Close the sale", ai: "q", x: 1440, y: 540, kind: "side" },
  { k: "money", ic: "🤷🏻‍♀️", nm: "No money now", goal: "Close later", ai: "q", x: 1800, y: 270, kind: "side" },
  { k: "strat", ic: "🔕", nm: "Strategy call booked", goal: "She shows up", ai: "n", x: 1440, y: -260, kind: "side" },
  { k: "dq", ic: "🛑", nm: "Disqualified", goal: "Not a fit", ai: "n", x: 360, y: -260, kind: "out" },
  { k: "ltn", ic: "⏰", nm: "Long term follow-up", goal: "Come back later", ai: "n", x: 720, y: 830, kind: "side", wide: true },
];
const NAME = Object.fromEntries(BOXES.map((b) => [b.k, b.nm])) as Record<StageKey, string>;

/* g = good step, b = bad step, e = her follow-up ends → moved on by the automation */
type Line = [StageKey, StageKey, string, "g" | "b" | "e"];
const LINES: Line[] = [
  ["new", "req", "books the call", "g"], ["req", "conf", "confirms", "g"], ["conf", "demo", "books the demo", "g"], ["demo", "paid", "pays", "g"], ["paid", "closed", "signs", "g"],
  ["new", "short", "no booking", "b"], ["new", "dq", "not a fit", "b"],
  ["req", "dns", "no-show", "b"], ["req", "dcan", "cancels", "b"], ["conf", "dconv", "no demo", "b"],
  ["demo", "mns", "no-show", "b"], ["demo", "mcan", "cancels", "b"], ["demo", "sdc", "showed, no sale", "b"],
  ["sdc", "dcfu", "follow-up", "b"], ["sdc", "money", "no money", "b"],
  ["short", "req", "books", "g"], ["hot", "req", "books", "g"], ["dns", "req", "rebooks", "g"], ["dcan", "req", "rebooks", "g"],
  ["dconv", "demo", "books demo", "g"], ["mns", "demo", "rebooks", "g"], ["mcan", "demo", "rebooks", "g"],
  ["demo", "strat", "strategy call", "g"], ["strat", "paid", "pays", "g"], ["strat", "closed", "signs", "g"], ["strat", "ltn", "no-show", "b"],
  ["req", "dq", "not a fit", "b"], ["conf", "dq", "not a fit", "b"], ["req", "qs", "under $400 → Quick Start", "g"], ["conf", "qs", "under $400 → Quick Start", "g"],
  ["money", "qs", "Quick Start", "g"], ["qs", "closed", "signs", "g"],
  ["dconv", "short", "", "e"], ["short", "ltn", "", "e"], ["hot", "ltn", "3 days quiet", "e"], ["dns", "ltn", "", "e"], ["dcan", "ltn", "", "e"],
  ["mns", "ltn", "", "e"], ["mcan", "ltn", "", "e"], ["dcfu", "ltn", "", "e"], ["money", "ltn", "", "e"],
];
const COL = { g: "#16a34a", b: "#dc2626", e: "#9aa4b2" };
const AIB = { y: <span className="ai y">AI answers</span>, n: <span className="ai n">no AI</span>, q: <span className="ai q">AI only in Quick Start offer</span> };
const KIND_NAME: Record<Kind | "all", string> = { w: "waiting", f: "in a follow-up", n: "no follow-up", all: "all" };

const CSS = `
.bmp{--teal:#1f8a80;--mag:#b8226b;--navy:#22304f;--mut:#7a8597;color:var(--navy);font-size:14px;line-height:1.3;margin:14px 0}
.bmp .stage{position:relative;height:78vh;min-height:440px;border:1px solid #e3e8ee;border-radius:14px;overflow:hidden;touch-action:none;cursor:grab;
  background-color:#f7f9fb;background-image:radial-gradient(#d5dce5 1.2px,transparent 1.2px);background-size:22px 22px}
.bmp .stage.grab{cursor:grabbing}
.bmp .paper{position:absolute;left:0;top:0;transform-origin:0 0}
.bmp .bx{position:absolute;width:${BW}px;height:${BH}px;background:#fff;border:1px solid #dfe5ec;border-radius:14px;padding:10px 12px;box-shadow:0 3px 10px #0000001a;border-top:6px solid var(--teal);user-select:none}
.bmp .bx.side{border-top-color:var(--mag)}.bmp .bx.end{border-top-color:#16a34a}.bmp .bx.out{border-top-color:#9aa4b2}
.bmp .bx.sel{outline:3px solid var(--navy)}
.bmp .hd{display:flex;align-items:center;gap:8px;cursor:move}
.bmp .ic{width:34px;height:34px;border-radius:50%;border:3px solid var(--teal);display:flex;align-items:center;justify-content:center;font-size:16px;flex:none}
.bmp .side .ic{border-color:var(--mag)}.bmp .end .ic{border-color:#16a34a}.bmp .out .ic{border-color:#9aa4b2}
.bmp .nm{font-weight:800;font-size:14.5px;flex:1;line-height:1.15}
.bmp button.tot{font-size:26px;font-weight:800;background:none;border:0;color:var(--navy);cursor:pointer;padding:0}
.bmp .goal{font-size:12px;color:#4b5768;margin:4px 0 6px}
.bmp .nums{display:flex;gap:5px}.bmp .nums button{flex:1;border-radius:8px;padding:3px 2px;text-align:center;border:0;cursor:pointer}
.bmp .nums b{display:block;font-size:17px;font-weight:800}.bmp .nums i{font-style:normal;font-size:9.5px;font-weight:700}
.bmp .w{background:#e8edf5;color:#41557a}.bmp .f{background:#e6f4f2;color:var(--teal)}.bmp .n{background:#f3f4f6;color:#6b7280}
.bmp .nums button:hover,.bmp button.tot:hover{outline:2px solid var(--navy)}
.bmp .ai{position:absolute;right:10px;bottom:-11px;font-size:10.5px;font-weight:800;border-radius:20px;padding:2px 8px}
.bmp .ai.y{background:var(--teal);color:#fff}.bmp .ai.n{background:#eef1f4;color:#8a94a3;border:1px solid #dfe5ec}.bmp .ai.q{background:#e6f4f2;color:var(--teal);border:1px solid #a9d9d3}
.bmp .tools{position:absolute;right:12px;top:12px;display:flex;flex-direction:column;gap:6px;z-index:2}
.bmp .tools button{width:38px;height:38px;border-radius:10px;border:1px solid #dfe5ec;background:#fff;font-size:18px;font-weight:800;color:var(--navy);cursor:pointer;box-shadow:0 2px 6px #0000001a}
.bmp .legend{position:absolute;left:12px;top:12px;z-index:2;background:#ffffffee;border:1px solid #e3e8ee;border-radius:10px;padding:6px 10px;font-size:12px;display:flex;gap:12px;flex-wrap:wrap;max-width:calc(100% - 80px)}
.bmp .legend span{display:inline-flex;align-items:center;gap:5px;font-weight:700}
.bmp .legend i{display:inline-block;width:22px;height:0;border-top:3px solid}
@media (max-width:640px){.bmp .stage{height:70vh}.bmp .legend{font-size:10.5px;gap:8px;padding:4px 8px;top:auto;bottom:34px}.bmp .legend .long{display:none}.bmp .tools button{width:34px;height:34px}.bmp .hint{font-size:10.5px}}
.bmp .legend .short{display:none}@media (max-width:640px){.bmp .legend .short{display:inline}}
.bmp .hint{position:absolute;left:12px;bottom:10px;z-index:2;font-size:11.5px;color:var(--mut);background:#ffffffcc;border-radius:8px;padding:2px 8px}
.bmp .panel{margin-top:10px;border:1px solid #e3e8ee;border-radius:14px;background:#fff;padding:14px 16px}
.bmp .panel h4{margin:0 0 8px;font-size:16px}
.bmp table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}.bmp th{text-align:left;color:var(--mut);font-size:11px;text-transform:uppercase;letter-spacing:.06em;padding:4px 6px}
.bmp td{border-top:1px solid #eef1f4;padding:6px;vertical-align:top}.bmp td a{color:var(--navy);font-weight:700}
.bmp .x{float:right;border:0;background:#eef1f4;border-radius:8px;padding:2px 10px;cursor:pointer}
.bmp .mut{color:var(--mut)}
.bmp .sub{font-size:12.5px;color:var(--mut);margin:0 0 6px}
`;

const d8 = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Los_Angeles" }) : "");
type Row = { id: string; n: string; s: StageKey | "off"; k: Kind; call?: string; lo?: string; li?: string; lb?: string; nx?: string | null; of?: { o: OfferKey; st: string; nx?: { n: number; at: string } | null }[] };
type Q = { stage: StageKey; kind: Kind | "all"; title: string };
type Pos = Record<StageKey, { x: number; y: number }>;
const START: Pos = Object.fromEntries(BOXES.map((b) => [b.k, { x: b.x, y: b.y }])) as Pos;
const width = (k: StageKey) => (BOXES.find((b) => b.k === k)?.wide ? BW * 2 + 90 : BW);

/** The line between two boxes: from the side that faces the other box. */
function path(a: { x: number; y: number; w: number }, b: { x: number; y: number; w: number }) {
  const ac = { x: a.x + a.w / 2, y: a.y + BH / 2 }, bc = { x: b.x + b.w / 2, y: b.y + BH / 2 };
  const dx = bc.x - ac.x, dy = bc.y - ac.y;
  let p1, p2, c1, c2;
  if (Math.abs(dx) * 0.6 > Math.abs(dy)) {
    const s = dx > 0 ? 1 : -1;
    p1 = { x: s > 0 ? a.x + a.w : a.x, y: ac.y + (dy > 0 ? 18 : dy < 0 ? -18 : 0) }; p2 = { x: s > 0 ? b.x : b.x + b.w, y: bc.y + (dy > 0 ? -18 : dy < 0 ? 18 : 0) };
    const m = Math.max(40, Math.abs(p2.x - p1.x) / 2); c1 = { x: p1.x + s * m, y: p1.y }; c2 = { x: p2.x - s * m, y: p2.y };
  } else {
    const s = dy > 0 ? 1 : -1;
    const off = dx > 0 ? 40 : dx < 0 ? -40 : 0;
    p1 = { x: ac.x + off, y: s > 0 ? a.y + BH : a.y }; p2 = { x: bc.x - off, y: s > 0 ? b.y : b.y + BH };
    const m = Math.max(40, Math.abs(p2.y - p1.y) / 2); c1 = { x: p1.x, y: p1.y + s * m }; c2 = { x: p2.x, y: p2.y - s * m };
  }
  // point on the curve at t = 0.5 for the label
  const mid = { x: (p1.x + 3 * c1.x + 3 * c2.x + p2.x) / 8, y: (p1.y + 3 * c1.y + 3 * c2.y + p2.y) / 8 };
  return { d: `M${p1.x},${p1.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`, mid };
}

export function BoardMap({ f, preview }: { f: Flow; preview?: { q?: Q; rows?: Row[]; view?: { x: number; y: number; z: number }; height?: number } }) {
  const stage = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos>(START);
  const [view, setView] = useState(preview?.view ?? { x: 20, y: 70, z: 0.45 });
  const [grab, setGrab] = useState(false);
  const [q, setQ] = useState<Q | null>(preview?.q ?? null);
  const [rows, setRows] = useState<Row[] | null>(preview?.rows ?? null);
  const drag = useRef<{ mode: "pan" | "box"; k?: StageKey; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number; cx: number; cy: number; vx: number; vy: number } | null>(null);

  const fit = useCallback(() => {
    const el = stage.current; if (!el) return;
    const W = 1800 + BW + 40, H = 260 + 830 + BH + 40;
    // On a phone the whole board is too small to read: start at the beginning
    // of the main road at a readable size; drag / pinch to see the rest.
    if (el.clientWidth < 640) { const z = 0.4; setView({ x: 8, y: 20 + 260 * z, z }); return; }
    const z = Math.min(el.clientWidth / W, (el.clientHeight - 60) / H, 1);
    setView({ x: (el.clientWidth - W * z) / 2 + 20 * z, y: 56 + 260 * z, z });
  }, []);
  useEffect(() => {
    const el = stage.current; if (!el || preview?.view) return;
    let done = false; // fit once, when the screen has its real size
    const ro = new ResizeObserver(() => { if (!done && el.clientWidth > 0) { done = true; fit(); } }); ro.observe(el); return () => ro.disconnect();
  }, [fit, preview?.view]);

  useEffect(() => {
    if (!q || preview) return; setRows(null);
    const p = new URLSearchParams({ stage: q.stage, kind: q.kind });
    fetch(`/api/sales/board-flow?${p}`).then((r) => r.json()).then((d) => setRows(d.people ?? [])).catch(() => setRows([]));
  }, [q, preview]);
  const open = (x: Q) => { setQ(x); setTimeout(() => document.getElementById("bmp-list")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };

  const zoomAt = (factor: number, cx: number, cy: number) => setView((v) => {
    const z = Math.min(2, Math.max(0.15, v.z * factor));
    return { z, x: cx - ((cx - v.x) * z) / v.z, y: cy - ((cy - v.y) * z) / v.z };
  });
  useEffect(() => {
    const el = stage.current; if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top); };
    el.addEventListener("wheel", wheel, { passive: false }); return () => el.removeEventListener("wheel", wheel);
  }, []);

  const down = (e: React.PointerEvent, k?: StageKey) => {
    if ((e.target as HTMLElement).closest("button")) return; // numbers stay clickable
    e.stopPropagation();
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stage.current?.setPointerCapture(e.pointerId);
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()]; const r = stage.current!.getBoundingClientRect();
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), z: view.z, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, vx: view.x, vy: view.y };
      drag.current = null; return;
    }
    drag.current = k ? { mode: "box", k, sx: e.clientX, sy: e.clientY, ox: pos[k].x, oy: pos[k].y, moved: false } : { mode: "pan", sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
    setGrab(true);
  };
  const move = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = pinch.current;
    if (p && pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      const z = Math.min(2, Math.max(0.15, (p.z * Math.hypot(a.x - b.x, a.y - b.y)) / p.d));
      setView({ z, x: p.cx - ((p.cx - p.vx) * z) / p.z, y: p.cy - ((p.cy - p.vy) * z) / p.z }); return;
    }
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.mode === "pan") setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (d.k) { const k = d.k; setPos((P) => ({ ...P, [k]: { x: d.ox + dx / view.z, y: d.oy + dy / view.z } })); }
  };
  const up = (e: React.PointerEvent) => { pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null; if (!pts.current.size) { drag.current = null; setGrab(false); } };

  const S = f.stages;
  const box = (k: StageKey) => ({ ...pos[k], w: width(k) });
  const pending = f.progress.read < f.progress.total;
  const r = stage.current?.getBoundingClientRect();

  return (
    <div className="bmp">
      <style>{CSS + STAGE_INFO_CSS}</style>
      <div className="sub">Live {new Date(f.checkedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })} PT · refreshes every 30 min · click any number to see the people · read only{pending ? ` · still reading ${f.progress.total - f.progress.read} people` : ""}</div>
      <div className={`stage${grab ? " grab" : ""}`} ref={stage} style={preview?.height ? { height: preview.height } : undefined}
        onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="legend">
          <span><i style={{ borderColor: COL.g }} />good step</span>
          <span><i style={{ borderColor: COL.b }} />bad step</span>
          <span><i style={{ borderColor: COL.e, borderTopStyle: "dashed" }} /><b className="long" style={{ fontWeight: 700 }}>follow-up ends, moved on by itself</b><b className="short" style={{ fontWeight: 700 }}>follow-up ends</b></span>
        </div>
        <div className="tools">
          <button type="button" title="Zoom in" onClick={() => zoomAt(1.25, (r?.width ?? 600) / 2, (r?.height ?? 400) / 2)}>＋</button>
          <button type="button" title="Zoom out" onClick={() => zoomAt(1 / 1.25, (r?.width ?? 600) / 2, (r?.height ?? 400) / 2)}>－</button>
          <button type="button" title="Fit the whole board on the screen and put the boxes back" onClick={() => { setPos(START); fit(); }}>⤢</button>
        </div>
        <div className="paper" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.z})` }}>
          <svg width={3000} height={1200} style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none" }}>
            <defs>{(Object.keys(COL) as (keyof typeof COL)[]).map((c) => <marker key={c} id={`bmp-${c}`} markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={COL[c]} /></marker>)}</defs>
            {LINES.map(([a, b, t, c], i) => {
              const { d, mid } = path(box(a), box(b));
              return <g key={i}>
                <path d={d} stroke={COL[c]} strokeWidth={c === "e" ? 2 : 3} strokeDasharray={c === "e" ? "7 6" : undefined} fill="none" markerEnd={`url(#bmp-${c})`} opacity={c === "e" ? 0.8 : 1} />
                {t && <><rect x={mid.x - t.length * 3.4 - 7} y={mid.y - 10} width={t.length * 6.8 + 14} height={20} rx={10} fill="#fff" stroke={COL[c]} strokeWidth={1.5} />
                  <text x={mid.x} y={mid.y + 4} textAnchor="middle" fontSize={11.5} fontWeight={800} fill={COL[c]}>{t}</text></>}
              </g>;
            })}
          </svg>
          {BOXES.map((c) => {
            const s = S[c.k]; const p = pos[c.k];
            return (
              <div key={c.k} className={`bx ${c.kind}${q?.stage === c.k ? " sel" : ""}`} style={{ left: p.x, top: p.y, width: width(c.k) }} onPointerDown={(e) => down(e, c.k)}>
                <div className="hd"><div className="ic">{c.ic}</div><div className="nm">{c.nm}</div>
                  <button className="tot" onClick={() => open({ stage: c.k, kind: "all", title: `${c.nm} · everyone` })}>{s.total}</button></div>
                <div className="goal">Goal: <b>{c.goal}</b></div>
                {c.k === "closed" ? <div className="nums"><button className="w" onClick={() => open({ stage: c.k, kind: "all", title: `${c.nm} · everyone` })}><b>{s.total}</b><i>signed</i></button></div> : <div className="nums">
                  {(["w", "f", "n"] as Kind[]).map((k) => <button key={k} className={k} onClick={() => open({ stage: c.k, kind: k, title: `${c.nm} · ${KIND_NAME[k]}` })}><b>{s[k]}</b><i>{KIND_NAME[k]}</i></button>)}
                </div>}
                {AIB[c.ai]}
              </div>
            );
          })}
        </div>
        <div className="hint">Drag to move · pinch or ＋ － to zoom · ⤢ shows it all</div>
      </div>

      {q && (
        <div className="panel" id="bmp-list">
          <h4>{q.title} {rows && <span className="mut">· {rows.length}</span>} <button className="x" onClick={() => setQ(null)}>close</button></h4>
          <StageInfo key={q.stage} stage={q.stage} />
          {!rows ? <div className="mut">Loading…</div> : !rows.length ? <div className="mut">Nobody here.</div> : (
            <table><thead><tr><th>Name</th><th>Stage</th><th>Last text sent</th><th>Last reply</th><th>What comes next</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={`${r.id}${r.s}`}>
                  <td><a href={`https://app.gohighlevel.com/v2/location/${LOC}/contacts/detail/${r.id}`} target="_blank" rel="noreferrer">{r.n || "(no name)"}</a></td>
                  <td>{r.s === "off" ? <span className="mut">not on the sales board</span> : NAME[r.s]}<div className="mut">{KIND_NAME[r.k]}</div></td>
                  <td>{d8(r.lo) || <span className="mut">none</span>}</td>
                  <td>{r.li ? <>{d8(r.li)} <span className="mut">“{r.lb}”</span></> : <span className="mut">never</span>}</td>
                  <td>
                    {(r.of ?? []).map((x) => <div key={x.o}><b>{x.nx ? <>{OFFER_NAMES[x.o].split(" · ")[0]} text {x.nx.n} ~{d8(x.nx.at)}{Date.parse(x.nx.at) < Date.now() ? <span className="mut"> (due, not sent yet)</span> : null}</> : <span className="mut">{OFFER_NAMES[x.o].split(" · ")[0]}: no more offer texts</span>}</b></div>)}
                    <div className={r.of?.length ? "mut" : ""}>{r.k === "w" && r.call ? <>call on {d8(r.call)}</> : r.nx ? <>stage: next message ~{d8(r.nx)} (expected)</> : <>stage: nothing</>}</div>
                  </td>
                </tr>))}</tbody></table>
          )}
        </div>
      )}
    </div>
  );
}
