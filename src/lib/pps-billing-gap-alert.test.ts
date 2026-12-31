import { test } from "node:test";
import assert from "node:assert/strict";
import { gapsFrom } from "./pps-billing-gap-alert";

const c = (owner: string, status = "live", version = "(V3)", business = "") => ({ owner, business, status, version });
const sheet = ["Ah Ra Cho (Estee Cho)", "Mary Smith", "Mindy Dao", "Joe Game"];

test("box only for a dashboard pay-per-appointment client with no money-sheet row", () => {
  const g = gapsFrom([c("Estee Cho"), c("Mary Smith"), c("Lara Gone")], new Set(), sheet, "Dec V2");
  assert.deepEqual(g.map((x) => x.key), ["pps_gap:missing:lara-gone"]);
  assert.match(g[0].title, /on the dashboard, missing from the money sheet/);
});

test("never the other way: sheet names without a dashboard client get no box", () => {
  assert.deepEqual(gapsFrom([c("Mary Smith")], new Set(), sheet, "Dec V2"), []);
});

test("Onboarding, Offboarded and non pay-per-appointment clients are left out; settings mark counts", () => {
  const g = gapsFrom([c("A One", "onboarding"), c("B Two", "offboarded"), c("C Three", "live", "(V2.3)"), c("D Four", "paused", "(V1)")], new Set(["d four"]), sheet, "Dec V2");
  assert.deepEqual(g.map((x) => x.key), ["pps_gap:missing:d-four"]);
});
