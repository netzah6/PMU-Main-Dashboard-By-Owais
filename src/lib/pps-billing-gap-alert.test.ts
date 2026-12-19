import { test } from "node:test";
import assert from "node:assert/strict";
import { gapsFrom } from "./pps-billing-gap-alert";

test("one box per sheet name with no client-list match; none when all match", () => {
  const g = gapsFrom({ missingFromMaster: ["Jhon-Jhon Mejias-Ventura"] });
  assert.equal(g.length, 1);
  assert.equal(g[0].key, "pps_gap:name:jhon-jhon-mejias-ventura");
  assert.match(g[0].title, /missing from the billing tab/);
  assert.deepEqual(gapsFrom({ missingFromMaster: [] }), []);
});
