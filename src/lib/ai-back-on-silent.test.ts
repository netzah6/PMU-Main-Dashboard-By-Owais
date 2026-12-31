/* 4th path (owner 12/20/2026, "About 2 - ok sounds good"): the AI is ON, she
   wrote last, nobody answered her for 4 hours → the same "sorry for the wait"
   text. GHL and the model are faked.
   Run: npx tsx --test src/lib/ai-back-on-silent.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PHONE_TALK_SINCE, decide } from "@/lib/ai-back-on";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const H = 3600_000;
const NOW = PHONE_TALK_SINCE + 10 * 24 * H;
const iso = (ms: number) => new Date(ms).toISOString();
type M = { at: number; dir: "inbound" | "outbound"; app?: string; source?: string; body?: string };
type Lead = { tags?: string[]; msgs: M[]; appts?: { appointmentStatus: string }[]; stage?: string };

function fakeGhl(lead: Lead) {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/conversations/messages/export")) return json({ messages: lead.msgs.map((m, i) => ({ id: `m${i}`, dateAdded: iso(m.at), direction: m.dir, messageType: "TYPE_SMS", source: m.source ?? "app", body: m.body ?? "hi", status: "delivered", meta: m.app ? { marketplace: { appName: m.app } } : {} })), nextCursor: null });
    if (url.includes("/opportunities/search")) return json({ opportunities: [{ pipelineStageId: "s1", status: "open" }] });
    if (url.includes("/opportunities/pipelines")) return json({ pipelines: [{ stages: [{ id: "s1", name: lead.stage ?? "Very Hot Lead" }] }] });
    if (/\/contacts\/[^/?]+\/appointments/.test(url)) return json({ events: lead.appts ?? [] });
    if (url.includes("/customFields")) return json({ customFields: [] });
    if (/\/contacts\/[^/?]+$/.test(url)) return json({ contact: { id: "c1", tags: lead.tags ?? ["ai on", "(v3)"], phone: "+12025550100", firstName: "Rachel" } });
    return json({ message: "not in this fake" }, 404);
  }) as typeof fetch;
}
const seen: unknown[] = [];
const ctx = (opts: { silent?: boolean; send?: boolean } = {}) => ({
  tok: "fake", locTz: "America/New_York", pipes: new Map(), fields: new Map(), client: null,
  judge: async (_m: unknown, info?: unknown) => { seen.push(info); return { send: opts.send ?? true, why: opts.send === false ? "said goodbye" : "asked a question", english: true }; },
  now: NOW, quietMs: 48 * H, maxAgeMs: 7 * 24 * H, modelNo: new Map<string, string>(), anyHour: true, answer: true, silent: opts.silent ?? true,
});
/** The AI talked, then she wrote `herAgoH` h ago and nobody answered. */
const quiet = (herAgoH: number, body = "Can you send me pics of your work", extra: Partial<Lead> = {}): Lead => ({
  msgs: [
    { at: NOW - (herAgoH + 30) * H, dir: "inbound", body: "How much for brows?" },
    { at: NOW - (herAgoH + 29) * H, dir: "outbound", app: "CloseBot", source: "api", body: "Brows are $497. Friday at 5 PM is open." },
    { at: NOW - herAgoH * H, dir: "inbound", body },
  ],
  ...extra,
});

describe("AI back on: the AI is on, she wrote last, no answer for 4 hours", () => {
  it("Rachel: 5 h unanswered → the approved sorry text, silent mode, the model reads the SILENT case", async () => {
    fakeGhl(quiet(5)); seen.length = 0;
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "send");
    if (d.kind !== "send") return;
    assert.equal(d.mode, "silent");
    assert.equal(d.text, "Hi Rachel, sorry for the wait! Let me help you with that 😊");
    assert.deepEqual(seen, [{ phoneTalk: false, answer: true, silent: true }]);
  });
  it("path switched off → skip like before", async () => {
    fakeGhl(quiet(5));
    assert.deepEqual(await decide(ctx({ silent: false }), "loc1", "c1"), { kind: "skip", why: "AI is not off" });
  });
  it("under 4 h → wait", async () => {
    fakeGhl(quiet(3));
    assert.deepEqual(await decide(ctx(), "loc1", "c1"), { kind: "later", why: "her text unanswered under 4 h" });
  });
  it("over 48 h → no backlog", async () => {
    fakeGhl(quiet(50));
    assert.equal((await decide(ctx(), "loc1", "c1")).kind, "skip");
  });
  it("7-day window on (#314b): 4 days unanswered → sorry text; off → skip like before", async () => {
    fakeGhl(quiet(96));
    assert.equal((await decide({ ...ctx(), answerOldestAt: NOW - 7 * 24 * H }, "loc1", "c1")).kind, "send");
    fakeGhl(quiet(96));
    assert.equal((await decide(ctx(), "loc1", "c1")).kind, "skip");
  });
  it("only ok / thanks → nothing to answer", async () => {
    fakeGhl(quiet(5, "Ok thanks"));
    assert.deepEqual(await decide(ctx(), "loc1", "c1"), { kind: "skip", why: "her text needs no answer (ok / thanks)" });
  });
  it("paid / booked / opted out / not V3 → skip", async () => {
    for (const tags of [["ai on", "(v3)", "fanbasis buyer"], ["ai on", "(v3)", "goodbye sent"], ["ai on"]]) {
      fakeGhl(quiet(5, "Can you send pics", { tags }));
      assert.equal((await decide(ctx(), "loc1", "c1")).kind, "skip", tags.join(","));
    }
    fakeGhl(quiet(5, "Can you send pics", { appts: [{ appointmentStatus: "confirmed" }] }));
    assert.equal((await decide(ctx(), "loc1", "c1")).kind, "skip");
  });
  it("the model says no (she said no / goodbye) → skip and remember", async () => {
    fakeGhl(quiet(5));
    const d = await decide(ctx({ send: false }), "loc1", "c1");
    assert.equal(d.kind, "skip");
    if (d.kind === "skip") assert.equal(d.modelNo, true);
  });
  it("someone answered her after her text → skip", async () => {
    const l = quiet(6); l.msgs.push({ at: NOW - 5 * H, dir: "outbound", app: "CloseBot", source: "api", body: "Here you go" });
    fakeGhl(l);
    assert.deepEqual(await decide(ctx(), "loc1", "c1"), { kind: "skip", why: "someone answered her" });
  });
  it("already got a sorry text once → never a second one (part 3 not approved)", async () => {
    const l = quiet(5); l.msgs.splice(2, 0, { at: NOW - 20 * H, dir: "outbound", source: "api", body: "Hi Rachel, sorry for the wait! Let me help you with that 😊" });
    fakeGhl(l);
    assert.deepEqual(await decide(ctx(), "loc1", "c1"), { kind: "skip", why: "already checked in (thread)" });
  });
  it("nobody from the studio ever texted her → skip", async () => {
    fakeGhl({ msgs: [{ at: NOW - 5 * H, dir: "inbound", body: "Hi, price?" }] });
    assert.equal((await decide(ctx(), "loc1", "c1")).kind, "skip");
  });
  it("Kelly: only the studio's welcome texts, the AI never answered → send", async () => {
    fakeGhl({ msgs: [
      { at: NOW - 21 * H, dir: "outbound", source: "workflow", body: "Hi, this is Sharmila. Is this Kelly?" },
      { at: NOW - 20 * H, dir: "inbound", body: "Yes it is Kelly, how much are brows?" },
    ] });
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "send");
  });
  it("the artist texted by hand after the AI → skip (other paths)", async () => {
    const l = quiet(5); l.msgs.splice(2, 0, { at: NOW - 6 * H, dir: "outbound", source: "mobile", body: "Hi, this is Ashley" });
    fakeGhl(l);
    assert.deepEqual(await decide(ctx(), "loc1", "c1"), { kind: "skip", why: "silent AI: the artist talked after the AI" });
  });
});
