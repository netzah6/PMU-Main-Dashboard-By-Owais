import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetWords, changeText } from "./funnel-timeline-view";

test("budget words: $0 = our campaign not running, never 'budget $0' (owner 12/20/2026)", () => {
  assert.equal(budgetWords("$20", "$0 (ads off)"), "Ads off (our campaign not running)");
  assert.equal(budgetWords("$20", "$0 (not running)"), "Ads off (our campaign not running)");
  assert.equal(budgetWords("$0 (ads off)", "$20"), "Ads back on ($20/day)");
  assert.equal(budgetWords("$20", "$30"), "Ads budget $20 → $30 a day");
  assert.equal(changeText({ key: "budget", label: "Ad budget per day", from: "$20", to: "$0 (ads off)" } as never), "Ads off (our campaign not running)");
  assert.doesNotMatch(budgetWords("$20", "$0"), /budget/i);
});
