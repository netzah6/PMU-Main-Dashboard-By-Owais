import { test } from "node:test";
import assert from "node:assert/strict";
import { LINES, pageChecks, turnAwayCounts, type PageInput } from "./low-deposit-page-checks";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const base: PageInput = {
  visitors: 300, leads: 45, picked: 30, dqKnown: 45, dqTrue: 2, dqAsked: true,
  statsOk: true, rendersOk: true, extrasOk: true, postsOk: true,
  renders: 40, renderVisitors: 38, revExpected: 40, revEmpty: 0, gridExpected: 40, gridEmpty: 0, brokenPics: 0, brokenVisitors: 0,
  gReviews: { count: 50, rating: 4.9, at: "2026-12-10" }, gWidgetOff: false, igWidgetOff: false,
  posts: { now: 120, nowWeek: "2026-12-07", then: 110, thenWeek: "2026-11-02" },
};
const by = (p: PageInput) => Object.fromEntries(pageChecks(p, NOW).map((c) => [c.key, c]));
const KEYS = ["pfill", "ppick", "pdq", "prev", "pig", "pposts", "pimg"];

test("healthy page: 7 checks, all green, all in the page group", () => {
  const cs = pageChecks(base, NOW);
  assert.equal(cs.length, 7);
  assert.ok(cs.every((c) => c.group === "page"));
  assert.deepEqual(cs.map((c) => c.color), Array(7).fill("green"));
});

test("too little data → grey, never green", () => {
  const c = by({ ...base, visitors: 50, leads: 5, dqKnown: 5, renders: 3, renderVisitors: 3, revExpected: 3, gridExpected: 3, posts: { now: null, nowWeek: null, then: null, thenWeek: null } });
  for (const k of KEYS) assert.equal(c[k].color, "grey", k);
});

test("point 5: failed reads → grey", () => {
  const c = by({ ...base, statsOk: false, rendersOk: false, postsOk: false });
  for (const k of KEYS) assert.equal(c[k].color, "grey", k);
});

test("point 8: Instagram count the same (maybe copied forward) → grey, never orange", () => {
  assert.equal(by({ ...base, posts: { ...base.posts, now: 110 } }).pposts.color, "grey");
  assert.equal(by({ ...base, posts: { ...base.posts, now: 100 } }).pposts.color, "grey");
  assert.equal(by(base).pposts.color, "green");
});

test("point 9: one report can't colour reviews or feed; old Google count not used", () => {
  const one = by({ ...base, renders: 1, revExpected: 1, revEmpty: 1, gridExpected: 1, gridEmpty: 1 });
  assert.equal(one.prev.color, "grey"); assert.equal(one.pig.color, "grey");
  // many total reports but only 2 expected the box → still grey
  const two = by({ ...base, revExpected: 2, revEmpty: 2, gridExpected: 2, gridEmpty: 2 });
  assert.equal(two.prev.color, "grey"); assert.equal(two.pig.color, "grey");
  // few reviews from a 60-day-old read → not used for orange
  assert.equal(by({ ...base, gReviews: { count: 4, rating: 5, at: "2026-10-10" } }).prev.color, "green");
  const fresh = by({ ...base, gReviews: { count: 4, rating: 5, at: "2026-12-10" } }).prev;
  assert.equal(fresh.color, "orange"); assert.match(fresh.how, /never hide/);
});

test("point 10: broken pictures = shown pictures failing for 2+ visitors only", () => {
  assert.equal(by({ ...base, brokenPics: 1, brokenVisitors: 2 }).pimg.color, "red");
  assert.equal(by(base).pimg.color, "green");
});

test("E: fixed lines with clear gaps and higher minimums", () => {
  assert.equal(LINES.fill.red, 0.07); assert.equal(LINES.pick.red, 0.48); assert.equal(LINES.dq.red, 0.2);
  // 15.5% turned away is orange (not red); 20% is red
  assert.equal(by({ ...base, dqKnown: 58, dqTrue: 9 }).pdq.color, "orange");
  assert.equal(by({ ...base, dqKnown: 50, dqTrue: 10 }).pdq.color, "red");
  // pick judged only from 30+ leads
  assert.equal(by({ ...base, leads: 20, picked: 2 }).ppick.color, "grey");
  assert.equal(by({ ...base, leads: 40, picked: 20 }).ppick.color, "orange");
  assert.equal(by({ ...base, leads: 40, picked: 18 }).ppick.color, "red");
  // form fill needs 200 visitors
  assert.equal(by({ ...base, visitors: 150, leads: 5 }).pfill.color, "grey");
  assert.equal(by({ ...base, visitors: 400, leads: 30 }).pfill.color, "orange");
  assert.equal(by({ ...base, visitors: 400, leads: 27 }).pfill.color, "red");
});

test("low form fill / pick → red; many turned away → red; form without the questions → grey", () => {
  const c = by({ ...base, leads: 40, picked: 2, visitors: 1000 });
  assert.equal(c.pfill.color, "red");
  assert.equal(c.ppick.color, "red");
  assert.equal(by({ ...base, dqTrue: 20 }).pdq.color, "red"); // 20 of 45
  assert.equal(by({ ...base, dqAsked: false }).pdq.color, "grey");
});

test("reviews / feed: empty red, off on purpose grey, no box orange", () => {
  assert.equal(by({ ...base, revEmpty: 30 }).prev.color, "red");
  assert.equal(by({ ...base, revExpected: 0 }).prev.color, "orange");
  assert.equal(by({ ...base, gWidgetOff: true }).prev.color, "grey");
  assert.equal(by({ ...base, gridEmpty: 25 }).pig.color, "red");
  assert.equal(by({ ...base, igWidgetOff: true }).pig.color, "grey");
});

test("F: turned-away counts a person once (newest answer) and skips test names", () => {
  const r = (id: number, phone: string | null, dq: boolean | null, extra: Partial<{ full_name: string; visitor_id: string; ser: string | null; com: string | null }> = {}) =>
    ({ id, slug: "s", phone, dq, ser: "5-7", com: "Yes", full_name: "Ann", visitor_id: null, ...extra });
  const m = turnAwayCounts([
    r(1, "(555) 111-2222", true),      // turned away, then came back and passed
    r(2, "+1 555 111 2222", null),
    r(3, "5553334444", true),          // same person twice, both turned away
    r(4, "555-333-4444", true),
    r(5, null, true, { visitor_id: "v1" }),
    r(6, null, null, { visitor_id: "v1" }),
    r(7, "5559990000", true, { full_name: "Test Lead" }),
    r(8, "5558887777", null, { ser: null, com: null }), // not asked
  ]);
  assert.deepEqual(m.get("s"), { known: 3, yes: 1, asked: true });
});

test("F: pictures check names only what it covers", () => {
  const c = pageChecks(base, NOW).find((x) => x.key === "pimg")!;
  assert.equal(c.color, "green");
  assert.match(c.label, /Instagram/);
  assert.match(c.how, /not checked yet/);
});
