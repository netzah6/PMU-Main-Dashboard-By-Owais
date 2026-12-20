/* Cleanup auto-finish (owner 12/20/2026) — pure parts only.
   Run: npx tsx --test src/lib/pool-leftovers.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leftoversOf, parseLeftoversConvId, leftoversConvId, describeLeftovers, leftoversPlan, describeNames } from "./pool-leftovers";

const c = (o: Partial<Record<string, number>> = {}) => ({
  contacts: 0, customValues: 0, filledCustomValues: 0, customFields: 0, calendars: 0, users: 2,
  workflows: 0, conversations: 0, pipelines: 0, funnels: 0, ...o,
});

test("only screen-only things left → leftovers, no data", () => {
  const r = leftoversOf(c({ pipelines: 1, workflows: 18, funnels: -1 }));
  assert.equal(r.dataLeft, 0);
  assert.deepEqual(r.left, { pipelines: 1, workflows: 18, funnels: 0 }); // -1 = unreadable, not counted
  assert.equal(r.total, 19);
});

test("wipe not finished → data left blocks", () => {
  assert.equal(leftoversOf(c({ contacts: 4, workflows: 3 })).dataLeft, 4);
  assert.equal(leftoversOf(c({ calendars: 1 })).dataLeft, 1);
});

test("users and conversations never block (same as finalize)", () => {
  assert.equal(leftoversOf(c({ users: 5, conversations: 2 })).dataLeft, 0);
});

test("task id round trip; other pool tasks are not mine", () => {
  assert.deepEqual(parseLeftoversConvId(leftoversConvId("abc123")), { locationId: "abc123" });
  assert.equal(parseLeftoversConvId("pool:abc123:cnam_check"), null);
  assert.equal(parseLeftoversConvId("setup:x:y"), null);
});

test("plan names only what is left, account name check first", () => {
  assert.equal(describeLeftovers({ pipelines: 1, workflows: 18, funnels: 0 }), "1 pipeline, 18 automations");
  const plan = leftoversPlan("LOC1", "Kobasic Brows", { pipelines: 0, workflows: 18, funnels: 0 });
  assert.match(plan[0], /"Kobasic Brows"/);
  assert.ok(plan.some((s) => s.startsWith("AUTOMATIONS")));
  assert.ok(!plan.some((s) => s.startsWith("PIPELINES") || s.startsWith("FUNNELS")));
  assert.match(plan[plan.length - 1], /LEFTOVERS: DONE/);
  assert.match(plan[plan.length - 1], /DELETED — pipelines:/);
  assert.ok(plan.some((s) => s.startsWith("BEFORE deleting anything")));
});

test("saved name list reads plainly", () => {
  assert.equal(describeNames({ pipelines: ["Leads"], workflows: ["A", "B"], funnels: null }), 'Pipelines: "Leads"\nAutomations: "A", "B"\nFunnels: not readable');
  assert.equal(describeNames({ pipelines: [], workflows: [], funnels: [] }), "");
});

test("fast way first when ids are saved; none without ids", () => {
  const items = { workflows: [{ id: "w1", name: "A" }], pipelines: [{ id: "p1", name: "Leads" }] };
  const plan = leftoversPlan("LOC1", "Kobasic Brows", { pipelines: 1, workflows: 1, funnels: 0 }, items);
  const i = plan.findIndex((s) => s.startsWith("FAST WAY FIRST"));
  assert.ok(i > 0 && i < plan.findIndex((s) => s.startsWith("PIPELINES")));
  assert.match(plan[i], /"w1"/);
  assert.ok(!leftoversPlan("LOC1", "X", { pipelines: 1, workflows: 0, funnels: 0 }).some((s) => s.startsWith("FAST WAY")));
});
