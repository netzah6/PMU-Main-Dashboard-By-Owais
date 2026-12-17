/* Rebook text sender: pure rules. Nothing leaves this machine.
   Run: npx tsx --test src/lib/rebook-text.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clockText, dayWord, inTextingHours, pickRescheduleStages, pickThree, rebookText, saidNotNow, slotAllowed } from "./rebook-text";

const TZ = "America/Chicago";
// Monday 12/14/2026 8:00 AM Central = 14:00 UTC
const MON_8AM = Date.parse("2026-12-14T14:00:00Z");
const day = (date: string, from: string, to: string, stepMin = 30) => {
  const out: string[] = [];
  for (let t = Date.parse(`${date}T${from}:00-06:00`); t <= Date.parse(`${date}T${to}:00-06:00`); t += stepMin * 60_000) out.push(new Date(t).toISOString());
  return out;
};
const diego = { tz: "America/Mexico_City", hours: { 1: [[360, 1320]], 2: [[360, 1320]], 3: [[360, 1320]], 4: [[360, 1320]], 5: [[360, 1320]], 0: [[600, 1320]], 6: [[600, 1320]] } as Record<number, [number, number][]>, busy: [] as { start: number; end: number }[] };

test("approved words, only day + times change", () => {
  assert.equal(rebookText("discovery", "first", "Carmen", "today", ["9:00 AM", "11:30 AM", "2:00 PM"]),
    "Hi Carmen, it's Nicolas from PMU Bookings On Demand. Looks like we missed each other for our call. I can call you today at 9:00 AM, 11:30 AM or 2:00 PM. Which one works best for you?");
  assert.equal(rebookText("demo", "first", "Luan", "Thursday", ["9:00 AM", "11:30 AM", "2:00 PM"]),
    "Hi Luan, it's Nicolas from PMU Bookings On Demand. Looks like we missed each other for your demo call. I have Thursday at 9:00 AM, 11:30 AM or 2:00 PM. Which one works best for you? Please make sure you can be in front of a computer, laptop or iPad for the call.");
  assert.equal(rebookText("demo", "checkin", "Luan", "tomorrow", ["9:00 AM", "11:30 AM", "2:00 PM"]),
    "Hi Luan, just checking in. I can also do tomorrow at 9:00 AM, 11:30 AM or 2:00 PM. Which one works best for you?");
});

test("clock + day words", () => {
  assert.equal(clockText(9 * 60), "9:00 AM");
  assert.equal(clockText(14 * 60), "2:00 PM");
  assert.equal(clockText(12 * 60 + 30), "12:30 PM");
  assert.equal(dayWord("2026-12-14", MON_8AM, TZ), "today");
  assert.equal(dayWord("2026-12-15", MON_8AM, TZ), "tomorrow");
  assert.equal(dayWord("2026-12-17", MON_8AM, TZ), "Thursday");
});

test("today when 3 times fit, 2.5 h apart, 3 h notice", () => {
  const p = pickThree(day("2026-12-14", "07:00", "18:00"), { now: MON_8AM, tz: TZ, kind: "discovery" });
  assert.deepEqual(p && [p.day, ...p.times], ["today", "11:00 AM", "1:30 PM", "4:00 PM"]);
});

test("today too full → tomorrow", () => {
  const free = [...day("2026-12-14", "16:00", "18:00"), ...day("2026-12-15", "07:00", "18:00")];
  const p = pickThree(free, { now: MON_8AM, tz: TZ, kind: "discovery" });
  assert.deepEqual(p && [p.day, ...p.times], ["tomorrow", "8:00 AM", "10:30 AM", "1:00 PM"]);
});

test("discovery: never Sunday, Saturday ok", () => {
  const sat = Date.parse("2026-12-19T14:00:00Z"); // Sat 8 AM Central
  const free = [...day("2026-12-19", "11:00", "18:00"), ...day("2026-12-20", "07:00", "18:00")];
  const p = pickThree(free, { now: sat, tz: TZ, kind: "discovery" });
  assert.equal(p?.date, "2026-12-19");
  assert.equal(pickThree(day("2026-12-20", "07:00", "18:00"), { now: sat, tz: TZ, kind: "discovery" }), null);
});

test("demo: Mon–Fri only, needs Diego, skips his meetings", () => {
  const fri = Date.parse("2026-12-18T14:00:00Z");
  const free = [...day("2026-12-19", "07:00", "18:00"), ...day("2026-12-21", "07:00", "18:00")];
  assert.equal(pickThree(free, { now: fri, tz: TZ, kind: "demo", diego })?.date, "2026-12-21"); // Saturday skipped → Monday
  assert.equal(pickThree(free, { now: fri, tz: TZ, kind: "demo" }), null); // no Diego calendar → never
  const busy = [{ start: Date.parse("2026-12-14T10:00:00-06:00"), end: Date.parse("2026-12-14T10:45:00-06:00") }];
  const r = { now: MON_8AM, tz: TZ, kind: "demo" as const, diego: { ...diego, busy } };
  assert.equal(slotAllowed("2026-12-14T10:00:00-06:00", r), false);
  assert.equal(slotAllowed("2026-12-14T09:30:00-06:00", r), false); // ends 10:15 → overlaps
  assert.equal(slotAllowed("2026-12-14T11:00:00-06:00", r), true);
  // outside Diego's hours (before 6 AM Mexico City = 6 AM Central) but inside 8–8 for her? Pacific lead at 5 AM is out anyway
  assert.equal(slotAllowed("2026-12-14T05:30:00-08:00", { ...r, tz: "America/Los_Angeles" }), false);
});

test("never earlier than 3 h after the text", () => {
  const r = { now: MON_8AM, tz: TZ, kind: "discovery" as const };
  assert.equal(slotAllowed("2026-12-14T10:30:00-06:00", r), false);
  assert.equal(slotAllowed("2026-12-14T11:00:00-06:00", r), true);
});

test("8 AM–8 PM her clock", () => {
  const r = { now: Date.parse("2026-12-14T08:00:00Z"), tz: "America/New_York", kind: "discovery" as const };
  assert.equal(slotAllowed("2026-12-14T07:30:00-05:00", r), false);
  assert.equal(slotAllowed("2026-12-14T20:30:00-05:00", r), false);
  assert.equal(slotAllowed("2026-12-14T19:30:00-05:00", r), true);
});

test("texting hours Mon–Sat 9 AM–7 PM her time", () => {
  assert.equal(inTextingHours(MON_8AM, TZ), false);
  assert.equal(inTextingHours(MON_8AM + 3600_000, TZ), true);
  assert.equal(inTextingHours(Date.parse("2026-12-20T17:00:00Z"), TZ), false); // Sunday
  assert.equal(inTextingHours(Date.parse("2026-12-15T01:30:00Z"), TZ), false); // 7:30 PM
});

test("reschedule stages: both, demo only, none, duplicate", () => {
  const base = [{ name: "👎 Discovery - No show " }, { name: "✅ Demo - Booked " }];
  const both = [...base, { name: "🔁 Discovery - Reschedule" }, { name: "🔁 Demo - Reschedule" }];
  assert.equal(pickRescheduleStages(both).length, 2);
  // Owner 12/17: discovery Reschedule merged into No show → demo keeps working.
  assert.deepEqual(pickRescheduleStages([...base, { name: "🔁 Demo - Reschedule" }]).map((s) => s.name), ["🔁 Demo - Reschedule"]);
  assert.deepEqual(pickRescheduleStages(base), []); // both folded into the no-show stages → nothing to send
  assert.throws(() => pickRescheduleStages([...both, { name: "Demo - Reschedule (old)" }]), /same kind/);
});

const N = Date.parse("2026-12-17T16:10:00Z");
const m = (direction: string, body: string, minAgo: number, type = "TYPE_SMS") => ({ direction, body, at: N - minAgo * 60_000, type });
test("not now: skips her own not-now words and our 'text me when ready'", () => {
    assert.match(saidNotNow([m("inbound", "No I will reschedule when I'm ready thank you", 20)], N) ?? "", /she said not now/);
    assert.match(saidNotNow([m("inbound", "Please cancel", 22)], N) ?? "", /she said not now/);
    assert.match(saidNotNow([m("outbound", "Ok I cancelled, you can text me as soon as you are ready. You're welcome!", 19)], N) ?? "", /text when ready/);
  });
test("not now: does not skip normal replies or old messages", () => {
    assert.equal(saidNotNow([m("inbound", "Sorry I missed it, can we do tomorrow?", 30)], N), null);
    assert.equal(saidNotNow([m("inbound", "Please cancel", 5 * 1440)], N), null);
    assert.equal(saidNotNow([m("outbound", "Hi Ana, it's Nicolas. I can call you today at 3 PM", 10)], N), null);
  });

test("not now: misspelled 'leave me a lone' and 'leave me be' stop the texts (12/17)", () => {
  const N = Date.parse("2026-12-17T20:00:00Z");
  const m = (direction: string, body: string, minsAgo: number) => ({ direction, body, at: N - minsAgo * 60_000, type: "TYPE_SMS" });
  assert.match(saidNotNow([m("inbound", "leave me a lone", 60)], N) ?? "", /she said not now/);
  assert.match(saidNotNow([m("inbound", "please leave me be", 60)], N) ?? "", /she said not now/);
  assert.equal(saidNotNow([m("inbound", "Friday works, leave me a note", 60)], N), null);
});
