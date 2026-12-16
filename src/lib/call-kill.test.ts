import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeLead, type KillMsg } from "./call-kill";

const H = 3600_000;
const NOW = Date.parse("2026-12-16T12:00:00Z");
const at = (hAgo: number) => NOW - hAgo * H;
const call = (h: number): KillMsg => ({ t: at(h), dir: "outbound", isCall: true, body: "", ai: false, flow: false });
const her = (h: number, body = "ok sounds good"): KillMsg => ({ t: at(h), dir: "inbound", isCall: false, body, ai: false, flow: false });
const ai = (h: number): KillMsg => ({ t: at(h), dir: "outbound", isCall: false, body: "Hi!", ai: true, flow: true });
const auto = (h: number): KillMsg => ({ t: at(h), dir: "outbound", isCall: false, body: "Rosie?", ai: false, flow: true });
const artist = (h: number): KillMsg => ({ t: at(h), dir: "outbound", isCall: false, body: "call me", ai: false, flow: false });

test("point 3: call → she texts → AI silent → call again → one automatic follow-up = still dead", () => {
  const v = judgeLead([ai(60), call(50), her(48), call(30), auto(20)], NOW);
  assert.equal(v.kind, "dead");
});

test("her unanswered text BEFORE any call is not blamed on a call", () => {
  const v = judgeLead([ai(60), her(55), call(50), auto(10)], NOW);
  assert.equal(v.kind, "alive");
});

test("AI answers her text after the call = alive", () => {
  assert.equal(judgeLead([call(50), her(48), ai(47), auto(5)], NOW).kind, "alive");
});

test("no flow text 24 h after the call = dead; the artist's own text doesn't count", () => {
  assert.equal(judgeLead([ai(80), call(50), artist(40)], NOW).kind, "dead");
  assert.equal(judgeLead([ai(80), call(50), auto(40)], NOW).kind, "alive");
});

test("ignored = nobody wrote after her text", () => {
  assert.deepEqual(judgeLead([call(50), her(48)], NOW), { kind: "dead", ignored: true });
  assert.deepEqual(judgeLead([call(50), her(48), artist(47)], NOW), { kind: "dead", ignored: false });
});

test("point 6: 'Can I stop by tomorrow?' is NOT a closure; real stops are", () => {
  assert.equal(judgeLead([call(50), her(48, "Can I stop by tomorrow?")], NOW).kind, "dead");
  assert.equal(judgeLead([call(50), her(48, "STOP")], NOW).kind, "closure");
  assert.equal(judgeLead([call(50), her(48, "not interested anymore")], NOW).kind, "closure");
  assert.equal(judgeLead([call(50), her(48, "wrong number")], NOW).kind, "closure");
});

test("no call = alive (not judged)", () => {
  assert.equal(judgeLead([her(48)], NOW).kind, "alive");
});

test("point 1: a studio with only SOME of its days read gets no number", async () => {
  const { notFullyRead } = await import("./call-kill");
  const tasks = ["A", "A", "A", "B", "B"]; // A: calls + 2 days, B: calls + 1 day
  assert.deepEqual([...notFullyRead(tasks, ["A", "A", "B", "B"])], ["A"]);
  assert.deepEqual([...notFullyRead(tasks, ["A", "A", "A", "B", "B"])], []);
  assert.deepEqual([...notFullyRead(tasks, [])].sort(), ["A", "B"]);
});
