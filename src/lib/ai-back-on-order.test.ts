/* #314b (12/28/2026) + #378 (12/30/2026): a cut-off run's unread leads go FIRST next run, longest
   in the order that run had them; then the newest of the last 48 h; then the rest.
   Run: npx tsx --test src/lib/ai-back-on-order.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { orderCandidates, unreadStreaks, unreadAlarmState } from "@/lib/ai-back-on";

describe("AI back on: reading order", () => {
  const cut = 1000;
  const leads = [
    { contactId: "old1", activity: 10 }, { contactId: "new1", activity: 1500 }, { contactId: "old2", activity: 20 },
    { contactId: "left", activity: 30 }, { contactId: "new2", activity: 2000 }, { contactId: "old3", activity: 40 },
  ];
  it("last run's unread first, then newest recent, then the rest", () => {
    const { list, carried } = orderCandidates(leads, cut, new Set(["left"]));
    assert.deepEqual(list.slice(0, 3).map((c) => c.contactId), ["left", "new2", "new1"]);
    assert.equal(carried, 1);
    assert.deepEqual(new Set(list.slice(3).map((c) => c.contactId)), new Set(["old1", "old2", "old3"]));
    assert.equal(list.length, leads.length);
  });
  it("unread leads keep the last run's order, recent ones included; gone leads dropped", () => {
    const { list, carried } = orderCandidates(leads, cut, new Set(["old1", "gone", "new2", "left"]));
    assert.deepEqual(list.slice(0, 3).map((c) => c.contactId), ["old1", "new2", "left"]);
    assert.equal(carried, 3);
    assert.equal(list[3].contactId, "new1");
  });
  it("no carry list → newest recent first", () => {
    const { list, carried } = orderCandidates(leads, cut, new Set());
    assert.deepEqual(list.slice(0, 2).map((c) => c.contactId), ["new2", "new1"]);
    assert.equal(carried, 0);
  });
  it("simulated rounds: 1,300 leads, 550 read per run → every lead read within 3 runs (1 hour)", () => {
    const all = Array.from({ length: 1300 }, (_, i) => ({ contactId: `c${i}`, activity: i < 520 ? 5000 + i : i }));
    const lastRead = new Map<string, number>();
    let carry = new Set<string>();
    let worst = 0;
    for (let run = 1; run <= 12; run++) {
      const { list } = orderCandidates(all, cut * 4, carry);
      for (const c of list.slice(0, 550)) lastRead.set(c.contactId, run);
      carry = new Set(list.slice(550).map((c) => c.contactId));
      if (run >= 3) for (const c of all) worst = Math.max(worst, run - (lastRead.get(c.contactId) ?? 0));
    }
    assert.ok(worst <= 2, `a lead went ${worst} runs unread`);
  });
  it("old order would starve: same simulation, last-48-h always first", () => {
    const all = Array.from({ length: 1300 }, (_, i) => ({ contactId: `c${i}`, activity: i < 520 ? 5000 + i : i }));
    const read = new Set<string>();
    for (let run = 1; run <= 3; run++) {
      const recent = all.filter((c) => c.activity >= 4000);
      for (const c of recent.slice(0, 550)) read.add(c.contactId);
    }
    assert.ok(read.size < 600); // the 780 older leads hardly ever reached — what the new order fixes
  });
});

describe("AI back on: 'did not finish its list' alarm (#382)", () => {
  it("counts runs in a row unread; a woman who was read starts over", () => {
    let s = unreadStreaks({}, ["a", "b"]);
    s = unreadStreaks(s, ["a"]);           // b was read
    s = unreadStreaks(s, ["a", "b"]);
    assert.deepEqual(s, { a: 3, b: 1 });
  });
  it("fires when a woman is left more than 3 runs in a row — over an hour at 4 runs an hour", () => {
    let s: Record<string, number> = {};
    for (let i = 0; i < 4; i++) s = unreadStreaks(s, ["a", "b"]);
    assert.deepEqual(unreadAlarmState(s), { starved: 2, worst: 4 });
  });
  it("stays quiet when the list is read (3 runs is the limit)", () => {
    let s: Record<string, number> = {};
    for (let i = 0; i < 3; i++) s = unreadStreaks(s, ["a"]);
    assert.equal(unreadAlarmState(s).starved, 0);
    assert.equal(unreadAlarmState(unreadStreaks(s, [])).starved, 0); // whole list read → closes
  });
  it("12/30 live numbers: 1,340 women, 420 read per run → quiet; 1,800 women → fires", () => {
    const sim = (n: number, perRun: number) => {
      const all = Array.from({ length: n }, (_, i) => ({ contactId: `c${i}`, activity: i }));
      let carry = new Set<string>(); let s: Record<string, number> = {}; let fired = 0;
      for (let run = 0; run < 16; run++) {
        const { list } = orderCandidates(all, n, carry);
        const left = list.slice(perRun).map((c) => c.contactId);
        carry = new Set(left); s = unreadStreaks(s, left);
        if (run >= 4 && unreadAlarmState(s).starved) fired++;
      }
      return fired;
    };
    assert.equal(sim(1340, 420), 0);
    assert.equal(sim(1680, 420), 0);   // the room: up to ~4 × reads per run
    assert.ok(sim(1800, 420) > 0);
  });
  it("real numbers: queue order + 550 read per run → quiet; old order → fires", () => {
    const all = Array.from({ length: 1300 }, (_, i) => ({ contactId: `c${i}`, activity: i < 520 ? 5000 + i : i }));
    let carry = new Set<string>(); let s: Record<string, number> = {}; let fired = 0;
    for (let run = 0; run < 12; run++) {
      const { list } = orderCandidates(all, 4000, carry);
      const left = list.slice(550).map((c) => c.contactId);
      carry = new Set(left); s = unreadStreaks(s, left);
      if (unreadAlarmState(s).starved) fired++;
    }
    assert.equal(fired, 0);
    s = {};
    for (let run = 0; run < 5; run++) {
      const old = [...all].sort((a, b) => b.activity - a.activity); // newest always first
      s = unreadStreaks(s, old.slice(550).map((c) => c.contactId));
    }
    assert.ok(unreadAlarmState(s).starved > 500);
  });
});
