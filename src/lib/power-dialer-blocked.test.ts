import { test } from "node:test";
import assert from "node:assert/strict";
import { textsBlocked } from "./power-dialer";

test("texts blocked = DND on all or on SMS", () => {
  assert.equal(textsBlocked({ dndSettings: { SMS: { status: "active" } } }), true); // GHL sets this after carrier error 30005
  assert.equal(textsBlocked({ dnd: true }), true);
  assert.equal(textsBlocked({ dndSettings: { SMS: { status: "inactive" } } }), false);
  assert.equal(textsBlocked({}), false);
  assert.equal(textsBlocked(null), false);
});
