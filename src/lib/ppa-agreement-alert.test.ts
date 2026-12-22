/* Run: npx tsx --test src/lib/ppa-agreement-alert.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boxesFor, switchProof, type PpaClient, type Esign, type MonthRow, type Payment } from "./ppa-agreement-alert";

const c = (o: Partial<PpaClient> = {}): PpaClient => ({ ownerKey: "ann lee", ownerName: "Ann Lee", business: "Brows by Ann", status: "live", assigned: "Dana", email: "ann@x.com", phone: "(555) 111-2222", ...o });
const s = (o: Partial<Esign> = {}): Esign => ({ template: "ppa", status: "signed", voided: false, name: "Someone Else", email: "", phone: "", signedAt: "2026-12-01", ...o });
const ppsOnly: MonthRow[] = [{ name: "Ann Lee", ym: "2026-09", status: "PPS" }, { name: "Ann Lee", ym: "2026-12", status: "PPA" }];

test("joined from the start, no paper → one high box", () => {
  const b = boxesFor([c()], [], ppsOnly, [], []);
  assert.equal(b.length, 1);
  assert.equal(b[0].key, "ppa_agreement:ann lee");
  assert.equal(b[0].severity, "high");
  assert.match(b[0].title, /agreement not signed/);
});

test("signed on our page (by email, phone or name) → no box", () => {
  assert.equal(boxesFor([c()], [s({ email: "ANN@x.com" })], ppsOnly, [], []).length, 0);
  assert.equal(boxesFor([c()], [s({ phone: "+1 555 111 2222" })], ppsOnly, [], []).length, 0);
  assert.equal(boxesFor([c()], [s({ name: "Ann Lee" })], ppsOnly, [], []).length, 0);
});

test("standard paper, unsigned link or voided paper does NOT count as signed", () => {
  assert.equal(boxesFor([c()], [s({ template: "standard", email: "ann@x.com" })], ppsOnly, [], []).length, 1);
  assert.equal(boxesFor([c()], [s({ status: "viewed", email: "ann@x.com" })], ppsOnly, [], []).length, 1);
  assert.equal(boxesFor([c()], [s({ voided: true, email: "ann@x.com" })], ppsOnly, [], []).length, 1);
});

test("switched from standard (money sheet, earlier payment, or old paper) → no box", () => {
  const std: MonthRow[] = [{ name: "Ann Lee", ym: "2026-06", status: "Paid" }, ...ppsOnly];
  assert.match(switchProof(c(), std, [], [])!, /standard program/);
  assert.equal(boxesFor([c()], [], std, [], []).length, 0);
  const early: Payment[] = [{ name: "Lee Ann", email: "", date: "2025-03-08", usd: 697 }];
  assert.match(switchProof(c(), ppsOnly, early, [])!, /paid \$697/);
  assert.equal(boxesFor([c()], [], ppsOnly, [], [{ name: "Ann Lee", date: "05/01/2025" }]).length, 0);
});

test("small or later payments are not proof of the standard program", () => {
  const later: Payment[] = [{ name: "Ann Lee", email: "ann@x.com", date: "2026-10-02", usd: 450 }];
  const small: Payment[] = [{ name: "Ann Lee", email: "ann@x.com", date: "2025-01-02", usd: 45 }];
  assert.equal(switchProof(c(), ppsOnly, later, []), null);
  assert.equal(switchProof(c(), ppsOnly, small, []), null);
});

test("paused, test and demo clients are skipped", () => {
  assert.equal(boxesFor([c({ status: "paused" })], [], ppsOnly, [], []).length, 0);
  assert.equal(boxesFor([c({ ownerName: "Test Client", ownerKey: "test client" })], [], [], [], []).length, 0);
  assert.equal(boxesFor([c({ business: "PMU Demo" })], [], [], [], []).length, 0);
});
