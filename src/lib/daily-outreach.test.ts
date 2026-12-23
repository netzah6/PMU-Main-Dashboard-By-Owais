/* Daily artist outreach rules (owner 12/23/2026). Nothing leaves this machine.
   Run: npx tsx --test src/lib/daily-outreach.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ptDay, dayBlock, candidates, okToAdd, type DoState } from "./daily-outreach";

const empty = (): DoState => ({ sent: {}, days: {} });

test("Pacific day and weekday", () => {
  assert.deepEqual(ptDay(Date.parse("2027-01-04T16:00:00Z")), { date: "2027-01-04", dow: 1 });
  assert.deepEqual(ptDay(Date.parse("2027-01-05T07:00:00Z")), { date: "2027-01-04", dow: 1 }); // 11 PM Mon PT
});

test("no send before 01/04, on weekends, or when paused", () => {
  assert.equal(dayBlock({ date: "2026-12-28", dow: 1 }, empty()), "starts 2027-01-04");
  assert.equal(dayBlock({ date: "2027-01-09", dow: 6 }, empty()), "weekend");
  assert.equal(dayBlock({ date: "2027-01-05", dow: 2 }, { ...empty(), paused: true }), "paused");
  assert.equal(dayBlock({ date: "2027-01-05", dow: 2 }, empty()), null);
});

test("order demo-didn't-sign → missed demo → missed call; nobody twice; 60-day rest", () => {
  const st = empty();
  st.sent.b = { d: "2027-01-05", g: "g2" }; // picked 2 days ago: rest
  st.sent.e = { d: "2026-10-01", g: "disc" }; // over 60 days: may come back
  const c = candidates({ at: "", g2: ["a", "b"], demo: ["c", "a"], disc: ["d", "e"] }, st, "2027-01-07");
  assert.deepEqual(c, [{ id: "a", g: "g2" }, { id: "c", g: "demo" }, { id: "d", g: "disc" }, { id: "e", g: "disc" }]);
});

test("live check before adding", () => {
  const ok = { firstName: "Ana", phone: "+15125550100", tags: [] as string[] };
  assert.equal(okToAdd(ok, "g2"), true);
  assert.equal(okToAdd({ ...ok, dnd: true }, "g2"), false);
  assert.equal(okToAdd({ ...ok, dndSettings: { SMS: { status: "active" } } }, "g2"), false);
  assert.equal(okToAdd({ ...ok, firstName: "Test" }, "g2"), false);
  assert.equal(okToAdd({ ...ok, phone: "+447700900123" }, "g2"), false);
  assert.equal(okToAdd({ ...ok, tags: ["Quick Start Booked"] }, "g2"), false);
  assert.equal(okToAdd({ ...ok, tags: ["noshow demo ai"] }, "demo"), false);
  assert.equal(okToAdd({ ...ok, tags: ["ppa ai on"] }, "g2"), false);
  assert.equal(okToAdd({ ...ok, tags: ["ppa ai on", "t135 text 1 sent"] }, "round1"), true);
});
