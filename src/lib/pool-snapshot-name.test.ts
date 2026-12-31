import { test } from "node:test";
import assert from "node:assert/strict";
import { preferredSnapshotNames } from "./pool-snapshot";

test("old-style names only: all kept", () => {
  assert.deepEqual(preferredSnapshotNames(["Snapshot details - Demo (V2/V3) Snapshop 3/12/26"]), ["Snapshot details - Demo (V2/V3) Snapshop 3/12/26"]);
});
test("a new-style copy wins over the old one", () => {
  assert.deepEqual(preferredSnapshotNames(["Snapshot details - Demo (V2/V3) Snapshop 3/12/26", "Demo V2-V3 Snapshop 12-31-26"]), ["Demo V2-V3 Snapshop 12-31-26"]);
});
test("newest new-style copy wins", () => {
  assert.deepEqual(preferredSnapshotNames(["Demo V2-V3 Snapshop 12-31-26", "Demo V2-V3 Snapshop 2-15-27", "Demo V2-V3 Snapshop 1-5-27"]), ["Demo V2-V3 Snapshop 2-15-27"]);
});
