/* The "time reply" test: its coin, who gets a coin tag, the window read and
   the two-sided count. Pure functions only — nothing leaves this machine.
   Run: npx tsx --test src/lib/time-reply.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  NEVER_LOCATIONS, NEW_TEXT_MARK, TAG_DONE, TAG_NEW, TAG_SAME, WINDOW_MS, armTag, firstPickBlock, readWindow, studioBlock, summarize,
  timeReplyArm, type TimeReplySettings,
} from "@/lib/time-reply";

const MIN = 60_000, DAY = 86400_000;
const T0 = Date.parse("2026-12-10T15:00:00Z");
const LOC = "abcdEFGH12345678wxyz";
const on: TimeReplySettings = { enabled: true, startAt: "2026-12-09T00:00:00Z", studios: [LOC], testStudios: ["asaIf2fxizaCNJ71iywk"] };
const cb = (s: string, at = T0 - DAY) => ({ at: new Date(at).toISOString(), clients: [{ loc: LOC, s }] }) as never;

describe("coin", () => {
  it("is the salted hash of the last 10 digits, same for every way of writing the phone", () => {
    const want = createHash("sha256").update("time-reply-v1:2025550143").digest()[0] & 1 ? "new" : "same";
    for (const p of ["+12025550143", "(202) 555-0143", "2025550143", "1-202-555-0143"]) assert.equal(timeReplyArm(p), want);
  });
  it("splits about half and half", () => {
    let n = 0;
    for (let i = 0; i < 4000; i++) if (timeReplyArm(`+1202${String(5550000 + i)}`) === "new") n++;
    assert.ok(n > 1850 && n < 2150, `new side = ${n} of 4000`);
  });
  it("tag names never end in -a / -b (the main AI's prompt looks for words-b)", () => {
    for (const t of [TAG_NEW, TAG_SAME, TAG_DONE, armTag("new"), armTag("same")]) assert.ok(!/-[ab]$/.test(t), t);
    assert.equal(armTag("new"), "time-reply-new");
    assert.equal(armTag("same"), "time-reply-same");
  });
});

describe("first pick only", () => {
  it("a contact with no pick tag and no coin tag is a first pick", () => {
    assert.equal(firstPickBlock(["(v3)", "ai off", "onebox-survey"]), null);
    assert.equal(firstPickBlock([]), null);
  });
  it("an earlier pick blocks it (the pay page re-sends the pick on every open)", () => {
    assert.equal(firstPickBlock(["(v3)", "Onebox-Picked-Time"]), "picked_before");
  });
  it("any earlier coin or done tag blocks it", () => {
    for (const t of [TAG_NEW, TAG_SAME, TAG_DONE]) assert.equal(firstPickBlock([t]), "already_in");
  });
});

describe("which studios", () => {
  it("off, or never switched on → nobody", () => {
    assert.equal(studioBlock({ ...on, enabled: false }, LOC, {}, cb("on"), T0), "off");
    assert.equal(studioBlock({ ...on, startAt: null }, LOC, {}, cb("on"), T0), "off");
  });
  it("a listed studio with the AI on today is in", () => {
    assert.equal(studioBlock(on, LOC, {}, cb("on"), T0), null);
    assert.equal(studioBlock(on, LOC, null, cb("on"), T0), null);
  });
  it("not on the list → out", () => {
    assert.equal(studioBlock(on, "zzzzEFGH12345678wxyz", {}, cb("on"), T0), "not_on_list");
  });
  it("Yeni is out even if someone lists her", () => {
    assert.deepEqual([...NEVER_LOCATIONS], ["bfrgIDvy4mFHwaQ2TOOq"]);
    for (const loc of NEVER_LOCATIONS) {
      assert.equal(studioBlock({ ...on, studios: [loc], testStudios: [loc] }, loc, {}, { at: new Date(T0).toISOString(), clients: [{ loc, s: "on" }] } as never, T0), "never_studio");
    }
  });
  it("Alluring is treated like any other studio (owner lifted the rule 12/06/2026)", () => {
    const loc = "dYwyxDQHMeVYzdEkste0";
    const fresh = { at: new Date(T0).toISOString(), clients: [{ loc, s: "on" }] } as never;
    assert.equal(studioBlock(on, loc, {}, fresh, T0), "not_on_list");
    assert.equal(studioBlock({ ...on, studios: [loc] }, loc, {}, fresh, T0), null);
  });
  it("free booking and B2B funnels are out", () => {
    assert.equal(studioBlock(on, LOC, { freeBooking: true }, cb("on"), T0), "free_booking");
    assert.equal(studioBlock(on, LOC, { formOnly: true }, cb("on"), T0), "form_only");
    assert.equal(studioBlock(on, LOC, { template: "b2b" }, cb("on"), T0), "b2b");
  });
  it("the AI must be on in a fresh daily check", () => {
    assert.equal(studioBlock(on, LOC, {}, cb("off"), T0), "ai_not_on");
    assert.equal(studioBlock(on, LOC, {}, cb("on", T0 - 4 * DAY), T0), "ai_check_old");
    assert.equal(studioBlock(on, LOC, {}, null, T0), "ai_check_old");
  });
  it("a test studio (Demo) skips the AI rule but not the others", () => {
    assert.equal(studioBlock(on, "asaIf2fxizaCNJ71iywk", {}, null, T0), null);
    assert.equal(studioBlock(on, "asaIf2fxizaCNJ71iywk", { freeBooking: true }, null, T0), "free_booking");
  });
});

describe("reading her window", () => {
  const close = T0 + WINDOW_MS;
  const m = (direction: string, at: number, body = "", type = "TYPE_SMS") => ({ direction, at, body, type });
  it("an answer inside the hour counts; the new text is seen by its link", () => {
    const w = readWindow([m("outbound", T0 + MIN, "Is this Jessica?"), m("inbound", T0 + 3 * MIN, "Yes"), m("outbound", T0 + 4 * MIN, `Thanks! … https://book.pmu-care.com/x/abc${NEW_TEXT_MARK}`)], T0, close);
    assert.deepEqual(w, { firstReplyAt: T0 + 3 * MIN, inWindow: true, gotNewText: true, newTextAt: T0 + 4 * MIN });
  });
  it("an answer after the hour is outside", () => {
    const w = readWindow([m("inbound", T0 + 61 * MIN, "Yes")], T0, close);
    assert.equal(w.inWindow, false);
    assert.equal(w.firstReplyAt, T0 + 61 * MIN);
    assert.equal(w.gotNewText, false);
  });
  it("no answer → nothing", () => {
    assert.deepEqual(readWindow([m("outbound", T0 + MIN, "Is this Jessica?")], T0, close), { firstReplyAt: null, inWindow: false, gotNewText: false, newTextAt: null });
  });
  it("calls and emails are not an answer to the text; older messages are ignored", () => {
    const w = readWindow([m("inbound", T0 - 10 * MIN, "old"), m("inbound", T0 + 2 * MIN, "", "TYPE_CALL"), m("inbound", T0 + 3 * MIN, "", "TYPE_EMAIL")], T0, close);
    assert.equal(w.firstReplyAt, null);
  });
  it("a minute of clock slack before the pick", () => {
    assert.equal(readWindow([m("inbound", T0 - 30_000, "Yes")], T0, close).inWindow, true);
  });
});

describe("the two sides", () => {
  const person = (id: string, arm: "new" | "same", o: Partial<Record<string, unknown>> = {}) => ({
    contact_id: id, location_id: LOC, slug: "s", phone: null, arm, picked_at: new Date(T0).toISOString(), close_at: new Date(T0 + WINDOW_MS).toISOString(),
    closed_at: new Date(T0 + WINDOW_MS).toISOString(), closed_by: "window", close_tries: 0, read_at: new Date(T0 + 2 * WINDOW_MS).toISOString(),
    first_reply_at: new Date(T0 + 5 * MIN).toISOString(), in_window: true, got_new_text: arm === "new", clicked_at: null, error: null, updated_at: new Date(T0).toISOString(), ...o,
  }) as never;
  it("counts only answers inside the window, paid within 7 days of the answer", () => {
    const people = [
      person("a", "new"), person("b", "new"), person("c", "new", { in_window: false }),
      person("d", "same"), person("e", "same", { first_reply_at: null, in_window: false, got_new_text: false }),
    ];
    const paidAt = new Map<string, number | null>([["a", T0 + DAY], ["d", T0 + 9 * DAY], ["c", T0 + DAY]]);
    const s = summarize(people, paidAt, new Set(), T0 + 30 * DAY);
    assert.equal(s.new.tagged, 3);
    assert.equal(s.new.counted, 2);
    assert.equal(s.new.paid, 1);
    assert.equal(s.new.gotNewText, 3);
    assert.equal(s.same.counted, 1);
    assert.equal(s.same.paid, 0); // paid on day 9: too late
    assert.equal(s.same.gotNewText, 0);
    assert.deepEqual(s.new.matured, { counted: 2, paid: 1 });
    assert.equal(s.new.paidPct, null); // never a % on a handful of people
  });
  it("someone who paid before she answered, or only on an earlier visit, is left out of both sides", () => {
    const people = [person("a", "new"), person("b", "same")];
    const s = summarize(people, new Map([["a", T0 + MIN]]), new Set(["b"]), T0 + 30 * DAY);
    assert.equal(s.new.counted, 0);
    assert.equal(s.same.counted, 0);
  });
  it("a paid row with no payment time counts as paid", () => {
    const s = summarize([person("a", "new")], new Map([["a", null]]), new Set(), T0 + 30 * DAY);
    assert.deepEqual([s.new.counted, s.new.paid], [1, 1]);
  });
});
