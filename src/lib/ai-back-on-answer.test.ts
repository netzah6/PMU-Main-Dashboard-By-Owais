/* Task 131 (owner 12/18/2026, "Let's go with the 4 hours"): she wrote AFTER
   the artist's hand text and nobody answered her for 4 hours → one "sorry for
   the wait" text, AI back on. GHL and the model are faked.
   Run: npx tsx --test src/lib/ai-back-on-answer.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PHONE_TALK_SINCE, decide, AI_BACK_ON_ANSWER_TEXT, NO_ANSWER_NEEDED } from "@/lib/ai-back-on";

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
  now: NOW, quietMs: 48 * H, maxAgeMs: 7 * 24 * H, modelNo: new Map<string, string>(), anyHour: true, answer: true,
});

/** AI talked, the artist texted by hand `handAgoH` h ago, then she wrote `herAgoH` h ago (body). */
const afterHand = (handAgoH: number, herAgoH: number, body = "Do you have anything Saturday?", extra: Partial<Lead> = {}): Lead => ({
  stage: "Very Hot Lead",
  msgs: [
    { at: NOW - (handAgoH + 2) * H, dir: "inbound", body: "How much for brows?" },
    { at: NOW - (handAgoH + 2) * H + 60_000, dir: "outbound", app: "CloseBot", source: "api", body: "Brows are $497." },
    { at: NOW - handAgoH * H, dir: "outbound", source: "mobile", body: "Hi, this is Ashley, I will check my calendar" },
    { at: NOW - herAgoH * H, dir: "inbound", body },
  ],
  ...extra,
});

describe("AI back on: she wrote after the artist, no answer for 4 hours", () => {
  it("5 h unanswered → the approved text, answer mode, the model is asked about the ANSWER case", async () => {
    fakeGhl(afterHand(6, 5));
    seen.length = 0;
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "send");
    if (d.kind !== "send") return;
    assert.equal(d.mode, "answer");
    assert.equal(d.text, "Hi Sarah, sorry for the wait! Let me help you with that 😊");
    assert.equal(AI_BACK_ON_ANSWER_TEXT, "Hi {first}, sorry for the wait! Let me help you with that 😊");
    assert.deepEqual(seen, [{ phoneTalk: false, answer: true }]);
  });

  it("under 4 h → wait (the artist may still answer)", async () => {
    fakeGhl(afterHand(4, 3));
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "later", why: "her text unanswered under 4 h" });
  });

  it("path switched off → same as before 12/18: skip", async () => {
    fakeGhl(afterHand(6, 5));
    const d = await decide({ ...ctx(), answer: false }, "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "she replied after the artist" });
  });

  it("the artist answered her by text after her text → no 'sorry' text (only the normal 48-hour rule)", async () => {
    const lead = afterHand(8, 6);
    lead.msgs.push({ at: NOW - 5 * H, dir: "outbound", source: "mobile", body: "Saturday 2pm works!" });
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "later", why: "artist touch under 48 h ago" });
  });

  it("the artist CALLED her after her text → no 'sorry' text", async () => {
    const lead = afterHand(8, 6);
    lead.msgs.push({ at: NOW - 5 * H, dir: "outbound", type: "TYPE_CALL", source: "app", body: "", secs: 200 });
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind === "send", false);
  });

  it("an automation or the AI texted her after her text → skip", async () => {
    const lead = afterHand(8, 6);
    lead.msgs.push({ at: NOW - 5 * H, dir: "outbound", source: "workflow", body: "Your appointment reminder" });
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "someone answered her" });
  });

  it("only ok / thanks / emoji after the artist → skip, no model call", async () => {
    for (const body of ["Ok thanks!", "Thank you 😊", "👍", "Sounds good", "Liked “Hi, this is Ashley”"]) {
      fakeGhl(afterHand(6, 5, body));
      seen.length = 0;
      const d = await decide(ctx(), "loc1", "c1");
      assert.deepEqual(d, { kind: "skip", why: "her text needs no answer (ok / thanks)" }, body);
      assert.equal(seen.length, 0);
    }
  });

  it("a real question is not mistaken for ok/thanks", () => {
    for (const b of ["Ok do you have Saturday?", "Thanks, how much is the deposit?", "yes", "Ok great, do you have anything Saturday?"]) assert.equal(NO_ANSWER_NEEDED.test(b), false, b);
  });

  it("booked (appointment) → skip", async () => {
    fakeGhl(afterHand(6, 5, "See you Saturday!", { appts: [{ appointmentStatus: "confirmed" }] }));
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "skip");
  });

  it("stage Declining / Deposit → skip", async () => {
    for (const stage of ["Declining🔴", "Deposit Collected😍"]) {
      fakeGhl(afterHand(6, 5, "Do you have Saturday?", { stage }));
      const d = await decide(ctx(), "loc1", "c1");
      assert.equal(d.kind, "skip", stage);
    }
  });

  it("paid / goodbye / opted out tags → skip", async () => {
    for (const tags of [["ai off", "(v3)", "fanbasis buyer"], ["ai off", "(v3)", "goodbye sent"], ["ai off", "(v3)", "opted out"]]) {
      fakeGhl(afterHand(6, 5, "Do you have Saturday?", { tags }));
      const d = await decide(ctx(), "loc1", "c1");
      assert.equal(d.kind, "skip", tags.join(","));
    }
  });

  it("the model says no (artist promised to call) → skip", async () => {
    fakeGhl(afterHand(6, 5));
    const d = await decide(ctx(false), "loc1", "c1");
    assert.equal(d.kind, "skip");
  });

  it("unanswered over 48 h → skip (no backlog on go-live day)", async () => {
    fakeGhl(afterHand(60, 50));
    const d = await decide(ctx(), "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "her text unanswered over 48 h (no backlog)" });
  });

  /* #314b (12/28/2026): the 7-day window, only once answerWideSince is set; no backlog from before it. */
  it("7-day window on: a 5-day-old unanswered text gets the sorry text", async () => {
    fakeGhl(afterHand(130, 120));
    const d = await decide({ ...ctx(), answerOldestAt: NOW - 7 * 24 * H }, "loc1", "c1");
    assert.equal(d.kind, "send");
    assert.equal(d.kind === "send" && d.mode, "answer");
  });
  it("7-day window on: a text from before (switch-on − 48 h) stays skipped", async () => {
    fakeGhl(afterHand(130, 120));
    const d = await decide({ ...ctx(), answerOldestAt: NOW - 72 * H }, "loc1", "c1");
    assert.deepEqual(d, { kind: "skip", why: "her text too old for the 7-day window (no backlog)" });
  });
  it("7-day window on: over 7 days → skip", async () => {
    fakeGhl(afterHand(170, 169));
    const d = await decide({ ...ctx(), maxAgeMs: 8 * 24 * H, answerOldestAt: NOW - 7 * 24 * H }, "loc1", "c1");
    assert.equal(d.kind, "skip");
  });

  it("once ever: our check-in or this text already in the thread → skip", async () => {
    for (const body of ["Hi Sarah, sorry for the wait! Let me help you with that 😊", "Hi Sarah, still thinking about your Eyebrows? Happy to answer any questions 💜"]) {
      const lead = afterHand(10, 9);
      lead.msgs.splice(2, 0, { at: NOW - 20 * H, dir: "outbound", source: "api", app: "New PMU Dashboard Connector", body });
      fakeGhl(lead);
      const d = await decide(ctx(), "loc1", "c1");
      assert.deepEqual(d, { kind: "skip", why: "already checked in (thread)" }, body);
    }
  });

  it("unchanged: quiet lead after a hand text still gets the 48-hour check-in", async () => {
    const lead = afterHand(72, 0);
    lead.msgs.pop();
    fakeGhl(lead);
    const d = await decide(ctx(), "loc1", "c1");
    assert.equal(d.kind, "send");
    if (d.kind === "send") assert.equal(d.mode, "checkin");
  });
});
