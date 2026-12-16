import { test } from "node:test";
import assert from "node:assert/strict";
import { ptLocalMs } from "./ghl-local-time";

test("no-offset times are Pacific (winter and summer)", () => {
  assert.equal(ptLocalMs("2026-12-11 14:00:00"), Date.parse("2026-12-11T14:00:00-08:00"));
  assert.equal(ptLocalMs("2026-07-01 10:00:00"), Date.parse("2026-07-01T10:00:00-07:00"));
});
test("times with an offset or Z are read as they are", () => {
  assert.equal(ptLocalMs("2026-12-14T08:00:00-08:00"), Date.parse("2026-12-14T16:00:00Z"));
  assert.equal(ptLocalMs("2026-12-14T15:34:56.000Z"), Date.parse("2026-12-14T15:34:56Z"));
});
test("empty or junk → NaN", () => {
  assert.ok(Number.isNaN(ptLocalMs("")));
  assert.ok(Number.isNaN(ptLocalMs(undefined)));
  assert.ok(Number.isNaN(ptLocalMs("soon")));
});
