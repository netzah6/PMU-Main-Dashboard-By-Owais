/* "ai handoff" must keep the AI off in every job of ours that texts a lead or
   turns the AI back on (owner 11/30/2026). GHL is faked with a stubbed fetch —
   nothing leaves this machine.
   Run: npx tsx --test src/lib/ai-handoff.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { AI_HANDOFF_TAG, isHandedOff } from "@/lib/ai-handoff";
import { STOP_TAGS as BACK_ON_STOP_TAGS, decide } from "@/lib/ai-back-on";
import { STOP_TAGS as REBOOK_STOP_TAGS } from "@/lib/rebook-sms";
import { keepAiOn } from "@/lib/pick-sms";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Call = { method: string; url: string; body: string };
/** A fake GHL: one contact whose tags change only through the tags endpoint. */
function fakeGhl(startTags: string[]) {
  const tags = new Set(startTags);
  const calls: Call[] = [];
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = String(init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ method, url, body });
    if (/\/contacts\/[^/?]+\/tags/.test(url)) {
      const list = ((JSON.parse(body || "{}") as { tags?: string[] }).tags ?? []);
      for (const t of list) { if (method === "DELETE") tags.delete(t); else tags.add(t); }
      return json({ tags: [...tags] });
    }
    if (/\/contacts\/[^/?]+$/.test(url)) return json({ contact: { id: "c1", tags: [...tags], phone: "+12025550100", firstName: "Test" } });
    if (url.includes("/conversations/search")) return json({ conversations: [] });
    return json({ message: "not in this fake" }, 404);
  }) as typeof fetch;
  return { calls, tags };
}

describe("ai handoff tag", () => {
  it("is recognised in any case", () => {
    assert.equal(AI_HANDOFF_TAG, "ai handoff");
    assert.ok(isHandedOff(["ai off", "AI Handoff"]));
    assert.ok(isHandedOff([" ai handoff "]));
    assert.ok(!isHandedOff(["ai off", "(v3)", "ai on", "handoff"]));
  });

  it("is a stop tag for AI-back-on and for the re-book text", () => {
    assert.ok(BACK_ON_STOP_TAGS.includes(AI_HANDOFF_TAG));
    assert.ok(REBOOK_STOP_TAGS.includes(AI_HANDOFF_TAG));
  });
});

describe("AI back on: decide()", () => {
  const ctx = () => ({
    tok: "fake", locTz: "America/New_York", pipes: new Map(), fields: new Map(), client: null,
    now: Date.now(), quietMs: 48 * 3600_000, maxAgeMs: 7 * 86400_000, modelNo: new Map<string, string>(),
  });

  it("skips a handed-off lead before reading anything else", async () => {
    const g = fakeGhl(["ai off", "(v3)", "ai handoff"]);
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "tag: ai handoff" });
    assert.equal(g.calls.length, 1); // only her contact was read
  });

  it("control: the same lead without the tag goes on to her messages", async () => {
    const g = fakeGhl(["ai off", "(v3)"]);
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "error", why: "messages unreadable" }); // the fake has no message export
    assert.ok(g.calls.some((c) => c.url.includes("/conversations/messages/export")));
  });
});

describe("keepAiOn (shared by pick text, re-book text, AI back on)", () => {
  it("never takes 'ai off' off a handed-off lead", async () => {
    const g = fakeGhl(["ai off", "(v3)", "ai on", "ai handoff"]);
    const r = await keepAiOn("fake", "loc1", "c1", { messageId: "m1", text: "our text" }, 0);
    assert.equal(r.result, "artist_took_over");
    assert.ok(g.tags.has("ai off"));
    assert.equal(g.calls.filter((c) => c.url.includes("/tags")).length, 0); // no tag write at all
  });

  it("control: without the tag it puts the AI back on", async () => {
    const g = fakeGhl(["ai off", "(v3)", "ai on"]);
    const r = await keepAiOn("fake", "loc1", "c1", { messageId: "m1", text: "our text" }, 0);
    assert.equal(r.result, "ok");
    assert.ok(!g.tags.has("ai off"));
    assert.ok(g.calls.some((c) => c.method === "DELETE" && c.url.endsWith("/tags") && c.body.includes("ai off")));
  });
});
