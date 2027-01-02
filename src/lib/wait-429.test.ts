/* Run: npx tsx --test src/lib/wait-429.test.ts (GHL is faked, nothing leaves this machine) */
import { test } from "node:test";
import assert from "node:assert/strict";
import { waiter429 } from "./wait-429";

function fake(...statuses: number[]) {
  const slept: number[] = [];
  let calls = 0;
  const call = async () => new Response("{}", { status: statuses[Math.min(calls++, statuses.length - 1)] });
  const go = waiter429(undefined, async (ms) => { slept.push(ms); });
  return { go, call, slept, calls: () => calls };
}

test("saved at once: one call, no wait", async () => {
  const f = fake(200);
  assert.equal((await f.go(f.call)).status, 200);
  assert.deepEqual([f.calls(), f.slept], [1, []]);
});
test("too many requests twice, then saved", async () => {
  const f = fake(429, 429, 200);
  assert.equal((await f.go(f.call)).status, 200);
  assert.deepEqual([f.calls(), f.slept], [3, [3000, 6000]]);
});
test("still refused after 20 seconds: gives up, the half-hour retry takes over", async () => {
  const f = fake(429);
  assert.equal((await f.go(f.call)).status, 429);
  assert.deepEqual([f.calls(), f.slept], [4, [3000, 6000, 11000]]);
});
test("the calls of one save share the 20 seconds", async () => {
  const f = fake(429, 200, 429);
  await f.go(f.call);
  assert.equal((await f.go(f.call)).status, 429);
  assert.deepEqual(f.slept, [3000, 6000, 11000]);
});
test("other errors are not repeated", async () => {
  for (const s of [400, 401, 422, 500]) {
    const f = fake(s);
    assert.equal((await f.go(f.call)).status, s);
    assert.equal(f.calls(), 1);
  }
});
