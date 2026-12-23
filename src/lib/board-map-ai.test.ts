import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AI_NAME, coverage, noReply, onReply, partCoverage, unknownAgents } from "./board-map-ai";
import { STAGE_AI } from "./board-stage-texts";
import { AGENTS } from "./closebot-agents";
import { NAME } from "./board-map-layout";
import type { StageKey } from "./board-flow";

const KEYS = Object.keys(NAME) as StageKey[];
/* The live agent list describes stages in plain words, not the GHL names shown on the boxes (#133). */
const WORD: Partial<Record<StageKey, string>> = { new: "New Leads", hot: "Hot Leads", short: "Short term follow-up", dconv: "Call held no demo", dcan: "Cancelled discovery", dns: "Missed discovery", mns: "Missed demo", mcan: "Cancelled demo", ltn: "Long term follow-up" };
describe("sales map AI lines (#122)", () => {
  it("every agent name shown is a real live CloseBot agent", () => assert.deepEqual(unknownAgents(), []));
  it("every stage with an AI gets its live name", () => {
    for (const k of KEYS) if (STAGE_AI[k]?.ai) assert.ok(AI_NAME[STAGE_AI[k].ai!], `${k}: ${STAGE_AI[k].ai} has no live name`);
  });
  it("the live agent list says the same agent covers that stage", () => {
    const loose = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, "");
    for (const k of KEYS) {
      const a = onReply(k).agent; if (!a) continue;
      const who = AGENTS.find((x) => x.name === a)!.who;
      const w = WORD[k] ?? NAME[k];
      assert.ok(loose(who).includes(loose(w).replace(/ call$/, "")), `${w} not in "${who}"`);
    }
  });
  it("the coverage list is exactly the stages with no AI", () => {
    assert.deepEqual(coverage().map((c) => c.k).sort(), KEYS.filter((k) => !onReply(k).agent).sort());
  });
  it("part-only notes sit only on stages where an AI answers", () => {
    for (const { k } of partCoverage()) assert.ok(onReply(k).agent, k);
  });
  it("every stage says what happens with no reply", () => { for (const k of KEYS) assert.ok(noReply(k).length > 5, k); });
});
