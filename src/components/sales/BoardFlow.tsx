"use client";
import { useEffect, useRef, useState } from "react";
import type { BoardFlow as Flow, StageKey, Kind } from "@/lib/board-flow";
import { OFFER_NAMES, STEP_NAMES, type OfferKey } from "@/lib/board-flow-names";
import { StageInfo, STAGE_INFO_CSS } from "./StageInfo";

/* Sales tab "Sales board in order" (owner 12/22/2026, INBOX #77 + #83 + #84).
   Same look as the 12/22 picture. Numbers refresh every 30 min. A click on any
   number lists those people. Offer chips show where each running offer's
   people stand. Read only. Admins only. */

const LOC = "SfpNMJ5YU9lBkxss47lK";
const W = 2540, CH = 222;
type Card = { k: StageKey; ic: string; nm: string; goal: string; fu: string; ai: "y" | "n" | "q"; x: number; y: number; kind: "main" | "side" | "end" | "out"; nofu?: boolean };
const CARDS: Card[] = [
  { k: "new", ic: "🚨", nm: "New Leads", goal: "Book the discovery call", fu: "Day-1 texts · 1 day", ai: "y", x: 40, y: 150, kind: "main" },
  { k: "req", ic: "👀", nm: "Discovery call booked", goal: "She confirms", fu: "Call reminders · until the call", ai: "n", x: 400, y: 150, kind: "main" },
  { k: "conf", ic: "📞", nm: "Discovery call confirmed", goal: "She shows up", fu: "Call reminders · until the call", ai: "n", x: 760, y: 150, kind: "main" },
  { k: "demo", ic: "✅", nm: "Demo booked", goal: "She shows up", fu: "Demo reminders · until the demo", ai: "n", x: 1120, y: 150, kind: "main" },
  { k: "paid", ic: "💰", nm: "Paid deposit", goal: "She signs", fu: "", ai: "n", x: 1480, y: 150, kind: "main", nofu: true },
  { k: "closed", ic: "🎉", nm: "Signed client", goal: "Done ✔", fu: "Welcome text + email · day 0", ai: "n", x: 1840, y: 150, kind: "end" },
  { k: "short", ic: "⏳", nm: "Short term follow-up", goal: "Book the discovery call", fu: "Texts + emails · 5 days, then emails to day 101", ai: "y", x: 40, y: 430, kind: "side" },
  { k: "dns", ic: "👎", nm: "Missed discovery call", goal: "Rebook the call", fu: "Texts + emails · 90 days", ai: "y", x: 400, y: 430, kind: "side" },
  { k: "dconv", ic: "☹️", nm: "Call held, no demo", goal: "Book the demo", fu: "Short term again · 5 days, then emails", ai: "y", x: 760, y: 430, kind: "side" },
  { k: "mns", ic: "👎", nm: "Missed demo", goal: "Rebook the demo", fu: "Texts + emails · 5 days, then emails", ai: "y", x: 1120, y: 430, kind: "side" },
  { k: "sdc", ic: "😭", nm: "Showed, didn't sign", goal: "Close the sale", fu: "Emails · 33 days", ai: "q", x: 1480, y: 430, kind: "side" },
  { k: "money", ic: "🤷🏻‍♀️", nm: "No money now", goal: "Close later", fu: "Emails only · 101 days", ai: "q", x: 1840, y: 430, kind: "side" },
  { k: "strat", ic: "🔕", nm: "Strategy call booked", goal: "She shows up", fu: "Reminders, then emails · 101 days", ai: "n", x: 2200, y: 430, kind: "side" },
  { k: "hot", ic: "🔥", nm: "Hot Leads", goal: "Book the discovery call", fu: "Old text blasts · 3 days", ai: "y", x: 40, y: 690, kind: "side" },
  { k: "ltn", ic: "⏰", nm: "Long term follow-up", goal: "Come back later", fu: "Emails only · 101 days", ai: "n", x: 400, y: 690, kind: "side" },
  { k: "dcan", ic: "❌", nm: "Cancelled discovery call", goal: "Rebook the call", fu: "Texts + emails · 5 days, then emails", ai: "y", x: 760, y: 690, kind: "side" },
  { k: "mcan", ic: "❌", nm: "Cancelled demo", goal: "Rebook the demo", fu: "Texts + emails · 5 days, then emails", ai: "y", x: 1120, y: 690, kind: "side" },
  { k: "dcfu", ic: "🫠", nm: "Didn't sign · follow-up", goal: "Close the sale", fu: "Texts + emails · 43 days, then emails", ai: "q", x: 1480, y: 690, kind: "side" },
  { k: "qs", ic: "⚡", nm: "Quick Start call booked", goal: "She shows up", fu: "Reminders · missed = 3 texts · 4 days", ai: "n", x: 1840, y: 690, kind: "side" },
  { k: "dq", ic: "🛑", nm: "Disqualified", goal: "Not a fit", fu: "none (on purpose)", ai: "n", x: 2200, y: 690, kind: "out" },
];
const NAME = Object.fromEntries(CARDS.map((c) => [c.k, c.nm])) as Record<StageKey, string>;
const ARROWS: [StageKey, StageKey, string, "t" | "m", "r" | "d" | "x"][] = [
  ["new", "req", "books", "t", "r"], ["req", "conf", "confirms", "t", "r"], ["conf", "demo", "demo", "t", "r"], ["demo", "paid", "pays", "t", "r"], ["paid", "closed", "signs", "t", "r"],
  ["new", "short", "no booking", "m", "d"], ["req", "dns", "no-show", "m", "d"], ["conf", "dconv", "no demo", "m", "d"], ["demo", "mns", "no-show", "m", "d"], ["demo", "sdc", "showed, no sale", "m", "x"],
  ["sdc", "dcfu", "", "m", "d"], ["sdc", "money", "no $", "m", "r"], ["money", "strat", "", "m", "r"], ["money", "qs", "Quick Start", "m", "d"], ["hot", "ltn", "quiet", "m", "r"], ["short", "ltn", "", "m", "x"],
];
const AIB = { y: <span className="ai y">AI answers</span>, n: <span className="ai n">no AI</span>, q: <span className="ai q">AI only in Quick Start offer</span> };
const KIND_NAME: Record<Kind | "all", string> = { w: "waiting", f: "in a follow-up", n: "no follow-up", all: "all" };

const CSS = `
.bfl{--teal:#1f8a80;--mag:#b8226b;--navy:#22304f;--mut:#7a8597;color:var(--navy);font-size:14px;line-height:1.3;margin:14px 0}
.bfl .wrap{width:100%;overflow:hidden;border-radius:14px;border:1px solid #e3e8ee;background:#fff}
.bfl .sheet{width:${W}px;height:1250px;position:relative;transform-origin:0 0}
.bfl h3{position:absolute;left:40px;top:22px;margin:0;font-size:32px;font-weight:800}
.bfl .sub{position:absolute;left:42px;top:66px;font-size:15px;color:var(--mut)}
.bfl .chips{position:absolute;left:42px;top:96px;display:flex;gap:8px;align-items:center;font-size:15px}
.bfl .chip{border:2px solid #e3c2d3;background:#fff;color:var(--mag);border-radius:20px;padding:3px 12px;font-weight:800;cursor:pointer;font-size:15px}
.bfl .chip.on{background:var(--mag);color:#fff;border-color:var(--mag)}
.bfl .band{position:absolute;left:20px;width:2500px;border-radius:14px}
.bfl .band b{position:absolute;right:16px;top:8px;font-size:12px;letter-spacing:.1em;color:var(--mut)}
.bfl .card{position:absolute;width:320px;height:${CH}px;background:#fff;border:1px solid #e3e8ee;border-radius:14px;padding:12px 14px;box-shadow:0 2px 8px #0000000f;border-top:6px solid var(--teal)}
.bfl .card.side{border-top-color:var(--mag)}.bfl .card.end{border-top-color:var(--navy)}.bfl .card.out{border-top-color:#9aa4b2}
.bfl .card.dim{opacity:.35}
.bfl .top{display:flex;align-items:center;gap:10px}
.bfl .ic{width:44px;height:44px;border-radius:50%;border:3px solid var(--teal);display:flex;align-items:center;justify-content:center;font-size:20px;flex:none}
.bfl .side .ic{border-color:var(--mag)}.bfl .end .ic{border-color:var(--navy)}.bfl .out .ic{border-color:#9aa4b2}
.bfl .nm{font-weight:800;font-size:16px;flex:1;line-height:1.15}
.bfl button.tot{font-size:34px;font-weight:800;background:none;border:0;color:var(--navy);cursor:pointer;padding:0}
.bfl .goal{font-size:13px;color:#4b5768;margin:6px 0 8px}
.bfl .nums{display:flex;gap:6px}.bfl .nums button{flex:1;border-radius:9px;padding:5px 4px;text-align:center;border:0;cursor:pointer}
.bfl .nums b{display:block;font-size:22px;font-weight:800}.bfl .nums i{font-style:normal;font-size:10.5px;font-weight:700}
.bfl .w{background:#e8edf5;color:#41557a}.bfl .f{background:#e6f4f2;color:var(--teal)}.bfl .n{background:#f3f4f6;color:#6b7280}.bfl .n.red{background:#fbe9f1;color:var(--mag)}
.bfl .nums button:hover,.bfl button.tot:hover{outline:2px solid var(--navy)}
.bfl .un{font-size:10.5px;color:#b45309;margin-top:3px}
.bfl .tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:9px;align-items:center}
.bfl .fu{font-size:11.5px;font-weight:700;border:1.5px solid #cfd6df;border-radius:20px;padding:2px 9px}
.bfl .fu.dash{border:2px dashed var(--mag);color:var(--mag)}
.bfl .ai{font-size:11px;font-weight:800;border-radius:20px;padding:2px 9px}.bfl .ai.y{background:var(--teal);color:#fff}.bfl .ai.n{background:#eef1f4;color:#8a94a3}.bfl .ai.q{background:#e6f4f2;color:var(--teal);border:1px solid #a9d9d3}
.bfl .inoffer{position:absolute;right:-10px;top:-14px;background:var(--mag);color:#fff;font-weight:800;border-radius:20px;padding:3px 10px;font-size:14px;border:0;cursor:pointer;box-shadow:0 2px 6px #0003}
.bfl .key{position:absolute;left:2200px;top:150px;width:320px;font-size:12.5px;line-height:1.5;background:#f7f9fb;border-radius:12px;padding:10px 13px}
.bfl .warn{position:absolute;left:40px;top:1000px;width:800px;height:200px;background:#fff7ed;border:2px solid #f59e0b;border-radius:14px;padding:22px 24px;font-size:22px;line-height:1.5;color:#7c2d12}
.bfl .nb{position:absolute;top:1000px;width:520px;height:200px;border:2.5px dashed #9aa4b2;border-radius:14px;background:#fff;padding:16px 18px;font-size:15px;line-height:1.45;color:#4b5768}
.bfl .nb small{display:block;font-size:11px;letter-spacing:.1em;font-weight:800;color:var(--mut);margin-bottom:6px}
.bfl .panel{margin-top:10px;border:1px solid #e3e8ee;border-radius:14px;background:#fff;padding:14px 16px}
.bfl .panel h4{margin:0 0 8px;font-size:16px}
.bfl .steps{display:flex;gap:8px;flex-wrap:wrap}.bfl .steps button{border:1.5px solid #e3c2d3;border-radius:10px;background:#fbe9f1;color:var(--mag);padding:6px 10px;cursor:pointer;font-weight:700}
.bfl .steps button b{font-size:18px;margin-right:6px}
.bfl table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}.bfl th{text-align:left;color:var(--mut);font-size:11px;text-transform:uppercase;letter-spacing:.06em;padding:4px 6px}
.bfl td{border-top:1px solid #eef1f4;padding:6px;vertical-align:top}.bfl td a{color:var(--navy);font-weight:700}
.bfl .x{float:right;border:0;background:#eef1f4;border-radius:8px;padding:2px 10px;cursor:pointer}
.bfl .mut{color:var(--mut)}
`;

const d8 = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Los_Angeles" }) : "");
type Row = { id: string; n: string; s: StageKey | "off"; k: Kind; call?: string; lo?: string; li?: string; lb?: string; nx?: string | null; of?: { o: OfferKey; st: string; nx?: { n: number; at: string } | null }[] };
type Q = { stage?: StageKey; kind?: Kind | "all"; offer?: OfferKey; step?: string; title: string };

export function BoardFlow({ f, preview }: { f: Flow; preview?: { offer?: OfferKey; q?: Q; rows?: Row[]; scale?: number; textsOpen?: boolean } }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(preview?.scale ?? 0.5);
  const [offer, setOffer] = useState<OfferKey | null>(preview?.offer ?? null);
  const [q, setQ] = useState<Q | null>(preview?.q ?? null); // preview = a still picture for review, no fetch
  const [rows, setRows] = useState<Row[] | null>(preview?.rows ?? null);
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / W)); ro.observe(el); return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!q || preview) return; setRows(null);
    const p = new URLSearchParams(); if (q.stage) p.set("stage", q.stage); if (q.kind) p.set("kind", q.kind); if (q.offer) p.set("offer", q.offer); if (q.step) p.set("step", q.step);
    fetch(`/api/sales/board-flow?${p}`).then((r) => r.json()).then((d) => setRows(d.people ?? [])).catch(() => setRows([]));
  }, [q, preview]);
  const open = (x: Q) => { setQ(x); setTimeout(() => document.getElementById("bfl-list")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };

  const S = f.stages;
  const box = (k: StageKey) => CARDS.find((c) => c.k === k)!;
  const stuckDemo = S.demo.n, stuckFirst = S.req.n + S.conf.n;
  const of = offer ? f.offers[offer] : null;
  const pending = f.progress.read < f.progress.total;

  return (
    <div className="bfl">
      <style>{CSS + STAGE_INFO_CSS}</style>
      <div className="wrap" ref={wrap} style={{ height: 1250 * scale }}>
        <div className="sheet" style={{ transform: `scale(${scale})` }}>
          <h3>Sales board in order · from first contact to signed client</h3>
          <div className="sub">Live {new Date(f.checkedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })} PT · refreshes every 30 min · click any number to see the people · read only{pending ? ` · still reading ${f.progress.total - f.progress.read} people` : ""}</div>
          <div className="chips"><span className="mut">Show a running offer:</span>
            {(Object.keys(OFFER_NAMES) as OfferKey[]).map((o) => <button key={o} className={`chip${offer === o ? " on" : ""}`} onClick={() => setOffer(offer === o ? null : o)}>{OFFER_NAMES[o]} · {f.offers[o]?.total ?? 0}</button>)}
          </div>
          <div className="band" style={{ top: 135, height: 255, background: "#eef8f6" }}><b>MAIN ROAD</b></div>
          <div className="band" style={{ top: 405, height: 545, background: "#f9f2f6" }}><b>SIDE ROADS · she did not move forward</b></div>
          <div className="band" style={{ top: 980, height: 240, background: "#f7f9fb" }}><b>WHAT IS MISSING</b></div>
          <svg width={W} height={1250} style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}>
            <defs>{["1f8a80", "b8226b"].map((c) => <marker key={c} id={`bm${c}`} markerWidth="10" markerHeight="10" refX="6" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={`#${c}`} /></marker>)}</defs>
            {ARROWS.map(([a, b, t, c, mode], i) => {
              const A = box(a), B = box(b), col = c === "t" ? "1f8a80" : "b8226b";
              let x1, y1, x2, y2, p;
              if (mode === "r") { x1 = A.x + 320; y1 = A.y + 40; x2 = B.x; y2 = B.y + 40; p = `M${x1},${y1} L${x2 - 8},${y2}`; }
              else if (mode === "d") { x1 = A.x + 160; y1 = A.y + CH; x2 = B.x + 160; y2 = B.y; p = `M${x1},${y1} C${x1},${y1 + 30} ${x2},${y2 - 30} ${x2},${y2 - 8}`; }
              else { x1 = A.x + 320; y1 = A.y + CH - 30; x2 = B.x; y2 = B.y + 40; p = `M${x1},${y1} C${x1 + 20},${y1 + 40} ${x2 - 20},${y2} ${x2 - 8},${y2}`; }
              const mx = (x1 + x2) / 2, my = mode === "r" ? y1 - 22 : (y1 + y2) / 2;
              return <g key={i}><path d={p} stroke={`#${col}`} strokeWidth={3} fill="none" markerEnd={`url(#bm${col})`} />
                {t && <><rect x={mx - t.length * 3.5 - 6} y={my - 10} width={t.length * 7 + 12} height={19} rx={9} fill="#fff" stroke={`#${col}`} /><text x={mx} y={my + 4} textAnchor="middle" fontSize={11.5} fontWeight={800} fill={`#${col}`}>{t}</text></>}</g>;
            })}
          </svg>
          {CARDS.map((c) => {
            const s = S[c.k]; const inOff = of?.byStage[c.k] ?? 0;
            const red = s.n > Math.max(30, s.total * 0.3) && c.kind !== "out" && c.k !== "closed";
            return (
              <div key={c.k} className={`card ${c.kind}${of && !inOff ? " dim" : ""}`} style={{ left: c.x, top: c.y }}>
                {of && inOff > 0 && <button className="inoffer" onClick={() => open({ stage: c.k, offer: offer!, title: `${OFFER_NAMES[offer!]} · in “${c.nm}”` })}>{inOff} in this offer</button>}
                <div className="top"><div className="ic">{c.ic}</div><div className="nm">{c.nm}</div><button className="tot" onClick={() => open({ stage: c.k, kind: "all", title: `${c.nm} · everyone` })}>{s.total}</button></div>
                <div className="goal">Goal: <b>{c.goal}</b></div>
                {c.k === "closed" ? <div className="nums"><button className="w" onClick={() => open({ stage: c.k, kind: "all", title: `${c.nm} · everyone` })}><b>{s.total}</b><i>signed · paying + pay per appointment</i></button></div> : <div className="nums">
                  {(["w", "f", "n"] as Kind[]).map((k) => <button key={k} className={`${k}${k === "n" && red ? " red" : ""}`} onClick={() => open({ stage: c.k, kind: k, title: `${c.nm} · ${KIND_NAME[k]}` })}><b>{s[k]}</b><i>{KIND_NAME[k]}</i></button>)}
                </div>}
                {s.unread > 0 && <div className="un">{s.unread} not read yet</div>}
                <div className="tags">{c.nofu ? <span className="fu dash">NOT BUILT YET · no follow-up</span> : <span className="fu">{c.fu}</span>}{AIB[c.ai]}</div>
              </div>
            );
          })}
          <div className="key"><b>How to read the numbers</b><br /><b>waiting</b> = a call booked that is still coming<br /><b>in a follow-up</b> = no call coming, and an automatic text/email went out in the last 14 days (or she is in the 90-day missed-call texts)<br /><b>no follow-up</b> = nothing coming, nothing automatic in 14 days<br />The 3 add up to the big number.</div>
          <div className="warn">⚠ <b>{stuckDemo + stuckFirst} people sit in a stage for a call that already passed.</b><br />Demo booked: {stuckDemo} · Discovery call booked/confirmed: {stuckFirst}.<br />Nobody moved their stage, so <b>nothing automatic went to them in 14 days.</b></div>
          <div className="nb" style={{ left: 880 }}><small>NOT BUILT YET</small><b>Long follow-up after a missed demo</b><br />Missed discovery call = texts for 90 days. Missed demo = texts stop after 5 days.</div>
          <div className="nb" style={{ left: 1440 }}><small>NOT BUILT YET</small><b>Missed demo, stage never moved</b><br />29 people found by hand on 12/22 sit in an earlier stage after a missed demo, so no missed-demo follow-up reaches them.</div>
          <div className="nb" style={{ left: 2000, width: 500 }}><small>NOT BUILT YET</small><b>Long follow-up after a missed Quick Start call</b><br />After 3 texts in 4 days, nothing more.</div>
        </div>
      </div>

      {of && offer && (
        <div className="panel">
          <h4>{OFFER_NAMES[offer]} · {of.total} people <button className="x" onClick={() => setOffer(null)}>close</button></h4>
          <div className="steps">
            {Object.entries(of.steps).sort((a, b) => b[1] - a[1]).map(([st, n]) => <button key={st} onClick={() => open({ offer, step: st, title: `${OFFER_NAMES[offer]} · ${STEP_NAMES[st] ?? st}` })}><b>{n}</b>{STEP_NAMES[st] ?? st}</button>)}
            {of.unread > 0 && <span className="mut">{of.unread} not read yet</span>}
          </div>
          <div className="mut" style={{ marginTop: 8 }}>The pink badges on the board show which stage each of them is in{of.offBoard ? ` · ${of.offBoard} have no open deal on the sales board` : ""}.</div>
        </div>
      )}

      {q && (
        <div className="panel" id="bfl-list">
          <h4>{q.title} {rows && <span className="mut">· {rows.length}</span>} <button className="x" onClick={() => setQ(null)}>close</button></h4>
          {q.stage && !q.offer && <StageInfo key={q.stage} stage={q.stage} open={preview?.textsOpen} />}
          {!rows ? <div className="mut">Loading…</div> : !rows.length ? <div className="mut">Nobody here.</div> : (
            <table><thead><tr><th>Name</th><th>Stage</th>{q.offer && <th>Offer step</th>}<th>Last text sent</th><th>Last reply</th><th>What comes next</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={`${r.id}${r.s}`}>
                  <td><a href={`https://app.gohighlevel.com/v2/location/${LOC}/contacts/detail/${r.id}`} target="_blank" rel="noreferrer">{r.n || "(no name)"}</a></td>
                  <td>{r.s === "off" ? <span className="mut">not on the sales board</span> : NAME[r.s]}<div className="mut">{KIND_NAME[r.k]}</div></td>
                  {q.offer && <td>{STEP_NAMES[r.of?.find((x) => x.o === q.offer)?.st ?? ""] ?? r.of?.find((x) => x.o === q.offer)?.st ?? ""}</td>}
                  <td>{d8(r.lo) || <span className="mut">none</span>}</td>
                  <td>{r.li ? <>{d8(r.li)} <span className="mut">“{r.lb}”</span></> : <span className="mut">never</span>}</td>
                  <td>
                    {(r.of ?? []).filter((x) => !q.offer || x.o === q.offer).map((x) => <div key={x.o}><b>{x.nx ? <>{OFFER_NAMES[x.o].split(" · ")[0]} text {x.nx.n} ~{d8(x.nx.at)}{Date.parse(x.nx.at) < Date.now() ? <span className="mut"> (due, not sent yet)</span> : null}</> : <span className="mut">{OFFER_NAMES[x.o].split(" · ")[0]}: no more offer texts</span>}</b></div>)}
                    <div className={r.of?.length ? "mut" : ""}>{r.k === "w" && r.call ? <>call on {d8(r.call)}</> : r.nx ? <>stage: next message ~{d8(r.nx)} (expected)</> : <>stage: nothing</>}</div>
                  </td>
                </tr>))}</tbody></table>
          )}
        </div>
      )}
    </div>
  );
}
