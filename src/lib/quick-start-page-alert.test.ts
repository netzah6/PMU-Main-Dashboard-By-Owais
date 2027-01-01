import test from "node:test";
import assert from "node:assert/strict";
import { gotDiscoveryText, isDiscoveryText, pageProblems } from "./quick-start-page-alert";

test("Discovery words count, Quick Start words do not", () => {
  assert.ok(isDiscoveryText("Excited to connect with you. Go ahead and book your free Discovery Call so we can see if we are a good fit"));
  assert.ok(isDiscoveryText("You have the capacity to see more PMU clients right?"));
  assert.ok(isDiscoveryText("Your discovery&nbsp;call is in 2 hours"));
  assert.ok(!isDiscoveryText("Your Quick Start Call with Viridiana is booked"));
  assert.ok(!isDiscoveryText(undefined));
});

test("only a text we sent after she filled the page counts", () => {
  const body = "book your free Discovery Call";
  assert.equal(gotDiscoveryText(100, [{ direction: "outbound", body, at: 200 }]), true);
  assert.equal(gotDiscoveryText(100, [{ direction: "outbound", body, at: 50 }]), false);
  assert.equal(gotDiscoveryText(100, [{ direction: "inbound", body, at: 200 }]), false);
});

test("each broken part is named, a fine page has none", () => {
  assert.equal(pageProblems({ page: true, script: true, video: true, times: true }).length, 0);
  assert.equal(pageProblems({ page: false, script: true, video: true, times: false }).length, 2);
});
