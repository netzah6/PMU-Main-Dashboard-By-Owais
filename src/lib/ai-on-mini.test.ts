/* The Mac Mini's "AI back on" function, run against a fake CloseBot. Run: npx tsx --test src/lib/ai-on-mini.test.ts */
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { aiOnScript } from "@/lib/ai-on-mini";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete (globalThis as { window?: unknown }).window; });

function fakeCloseBot(leads: { id: string; contactId: string; source: { id: string } }[], state: Record<string, boolean>, puts: string[]) {
  (globalThis as { window?: unknown }).window = { Clerk: { session: { getToken: async () => "t" } } };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    if (url.endsWith("/lead/search")) { const q = JSON.parse(String(init?.body)).search; return json({ leads: leads.filter((l) => l.contactId === q) }); }
    const m = url.match(/\/lead\/([^/]+)\/ai-toggle$/);
    if (m && init?.method === "PUT") { puts.push(m[1]); state[m[1]] = true; return json({ enabled: true }); }
    const g = url.match(/\/lead\/([^/]+)$/);
    if (g) return json({ id: g[1], tags: state[g[1]] ? ["fee-b"] : ["fee-b", "ai off"], mostRecentFailureReason: state[g[1]] ? null : "ai_off" });
    return json({}, 404);
  }) as typeof fetch;
}
const run = async (picks: { key: string; contactId: string; sourceId: string }[], dry = false) => {
  const fn = new Function(`return (${aiOnScript(picks, null, dry)})`)() as () => Promise<string>;
  return fn();
};

describe("Mac Mini: AI back on in CloseBot", () => {
  it("switches on only where it is off, on the right studio's lead, and reads it back", async () => {
    const puts: string[] = [];
    fakeCloseBot([
      { id: "L1", contactId: "c1", source: { id: "srcA" } },
      { id: "L2", contactId: "c2", source: { id: "srcA" } },
      { id: "L3", contactId: "c3", source: { id: "srcOTHER" } },
    ], { L1: false, L2: true }, puts);
    const line = await run([{ key: "a:c1", contactId: "c1", sourceId: "srcA" }, { key: "a:c2", contactId: "c2", sourceId: "srcA" }, { key: "a:c3", contactId: "c3", sourceId: "srcA" }]);
    assert.match(line, /^LATER: DONE AI back on 1, already on 1, no CloseBot lead 1, errors 0/);
    assert.deepEqual(puts, ["L1"]);
  });
  it("a dry run switches nothing", async () => {
    const puts: string[] = [];
    fakeCloseBot([{ id: "L1", contactId: "c1", source: { id: "srcA" } }], { L1: false }, puts);
    assert.match(await run([{ key: "a:c1", contactId: "c1", sourceId: "srcA" }], true), /would switch 1/);
    assert.deepEqual(puts, []);
  });
});
