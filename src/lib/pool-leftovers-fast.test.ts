/* Fast delete script (Max OK 12/20/2026) — run against a fake GoHighLevel
   in node; nothing leaves this machine.
   Run: npx tsx --test src/lib/pool-leftovers-fast.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fastDeleteScript, MAX_DELETE, type FastItems } from "./pool-leftovers-fast";

const LOC = "LOC123";
type World = { name: string; contacts: number; values: number; wfs: Array<{ id: string; name: string }>; pls: Array<{ id: string; name: string }>; failOnce?: boolean; token?: string | null; path?: string };

async function run(world: World, items: FastItems, name = "Kobasic Brows") {
  const calls: string[] = [];
  let failed = false;
  const g = globalThis as Record<string, unknown>;
  g.location = { pathname: world.path ?? `/v2/location/${LOC}/dashboard` };
  g.indexedDB = {
    open: () => {
      const req: Record<string, unknown> = {};
      setTimeout(() => {
        req.result = { transaction: () => ({ objectStore: () => ({ getAll: () => { const q: Record<string, unknown> = {}; setTimeout(() => { q.result = world.token === null ? [] : [{ value: { stsTokenManager: { accessToken: world.token ?? "T" } } }]; (q.onsuccess as () => void)(); }); return q; } }) }) };
        (req.onsuccess as () => void)();
      });
      return req;
    },
  };
  g.setTimeout = ((fn: () => void) => { queueMicrotask(fn); return 0; }) as unknown;
  g.fetch = async (url: string, init?: { method?: string; headers?: Record<string, string> }) => {
    const u = new URL(url); const p = u.pathname.slice(1); const m = init?.method ?? "GET";
    calls.push(`${m} ${p}`);
    assert.equal(init?.headers?.["token-id"], world.token ?? "T");
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    if (m === "DELETE") {
      if (world.failOnce && !failed) { failed = true; throw new TypeError("Failed to fetch"); }
      const wid = p.startsWith("workflow/") ? p.split("/")[2] : null;
      if (wid) world.wfs = world.wfs.filter((w) => w.id !== wid);
      const pid = p.startsWith("opportunities/pipelines/") ? p.split("/")[2] : null;
      if (pid) world.pls = world.pls.filter((x) => x.id !== pid);
      return ok({ success: true });
    }
    if (p === `locations/${LOC}`) return ok({ location: { name: world.name } });
    if (p === "contacts/") return ok({ contacts: [], meta: { total: world.contacts } });
    if (p === `locations/${LOC}/customValues`) return ok({ customValues: Array(world.values).fill({}) });
    if (p === "workflows/") return ok({ workflows: world.wfs });
    if (p === "opportunities/pipelines") return ok({ pipelines: world.pls });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const res = JSON.parse(await (0, eval)(fastDeleteScript(LOC, name, items)));
  return { res, calls };
}

const wfs = () => [{ id: "w1", name: "A" }, { id: "w2", name: "B" }, { id: "wX", name: "Not on list" }];
const pls = () => [{ id: "p1", name: "Leads" }];
const items: FastItems = { workflows: [{ id: "w1", name: "A" }, { id: "w2", name: "B" }], pipelines: [{ id: "p1", name: "Leads" }] };

test("deletes only the saved ids, reports names", async () => {
  const w: World = { name: "Kobasic Brows", contacts: 0, values: 0, wfs: wfs(), pls: pls() };
  const { res, calls } = await run(w, items);
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(res.deleted, { workflows: ["A", "B"], pipelines: ["Leads"] });
  assert.deepEqual(w.wfs.map((x) => x.id), ["wX"]); // never touched an item not on the list
  assert.ok(!calls.some((c) => c.includes("wX")));
});

test("wrong account name → nothing deleted", async () => {
  const w: World = { name: "Somebody Live", contacts: 0, values: 0, wfs: wfs(), pls: pls() };
  const { res, calls } = await run(w, items);
  assert.equal(res.ok, false);
  assert.match(res.error, /^account name is/);
  assert.ok(!calls.some((c) => c.startsWith("DELETE")));
});

test("not wiped (contacts or values left) → nothing deleted", async () => {
  for (const [contacts, values] of [[5, 0], [0, 3]]) {
    const { res, calls } = await run({ name: "Kobasic Brows", contacts, values, wfs: wfs(), pls: pls() }, items);
    assert.match(res.error, /^not a wiped account/);
    assert.ok(!calls.some((c) => c.startsWith("DELETE")));
  }
});

test("over the limit → refused before any call", async () => {
  const many: FastItems = { workflows: Array.from({ length: MAX_DELETE + 1 }, (_, i) => ({ id: `w${i}`, name: `W${i}` })), pipelines: [] };
  const { res, calls } = await run({ name: "Kobasic Brows", contacts: 0, values: 0, wfs: [], pls: [] }, many);
  assert.match(res.error, /^refused/);
  assert.equal(calls.length, 0);
});

test("a fetch that fails halfway is finished by the next pass", async () => {
  const w: World = { name: "Kobasic Brows", contacts: 0, values: 0, wfs: wfs(), pls: pls(), failOnce: true };
  const { res } = await run(w, items);
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(w.wfs.map((x) => x.id), ["wX"]);
});

test("no token / wrong page → error, nothing deleted", async () => {
  const a = await run({ name: "Kobasic Brows", contacts: 0, values: 0, wfs: wfs(), pls: pls(), token: null }, items);
  assert.match(a.res.error, /not signed in/);
  const b = await run({ name: "Kobasic Brows", contacts: 0, values: 0, wfs: wfs(), pls: pls(), path: "/v2/location/OTHER/dashboard" }, items);
  assert.match(b.res.error, /wrong page/);
  assert.equal(b.calls.length, 0);
});
