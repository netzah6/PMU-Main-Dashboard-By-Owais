/* AI back on after a PHONE TALK (owner 12/16/2026, #95): after the artist
   talks with a lead by phone (answered, 1+ min) the AI comes back after 2
   quiet days with the same check-in and the same skips. Talks before
   PHONE_TALK_SINCE stay skipped (no backlog on go-live day). GHL and the
   model are faked — nothing leaves this machine.
   Run: npx tsx --test src/lib/ai-back-on-phone.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PHONE_TALK_SINCE, decide } from "@/lib/ai-back-on";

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

const seen: { phoneTalk: boolean }[] = [];
const ctx = (judgeSend = true) => ({
  tok: "fake", locTz: "America/New_York", pipes: new Map(), fields: new Map(), client: null,
  judge: async (_m: unknown, info?: { phoneTalk: boolean }) => { seen.push(info ?? { phoneTalk: false }); return { send: judgeSend, why: judgeSend ? "went quiet" : "booked by phone", english: true }; },
  now: NOW, quietMs: 48 * H, maxAgeMs: 7 * 24 * H, modelNo: new Map<string, string>(), anyHour: true,
});

/** AI talked, then the artist called (secs long) `callAgoH` hours ago, then silence. */
const afterCall = (callAgoH: number, secs: number, extra: Partial<Lead> = {}): Lead => ({
  msgs: [
    { at: NOW - (callAgoH + 5) * H, dir: "inbound", body: "How much for brows?" },
    { at: NOW - (callAgoH + 5) * H + 60_000, dir: "outbound", app: "CloseBot", source: "api", body: "Brows are $497." },
    { at: NOW - callAgoH * H, dir: "outbound", type: "TYPE_CALL", source: "app", body: "", secs },
  ],
  ...extra,
});

describe("AI back on after a phone talk (owner 12/16/2026)", () => {
  it("a real phone talk (1+ min), 3 quiet days → check-in, and the model is told it was a call", async () => {
    fakeGhl(afterCall(72, 240));
    seen.length = 0;
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "send");
    if (d.kind === "send") { assert.equal(d.touchBy, "call"); assert.match(d.text, /^Hi Sarah, still thinking about it\? Happy to answer any questions/); }
    assert.deepEqual(seen, [{ phoneTalk: true }]);
  });

  it("waits the 2 quiet days after the talk", async () => {
    fakeGhl(afterCall(30, 240));
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "later");
  });

  it("a talk from BEFORE the rule went live stays skipped (no backlog)", async () => {
    fakeGhl(afterCall(72, 240));
    const d = await decide({ ...ctx(), phoneTalkSince: NOW }, "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "the artist talked with her by phone (before the rule went live)" });
  });

  it("the default go-live moment is 12/17/2026", () => {
    assert.equal(new Date(PHONE_TALK_SINCE).toISOString(), "2026-12-17T00:00:00.000Z");
  });

  it("same skips: an appointment in GHL (booked on the phone) → no text", async () => {
    fakeGhl(afterCall(72, 240, { appts: [{ appointmentStatus: "confirmed" }] }));
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "skip");
  });

  it("same skips: paid, said no (stop tag), finished stage", async () => {
    for (const lead of [
      afterCall(72, 240, { tags: ["ai off", "(v3)", "fanbasis buyer"] }),
      afterCall(72, 240, { tags: ["ai off", "(v3)", "not interested"] }),
      afterCall(72, 240, { stage: "Declining" }),
    ]) {
      fakeGhl(lead);
      const d = await decide(ctx(), "loc1", "c1");
      assert.equal(d.kind, "skip", JSON.stringify(lead));
    }
  });

  it("same skips: she replied after the call → no text", async () => {
    const lead = afterCall(72, 240);
    lead.msgs.push({ at: NOW - 60 * H, dir: "inbound", body: "Thanks, see you Friday" });
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "she replied after the artist" });
  });

  it("the model can still say no (e.g. the texts show she booked)", async () => {
    fakeGhl(afterCall(72, 240));
    const d = await decide(ctx(false), "loc1", "c1");
    assert.equal(d.kind, "skip");
  });

  it("unchanged: a short call (under 1 min) or a hand text still comes back as before", async () => {
    fakeGhl(afterCall(72, 20));
    seen.length = 0;
    const d = await decide({ ...ctx(), phoneTalkSince: NOW }, "loc1", "c1"); // the cut-off only touches real talks
    assert.equal(d.kind, "send");
    assert.deepEqual(seen, [{ phoneTalk: false }]);
  });
});

describe("AI back on in Call Later / 2nd Attempt (owner 12/16/2026, 'Yes, come back')", () => {
  /** AI talked, then the artist texted by hand 72 h ago, then silence. */
  const afterText = (stage: string): Lead => ({
    stage,
    msgs: [
      { at: NOW - 80 * H, dir: "inbound", body: "How much for brows?" },
      { at: NOW - 80 * H + 60_000, dir: "outbound", app: "CloseBot", source: "api", body: "Brows are $497." },
      { at: NOW - 72 * H, dir: "outbound", source: "app", body: "When would you like to come in?" },
    ],
  });
  for (const stage of ["Call Later 📅", "2nd Attempt1️⃣", "Very Hot-Lead"]) {
    it(`check-in in stage "${stage}"`, async () => {
      fakeGhl(afterText(stage));
      const d = await decide(ctx(), "loc1", "c1");
      assert.equal(d.kind, "send");
    });
  }
  for (const stage of ["Declining🔴", "Session Done✅", "Deposit Collected😍", "Booked", "Reactivation♻️3️⃣", "Contact Later"]) {
    it(`still no check-in in stage "${stage}"`, async () => {
      fakeGhl(afterText(stage));
      const d = await decide(ctx(), "loc1", "c1");
      assert.equal(d.kind, "skip");
    });
  }
});
