import { test } from "node:test";
import assert from "node:assert/strict";
import { bizMatchKey } from "./paid-tag-heal";

test("an ' - ad account' ending still matches the plain studio name", () => {
  assert.equal(bizMatchKey("Nu You Spa By Vicky Le - ad account"), bizMatchKey("Nu You Spa By Vicky Le"));
  assert.equal(bizMatchKey("Leila Beauty - Ad Account"), bizMatchKey("Leila Beauty"));
});

test("different studios never match", () => {
  assert.notEqual(bizMatchKey("Nu You Spa By Vicky Le - ad account"), bizMatchKey("Nu U Beauty Studio"));
});
