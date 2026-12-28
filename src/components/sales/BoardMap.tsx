"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardFlow as Flow, StageKey, Kind } from "@/lib/board-flow";
import { OFFER_NAMES, type OfferKey } from "@/lib/board-flow-names";
import { StageInfo, STAGE_INFO_CSS } from "./StageInfo";
import { AI_SHORT, coverage, EMAIL_GAP, noReply, onReply, PART, partCoverage } from "@/lib/board-map-ai";
import { BOXES, BH, BW, LINES, MAP_BOTTOM, MAP_TOP, NAME, START_POS, linePath, width } from "@/lib/board-map-layout";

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
const COL = { g: "#16a34a", b: "#dc2626", e: "#9aa4b2" };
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
.bmp .ic{width:34px;height:34px;box-sizing:border-box;border-radius:50%;border:3px solid var(--teal);display:flex;align-items:center;justify-content:center;font-size:16px;line-height:1;padding:0;flex:none}
.bmp .ic span{display:block;line-height:1;width:1em;height:1em;text-align:center}
.bmp .side .ic{border-color:var(--mag)}.bmp .end .ic{border-color:#16a34a}.bmp .out .ic{border-color:#9aa4b2}
.bmp .nm{font-weight:800;font-size:14.5px;flex:1;line-height:1.15}
.bmp button.tot{font-size:26px;font-weight:800;background:none;border:0;color:var(--navy);cursor:pointer;padding:0}
.bmp .goal{font-size:12px;color:#4b5768;margin:4px 0 6px}
.bmp .nums{display:flex;gap:5px}.bmp .nums button{flex:1;border-radius:8px;padding:3px 2px;text-align:center;border:0;cursor:pointer}
.bmp .nums b{display:block;font-size:17px;font-weight:800}.bmp .nums i{font-style:normal;font-size:9.5px;font-weight:700}
.bmp .w{background:#e8edf5;color:#41557a}.bmp .f{background:#e6f4f2;color:var(--teal)}.bmp .n{background:#f3f4f6;color:#6b7280}
.bmp .nums button:hover,.bmp button.tot:hover{outline:2px solid var(--navy)}
.bmp .rp,.bmp .nr{font-size:11.5px;line-height:1.3;margin-top:6px;color:#334155;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.bmp .rp{background:#e6f4f2;border-radius:7px;padding:3px 6px}.bmp .rp.no{background:#fff4e5;color:#92400e}
.bmp .pt{font-size:11px;font-weight:700;color:#b45309;margin-top:3px;line-height:1.25}
.bmp .rp .ag{font-weight:800;color:var(--teal)}
.bmp .nr{padding:0 2px}
.bmp .wrapx{display:block}.bmp .wrapx>.stage{width:100%}
.bmp .cover{margin-top:10px;border:1px solid #e3e8ee;border-radius:14px;background:#fff;padding:8px 14px;font-size:12.5px}.bmp .cover summary{cursor:pointer;font-size:13px;color:#22304f}.bmp .cover[open] summary{margin-bottom:6px}
.bmp .cover h4{margin:0 0 2px;font-size:15px}.bmp .cover .mut{font-size:11.5px}
.bmp .cover li{list-style:none;border-top:1px solid #eef1f4;padding:7px 0}.bmp .cover ul{margin:6px 0 0;padding:0}
.bmp .cover .q{display:inline-block;font-size:10.5px;font-weight:800;color:#92400e;background:#fff4e5;border:1px solid #f5d6a8;border-radius:20px;padding:0 7px;margin-left:4px}

.bmp .bx .band{margin:-10px -12px 8px;padding:6px 12px;border-radius:8px 8px 0 0;font-size:21px;font-weight:900;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bmp .bx .band small{font-size:14px;font-weight:800}
.bmp .band.ai{background:#0f766e;color:#fff}.bmp .band.part{background:#d97706;color:#fff}.bmp .band.none{background:#e5e7eb;color:#6b7280}
.bmp .bx.has-ai{box-shadow:0 0 0 4px #0f766e,0 3px 10px #0000001a}.bmp .bx.has-part{box-shadow:0 0 0 4px #d97706,0 3px 10px #0000001a}
.bmp .legend .box{display:inline-block;width:16px;height:12px;border-radius:3px}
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
const START: Pos = START_POS;
/* His own box layout, kept in this browser (owner 12/23/2026, #124). */
const LAYOUT_KEY = "salesMapLayout:v124";
function savedPos(): Pos {
  try {
    const v = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as Partial<Pos> | null;
    if (!v) return START;
    const out = { ...START };
    for (const k of Object.keys(START) as StageKey[]) { const p = v[k]; if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out[k] = { x: p.x, y: p.y }; }
    return out;
  } catch { return START; }
}
export function BoardMap({ f, preview }: { f: Flow; preview?: { q?: Q; rows?: Row[]; view?: { x: number; y: number; z: number }; height?: number } }) {
  const stage = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos>(START);
  const [moved, setMoved] = useState(false);
  useEffect(() => { if (preview) return; const p = savedPos(); setPos(p); setMoved(p !== START); }, [preview]);
  const keep = (p: Pos) => { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(p)); } catch { /* full or blocked: layout just is not kept */ } };
  const [view, setView] = useState(preview?.view ?? { x: 20, y: 70, z: 0.45 });
  const [grab, setGrab] = useState(false);
  const [q, setQ] = useState<Q | null>(preview?.q ?? null);
  const [rows, setRows] = useState<Row[] | null>(preview?.rows ?? null);
  const drag = useRef<{ mode: "pan" | "box"; k?: StageKey; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number; cx: number; cy: number; vx: number; vy: number } | null>(null);

  const fit = useCallback(() => {
    const el = stage.current; if (!el) return;
    const W = 2140 + 40 + 60, H = MAP_BOTTOM - MAP_TOP + 40; // boxes + the lines that go around them
    // On a phone the whole board is too small to read: start at the beginning
    // of the main road at a readable size; drag / pinch to see the rest.
    if (el.clientWidth < 640) { const z = 0.4; setView({ x: 8, y: 20 - (MAP_TOP + 40) * z, z }); return; }
    const z = Math.min(el.clientWidth / W, (el.clientHeight - 60) / H, 1);
    setView({ x: (el.clientWidth - W * z) / 2 + 60 * z, y: 50 - MAP_TOP * z, z });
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
    try { stage.current?.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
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
  const up = (e: React.PointerEvent) => {
    if (drag.current?.mode === "box" && drag.current.moved) { setMoved(true); setPos((P) => { keep(P); return P; }); } pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null; if (!pts.current.size) { drag.current = null; setGrab(false); } };

  const S = f.stages;
  const pending = f.progress.read < f.progress.total;
  const r = stage.current?.getBoundingClientRect();

  return (
    <div className="bmp">
      <style>{CSS + STAGE_INFO_CSS}</style>
      <div className="sub">Live {new Date(f.checkedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })} PT · refreshes every 30 min · click any number to see the people · read only{pending ? ` · still reading ${f.progress.total - f.progress.read} people` : ""}</div>
      <div className="wrapx">
      <div className={`stage${grab ? " grab" : ""}`} ref={stage} style={preview?.height ? { height: preview.height } : undefined}
        onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="legend">
          <span><i style={{ borderColor: COL.g }} />good step</span>
          <span><i style={{ borderColor: COL.b }} />bad step</span>
          <span><i style={{ borderColor: COL.e, borderTopStyle: "dashed" }} /><b className="long" style={{ fontWeight: 700 }}>follow-up ends, moved on by itself</b><b className="short" style={{ fontWeight: 700 }}>follow-up ends</b></span>
          <span><i className="box" style={{ background: "#0f766e", border: 0 }} />🤖 AI answers her reply</span>
          <span><i className="box" style={{ background: "#d97706", border: 0 }} />AI for part of them</span>
          <span><i className="box" style={{ background: "#e5e7eb", border: 0 }} />no AI</span>
        </div>
        <div className="tools">
          <button type="button" title="Zoom in" onClick={() => zoomAt(1.25, (r?.width ?? 600) / 2, (r?.height ?? 400) / 2)}>＋</button>
          <button type="button" title="Zoom out" onClick={() => zoomAt(1 / 1.25, (r?.width ?? 600) / 2, (r?.height ?? 400) / 2)}>－</button>
          <button type="button" title="Fit the whole board on the screen" onClick={fit}>⤢</button>
          <button type="button" title="Reset layout: put every box back where it started" disabled={!moved} style={moved ? undefined : { opacity: 0.4 }}
            onClick={() => { setPos(START); setMoved(false); try { localStorage.removeItem(LAYOUT_KEY); } catch { /* ignore */ } fit(); }}>↺</button>
        </div>
        <div className="paper" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.z})` }}>
          <svg width={3000} height={1200} style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none" }}>
            <defs>{(Object.keys(COL) as (keyof typeof COL)[]).map((c) => <marker key={c} id={`bmp-${c}`} markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={COL[c]} /></marker>)}</defs>
            {LINES.map((l, i) => {
              const [, , t, c] = l;
              const { d, mid } = linePath(l, pos);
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
              <div key={c.k} className={`bx ${c.kind}${q?.stage === c.k ? " sel" : ""} ${onReply(c.k).agent ? (PART[c.k] ? "has-part" : "has-ai") : "no-ai"}`} style={{ left: p.x, top: p.y, width: width(c.k) }} onPointerDown={(e) => down(e, c.k)}>
                {(() => { const r = onReply(c.k); const part = !!PART[c.k];
                  return <div className={`band ${r.agent ? (part ? "part" : "ai") : "none"}`} title={r.text}>
                    {r.agent ? <>🤖 {AI_SHORT[r.agent] ?? r.agent}{part ? <small> · part only</small> : null}</> : <>🚫 No AI</>}</div>; })()}
                <div className="hd"><div className="ic"><span>{c.ic}</span></div><div className="nm">{c.nm}</div>
                  <button className="tot" onClick={() => open({ stage: c.k, kind: "all", title: `${c.nm} · everyone` })}>{s.total}</button></div>
                <div className="goal">Goal: <b>{c.goal}</b></div>
                {c.k === "closed" ? <div className="nums"><button className="w" onClick={() => open({ stage: c.k, kind: "all", title: `${c.nm} · everyone` })}><b>{s.total}</b><i>signed</i></button></div> : <div className="nums">
                  {(["w", "f", "n"] as Kind[]).map((k) => <button key={k} className={k} onClick={() => open({ stage: c.k, kind: k, title: `${c.nm} · ${KIND_NAME[k]}` })}><b>{s[k]}</b><i>{KIND_NAME[k]}</i></button>)}
                </div>}
                {(() => { const r = onReply(c.k), n = noReply(c.k); return <>
                  <div className={`rp${r.agent ? "" : " no"}`} title={r.text}>💬 <b>If she replies:</b> {r.agent ? <><span className="ag">{r.agent}</span> answers</> : r.text}</div>
                  {PART[c.k] && <div className="pt" title={PART[c.k]!.gap}>⚠ {PART[c.k]!.box}</div>}
                  <div className="nr" title={n}>⏳ <b>No reply:</b> {n}</div></>; })()}
              </div>
            );
          })}
        </div>
        <div className="hint">Drag to move · drag a box to place it (kept after refresh) · pinch or ＋ － to zoom · ⤢ shows it all · ↺ resets the boxes</div>
      </div>
      </div>
      {/* owner 12/28/2026 (299): not beside the map any more; a folded line under it */}
      <details className="cover">
        <summary><b>🤖 AI coverage check</b> <span className="mut">· {coverage().length} stages with no AI, {partCoverage().length + 1} answered only in part · click to open</span></summary>
        <div className="mut">Stages where no AI answers if she replies. For you to decide: each one says what she gets now.</div>
        <ul>{coverage().map((c) => <li key={c.k}><b>{NAME[c.k]}</b><span className="q">needed?</span><div className="mut">{c.why}</div></li>)}</ul>
        <h4 style={{ marginTop: 12 }}>AI answers only part of them</h4>
        <ul>{partCoverage().map((c) => <li key={c.k}><b>{NAME[c.k]}</b><span className="q">needed?</span><div className="mut">{c.why}</div></li>)}
          <li><b>Email replies</b><span className="q">needed?</span><div className="mut">{EMAIL_GAP.replace(/^Email replies, /, "")}</div></li></ul>
        <div className="mut" style={{ marginTop: 6 }}>Part-only counts: Chloe&apos;s live check 12/23.</div>
      </details>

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
