import { test } from "node:test";
import assert from "node:assert/strict";
import { outreachRow, isBlocked, niceName, replyMood, qsTracker, type OutreachGroup, type OutreachPerson } from "./outreach-box";

const G: OutreachGroup = { key: "t", name: "t", tag: "t", start: "2026-12-17T00:00:00Z", firstText: "never got to have our call" };
const CAL = new Set(["disc"]);
const out = (status: string, at = "2026-12-17T18:00:00Z", body = "Hi Ann, we never got to have our call") => ({ direction: "outbound", messageType: "TYPE_SMS", status, dateAdded: at, body });
const inb = (body: string, at = "2026-12-17T19:00:00Z") => ({ direction: "inbound", messageType: "TYPE_SMS", dateAdded: at, body });
const p = (x: Partial<OutreachPerson>): OutreachPerson => ({ contactId: Math.random().toString(), blocked: false, msgs: [], bookings: [], ...x });

test("counts reached, waiting, replied, booked, showed, stops", () => {
  const r = outreachRow(G, [
    p({ msgs: [out("delivered")] }), // reached
    p({ msgs: [out("pending")] }), // waiting
    p({ msgs: [out("delivered", "2026-12-17T18:00:00Z", "Reminder: your call is at 12")] }), // other text only → waiting
    p({ msgs: [out("delivered", "2026-12-10T18:00:00Z")] }), // old text only → waiting
    p({ msgs: [out("delivered"), inb("yes please")], bookings: [{ calendarId: "disc", dateAdded: "2026-12-17 12:00:00", appointmentStatus: "showed" }] }),
    p({ msgs: [out("delivered"), inb("STOP")] }), // stop by text
    p({ blocked: true }), // blocked, never reached
    p({ bookings: [{ calendarId: "disc", dateAdded: "2026-12-10 12:00:00", appointmentStatus: "confirmed" }] }), // old booking
    p({ bookings: [{ calendarId: "other", dateAdded: "2026-12-17 12:00:00" }] }), // not a sales calendar
  ], CAL);
  assert.deepEqual({ ...r, key: undefined, name: undefined, tag: undefined, start: undefined, names: undefined }, { key: undefined, name: undefined, tag: undefined, start: undefined, names: undefined, inGroup: 8, takenOut: 1, bookedCancelled: 0, texted: 4, reached: 3, waiting: 5, replied: 2, booked: 1, showed: 1, stops: 1 });
  // Names behind each number match the counts (people without a name show as "(no name)").
  for (const k of ["texted", "reached", "waiting", "replied", "booked", "stops"] as const) assert.equal(r.names?.[k].length, r[k]);
});

test("a cancelled booking is not booked (shown apart); invalid is neither", () => {
  const r = outreachRow(G, [
    p({ bookings: [{ calendarId: "disc", dateAdded: "2026-12-17 09:00:00", appointmentStatus: "cancelled" }] }),
    p({ bookings: [{ calendarId: "disc", dateAdded: "2026-12-17 09:00:00", appointmentStatus: "invalid" }] }),
  ], CAL);
  assert.equal(r.booked, 0);
  assert.equal(r.bookedCancelled, 1);
});

test("people pulled out by hand do not count in the group", () => {
  const r = outreachRow({ ...G, takenOut: ["x"] }, [p({ contactId: "x" }), p({ msgs: [out("delivered")] })], CAL);
  assert.equal(r.inGroup, 1); assert.equal(r.takenOut, 1); assert.equal(r.waiting, 0);
});

test("text block from STOP (permanent) counts as blocked", () => {
  assert.equal(isBlocked({ id: "a", dndSettings: { SMS: { status: "permanent" } } }), true);
  assert.equal(isBlocked({ id: "a", dndSettings: { SMS: { status: "inactive" } } }), false);
  assert.equal(isBlocked({ id: "a", dnd: true }), true);
});

test("plan: counts the timer's next texts per Pacific day; stopped, replied, booked or stop-labelled people get none", async () => {
  const { planDays } = await import("./outreach-box");
  const g: OutreachGroup = { ...G, schedule: [4, 11], stopTags: ["noshow hold"] };
  const first = Date.parse("2026-12-17T18:00:00Z"); // Thu 10 AM PT
  const now = Date.parse("2026-12-18T20:00:00Z");
  const base = { contactId: "x", blocked: false, msgs: [], bookings: [], firstAt: first, stopped: false, replied: false, booked: false };
  const plan = planDays(g, [
    { ...base },
    { ...base, tags: ["noshow hold"] },
    { ...base, replied: true },
    { ...base, booked: true },
    { ...base, stopped: true },
    { ...base, firstAt: null },
  ], now, 14);
  const n = (day: string) => plan.find((x) => x.day === day)?.n;
  assert.equal(n("12/21"), 1); // day 4 = Mon 12/21
  assert.equal(n("12/28"), 1); // day 11 = Mon 12/28
  assert.equal(plan.reduce((a, x) => a + x.n, 0), 2);
});

test("plan: a send on Sunday moves to Monday", async () => {
  const { planDays } = await import("./outreach-box");
  const g: OutreachGroup = { ...G, schedule: [3] };
  const first = Date.parse("2026-12-17T18:00:00Z"); // + 3 days = Sun 12/20
  const plan = planDays(g, [{ contactId: "x", blocked: false, msgs: [], bookings: [], firstAt: first, stopped: false, replied: false, booked: false }], Date.parse("2026-12-18T20:00:00Z"));
  assert.equal(plan.find((x) => x.day === "12/20")?.n, 0);
  assert.equal(plan.find((x) => x.day === "12/21")?.n, 1);
});

test("pool: one count per person, +1 numbers only, skip labels out", async () => {
  const { poolLeft, PLAN_POOLS } = await import("./outreach-box");
  const def = PLAN_POOLS[0];
  assert.equal(poolLeft(def, [
    { contactId: "a", contact: { phone: "+15551234567", tags: [] } },
    { contactId: "a", contact: { phone: "+15551234567", tags: [] } }, // same person twice
    { contactId: "b", contact: { phone: "+447700900123", tags: [] } }, // UK
    { contactId: "c", contact: { phone: "+15551234568", tags: ["client match"] } },
    { contactId: "d", contact: { phone: "+15551234569", tags: ["noshow outreach start"] } }, // already in the follow-up
    { contactId: "e", contact: { phone: null, tags: [] } },
  ]), 1);
});

test("names behind a click are A–Z", () => {
  const r = outreachRow(G, [
    { contactId: "b", name: "Zoe Z", blocked: false, msgs: [{ direction: "outbound", messageType: "TYPE_SMS", status: "delivered", dateAdded: "2026-12-17T15:00:00Z", body: "We never got to have our call" }], bookings: [] },
    { contactId: "a", name: "Amy A", blocked: false, msgs: [{ direction: "outbound", messageType: "TYPE_SMS", status: "undelivered", dateAdded: "2026-12-17T15:00:00Z", body: "We never got to have our call" }], bookings: [] },
  ], new Set(["disc"]));
  assert.deepEqual(r.names?.texted, ["Amy A", "Zoe Z"]);
  assert.deepEqual(r.names?.reached, ["Zoe Z"]);
  assert.deepEqual(r.names?.waiting, ["Amy A"]);
});

test("names get capital letters", () => {
  assert.equal(niceName("karen  craver"), "Karen Craver");
  assert.equal(niceName("DhanaLaxmi Panthangi"), "DhanaLaxmi Panthangi");
  assert.equal(niceName("mary-jo o'neil"), "Mary-Jo O'neil");
});

test("Quick Start tracker: reply mood rule", () => {
  assert.equal(replyMood(["$450 for powder"], false, false), "unsure"); // 12/21 night: a price alone is not clear interest
  assert.equal(replyMood(["No thank you! Everything has been going ok so far", "hmm"], false, false), "unsure");
  assert.equal(replyMood(["Ok but I sent an email saying I wanted to discontinue"], false, false), "negative");
  assert.equal(replyMood(["Yes please i will appreciate if you can turn them off"], false, false), "unsure");
  assert.equal(replyMood(["What's the catch?"], false, false), "unsure"); // 12/21 night: a bare question is not a clear yes
  assert.equal(replyMood(["I don't know that person. I had the other agency. Did they change the pr?"], false, false), "unsure");
  assert.equal(replyMood(["Thank you for the information! Let me take some time to think it over"], false, false), "unsure");
  assert.equal(replyMood(["How does it work ?"], false, false), "positive");
  assert.equal(replyMood(["Ok. Let try it"], false, false), "positive");
  assert.equal(replyMood(["Ok I think I will pass at this tie. Thank you so much"], false, false), "negative");
  assert.equal(replyMood(["Ok thank you"], false, false), "unsure");
  assert.equal(replyMood(["Ok gracias"], false, false), "unsure");
  assert.equal(replyMood(["Ok let me think it over. Thank you"], false, false), "unsure");
  assert.equal(replyMood(["can you please make sure this the ads stop"], false, false), "unsure");
  assert.equal(replyMood(["Hi Francisco! I wanted to let you know that I'm interested in the pay-per-appointment offer"], false, false), "positive");
  assert.equal(replyMood(["I will pass", "50+75+ 20  125 per client its too much"], false, false), "negative");
  assert.equal(replyMood(["Hi no not at the moment thank you"], false, false), "negative");
  assert.equal(replyMood(["Who is this", "Plz stop"], true, false), "negative");
  assert.equal(replyMood(["hmm"], false, false), "unsure");
  assert.equal(replyMood(["no"], false, true), "positive"); // booked wins
});

test("Quick Start tracker: every person lands in one place", () => {
  const g = { key: "qs", name: "QS", tag: "t", start: "2026-12-16T00:00:00Z", firstText: "brow clients in January", tracker: { followTexts: 3, calendars: ["QS"] } };
  const out = (at: string, body = "Are you taking new brow clients in January?") => ({ direction: "outbound", messageType: "TYPE_SMS", status: "delivered", dateAdded: at, body });
  const inb = (at: string, body: string) => ({ direction: "inbound", messageType: "TYPE_SMS", status: "", dateAdded: at, body });
  const p = (contactId: string, msgs: ReturnType<typeof out>[], extra: Partial<{ blocked: boolean; tags: string[]; bookings: { calendarId: string; dateAdded: string; appointmentStatus: string }[] }> = {}) =>
    ({ contactId, name: contactId, blocked: false, tags: [], bookings: [], msgs, ...extra });
  const t = qsTracker(g, [
    p("a", [out("2026-12-17T14:00:00Z")]),                                                        // follow-ups, no reply
    p("b", [out("2026-12-17T14:00:00Z"), out("2026-12-21T14:00:00Z", "x"), out("2026-12-26T14:00:00Z", "y")]), // all texts, no reply
    p("c", [out("2026-12-17T14:00:00Z"), inb("2026-12-17T15:00:00Z", "how does it work?")], { tags: ["ppa ai on"] }), // positive, AI follows
    p("d", [out("2026-12-17T14:00:00Z"), inb("2026-12-17T15:00:00Z", "stop")], { blocked: true }),            // negative
    p("e", [out("2026-12-17T14:00:00Z"), inb("2026-12-17T15:00:00Z", "yes")], { bookings: [{ calendarId: "QS", dateAdded: "2026-12-18 09:00:00", appointmentStatus: "confirmed" }] }), // booked
    p("f", [out("2026-12-17T14:00:00Z")], { blocked: true }),                                     // blocked, never replied
    p("g", []),                                                                                    // never texted: not in pool
  ])!;
  assert.deepEqual([t.pool, t.replied, t.positive, t.negative, t.unsure, t.booked, t.fuBefore, t.fuDone, t.fuAfter, t.repliedIdle, t.stoppedSilent], [6, 3, 2, 1, 0, 1, 1, 1, 1, 0, 1]);
  assert.equal(t.pool, t.replied + t.fuBefore + t.fuDone + t.stoppedSilent);
});
