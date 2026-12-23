import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BOXES, BH, LINES, linePoints, width } from "./board-map-layout";

/* Owner/Max 12/23/2026: a line that runs THROUGH a box reads like it starts there. */
describe("sales board map", () => {
  it("no line runs through a box it does not join", () => {
    const at = (k: string) => { const b = BOXES.find((x) => x.k === k)!; return { x: b.x, y: b.y, w: width(b.k) }; };
    const bad: string[] = [];
    for (const [a, b, , , via] of LINES) {
      const pts = linePoints(at(a), at(b), via);
      for (const box of BOXES) {
        if (box.k === a || box.k === b) continue;
        const w = width(box.k), pad = 4;
        if (pts.some((p) => p.x > box.x + pad && p.x < box.x + w - pad && p.y > box.y + pad && p.y < box.y + BH - pad)) bad.push(`${a}→${b} crosses ${box.k}`);
      }
    }
    assert.deepEqual(bad, []);
  });
  it("Strategy call comes after the demo, never from No money now", () => {
    assert.ok(LINES.some(([a, b]) => a === "demo" && b === "strat"));
    assert.ok(!LINES.some(([a, b]) => a === "money" && b === "strat"));
  });
});

/* Owner 12/23/2026 (#124): when he drags a box, every line of that box must follow it. */
import { linePath, START_POS } from "./board-map-layout";
import type { StageKey } from "./board-flow";
describe("dragging boxes", () => {
  const onEdge = (p: { x: number; y: number }, k: StageKey, pos: typeof START_POS) => {
    const b = pos[k], w = width(k), e = 1.5;
    const inX = p.x >= b.x - e && p.x <= b.x + w + e, inY = p.y >= b.y - e && p.y <= b.y + BH + e;
    const onSide = Math.abs(p.x - b.x) < e || Math.abs(p.x - b.x - w) < e || Math.abs(p.y - b.y) < e || Math.abs(p.y - b.y - BH) < e;
    return inX && inY && onSide;
  };
  const check = (pos: typeof START_POS) => {
    const bad: string[] = [];
    for (const l of LINES) { const { ends } = linePath(l, pos); if (!onEdge(ends[0], l[0], pos)) bad.push(`${l[0]}→${l[1]} start`); if (!onEdge(ends[1], l[1], pos)) bad.push(`${l[0]}→${l[1]} end`); }
    return bad;
  };
  it("before any drag every line ends on its two boxes", () => assert.deepEqual(check(START_POS), []));
  it("after dragging any one box, every line still ends on its two boxes", () => {
    for (const b of BOXES) for (const [dx, dy] of [[400, 0], [-300, 250], [0, -500], [777, 333]]) {
      const pos = { ...START_POS, [b.k]: { x: START_POS[b.k].x + dx, y: START_POS[b.k].y + dy } };
      assert.deepEqual(check(pos), [], `moving ${b.k} by ${dx},${dy}`);
    }
  });
  it("after dragging every box, lines still end on their boxes", () => {
    const pos = Object.fromEntries(BOXES.map((b, i) => [b.k, { x: (i % 5) * 500, y: Math.floor(i / 5) * 450 }])) as typeof START_POS;
    assert.deepEqual(check(pos), []);
  });
});

/* Owner 12/23/2026 (#133): exact GHL stage names; Demo booked goes straight to the follow-up and No money stages. */
import { stageKey } from "./board-flow";
describe("#133 names and lines", () => {
  it("every box name is the exact live GHL stage name of that box", () => {
    for (const b of BOXES) for (const n of b.nm.split(" · ")) assert.equal(stageKey(n), b.k, `${b.k}: ${n}`);
  });
  it("Demo booked → Didn't Close (Follow-Up Messages) and → Don't have money; not from Showed - Didn't Close", () => {
    const has = (a: string, b: string) => LINES.some(([x, y]) => x === a && y === b);
    assert.ok(has("demo", "dcfu")); assert.ok(has("demo", "money")); assert.ok(has("demo", "sdc"));
    assert.ok(!has("sdc", "dcfu")); assert.ok(!has("sdc", "money"));
  });
});
