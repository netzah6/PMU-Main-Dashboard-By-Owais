/* The catch (owner 12/28/2026, INBOX 315): she wrote last, nobody answered for 4 h → the AI
   answers with the approved text; nothing ever goes to the artist (owner 12/28, INBOX 316). GHL and the model are faked.
   Run: npx tsx --test src/lib/ai-back-on-catch.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { decideCatch, CATCH_HARD, CATCH_NO_WORDS, goodbyeBackFor, type CatchVerdict } from "@/lib/ai-back-on";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const H = 3600_000;
const NOW = Date.parse("2027-01-10T17:00:00Z"); // noon in New York
const iso = (ms: number) => new Date(ms).toISOString();
type M = { at: number; dir: "inbound" | "outbound"; app?: string; source?: string; body?: string; type?: string };
type Lead = { tags?: string[]; msgs: M[]; appts?: { appointmentStatus: string }[]; dnd?: boolean; phone?: string };

function fakeGhl(lead: Lead) {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/conversations/messages/export")) {
      return json({ messages: lead.msgs.map((m, i) => ({ id: `m${i}`, dateAdded: iso(m.at), direction: m.dir, messageType: m.type ?? "TYPE_SMS", source: m.source ?? "app", body: m.body ?? "hi", meta: m.app ? { marketplace: { appName: m.app } } : {} })), nextCursor: null });
    }
    if (/\/contacts\/[^/?]+\/appointments/.test(url)) return json({ events: lead.appts ?? [] });
    if (url.includes("/opportunities/search")) return json({ opportunities: [] });
    if (/\/contacts\/[^/?]+$/.test(url)) return json({ contact: { id: "c1", tags: lead.tags ?? ["(v3)", "ai off"], phone: lead.phone ?? "+12025550100", firstName: "Sarah", timezone: "America/New_York", dnd: lead.dnd ?? false } });
    return json({ message: "not in this fake" }, 404);
  }) as typeof fetch;
}
const verdict = (v: Partial<CatchVerdict> = {}): CatchVerdict => ({ needs: true, who: "ai", english: true, why: "asks the price", ...v });
const ctx = (o: { v?: Partial<CatchVerdict>; studioAi?: boolean; oldest?: number } = {}) => ({
  tok: "fake", locTz: "America/New_York", pipes: new Map(), fields: new Map(), client: null,
  now: NOW, quietMs: 48 * H, maxAgeMs: 7 * 24 * H, modelNo: new Map<string, string>(), anyHour: false,
  studioAi: o.studioAi ?? true, catchOldestAt: o.oldest ?? NOW - 14 * 24 * H, catchNo: new Map<string, string>(),
  catchJudge: async () => verdict(o.v), goodbyeBack: true,
});
/** AI talked 10 days ago, the artist texted by hand, then she asked `body` `herAgoH` hours ago. */
const lead = (herAgoH: number, body = "How much are brows?", extra: Partial<Lead> = {}): Lead => ({
  msgs: [
    { at: NOW - 300 * H, dir: "inbound", body: "Hi" },
    { at: NOW - 299 * H, dir: "outbound", app: "CloseBot", source: "api", body: "Hi Sarah! Want to book?" },
    { at: NOW - 250 * H, dir: "outbound", source: "mobile", body: "Hi, this is Ashley" },
    { at: NOW - herAgoH * H, dir: "inbound", body },
  ],
  ...extra,
});

describe("the catch: she wrote last, nobody answered", () => {
  it("AI off + old artist touch + price question 6 h ago → the approved sorry text", async () => {
    fakeGhl(lead(6));
    const d = await decideCatch(ctx(), "loc1", "c1");
    assert.equal(d.kind, "send");
    assert.equal(d.kind === "send" && d.mode, "catch");
    assert.equal(d.kind === "send" && d.text, "Hi Sarah, sorry for the wait! Let me help you with that 😊");
  });
  // CloseBot answers only her last message, and only on text (Max 12/30, #360).
  it("she texted, then called → left for the artist (the AI can't answer a call)", async () => {
    const l = lead(6); l.msgs.push({ at: NOW - 5 * H, dir: "inbound", type: "TYPE_CALL", body: "" });
    fakeGhl(l);
    const d = await decideCatch(ctx(), "loc1", "c1");
    assert.equal(d.kind, "skip");
    assert.match(d.kind === "skip" ? d.why : "", /not a text/);
  });
  it("her last message came on Facebook / Instagram → left for the artist", async () => {
    for (const type of ["TYPE_FACEBOOK", "TYPE_INSTAGRAM"]) {
      const l = lead(6); l.msgs[l.msgs.length - 1].type = type;
      fakeGhl(l);
      assert.equal((await decideCatch(ctx(), "loc1", "c1")).kind, "skip", type);
    }
  });
  it("a call earlier, her text is the last message → still caught", async () => {
    const l = lead(6); l.msgs.splice(3, 0, { at: NOW - 8 * H, dir: "inbound", type: "TYPE_CALL", body: "" });
    fakeGhl(l);
    assert.equal((await decideCatch(ctx(), "loc1", "c1")).kind, "send");
  });
  it("no (v3) mark, she came back with a question → still caught", async () => {
    fakeGhl(lead(6, "Do you have Saturday?", { tags: ["ai off"] }));
    assert.equal((await decideCatch(ctx(), "loc1", "c1")).kind, "send");
  });
  // Goodbye come-back (owner 12/29, INBOX 360/362): only a real buying question brings the AI back.
  const gb = (body: string, extraIn: string[] = []) => ({ tags: ["goodbye sent", "ai off", "(v3)"], msgs: [
    { at: NOW - 300 * H, dir: "inbound" as const, body: "Hi" },
    { at: NOW - 299 * H, dir: "outbound" as const, app: "CloseBot", source: "api", body: "Hi Sarah! Brows are $497." },
    ...extraIn.map((b, k) => ({ at: NOW - (200 - k) * H, dir: "inbound" as const, body: b })),
    { at: NOW - 100 * H, dir: "inbound" as const, body: "Too much for me, no thanks" },
    { at: NOW - 99 * H, dir: "outbound" as const, app: "CloseBot", source: "api", body: "No problem, Sarah! Feel free to reach out anytime. Take care!" },
    { at: NOW - 6 * H, dir: "inbound" as const, body },
  ] });
  it("switch off (default): goodbye women stay skipped, no model read (#1856)", async () => {
    fakeGhl(gb("Do you have Saturday? I want to book"));
    let asked = false;
    const d = await decideCatch({ ...ctx(), goodbyeBack: false, catchJudge: async () => { asked = true; return verdict({ buying: true }); } }, "loc1", "c1");
    assert.equal(d.kind === "skip" && d.why, "catch: the AI already said goodbye");
    assert.equal(asked, false);
  });
  it("the switch: true = all, a list = only those studios, else off", () => {
    assert.equal(goodbyeBackFor(true, "a"), true);
    assert.equal(goodbyeBackFor(["demo"], "demo"), true);
    assert.equal(goodbyeBackFor(["demo"], "a"), false);
    assert.equal(goodbyeBackFor(undefined, "a"), false);
    assert.equal(goodbyeBackFor("yes", "a"), false);
  });
  it("Demo live check: only Test Ignore leads are read", async () => {
    fakeGhl(gb("Do you have Saturday? I want to book"));
    const d = await decideCatch({ ...ctx({ v: { buying: true } }), testLeadsOnly: true }, "loc1", "c1");
    assert.equal(d.kind === "skip" && d.why, "catch: Demo — only Test Ignore leads");
  });
  it("goodbye + a real buying question → the AI comes back (catch)", async () => {
    fakeGhl(gb("Actually, do you have Saturday? I want to book"));
    const d = await decideCatch(ctx({ v: { buying: true } }), "loc1", "c1");
    assert.equal(d.kind, "send");
    assert.equal(d.kind === "send" && d.mode, "catch");
  });
  it("goodbye + thanks → quiet, no model read", async () => {
    fakeGhl(gb("Thank you!"));
    let asked = false;
    const d = await decideCatch({ ...ctx(), catchJudge: async () => { asked = true; return verdict({ buying: true }); } }, "loc1", "c1");
    assert.equal(d.kind, "skip");
    assert.equal(asked, false);
  });
  it("goodbye + she asks something but is not buying → quiet", async () => {
    fakeGhl(gb("Maybe after the holidays, how are you?"));
    const d = await decideCatch(ctx({ v: { buying: false } }), "loc1", "c1");
    assert.equal(d.kind, "skip");
    assert.match(d.kind === "skip" ? d.why : "", /no real buying question/);
  });
  it("goodbye + she once said stop texting me → out for good, even with a price question now", async () => {
    fakeGhl(gb("How much is it?", ["Please stop texting me"]));
    let asked = false;
    const d = await decideCatch({ ...ctx(), catchJudge: async () => { asked = true; return verdict({ buying: true }); } }, "loc1", "c1");
    assert.equal(d.kind, "skip");
    assert.match(d.kind === "skip" ? d.why : "", /out for good/);
    assert.equal(asked, false);
  });
  it("goodbye + wrong person → out for good", async () => {
    fakeGhl(gb("Wrong number, who is this?"));
    const d = await decideCatch(ctx({ v: { buying: false } }), "loc1", "c1");
    assert.equal(d.kind, "skip");
  });
  it("goodbye + the model sees an angry / stop thread → out", async () => {
    fakeGhl(gb("How much? You text me way too much"));
    const d = await decideCatch(ctx({ v: { buying: true, stop: true } }), "loc1", "c1");
    assert.equal(d.kind, "skip");
    assert.match(d.kind === "skip" ? d.why : "", /left alone/);
  });
  it("no goodbye: the buying read is not needed (unchanged)", async () => {
    fakeGhl(lead(6, "Can I come Tuesday?"));
    assert.equal((await decideCatch(ctx({ v: { buying: false } }), "loc1", "c1")).kind, "send");
  });
  it("booked clients are the studio's (owner 12/28, INBOX 319): paid, appointment → skip, no model read", async () => {
    let asked = false;
    const c = { ...ctx(), catchJudge: async () => { asked = true; return verdict(); } };
    fakeGhl(lead(6, "What time is my appointment?", { tags: ["(v3)", "deposit collected", "ai off"] }));
    assert.equal((await decideCatch(c, "loc1", "c1")).kind, "skip");
    fakeGhl(lead(6, "Can I move my time?", { appts: [{ appointmentStatus: "confirmed" }] }));
    assert.equal(((await decideCatch(c, "loc1", "c1")) as { why: string }).why, "catch: booked client (appointment) — the studio's");
    fakeGhl(lead(6, "Can I still lock this date?", { appts: [{ appointmentStatus: "invalid" }] }));
    assert.equal((await decideCatch(c, "loc1", "c1")).kind, "send"); // an expired AI hold is not a booking
    assert.equal(asked, true);
  });
  it("not answered, counted: other language, refund/complaint, AI handed her over, studio without AI", async () => {
    fakeGhl(lead(6, "¿Cuánto cuesta?"));
    assert.equal(((await decideCatch(ctx({ v: { english: false } }), "loc1", "c1")) as { why: string }).why, "catch: other language (no approved words yet)");
    fakeGhl(lead(6, "I need a refund"));
    const r = await decideCatch(ctx({ v: { who: "artist", why: "refund" } }), "loc1", "c1");
    assert.equal(r.kind === "skip" && r.modelNo, true);
    fakeGhl(lead(6, "Hello?", { tags: ["(v3)", "ai off", "ai handoff"] }));
    assert.equal((await decideCatch(ctx(), "loc1", "c1")).kind, "skip");
    fakeGhl(lead(6));
    let asked = false;
    const d = await decideCatch({ ...ctx({ studioAi: false }), catchJudge: async () => { asked = true; return verdict(); } }, "loc1", "c1");
    assert.equal(d.kind, "skip"); assert.equal(asked, false);
  });
  it("our sorry text went once and she wrote again, unanswered → no second sorry", async () => {
    const l = lead(6, "Hello?");
    l.msgs.splice(3, 0, { at: NOW - 30 * H, dir: "outbound", source: "api", app: "New PMU Dashboard Connector", body: "Hi Sarah, sorry for the wait! Let me help you with that 😊" });
    fakeGhl(l);
    assert.deepEqual(await decideCatch(ctx(), "loc1", "c1"), { kind: "skip", why: "catch: our sorry text already went once" });
  });
  it("ok / thanks / stop / no → leave her alone (no model call)", async () => {
    for (const body of ["Ok thanks", "STOP", "No thanks", "not interested"]) {
      fakeGhl(lead(6, body));
      let asked = false;
      const d = await decideCatch({ ...ctx(), catchJudge: async () => { asked = true; return verdict(); } }, "loc1", "c1");
      assert.equal(d.kind, "skip", body);
      assert.equal(asked, false, body);
    }
  });
  it("someone answered her → skip; under 4 h → wait; before the window → skip", async () => {
    const l = lead(6); l.msgs.push({ at: NOW - 5 * H, dir: "outbound", source: "mobile", body: "$397" });
    fakeGhl(l);
    assert.deepEqual(await decideCatch(ctx(), "loc1", "c1"), { kind: "skip", why: "someone answered her" });
    fakeGhl(lead(3));
    assert.equal((await decideCatch(ctx(), "loc1", "c1")).kind, "later");
    fakeGhl(lead(100));
    assert.deepEqual(await decideCatch(ctx({ oldest: NOW - 48 * H }), "loc1", "c1"), { kind: "skip", why: "catch: older than the window (no backlog)" });
  });
  it("the model says she needs no answer → skip, remembered", async () => {
    fakeGhl(lead(6, "I'll let you know after the holidays"));
    const d = await decideCatch(ctx({ v: { needs: false, why: "she will come back later" } }), "loc1", "c1");
    assert.equal(d.kind, "skip");
    assert.equal(d.kind === "skip" && d.modelNo, true);
  });
  it("do not disturb / opted out → skip", async () => {
    fakeGhl(lead(6, "How much?", { dnd: true }));
    assert.deepEqual(await decideCatch(ctx(), "loc1", "c1"), { kind: "skip", why: "do not disturb" });
    fakeGhl(lead(6, "How much?", { tags: ["opted out"] }));
    assert.equal((await decideCatch(ctx(), "loc1", "c1")).kind, "skip");
  });
  it("night for her → wait, and the model reads nothing (no cost)", async () => {
    const l = lead(6); l.msgs = l.msgs.map((m) => ({ ...m, at: m.at - 12 * H }));
    fakeGhl(l);
    let asked = false;
    const night = { ...ctx(), now: NOW - 12 * H, catchJudge: async () => { asked = true; return verdict(); } };
    assert.equal((await decideCatch(night, "loc1", "c1")).kind, "later");
    assert.equal(asked, false);
  });
  it("hard reasons stay final; soft ones go to the catch", () => {
    for (const why of ["do not disturb", "someone answered her", "her text needs no answer (ok / thanks)", "tag: opted out", "contact deleted"]) assert.ok(CATCH_HARD.test(why), why);
    for (const why of ["not a V3 lead", "tag: goodbye sent", "artist touch over 7 days ago", "no artist text or call", "AI is not off", "model: no (thread unchanged)", "the studio has no AI", "already checked in", "her text unanswered over 48 h (no backlog)"]) assert.ok(!CATCH_HARD.test(why), why);
    assert.ok(CATCH_NO_WORDS.test("Stop")); assert.ok(!CATCH_NO_WORDS.test("Do you have Saturday?"));
  });
});
