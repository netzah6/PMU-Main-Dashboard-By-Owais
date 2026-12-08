/* The daily pay-link check: what counts as a broken value.
   Pure function only — nothing leaves this machine.
   Run: npx tsx --test src/lib/pay-link-alert.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { judgePayLinkValue } from "@/lib/pay-link-alert";

const B = "https://book.pmu-care.com";

describe("pay link value", () => {
  it("passes the studio's own page", () => {
    assert.equal(judgePayLinkValue([`${B}/kim`], ["kim"]).problem, null);
  });
  it("passes a second studio's account that points at the first page", () => {
    assert.equal(judgePayLinkValue([`${B}/inkbybritt`], ["inkbybritt", "inkbybritt-mesquite"]).problem, null);
  });
  it("flags the old GHL funnel page", () => {
    assert.equal(judgePayLinkValue(["https://pmu-care.com/kim-okelly-brows-last-step"], ["kim"]).problem, "wrong");
  });
  it("flags another studio's page", () => {
    assert.equal(judgePayLinkValue([`${B}/someone-else`], ["kim"]).problem, "wrong");
  });
  it("flags undefined", () => {
    assert.equal(judgePayLinkValue([`${B}/undefined`], ["kim"]).problem, "undefined");
  });
  it("flags a missing or empty value", () => {
    assert.equal(judgePayLinkValue([], ["kim"]).problem, "empty");
    assert.equal(judgePayLinkValue(["  "], ["kim"]).problem, "empty");
  });
  it("flags an empty or wrong second copy (the AI may read either)", () => {
    assert.equal(judgePayLinkValue([`${B}/kim`, ""], ["kim"]).problem, "empty");
    assert.equal(judgePayLinkValue([`${B}/kim`, "https://pmu-care.com/kim-last-step"], ["kim"]).problem, "wrong");
  });
  it("flags a trailing slash or space (the built link would not open)", () => {
    assert.equal(judgePayLinkValue([`${B}/kim/`], ["kim"]).problem, "wrong");
    assert.equal(judgePayLinkValue([`${B}/kim `], ["kim"]).problem, "wrong");
  });
});
