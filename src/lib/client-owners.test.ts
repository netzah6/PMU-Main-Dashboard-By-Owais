import { test } from "node:test";
import assert from "node:assert/strict";
import { findClientOwners, type ProgramRow } from "./client-program";

const r = (sheet_row: number, business_name: string, owner_name: string | null): ProgramRow => ({ sheet_row, business_name, version: "V3", owner_name });

test("one row: her full name", () => {
  assert.deepEqual(findClientOwners([r(5, "Sally Nails And Spa", "Kim Nguyen")], "sally nails and spa"), ["Kim Nguyen"]);
});
test("partners on two rows: both names, newest first, no repeats", () => {
  const rows = [r(3, "Brow Duo", "Ana Ruiz"), r(9, "Brow Duo", "Mia Lee"), r(12, "Brow Duo", "ana ruiz")];
  assert.deepEqual(findClientOwners(rows, "Brow Duo"), ["ana ruiz", "Mia Lee"]);
});
test("no match or empty name: nothing", () => {
  assert.deepEqual(findClientOwners([r(1, "Other Studio", "X Y")], "Sally Nails"), []);
  assert.deepEqual(findClientOwners([r(1, "Sally Nails", " ")], "Sally Nails"), []);
});
test("prefix match only when exactly one row claims it", () => {
  assert.deepEqual(findClientOwners([r(1, "Glow Brows Studio - ad account", "Jo Kim")], "Glow Brows Studio"), ["Jo Kim"]);
  assert.deepEqual(findClientOwners([r(1, "Glow Brows Studio A", "Jo"), r(2, "Glow Brows Studio B", "Al")], "Glow Brows Studio"), []);
});
