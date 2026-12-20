import { test } from "node:test";
import assert from "node:assert/strict";
import { failMap } from "./funnel-failed";

const c = (paid: number, leads: number) => ({ paid, leads, per100: leads ? Math.round((paid / leads) * 1000) / 10 : null });
const row = (slug: string, version: string, what: "booking" | "deposit" | "both" | null, clientStatus = "live") => ({ slug, version, clientStatus, fall: what ? { what } : null });

test("low now and big drop come from the low-deposit list", () => {
  const m = failMap([], { low: [{ slug: "a", name: "A", now: c(1, 50), after: null, note: { short: "Calendar closed" } as never }], drop: [{ slug: "b", name: "B", before: c(11, 61), now: c(1, 26) }] });
  assert.equal(m.get("a")?.[0].text, "Low now: 1 of 50 paid");
  assert.equal(m.get("b")?.[0].text, "Big drop: 11 of 61 paid → 1 of 26 paid");
});

test("0 paid in the last 14 days shows that reason", () => {
  const m = failMap([], { low: [{ slug: "l", name: "L", now: c(6, 139), after: null, note: null, zero14: c(0, 65) }], drop: [] });
  assert.equal(m.get("l")?.[0].text, "Low now: 0 of 65 in 14 days");
});

test("the page's own deposit fall no longer counts (one counting)", () => {
  assert.equal(failMap([row("x", "(V3)", "deposit")], { low: [], drop: [] }).size, 0);
});

test("pick-a-time fell counts for Live V3 + V2.3 only", () => {
  const m = failMap([row("v3", "(V3)", "booking"), row("v23", "(V2.3)", "booking"), row("v22", "V2.2", "booking"), row("v1", "(V1)", "booking"), row("paused", "(V3)", "both", "paused")], { low: [], drop: [] });
  assert.deepEqual([...m.keys()], ["v3", "v23", "v22"]);
});

test("one studio can have several reasons", () => {
  const m = failMap([row("a", "V3", "both")], { low: [], drop: [{ slug: "a", name: "A", before: c(9, 60), now: c(1, 30) }] });
  assert.deepEqual(m.get("a")?.map((r) => r.kind), ["drop", "pick"]);
});

test("no low-deposit list yet: only pick-a-time", () => {
  assert.equal(failMap([row("a", "V3", "booking")], null).get("a")?.length, 1);
});
