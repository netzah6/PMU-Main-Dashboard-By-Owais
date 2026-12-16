import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canSwitch, roleLabel } from "./switch-roles";

describe("one role check for the on/off switch and Pause dates", () => {
  it("allowed: admin, coach (editor), media buyer", () => {
    for (const r of ["admin", "editor", "media_buyer"]) assert.equal(canSwitch(r), true, r);
  });
  it("refused: sales, closer, setter, va, no role, unknown, look-alikes", () => {
    for (const r of ["sales", "closer", "setter", "va", null, undefined, "", "Editor", "ADMIN", "media buyer", "coach"]) assert.equal(canSwitch(r), false, String(r));
  });
  it("plain role words for records and texts", () => {
    assert.equal(roleLabel("editor"), "coach");
    assert.equal(roleLabel("media_buyer"), "media buyer");
    assert.equal(roleLabel(null), "no role");
  });
});
