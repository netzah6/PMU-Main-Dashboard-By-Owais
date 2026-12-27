import { test } from "node:test";
import assert from "node:assert/strict";
import { igChoiceOf } from "./ig-choice";

test("worked out until someone clicks: a real link → yes, nothing or text → no", () => {
  assert.equal(igChoiceOf("https://www.instagram.com/browsbykali_?fbclid=x", null), "yes");
  assert.equal(igChoiceOf("", {}), "no");
  assert.equal(igChoiceOf("Don't add it", {}), "no");
});

test("a saved click wins", () => {
  assert.equal(igChoiceOf("https://www.instagram.com/inkedbyheysus", { igChoice: "no" }), "no");
  assert.equal(igChoiceOf("", { igChoice: "yes" }), "yes");
  assert.equal(igChoiceOf("", { igChoice: "maybe" }), "no");
});
