import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENTS } from "./closebot-agents";

test("13 agents, as read live in CloseBot 12/23", () => {
  assert.equal(AGENTS.length, 13);
  assert.equal(new Set(AGENTS.map((a) => a.name)).size, 13);
});
test("B2B first, then B2C", () => {
  const g = AGENTS.map((a) => a.group).join("");
  assert.match(g.replace(/b2b/g, "1").replace(/b2c/g, "2"), /^1+2+$/);
});
test("every agent has all 3 lines; unused ones say so in the name", () => {
  for (const a of AGENTS) { assert.ok(a.does && a.who && a.last, a.name); if (a.use === "off") assert.match(a.name, /not used|test account/, a.name); }
});
test("the demo merge (#108): one demo agent in use", () => {
  assert.equal(AGENTS.filter((a) => /demo/i.test(a.name) && a.use === "on").length, 1);
});
