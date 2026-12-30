/* One row per studio in the Clients list + the "shown twice" Alerts box
   (owner 12/30/2026, INBOX 390). Made-up studios only.
   Run: npx tsx --test src/lib/client-list-collapse.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { collapseClients, findTwiceShown } from "./client-list-collapse";

const row = (n: number, business: string, owner: string, status: string, extra: Record<string, unknown> = {}) =>
  ({ row_number: n, "Business Name": business, "Owner Full Name": owner, col_1: status, ...extra });

describe("collapseClients", () => {
  it("folds the same GHL contact under two names and two owner spellings", () => {
    const out = collapseClients([
      row(10, "Studio A Beauty", "Owner One", "Live", { "Contact ID": "c1", Email: "a@example.com" }),
      row(11, "SAB", "Owner One B", "", { "Contact ID": "c1", Email: "a@example.com" }),
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0]["Business Name"], "Studio A Beauty");
  });

  it("folds same email + same business", () => {
    const out = collapseClients([
      row(20, "Studio B", "Owner Two", "Offboarded", { Email: "b@example.com", "Contact ID": "c2" }),
      row(21, "Studio B", "Owner Two B", "Offboarded", { Email: "b@example.com", "Contact ID": "NOT FOUND" }),
    ]);
    assert.equal(out.length, 1);
  });

  it("keeps different women apart (one name two women, placeholder name, email typo, NOT FOUND)", () => {
    const out = collapseClients([
      row(30, "Studio C", "Owner Three", "Offboarded", { Email: "c1@example.com" }),
      row(31, "Studio C", "Owner Four", "Offboarded", { Email: "c2@example.com" }),
      row(32, "PMU Bookings On Demand", "Owner Five", "Offboarded", { Email: "same@example.com" }),
      row(33, "PMU Bookings On Demand", "Owner Six", "Offboarded", { Email: "same@example.com" }),
      row(34, "Studio D", "Owner Seven", "Offboarded", { Email: "typo@example.com" }),
      row(35, "Studio E", "Owner Eight", "Offboarded", { Email: "typo@example.com" }),
      row(36, "Studio F", "Owner Nine", "Live", { "Contact ID": "NOT FOUND" }),
      row(37, "Studio G", "Owner Ten", "Live", { "Contact ID": "NOT FOUND" }),
    ]);
    assert.equal(out.length, 8);
  });

  it("still folds same owner + same business (old rule)", () => {
    const out = collapseClients([row(1, "The Spa One", "Owner Eleven", "Live"), row(2, "The spa one", "Owner Eleven", "Live")]);
    assert.equal(out.length, 1);
  });
});

describe("findTwiceShown", () => {
  it("flags a working studio under one name twice", () => {
    const t = findTwiceShown([row(1, "Glow Studio", "Owner A", "Live"), row(2, "Glow Studio", "Owner B", "")]);
    assert.equal(t.length, 1);
    assert.equal(t[0].key, "client-twice:1-2");
  });

  it("skips all-Offboarded pairs, placeholder names and Demo", () => {
    const t = findTwiceShown([
      row(30, "Studio C", "Owner Three", "Offboarded"), row(31, "Studio C", "Owner Four", "Offboarded"),
      row(32, "PMU Bookings On Demand", "A", "Live"), row(33, "PMU Bookings On Demand", "B", "Live"),
      row(5, "Demo (V3)", "X", "Live"), row(6, "Demo (V3)", "Y", "Live"),
    ]);
    assert.equal(t.length, 0);
  });
});
