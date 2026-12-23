import type { StageKey } from "@/lib/board-flow";

/* Layout of the Sales board map (src/components/sales/BoardMap.tsx): boxes, lines and line shapes. */

/* Boxes and turning points are written for 152 px tall boxes (OLD_BH). Since 12/23/2026
   (#122) each box also shows who answers if she replies and what happens if she does
   not, so boxes are BH tall; toY() stretches every height to match, gaps stay the same. */
export const BW = 270, BH = 296;
const OLD_BH = 152;
const ROWS = [-260, 0, 270, 540, 830]; // box tops as written
const ROWS_NEW = (() => { const out = [0]; const i0 = ROWS.indexOf(0);
  for (let i = i0 + 1; i < ROWS.length; i++) out.push(out[out.length - 1] + BH + (ROWS[i] - ROWS[i - 1] - OLD_BH));
  const up = [] as number[]; let y = 0; for (let i = i0 - 1; i >= 0; i--) { y = y - (ROWS[i + 1] - ROWS[i] - OLD_BH) - BH; up.unshift(y); }
  return [...up, ...out]; })();
/** A written height → the drawn height (inside a box: stretched; in a gap: moved). */
export function toY(y: number): number {
  const pts: [number, number][] = [];
  ROWS.forEach((r, i) => { pts.push([r, ROWS_NEW[i]], [r + OLD_BH, ROWS_NEW[i] + BH]); });
  if (y <= pts[0][0]) return y + pts[0][1] - pts[0][0];
  const last = pts[pts.length - 1]; if (y >= last[0]) return y + last[1] - last[0];
  for (let i = 0; i < pts.length - 1; i++) { const [a, A] = pts[i], [b, B] = pts[i + 1]; if (y >= a && y <= b) return A + ((y - a) * (B - A)) / (b - a); }
  return y;
}
export type Box = { k: StageKey; ic: string; nm: string; goal: string; ai: "y" | "n" | "q"; x: number; y: number; kind: "main" | "side" | "end" | "out"; wide?: boolean };
/* nm = the EXACT stage name on the live GHL "💸 SALES PIPELINE" (read 12/23/2026, owner #133),
   without its emoji (the emoji sits in the circle). "Signed client" is 3 GHL stages, so it lists all 3. */
const BOXES0: Box[] = [
  { k: "new", ic: "🚨", nm: "New Leads", goal: "Book the discovery call", ai: "y", x: 0, y: 0, kind: "main" },
  { k: "req", ic: "👀", nm: "Discovery Call REQUESTED", goal: "She confirms", ai: "n", x: 360, y: 0, kind: "main" },
  { k: "conf", ic: "📞", nm: "Discovery Call CONFIRMED", goal: "She shows up", ai: "n", x: 720, y: 0, kind: "main" },
  { k: "demo", ic: "✅", nm: "Demo - Booked", goal: "She shows up", ai: "n", x: 1080, y: 0, kind: "main" },
  { k: "paid", ic: "💰", nm: "Paid Deposit", goal: "She signs", ai: "n", x: 1440, y: 0, kind: "main" },
  { k: "closed", ic: "🎉", nm: "Closed Paying Client · Closed - Custom Price · Pay Per Appointment Closed", goal: "Done ✔", ai: "n", x: 1800, y: 0, kind: "end" },
  { k: "short", ic: "⏳", nm: "Short Term Nurture", goal: "Book the discovery call", ai: "y", x: 0, y: 270, kind: "side" },
  { k: "dns", ic: "👎", nm: "Discovery - No show", goal: "Rebook the call", ai: "y", x: 360, y: 270, kind: "side" },
  { k: "dconv", ic: "☹️", nm: "Didn't Convert", goal: "Book the demo", ai: "y", x: 720, y: 270, kind: "side" },
  { k: "mns", ic: "👎", nm: "Demo - No Show", goal: "Rebook the demo", ai: "y", x: 1080, y: 270, kind: "side" },
  { k: "sdc", ic: "😭", nm: "Showed - Didn't Close", goal: "Close the sale", ai: "q", x: 1440, y: 270, kind: "side" },
  { k: "qs", ic: "⚡", nm: "Quick Start Booked", goal: "She shows up", ai: "n", x: 1080, y: -260, kind: "side" },
  { k: "hot", ic: "🔥", nm: "Hot Leads", goal: "Book the discovery call", ai: "y", x: 0, y: 540, kind: "side" },
  { k: "dcan", ic: "❌", nm: "Discovery - Cancelled", goal: "Rebook the call", ai: "y", x: 360, y: 540, kind: "side" },
  { k: "mcan", ic: "❌", nm: "Demo - Cancelled", goal: "Rebook the demo", ai: "y", x: 1080, y: 540, kind: "side" },
  { k: "dcfu", ic: "🫠", nm: "Didn't Close (Follow-Up Messages)", goal: "Close the sale", ai: "q", x: 1440, y: 540, kind: "side" },
  { k: "money", ic: "🤷🏻‍♀️", nm: "Don't have money", goal: "Close later", ai: "q", x: 1800, y: 270, kind: "side" },
  { k: "strat", ic: "🔕", nm: "Strategy Booked (No Messages)", goal: "She shows up", ai: "n", x: 1440, y: -260, kind: "side" },
  { k: "dq", ic: "🛑", nm: "DISQUALIFIED", goal: "Not a fit", ai: "n", x: 360, y: -260, kind: "out" },
  { k: "ltn", ic: "⏰", nm: "Long Term Nurture", goal: "Come back later", ai: "n", x: 720, y: 830, kind: "side", wide: true },
];
export const BOXES: Box[] = BOXES0.map((b) => ({ ...b, y: toY(b.y) }));
export const NAME = Object.fromEntries(BOXES.map((b) => [b.k, b.nm])) as Record<StageKey, string>;

/* g = good step, b = bad step, e = her follow-up ends → moved on by the automation */
/* An optional 5th item = the line's turning points (full list), so it goes AROUND the boxes. */
/* An optional 6th item = which straight piece carries the label (default: the longest). */
export type Line = [StageKey, StageKey, string, "g" | "b" | "e", { x: number; y: number }[]?, number?];
const LINES0: Line[] = [
  ["new", "req", "books the call", "g"], ["req", "conf", "confirms", "g"], ["conf", "demo", "books the demo", "g"], ["demo", "paid", "pays", "g"], ["paid", "closed", "signs", "g"],
  ["new", "short", "no booking", "b"], ["new", "dq", "not a fit", "b"],
  ["req", "dns", "no-show", "b"], ["req", "dcan", "cancels", "b", [{ x: 360, y: 130 }, { x: 325, y: 130 }, { x: 325, y: 610 }, { x: 360, y: 610 }]], ["conf", "dconv", "no demo", "b"],
  ["demo", "mns", "no-show", "b"], ["demo", "mcan", "cancels", "b", [{ x: 1080, y: 130 }, { x: 1045, y: 130 }, { x: 1045, y: 610 }, { x: 1080, y: 610 }]], ["demo", "sdc", "showed, no sale", "b"],
  /* #133 (owner 12/23/2026): from Demo booked she shows and does not sign, either with no
     follow-up texts (Showed - Didn't Close), with follow-up texts (Didn't Close (Follow-Up
     Messages)), or with no money now. All three come straight from Demo booked. */
  ["demo", "dcfu", "no sale + follow-up texts", "b", [{ x: 1350, y: 130 }, { x: 1415, y: 130 }, { x: 1415, y: 482 }, { x: 1575, y: 482 }, { x: 1575, y: 540 }], 2],
  ["demo", "money", "no money now", "b", [{ x: 1350, y: 130 }, { x: 1415, y: 130 }, { x: 1415, y: 244 }, { x: 1990, y: 244 }, { x: 1990, y: 270 }]],
  ["short", "req", "books", "g"], ["hot", "req", "books", "g", [{ x: 270, y: 570 }, { x: 300, y: 570 }, { x: 300, y: 211 }, { x: 440, y: 211 }, { x: 440, y: 152 }]], ["dns", "req", "rebooks", "g"], ["dcan", "req", "rebooks", "g", [{ x: 630, y: 580 }, { x: 660, y: 580 }, { x: 660, y: 226 }, { x: 600, y: 226 }, { x: 600, y: 152 }]],
  ["dconv", "demo", "books demo", "g"], ["mns", "demo", "rebooks", "g"], ["mcan", "demo", "rebooks", "g", [{ x: 1350, y: 580 }, { x: 1395, y: 580 }, { x: 1395, y: 226 }, { x: 1320, y: 226 }, { x: 1320, y: 152 }]],
  ["demo", "strat", "strategy call", "g"], ["strat", "paid", "pays", "g"], ["strat", "closed", "signs", "g"], ["strat", "ltn", "no-show", "b", [{ x: 1710, y: -184 }, { x: 2140, y: -184 }, { x: 2140, y: 906 }, { x: 1350, y: 906 }]],
  ["req", "dq", "not a fit", "b"], ["conf", "dq", "not a fit", "b"], ["req", "qs", "under $400 → Quick Start", "g", [{ x: 560, y: 0 }, { x: 560, y: -54 }, { x: 1035, y: -54 }, { x: 1035, y: -200 }, { x: 1080, y: -200 }]], ["conf", "qs", "under $400 → Quick Start", "g"],
  ["money", "qs", "Quick Start", "g", [{ x: 1835, y: 270 }, { x: 1835, y: 226 }, { x: 1755, y: 226 }, { x: 1755, y: -40 }, { x: 1300, y: -40 }, { x: 1300, y: -108 }]], ["qs", "closed", "signs", "g", [{ x: 1250, y: -260 }, { x: 1250, y: -300 }, { x: 1935, y: -300 }, { x: 1935, y: 0 }]],
  ["dconv", "short", "", "e", [{ x: 800, y: 422 }, { x: 800, y: 470 }, { x: 135, y: 470 }, { x: 135, y: 422 }]], ["short", "ltn", "", "e", [{ x: 0, y: 346 }, { x: -40, y: 346 }, { x: -40, y: 880 }, { x: 720, y: 880 }]], ["hot", "ltn", "3 days quiet", "e", [{ x: 135, y: 692 }, { x: 135, y: 920 }, { x: 720, y: 920 }]], ["dns", "ltn", "", "e", [{ x: 600, y: 422 }, { x: 600, y: 481 }, { x: 700, y: 481 }, { x: 700, y: 850 }, { x: 720, y: 850 }]], ["dcan", "ltn", "", "e"],
  ["mns", "ltn", "", "e", [{ x: 1100, y: 422 }, { x: 1100, y: 481 }, { x: 1010, y: 481 }, { x: 1010, y: 830 }]], ["mcan", "ltn", "", "e"], ["dcfu", "ltn", "", "e"], ["money", "ltn", "", "e", [{ x: 2070, y: 346 }, { x: 2110, y: 346 }, { x: 2110, y: 940 }, { x: 1350, y: 940 }]],
];
export const LINES: Line[] = LINES0.map(([a, b, t, c, via, seg]) => [a, b, t, c, via?.map((p) => ({ x: p.x, y: toY(p.y) })), seg]);
/** Top and bottom of everything drawn (boxes + lines that go around them). */
export const MAP_TOP = toY(-300), MAP_BOTTOM = toY(982);
export const width = (k: StageKey) => (BOXES.find((b) => b.k === k)?.wide ? BW * 2 + 90 : BW);

/** The line between two boxes: from the side that faces the other box. */
/** A line with turning points (the full list, first and last on the box edges), so it goes AROUND the boxes. */
export function routed(_a: { x: number; y: number; w: number }, _b: { x: number; y: number; w: number }, pts: { x: number; y: number }[], seg?: number) {
  const d = "M" + pts.map((p) => `${p.x},${p.y}`).join(" L");
  // the label sits on the longest straight piece
  let i = 0; if (seg != null && seg < pts.length - 1) i = seg; else for (let j = 1; j < pts.length - 1; j++) if (Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y) > Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)) i = j;
  return { d, mid: { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 }, pts };
}
/** Points along a line, for the "no line runs through a box" test. */
export function linePoints(a: { x: number; y: number; w: number }, b: { x: number; y: number; w: number }, via?: { x: number; y: number }[]) {
  const out: { x: number; y: number }[] = [];
  if (via?.length) {
    const { pts } = routed(a, b, via);
    for (let i = 0; i < pts.length - 1; i++) for (let t = 0; t <= 1; t += 0.02) out.push({ x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t });
    return out;
  }
  const n = path(a, b).d.match(/-?[\d.]+/g)!.map(Number); // M p1 C c1 c2 p2
  const [x0, y0, x1, y1, x2, y2, x3, y3] = n;
  for (let t = 0; t <= 1; t += 0.01) { const u = 1 - t; out.push({ x: u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, y: u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3 }); }
  return out;
}
export function path(a: { x: number; y: number; w: number }, b: { x: number; y: number; w: number }) {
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


/** Where each box starts (before he drags anything). */
export const START_POS = Object.fromEntries(BOXES.map((b) => [b.k, { x: b.x, y: b.y }])) as Record<StageKey, { x: number; y: number }>;
/** The drawn line for the boxes where they are NOW. A line with turning points keeps
   them only while both its boxes are where they started; once he drags one of them it
   becomes a normal curve between the two boxes, so it always ends on both boxes (#124). */
export function linePath(l: Line, pos: Record<StageKey, { x: number; y: number }>) {
  const [a, b, , , via, seg] = l;
  const A = { ...pos[a], w: width(a) }, B = { ...pos[b], w: width(b) };
  const still = (k: StageKey) => pos[k].x === START_POS[k].x && pos[k].y === START_POS[k].y;
  if (via && still(a) && still(b)) { const r = routed(A, B, via, seg); return { d: r.d, mid: r.mid, ends: [r.pts[0], r.pts[r.pts.length - 1]] }; }
  const r = path(A, B); const n = r.d.match(/-?[\d.]+/g)!.map(Number);
  return { d: r.d, mid: r.mid, ends: [{ x: n[0], y: n[1] }, { x: n[6], y: n[7] }] };
}
