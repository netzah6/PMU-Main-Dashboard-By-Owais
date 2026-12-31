/* #429 one-campaign credit + its alarm: pure rules. Run: npx tsx --test src/lib/fb-no-name.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { oneCampaignFor } from "./ad-breakdown";
import { fbnFires } from "./fb-no-name-alert";

const spent = (o: Record<string, string[]>) => new Map(Object.entries(o).map(([d, c]) => [d, new Set(c)]));

test("one campaign on her day and the day before → that campaign", () => {
  assert.equal(oneCampaignFor("2026-12-02T17:29:18Z", spent({ "2026-12-02": ["A"], "2026-12-01": ["A"] })), "A");
});
test("two campaigns across the two days → nobody credited", () => {
  assert.equal(oneCampaignFor("2026-12-02T17:29:18Z", spent({ "2026-12-02": ["A"], "2026-12-01": ["B"] })), null);
  assert.equal(oneCampaignFor("2026-12-02T17:29:18Z", spent({ "2026-12-02": ["A", "B"] })), null);
});
test("no spend read for those days → nobody credited", () => {
  assert.equal(oneCampaignFor("2026-12-02T17:29:18Z", spent({ "2026-11-20": ["A"] })), null);
});
test("alarm: half or more without the ad name, 6+ Facebook leads", () => {
  assert.equal(fbnFires({ fb: 8, noName: 8 }), true);
  assert.equal(fbnFires({ fb: 6, noName: 3 }), true);
  assert.equal(fbnFires({ fb: 6, noName: 2 }), false);
  assert.equal(fbnFires({ fb: 5, noName: 5 }), false);
});
