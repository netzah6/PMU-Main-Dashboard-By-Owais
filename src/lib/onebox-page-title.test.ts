import { test } from "node:test";
import assert from "node:assert/strict";
import { pageTitleName } from "./onebox-page";

test("business name wins over our page name (renamed studio)", () => {
  assert.equal(pageTitleName("Two.FacedxBae", "The Brow Affair II by Bae"), "The Brow Affair II by Bae");
});
test("no business name → our page name", () => {
  assert.equal(pageTitleName("Glow Studio", ""), "Glow Studio");
  assert.equal(pageTitleName("Glow Studio", "   "), "Glow Studio");
  assert.equal(pageTitleName("Glow Studio", undefined), "Glow Studio");
});
test("template placeholder is skipped", () => {
  assert.equal(pageTitleName("Demo (V3)", "🧳 Business Name."), "Demo (V3)");
});
test("nothing at all → Book", () => {
  assert.equal(pageTitleName("", ""), "Book");
});
