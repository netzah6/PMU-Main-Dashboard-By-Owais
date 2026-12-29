import { test } from "node:test";
import assert from "node:assert/strict";
import { bodyByLogin, loginEmails } from "./ghl-tasks";

test("Marie's new login also answers to her old email (owner 12/29/2026)", () => {
  assert.deepEqual(loginEmails(" MaritesMedequiso8@gmail.com "), ["maritesmedequiso8@gmail.com", "anquillanomarie08@gmail.com"]);
  assert.equal(bodyByLogin("Launch Sophia X\n\n— by Anquillanomarie08@gmail.com", "maritesmedequiso8@gmail.com"), true);
  assert.equal(bodyByLogin("new one — by maritesmedequiso8@gmail.com", "maritesmedequiso8@gmail.com"), true);
});

test("other logins are unchanged", () => {
  assert.deepEqual(loginEmails("stephanie@pmu-bookings.com"), ["stephanie@pmu-bookings.com"]);
  assert.equal(bodyByLogin("— by anquillanomarie08@gmail.com", "stephanie@pmu-bookings.com"), false);
  assert.deepEqual(loginEmails(""), []);
  assert.equal(bodyByLogin("anything", null), false);
});
