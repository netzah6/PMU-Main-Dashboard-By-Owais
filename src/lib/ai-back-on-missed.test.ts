/* Task 131 (owner 12/18/2026, "Let's go with the 4 hours"): she wrote AFTER
   the artist's hand text and nobody answered her for 4 hours → one "sorry for
   the wait" text, AI back on. GHL and the model are faked.
   Run: npx tsx --test src/lib/ai-back-on-missed.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PHONE_TALK_SINCE, decide, MISSED_CALL_AUTO } from "@/lib/ai-back-on";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const H = 3600_000;
const NOW = PHONE_TALK_SINCE + 10 * 24 * H; // 10 days after go-live
const iso = (ms: number) => new Date(ms).toISOString();

type M = { at: number; dir: "inbound" | "outbound"; type?: string; app?: string; source?: string; body?: string; secs?: number; status?: string };
type Lead = { tags?: string[]; msgs: M[]; appts?: { appointmentStatus: string }[]; stage?: string };

function fakeGhl(lead: Lead) {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/conversations/messages/export")) {
      return json({
        messages: lead.msgs.map((m, i) => ({
          id: `m${i}`, dateAdded: iso(m.at), direction: m.dir, messageType: m.type ?? "TYPE_SMS",
          source: m.source ?? "app", body: m.body ?? "hi", status: m.status ?? "delivered",
          meta: { ...(m.app ? { marketplace: { appName: m.app } } : {}), ...(m.secs !== undefined ? { call: { duration: m.secs, status: m.status ?? "completed" } } : {}) },
        })),
        nextCursor: null,
      });
    }
    if (url.includes("/opportunities/search")) return json({ opportunities: lead.stage ? [{ pipelineStageId: "s1", status: "open" }] : [] });
    if (url.includes("/opportunities/pipelines")) return json({ pipelines: [{ stages: [{ id: "s1", name: lead.stage ?? "Very Hot Lead" }] }] });
    if (/\/contacts\/[^/?]+\/appointments/.test(url)) return json({ events: lead.appts ?? [] });
    if (url.includes("/customFields")) return json({ customFields: [] });
    if (/\/contacts\/[^/?]+$/.test(url)) return json({ contact: { id: "c1", tags: lead.tags ?? ["ai off", "(v3)"], phone: "+12025550100", firstName: "Sarah" } });
    return json({ message: "not in this fake" }, 404);
  }) as typeof fetch;
}

const seen: { phoneTalk: boolean; answer?: boolean }[] = [];
const ctx = (judgeSend = true) => ({
  tok: "fake", locTz: "America/New_York", pipes: new Map(), fields: new Map(), client: null,
  judge: async (_m: unknown, info?: { phoneTalk: boolean; answer?: boolean }) => { seen.push(info ?? { phoneTalk: false }); return { send: judgeSend, why: judgeSend ? "went quiet" : "booked by phone", english: true }; },
  now: NOW, quietMs: 48 * H, maxAgeMs: 7 * 24 * H, modelNo: new Map<string, string>(), anyHour: true, answer: true, missed: true,
});

const AUTO = "Hi this is Beauty By Size, I saw that we just missed your call how can I help?";
/** AI talking, she called (missed), the phone sent its auto text `agoH` hours ago. */
const afterMissed = (agoH: number, extra: M[] = [], lead: Partial<Lead> = {}): Lead => ({
  stage: "Very Hot Lead",
  msgs: [
    { at: NOW - (agoH + 3) * H, dir: "inbound", body: "Yes" },
    { at: NOW - (agoH + 3) * H + 60_000, dir: "outbound", app: "CloseBot", source: "api", body: "Great! Have you had PMU before?" },
    { at: NOW - agoH * H - 120_000, dir: "inbound", type: "TYPE_CALL", source: "app", body: "", status: "no-answer" },
    { at: NOW - agoH * H, dir: "outbound", source: "app", body: AUTO },
    ...extra,
  ],
  ...lead,
});

describe("AI back on after the phone's own missed-call text", () => {
  it("the text pattern matches the studio setting, not a person", () => {
    assert.ok(MISSED_CALL_AUTO.test(AUTO));
    assert.ok(MISSED_CALL_AUTO.test("Hi this is Permanent Beauty By Diana, I saw that we just missed your call how can I help?"));
    assert.equal(MISSED_CALL_AUTO.test("Sorry I missed your call, I can talk at 5"), false);
  });

  it("AI was talking, auto text 1 h ago, she wrote nothing → AI back on, no text, no model call", async () => {
    fakeGhl(afterMissed(1));
    seen.length = 0;
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "restore");
    assert.equal(seen.length, 0);
  });

  it("switch off → old behavior (no restore)", async () => {
    fakeGhl(afterMissed(1));
    const d = await decide({ ...ctx(), missed: false }, "loc1", "c1");
    assert.notEqual(d.kind, "restore");
  });

  it("the artist texted by hand BEFORE the auto text (after the AI) → no restore", async () => {
    const lead = afterMissed(1);
    lead.msgs.splice(2, 0, { at: NOW - 3 * H, dir: "outbound", source: "mobile", body: "Hi it's Denise, call me" });
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.notEqual(d.kind, "restore");
  });

  it("the artist texted or called AFTER the auto text → no restore", async () => {
    for (const m of [{ at: NOW - 0.5 * H, dir: "outbound" as const, source: "mobile", body: "Hi! Sorry, calling you now" }, { at: NOW - 0.5 * H, dir: "outbound" as const, type: "TYPE_CALL", source: "app", body: "", secs: 120 }]) {
      fakeGhl(afterMissed(1, [m]));
      const d = await decide(ctx(), "loc1", "c1");
      assert.notEqual(d.kind, "restore", JSON.stringify(m));
    }
  });

  it("the AI never talked to her → skip", async () => {
    const lead = afterMissed(1);
    lead.msgs.splice(1, 1);
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "missed-call text: the AI never talked to her" });
  });

  it("auto text over 48 h ago → skip (no backlog)", async () => {
    fakeGhl(afterMissed(50));
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "missed-call text over 48 h ago" });
  });

  it("she wrote after the auto text → skip (no silent AI-on)", async () => {
    fakeGhl(afterMissed(6, [{ at: NOW - 5 * H, dir: "inbound", body: "Yes please, I promise I will pay for the 9th" }]));
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "missed-call text: she wrote after the AI (no silent AI-on)" });
  });

  it("she wrote BEFORE the auto text but after the AI (Henreene) → skip", async () => {
    const lead = afterMissed(1);
    lead.msgs.splice(3, 0, { at: NOW - 1 * H - 60_000, dir: "inbound", body: "Have a question call when you can" });
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "missed-call text: she wrote after the AI (no silent AI-on)" });
  });

  it("paid / goodbye tags still win → skip", async () => {
    for (const tags of [["ai off", "(v3)", "fanbasis buyer"], ["ai off", "(v3)", "goodbye sent"]]) {
      fakeGhl(afterMissed(1, [], { tags }));
      const d = await decide(ctx(), "loc1", "c1");
      assert.equal(d.kind, "skip", tags.join(","));
    }
  });
});

describe("faster run: the model's cached no stops before the slow reads", () => {
  it("thread unchanged since the model said no → skip with no stage / booking / model reads", async () => {
    fakeGhl(afterMissed(1));
    const inner = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => { urls.push(String(input instanceof Request ? input.url : input)); return inner(input, init); }) as typeof fetch;
    seen.length = 0;
    const c = { ...ctx(), missed: false, modelNo: new Map([["c1", "m3"]]) };
    const d = await decide(c, "loc1", "c1");
    assert.equal(d.kind, "skip");
    if (d.kind === "skip") assert.equal(d.why, "model: no (thread unchanged)");
    assert.equal(urls.filter((u) => /opportunities|appointments/.test(u)).length, 0);
    assert.equal(seen.length, 0);
  });
});
