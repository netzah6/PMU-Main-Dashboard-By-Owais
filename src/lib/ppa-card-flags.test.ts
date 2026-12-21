/* Run: npx tsx --test src/lib/ppa-card-flags.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { expiringCardNote, flagStopsAutoCharge } from "./ppa-card-flags";

test("a card that expires soon but still works does NOT stop Monday's charge", () => {
  const f = expiringCardNote({ brand: "VISA", last4: "0445", expMonth: 1, expYear: 2027 });
  assert.equal(f.level, "info");
  assert.equal(flagStopsAutoCharge(f), false);
  assert.match(f.message, /expires 01\/2027/);
});

test("no usable card, missing card, profile doubts still stop the charge", () => {
  for (const key of ["no_usable_card", "no_card", "chosen_card_gone", "ambiguous_match", "name_match_only"]) {
    assert.equal(flagStopsAutoCharge({ key, level: "block" }), true, key);
  }
  assert.equal(flagStopsAutoCharge({ key: "phone_match", level: "warn" }), true);
});

test("NOT ORGANIZED never stops the charge", () => {
  assert.equal(flagStopsAutoCharge({ key: "not_organized", level: "warn" }), false);
});
