/* Sales tab "Send texts" rules (owner 297 + 298). Run: npx tsx --test src/lib/sales-outreach.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leftOut, render, unknownFills, isApproved, wordsKey, firstNameOf, newRun, type ClientSets, type Contact } from "./sales-outreach";
import { applyMessages, inWindow, mayGoNow, nextDue, summarize, waitWords, type Msg, type SentText } from "./sales-outreach-track";
import { memStore } from "./sales-outreach-store";

const cl = (o: Partial<ClientSets> = {}): ClientSets => ({ ids: new Set(), phones: new Set(), emails: new Set(), dq: new Set(), ...o });
const c = (o: Partial<Contact> = {}): Contact => ({ id: "c1", firstName: "ann", lastName: "Lee", phone: "+15551234567", email: "a@b.com", tags: [], ...o });

test("always left out", () => {
  assert.equal(leftOut(c(), cl(), false), null);
  assert.equal(leftOut(c({ firstName: "Test", lastName: "Ignore" }), cl(), false), "test");
  assert.equal(leftOut(c(), cl({ ids: new Set(["c1"]) }), false), "client");
  assert.equal(leftOut(c(), cl({ phones: new Set(["5551234567"]) }), false), "client");
  assert.equal(leftOut(c({ tags: ["Signed"] }), cl(), false), "client");
  assert.equal(leftOut(c({ dnd: true }), cl(), false), "stop");
  assert.equal(leftOut(c({ dndSettings: { SMS: { status: "permanent" } } }), cl(), false), "stop");
  assert.equal(leftOut(c({ dndSettings: { SMS: { status: "inactive" } } }), cl(), false), null);
  assert.equal(leftOut(c({ tags: ["ppa opt out"] }), cl(), false), "stop");
  assert.equal(leftOut(c({ phone: "+447700900123" }), cl(), false), "noPhone");
  assert.equal(leftOut(c({ phone: "" }), cl(), false), "noPhone");
  assert.equal(leftOut(c(), cl({ dq: new Set(["c1"]) }), false), "dq");
  assert.equal(leftOut(c(), cl({ dq: new Set(["c1"]) }), true), null); // he picked the Disqualified stage himself
  // a client who asked to stop counts as client (checked first)
  assert.equal(leftOut(c({ dnd: true }), cl({ ids: new Set(["c1"]) }), false), "client");
});

test("words", () => {
  const now = Date.parse("2027-01-05T19:00:00Z");
  assert.equal(render("Hi {first name}, ready for {month}?", "Ann", now), "Hi Ann, ready for January?");
  assert.equal(render("Hi {first name}, how are you?", "", now), "Hi there, how are you?");
  assert.deepEqual(unknownFills("Hi {first name} in {place}"), ["{place}"]);
  assert.equal(firstNameOf(c({ firstName: "aNN marie" })), "Ann");
  const d = { stageIds: [], contactIds: [], steps: [{ afterDays: 0, text: "a" }] };
  assert.equal(isApproved({ ...d, approved: { by: "x", at: "", key: wordsKey(d.steps) } }), true);
  assert.equal(isApproved({ ...d, steps: [{ afterDays: 0, text: "b" }], approved: { by: "x", at: "", key: wordsKey(d.steps) } }), false); // changed words = approve again
});

test("clock: Mon–Fri 10 AM–6 PM her time", () => {
  assert.equal(inWindow(Date.parse("2027-01-05T17:00:00Z"), "America/New_York"), true); // Tue 12 PM ET
  assert.equal(inWindow(Date.parse("2027-01-05T17:00:00Z"), "America/Los_Angeles"), false); // Tue 9 AM PT
  assert.equal(inWindow(Date.parse("2027-01-09T17:00:00Z"), "America/New_York"), false); // Saturday
  assert.equal(inWindow(Date.parse("2027-01-05T23:30:00Z"), "America/New_York"), false); // 6:30 PM ET
  assert.equal(inWindow(Date.parse("2027-01-05T17:00:00Z"), "Not/AZone"), true); // unknown zone → Central 11 AM
});

const L = (...at: string[]): SentText[] => at.map((a, i) => ({ step: i, at: a, status: "sent" }));

test("next text due: days and minutes", () => {
  const steps = [{ afterDays: 0, text: "1" }, { afterDays: 3, text: "2" }];
  const now = Date.parse("2027-01-08T18:00:00Z");
  assert.equal(nextDue({ log: [] }, steps, now), true);
  assert.equal(nextDue({ log: L("2027-01-05T18:00:00Z") }, steps, now), true);
  assert.equal(nextDue({ log: L("2027-01-06T18:00:00Z") }, steps, now), false);
  assert.equal(nextDue({ log: L("2027-01-01T18:00:00Z"), done: "replied" }, steps, now), false);
  assert.equal(nextDue({ log: L("2027-01-01T18:00:00Z", "2027-01-04T18:00:00Z") }, steps, now), false);
  const quick = [{ afterDays: 0, text: "1" }, { afterDays: 0, afterMin: 5, text: "2" }];
  assert.equal(nextDue({ log: L("2027-01-08T17:55:00Z") }, quick, now), true);
  assert.equal(nextDue({ log: L("2027-01-08T17:56:00Z") }, quick, now), false);
  assert.equal(waitWords(quick[1]), "5 minutes");
  assert.equal(waitWords(steps[1]), "3 days");
  assert.notEqual(wordsKey(quick), wordsKey([quick[0], { afterDays: 5, text: "2" }])); // 5 minutes ≠ 5 days: approve again
});

test("minutes never break the texting hours", () => {
  const tz = "America/New_York", steps = [{ afterDays: 0, text: "1" }, { afterDays: 0, afterMin: 5, text: "2" }];
  assert.equal(mayGoNow({ log: [], tz }, steps, Date.parse("2027-01-05T22:50:00Z")), true); // 5:50 PM: both fit
  assert.equal(mayGoNow({ log: [], tz }, steps, Date.parse("2027-01-05T22:57:00Z")), false); // 5:57 PM: text 2 would be 6:02
  const p = { log: L("2027-01-05T22:58:00Z"), tz };
  assert.equal(mayGoNow(p, steps, Date.parse("2027-01-05T23:03:00Z")), false); // 6:03 PM
  assert.equal(mayGoNow(p, steps, Date.parse("2027-01-06T04:00:00Z")), false); // night
  assert.equal(mayGoNow(p, steps, Date.parse("2027-01-06T15:00:00Z")), true); // next day 10 AM
});

test("tracking: delivered, failed, replies per text, stop", () => {
  const t0 = Date.parse("2027-01-05T18:00:00Z"), iso = (m: number) => new Date(t0 + m * 60_000).toISOString();
  const run = newRun([{ afterDays: 0, text: "one" }, { afterDays: 0, afterMin: 5, text: "two" }], ["a", "b", "c", "d"].map((id) => ({ id, name: id, first: id })), "x", t0);
  for (const p of run.people) p.log = [{ step: 0, at: iso(0), msgId: `${p.id}1`, status: "sent" }];
  for (const p of run.people.slice(0, 2)) p.log.push({ step: 1, at: iso(5), status: "sent" }); // no id came back
  const m = (contactId: string, id: string, direction: string, min: number, status = "delivered", body = "two"): Msg => ({ id, contactId, direction, status, body, dateAdded: iso(min) });
  const msgs = [m("a", "a1", "outbound", 0), m("a", "a2", "outbound", 5), m("a", "r1", "inbound", 7, "delivered", "yes tell me more"), m("a", "r2", "inbound", 9, "delivered", "ok"),
    m("b", "b1", "outbound", 0), m("b", "b2", "outbound", 5, "undelivered"), m("b", "r3", "inbound", 2, "delivered", "who is this?"), m("b", "r0", "inbound", -60, "delivered", "old answer"),
    m("c", "c1", "outbound", 0), m("c", "r4", "inbound", 3, "delivered", "STOP"), m("d", "d1", "outbound", 0, "failed"), m("zz", "q", "inbound", 1)];
  const go = () => applyMessages(run, msgs, (_p, s) => run.steps[s].text);
  go(); go(); // reading twice changes nothing
  const [a, b, c1, d] = run.people;
  assert.deepEqual([a.reply?.step, a.reply?.text, a.done], [1, "yes tell me more", "replied"]);
  assert.deepEqual([b.reply?.step, b.log[1].status, b.log[1].msgId], [0, "failed", "b2"]);
  assert.deepEqual([c1.reply, c1.optedOut, c1.done], [undefined, iso(3), "stop"]);
  assert.equal(d.log[0].status, "failed");
  const s = summarize(run);
  assert.deepEqual([s.people, s.got, s.replied, s.rate, s.optedOut, s.failed], [4, 3, 2, 66.7, 1, 1]);
  assert.deepEqual(s.texts.map((t) => [t.sent, t.delivered, t.failed, t.replied, t.rate]), [[4, 3, 1, 1, 33.3], [2, 1, 1, 1, 100]]);
});

test("one sender at a time", async () => {
  const st = memStore();
  assert.equal(await st.lock(60_000), true);
  assert.equal(await st.lock(60_000), false);
  await st.unlock();
  assert.equal(await st.lock(60_000), true);
});

test("chat: stop words vs only not interested (owner 304)", async () => {
  const { saidInChat } = await import("./sales-outreach");
  const i = (body: string) => ({ direction: "inbound", messageType: "TYPE_SMS", body });
  assert.equal(saidInChat([i("STOP")]), "stop");
  assert.equal(saidInChat([i("not interested thanks")]), "notInterested");
  assert.equal(saidInChat([i("not interested"), i("remove me")]), "stop");
  assert.equal(saidInChat([{ direction: "outbound", messageType: "TYPE_SMS", body: "reply stop to stop" }]), null);
  assert.equal(saidInChat([i("yes please")]), null);
});

test("leave out people already in / planned for other texts (owner 304)", async () => {
  const { finalSend } = await import("./sales-outreach-track");
  const send = [{ id: "a", name: "A", stage: "x" }, { id: "b", name: "B", stage: "x" }, { id: "c", name: "C", stage: "x" }];
  const busy = { now: [{ id: "a", name: "A", why: "w" }], planned: [{ id: "b", name: "B", why: "w" }] };
  assert.deepEqual(finalSend({ send, busy }, true).map((p) => p.id), ["c"]);
  assert.equal(finalSend({ send, busy }, false).length, 3);
});
