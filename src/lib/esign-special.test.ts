import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TEMPLATES, defaultFields, renderAgreement, withSpecialTerms, cleanSpecialTerms, SPECIAL_TERMS_HEADING, SPECIAL_TERMS_ROLES } from "./esign";

test("special terms go right before the Liability Waiver", () => {
  const base = renderAgreement(DEFAULT_TEMPLATES.standard, "standard", defaultFields("standard"));
  const out = withSpecialTerms(base, "  First month at $1,500.\r\nThen $900/mo.  ");
  const i = out.blocks.findIndex((b) => b.type === "heading" && b.text === SPECIAL_TERMS_HEADING);
  assert.ok(i > 0);
  const next = out.blocks[i + 1];
  assert.equal(next.type === "paragraph" && next.text, "First month at $1,500.\nThen $900/mo.");
  const after = out.blocks[i + 2];
  assert.ok(after.type === "heading" && /Liability Waiver/.test(after.text));
  assert.equal(out.blocks.length, base.blocks.length + 2);
});

test("empty special terms change nothing", () => {
  const base = renderAgreement(DEFAULT_TEMPLATES.ppa, "ppa", defaultFields("ppa"));
  assert.equal(withSpecialTerms(base, "   "), base);
});

test("cleaning caps length and strips control characters", () => {
  assert.equal(cleanSpecialTerms("a\u0007b"), "ab");
  assert.equal(cleanSpecialTerms("x".repeat(5000)).length, 2000);
  assert.equal(cleanSpecialTerms(undefined), "");
});

test("only closers and admins may add special terms", () => {
  assert.ok(SPECIAL_TERMS_ROLES.has("closer") && SPECIAL_TERMS_ROLES.has("admin"));
  assert.ok(!SPECIAL_TERMS_ROLES.has("setter") && !SPECIAL_TERMS_ROLES.has("sales"));
});
