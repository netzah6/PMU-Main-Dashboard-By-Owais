import { test } from "node:test";
import assert from "node:assert/strict";
import { pkFires, pkMarkOk } from "./price-kept-alert";

test("price shown or no price known = fine; anything else = page without the price", () => {
  assert.equal(pkMarkOk("k"), true);
  assert.equal(pkMarkOk("n"), true);
  assert.equal(pkMarkOk("a"), false);
  assert.equal(pkMarkOk(undefined), false);
});
test("box only while kept and a studio has a lead without the price", () => {
  assert.equal(pkFires({ kept: true, studios: 50, checked: 10, missing: [] }), false);
  assert.equal(pkFires({ kept: true, studios: 50, checked: 10, missing: [{ slug: "x", n: 1 }] }), true);
  assert.equal(pkFires({ kept: false, studios: 0, checked: 0, missing: [{ slug: "x", n: 1 }] }), false);
});
