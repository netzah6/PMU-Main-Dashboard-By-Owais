/* Run: npx tsx --test src/lib/ppa-agreement-alert.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boxesFor, type PpaClient, type Esign } from "./ppa-agreement-alert";

const c = (o: Partial<PpaClient> = {}): PpaClient => ({ ownerKey: "ann lee", ownerName: "Ann Lee", business: "Brows by Ann", status: "live", assigned: "Dana", email: "ann@x.com", phone: "(555) 111-2222", ...o });
const s = (o: Partial<Esign> = {}): Esign => ({ template: "ppa", status: "signed", voided: false, name: "Someone Else", email: "", phone: "", signedAt: "2026-12-01", ...o });

test("Live client with no pay-per-appointment paper gets a high box", () => {
  const b = boxesFor([c()], [], []);
  assert.equal(b.length, 1);
  assert.equal(b[0].key, "ppa_agreement:ann lee");
  assert.equal(b[0].severity, "high");
  assert.match(b[0].title, /agreement not signed/);
});

test("signed on our page (by email, phone or name) → no box", () => {
  assert.equal(boxesFor([c()], [s({ email: "ANN@x.com" })], []).length, 0);
  assert.equal(boxesFor([c()], [s({ phone: "+1 555 111 2222" })], []).length, 0);
  assert.equal(boxesFor([c()], [s({ name: "Ann Lee" })], []).length, 0);
});

test("standard agreement, unsigned link or voided paper does NOT count", () => {
  assert.equal(boxesFor([c()], [s({ template: "standard", email: "ann@x.com" })], []).length, 1);
  assert.equal(boxesFor([c()], [s({ status: "viewed", email: "ann@x.com" })], []).length, 1);
  assert.equal(boxesFor([c()], [s({ voided: true, email: "ann@x.com" })], []).length, 1);
});

test("older agreement on the Signed Agreements list → box stays, medium, says so", () => {
  const b = boxesFor([c()], [], [{ name: "Ann Lee", date: "05/01/2025" }]);
  assert.equal(b.length, 1);
  assert.equal(b[0].severity, "medium");
  assert.match(b[0].detail, /Older agreement on file: signed 05\/01\/2025/);
});

test("paused, test and demo clients are skipped", () => {
  assert.equal(boxesFor([c({ status: "paused" })], [], []).length, 0);
  assert.equal(boxesFor([c({ ownerName: "Test Client", ownerKey: "test client" })], [], []).length, 0);
  assert.equal(boxesFor([c({ business: "PMU Demo" })], [], []).length, 0);
});
