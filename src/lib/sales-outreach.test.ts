/* Sales tab "Send texts" rules (owner 297 + 298). Run: npx tsx --test src/lib/sales-outreach.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leftOut, render, unknownFills, inWindow, nextDue, isApproved, wordsKey, firstNameOf, type ClientSets, type Contact } from "./sales-outreach";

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

test("next text due", () => {
  const steps = [{ afterDays: 0, text: "1" }, { afterDays: 3, text: "2" }];
  const now = Date.parse("2027-01-08T18:00:00Z");
  assert.equal(nextDue({ id: "a", name: "", first: "", sent: 0 }, steps, now), true);
  assert.equal(nextDue({ id: "a", name: "", first: "", sent: 1, lastAt: "2027-01-05T18:00:00Z" }, steps, now), true);
  assert.equal(nextDue({ id: "a", name: "", first: "", sent: 1, lastAt: "2027-01-06T18:00:00Z" }, steps, now), false);
  assert.equal(nextDue({ id: "a", name: "", first: "", sent: 1, lastAt: "2027-01-01T18:00:00Z", done: "replied" }, steps, now), false);
  assert.equal(nextDue({ id: "a", name: "", first: "", sent: 2, lastAt: "2027-01-01T18:00:00Z" }, steps, now), false);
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
  const { finalSend } = await import("./sales-outreach");
  const send = [{ id: "a", name: "A", stage: "x" }, { id: "b", name: "B", stage: "x" }, { id: "c", name: "C", stage: "x" }];
  const busy = { now: [{ id: "a", name: "A", why: "w" }], planned: [{ id: "b", name: "B", why: "w" }] };
  assert.deepEqual(finalSend({ send, busy }, true).map((p) => p.id), ["c"]);
  assert.equal(finalSend({ send, busy }, false).length, 3);
});
