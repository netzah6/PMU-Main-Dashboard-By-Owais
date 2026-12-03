import { test } from "node:test";
import assert from "node:assert/strict";
import { shortTerms } from "./esign";

test("PPA short terms", () => {
  assert.equal(
    shortTerms("ppa", { fee: 80, deposit: 50, ad_spend: "20", ad_spend_unit: "day" }),
    "Pay Per Appointment: $80 per booking + $50 deposit · ads $20/day",
  );
});

test("standard short terms + special terms flag", () => {
  const s = shortTerms("standard", {
    price: 497, strikes: 24, ad_spend: "300-600", payments: 3, payment_plan: "monthly", program_unit: "months",
    guarantee_unit: "months", program_length: "12", guarantee_length: 12, guarantee_bookings: 120, special_terms: "x",
  });
  assert.equal(s, "Standard: $497/mo · 12 months · ads $300-600/mo · 120 bookings in 12 months · + special terms");
});

test("no values → empty", () => {
  assert.equal(shortTerms("ppa", null), "");
});
