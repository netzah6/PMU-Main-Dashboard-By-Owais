import { test } from "node:test";
import assert from "node:assert/strict";
import { artistTip, failMap, nextStep } from "./funnel-failed";

const c = (paid: number, leads: number) => ({ paid, leads, per100: leads ? Math.round((paid / leads) * 1000) / 10 : null });
const row = (slug: string, version: string, what: "booking" | "deposit" | "both" | null, clientStatus = "live") => ({ slug, version, clientStatus, fall: what ? { what } : null });

test("low now and big drop come from the low-deposit list", () => {
  const m = failMap([], { low: [{ slug: "a", name: "A", now: c(1, 50), after: null, note: { short: "Calendar closed", status: "open", fix: "" } as never }], drop: [{ slug: "b", name: "B", before: c(11, 61), now: c(1, 26) }] });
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

const ck = (key: string, color: "red" | "orange" | "green" | "grey", label = key) => ({ key, label, color, value: "", how: "" });

test("next step: our written fix wins", () => {
  assert.equal(nextStep([{ kind: "low", text: "", note: null, fix: "Coach asks her to open times." }], [ck("ads", "red")]), "Coach asks her to open times.");
});

test("next step: red before orange, calendar first", () => {
  assert.match(nextStep([], [ck("killtext", "orange"), ck("ads", "red"), ck("open", "red")]), /open times this week/);
  assert.match(nextStep([], [ck("ppick", "orange"), ck("open", "green")]), /open times/);
});

test("next step: nothing red → check what is not checked", () => {
  assert.equal(nextStep([], [ck("open", "green"), ck("paylink", "grey", "Pay link works")]), "Check pay link works (not checked yet).");
  assert.match(nextStep([], [ck("open", "green")]), /price/);
});

test("next step never talks about charging", () => {
  for (const c of ["open", "ads", "paylink", "texting", "silent", "killtext", "ppick", "pfill", "pdq"]) for (const col of ["red", "orange"] as const)
    assert.doesNotMatch(nextStep([], [ck(c, col)]), /charg|bill|auto-?charge/i);
});

/* Owner 12/21/2026: open times show as a line for the artist, not on the Alerts tab. */
test("artistTip: closed → open more days, full → extra spots, green/unknown → none; Next skips open when the tip shows", () => {
  const open = (color: "red" | "orange" | "green" | "grey", how: string) => ({ key: "open", label: "Open times in calendar", color, value: "", how });
  assert.equal(artistTip([open("red", "No open time in the next 4 days and only 0 appointment(s); next open time 12/29/2026.")]), "No open times in the next 4 days (next open time: 12/29/2026): ask her to open more days.");
  assert.equal(artistTip([open("orange", "Booked up: 5 appointments, no free time in the next 4 days; no open time in the next 21 days.")]), "Fully booked for the next 4 days (none in the next 3 weeks): ask her to add a few extra spots.");
  assert.equal(artistTip([open("green", "3 open times")]), null);
  assert.equal(artistTip([open("grey", "could not be read")]), null);
  assert.equal(artistTip(null), null);
  assert.match(nextStep([], [open("red", "x")], { skipOpen: true }), /^Her other checks are green/);
  assert.doesNotMatch(nextStep([], [open("red", "x"), { key: "paylink", label: "Pay link works", color: "red", value: "", how: "" }], { skipOpen: true }), /open times/);
});
