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
