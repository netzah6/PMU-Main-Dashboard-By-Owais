/* Passed-day stop: reading days, the lead's steps, and the Mac Mini function against a fake CloseBot. Run: npx tsx --test src/lib/passed-day-stop.test.ts */
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { dueNow, firstOver, mergeResults, noteOffers, stopScript, stopText, threeTimes, type State, type StopPick } from "@/lib/passed-day-stop";

const NY = "America/New_York";
const over = (t: string, at: string) => { const x = firstOver(t, at, NY); return x === null ? null : new Date(x).toISOString(); };
const msg = (id: string, direction: string, dateAdded: string, body: string) => ({ id, contactId: "c1", direction, dateAdded, body });
const H = 3600_000;

describe("reading a day", () => {
  it("day + time, day only, 'the 28th', weekday with a time", () => {
    assert.equal(over("Your Monday, Dec 28 at 11 AM time isn't booked yet", "2026-12-24T18:00:00Z"), "2026-12-28T16:00:00.000Z");
    assert.equal(over("Would Monday, Dec 28 or Tuesday, Dec 29 work?", "2026-12-24T18:00:00Z"), "2026-12-29T05:00:00.000Z");
    assert.equal(over("Monday the 28th at 2:00 PM or Tuesday the 29th at 1:00 PM", "2026-12-23T18:00:00Z"), "2026-12-28T19:00:00.000Z");
    assert.equal(over("I have Tuesday at 1 PM", "2026-12-30T18:00:00Z"), "2027-01-05T18:00:00.000Z");
    assert.equal(over("Friday, January 8 at 10 AM", "2026-12-30T18:00:00Z"), "2027-01-08T15:00:00.000Z");
  });
  it("a day already over counts, unless the text says so itself", () => {
    assert.equal(over("Your Monday, Dec 28 at 11 AM time isn't booked yet", "2026-12-30T18:00:00Z"), "2026-12-28T16:00:00.000Z");
    assert.equal(over("Dec 29 has already passed, I have Monday, January 4 at 10 AM", "2026-12-30T18:00:00Z"), "2027-01-04T15:00:00.000Z");
  });
  it("no day we offered", () => {
    assert.equal(over("We are closed on Sunday", "2026-12-30T18:00:00Z"), null);
    assert.equal(over("Hey, did you get my last text?", "2026-12-30T18:00:00Z"), null);
  });
});

describe("the 3 times", () => {
  const now = Date.parse("2026-12-31T18:00:00Z");
  it("3 different days when there are 3", () => {
    const t = threeTimes(["2027-01-02T16:30:00-08:00", "2027-01-02T17:00:00-08:00", "2027-01-07T10:30:00-08:00", "2027-01-07T13:00:00-08:00", "2027-01-09T14:00:00-08:00", "2027-01-09T15:30:00-08:00"], now)!;
    assert.equal(stopText("Jasmine", t), "Hi Jasmine, just checking in. I have Saturday, Jan 2 at 4:30 PM, Thursday, Jan 7 at 1:00 PM or Saturday, Jan 9 at 3:30 PM open. Which one works best for you?");
  });
  it("never a time that is over or too soon; too few times → the text without days", () => {
    assert.equal(threeTimes(["2026-12-28T10:00:00-05:00", "2026-12-31T14:00:00-05:00", "2027-01-02T10:00:00-05:00", "2027-01-02T10:30:00-05:00"], now), null);
    assert.equal(firstOver(stopText("Jasmine", null), "2026-12-31T18:00:00Z", NY), null);
  });
});

describe("a lead's steps", () => {
  const at0 = "2026-12-24T18:00:00Z", now = Date.parse("2026-12-26T18:00:00Z");
  const fresh = () => { const st: State = { leads: {}, read: {} }; noteOffers(st, "L", [msg("1", "outbound", at0, "I have Monday, Dec 28 at 11 AM")], NY); delete st.leads["L:c1"].again; return st; };
  const hold: StopPick[] = [{ key: "L:c1", op: "hold", contactId: "c1", sourceId: "s", overAt: 1, gapDays: 3 }];
  const send: StopPick[] = [{ key: "L:c1", op: "send", contactId: "c1", sourceId: "s", text: "x" }];
  it("held → due at the old time → text", () => {
    const st = fresh();
    assert.equal(dueNow(st, now).hold.length, 1);
    mergeResults(st, hold, [{ key: "L:c1", op: "hold", result: "held", next: "2026-12-30T15:55:00.000Z" }], now);
    assert.equal(dueNow(st, now).send.length, 0);
    assert.equal(dueNow(st, Date.parse("2026-12-30T16:00:00Z")).send.length, 1);
  });
  it("not reached or failed → tried again, never dropped", () => {
    const st = fresh();
    mergeResults(st, hold, [], now);
    assert.equal(dueNow(st, now).hold.length, 1);
    mergeResults(st, hold, [{ key: "L:c1", op: "hold", result: "error" }], now);
    assert.equal(dueNow(st, now).hold.length, 1);
  });
  it("she answers without a new day → the old day is still watched", () => {
    const st = fresh();
    mergeResults(st, hold, [{ key: "L:c1", op: "hold", result: "held", next: "2026-12-30T15:55:00.000Z" }], now);
    noteOffers(st, "L", [msg("2", "inbound", "2026-12-27T18:00:00Z", "ok thanks")], NY);
    assert.equal(dueNow(st, now).hold.length, 1);
    assert.equal(st.leads["L:c1"].overAt, Date.parse("2026-12-28T16:00:00Z"));
  });
  it("after the text her moved check-in stays watched; an unsure text is not sent again", () => {
    for (const result of ["sent", "unsure", "recent", "ai_off"]) {
      const st = fresh();
      mergeResults(st, send, [{ key: "L:c1", op: "send", result }], now);
      assert.equal(dueNow(st, now + 25 * H).send.length, 0, result);
      assert.equal(dueNow(st, now + 25 * H).hold.length, 1, result);
    }
  });
  it("a newer text while the list is out is looked at again", () => {
    const st = fresh();
    noteOffers(st, "L", [msg("3", "outbound", "2026-12-26T17:00:00Z", "I have Friday, Jan 8 at 10 AM")], NY);
    mergeResults(st, hold, [{ key: "L:c1", op: "hold", result: "in_time", next: "2027-01-20T15:00:00.000Z" }], now);
    assert.equal(dueNow(st, now).hold.length, 1);
  });
});

// ── The function itself ─────────────────────────────────────────────────────
type Fake = { followUpTime: string | null; tz: string; tags: string[]; last: string; dir: string; lastAt: string; pend: { body: string; status: string }[]; puts: string[]; posts: string[]; toggles: number; stuck?: boolean };
const realFetch = globalThis.fetch, realTimeout = globalThis.setTimeout;
afterEach(() => { globalThis.fetch = realFetch; globalThis.setTimeout = realTimeout; delete (globalThis as { window?: unknown }).window; });
const lead = (o: Partial<Fake> = {}): Fake => ({ followUpTime: "2027-01-06T10:55:00.12", tz: NY, tags: [], last: "old", dir: "out", lastAt: "2026-12-20T10:00:00", pend: [], puts: [], posts: [], toggles: 0, ...o });
async function run(f: Fake, p: Record<string, unknown>, dry = false) {
  (globalThis as { window?: unknown }).window = { Clerk: { session: { getToken: async () => "t" } } };
  globalThis.setTimeout = ((fn: () => void) => { queueMicrotask(fn); return 0; }) as unknown as typeof setTimeout;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), json = (o: unknown) => new Response(JSON.stringify(o)), body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.endsWith("/lead/search")) return json({ leads: [{ id: "x", contactId: "c1", source: { id: "other" } }, { id: "l1", contactId: "c1", source: { id: "s" } }] });
    if (url.endsWith("/l1/ai-toggle")) { f.toggles++; f.tags = []; return json({}); }
    if (url.includes("/l1/instance/")) {
      f.puts.push(body.followUpTime);
      if (!f.stuck) f.followUpTime = new Date(Date.parse(body.followUpTime) - 5 * H).toISOString().slice(0, 23);
      return json({});
    }
    if (url.endsWith("/l1/scheduled-message")) {
      if (init?.method !== "POST") { const now = f.pend.filter((x) => x.status === "pending"); if (now.length && f.posts.length) { f.pend = []; f.last = f.posts[0]; f.dir = "external"; f.tags = ["ai off"]; } return json(now); }
      f.posts.push(body.body); f.pend.push({ body: body.body, status: "pending" }); return json({ status: "pending" });
    }
    if (url.endsWith("/lead/l1")) return json({ tags: f.tags, lastMessage: f.last, lastMessageDirection: f.dir, lastMessageTime: f.lastAt, instances: [{ botId: "b", followUpTime: f.followUpTime, followUpTimezone: f.tz }] });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  await (new Function(`return (${stopScript([{ key: "k", contactId: "c1", sourceId: "s", ...p } as unknown as StopPick], null, dry)})`)() as () => Promise<string>)();
  return ((globalThis as unknown as { window: { __stopOut: { result: string; next?: string }[] } }).window.__stopOut)[0];
}
const HOLD = { op: "hold", overAt: Date.parse("2026-12-28T16:00:00Z"), gapDays: 3 };
const SEND = { op: "send", text: "Hi Jasmine, just checking in. I have A, B or C open. Which one works best for you?" };

describe("Mac Mini: passed-day stop in CloseBot", () => {
  it("moves a check-in that comes after the day is over, and says when it was due", async () => {
    const f = lead(), r = await run(f, HOLD);
    assert.equal(r.result, "held"); assert.equal(r.next, "2027-01-06T15:55:00.000Z"); assert.deepEqual(f.puts, ["2027-01-09T15:55:00.000Z"]);
  });
  it("leaves a check-in that comes before the day is over; dry changes nothing", async () => {
    const f = lead();
    assert.equal((await run(f, { ...HOLD, overAt: Date.parse("2027-01-08T15:00:00Z") })).result, "in_time");
    assert.equal((await run(f, HOLD, true)).result, "would_hold");
    assert.equal((await run(lead({ followUpTime: null }), HOLD)).result, "none");
    assert.equal(f.puts.length, 0);
  });
  it("a move that did not stick is an error, not 'held'", async () => assert.equal((await run(lead({ stuck: true }), HOLD)).result, "error"));
  it("sends once, then turns the AI back on", async () => {
    const f = lead(), r = await run(f, SEND);
    assert.equal(r.result, "sent"); assert.deepEqual(f.posts, [SEND.text]); assert.equal(f.toggles, 1); assert.deepEqual(f.tags, []);
  });
  it("no text: artist took over, she wrote, a text just went, one is planned", async () => {
    const cases: [Partial<Fake>, string][] = [[{ tags: ["ai off"] }, "ai_off"], [{ dir: "in" }, "replied"], [{ lastAt: new Date(Date.now() - H).toISOString() }, "recent"], [{ pend: [{ body: "x", status: "pending" }] }, "planned"]];
    for (const [o, want] of cases) { const f = lead(o); assert.equal((await run(f, SEND)).result, want); assert.equal(f.posts.length, 0); assert.equal(f.toggles, 0); }
  });
  it("our own text left the AI off → the next look turns it on; an artist's 'ai off' stays", async () => {
    const ours = lead({ tags: ["ai off"], last: SEND.text }); await run(ours, HOLD); assert.equal(ours.toggles, 1);
    const hers = lead({ tags: ["ai off"], last: "Hi it's me, call me" }); await run(hers, HOLD); assert.equal(hers.toggles, 0);
  });
});
