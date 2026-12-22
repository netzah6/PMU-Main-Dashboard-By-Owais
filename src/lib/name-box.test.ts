import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isNameBox, oneNameBox, plainNameBox } from "./name-box";

const box = (key: string, at: string, n = 3) => ({ type: "client_guard", source_key: key, created_at: at, title: `Client check: ${n} contact(s) only share a client's name`, detail: `A — same name\n\nSame name only (no phone, email or id match), so no label was added. If one is really the client, add the label "client match" by hand.`, meta: { nameOnly: Array(n).fill({}) } });

describe("name-only client check box", () => {
  it("only the names box counts", () => {
    assert.equal(isNameBox(box("names:2026-12-21", "x")), true);
    assert.equal(isNameBox({ type: "client_guard", source_key: "labels:2026-12-21" }), false);
  });
  it("keeps the newest copy only, others untouched", () => {
    const other = { type: "upset_client", source_key: "u", created_at: "2026-12-21" };
    const out = oneNameBox([box("names:2026-12-17", "2026-12-17", 77), other, box("names:2026-12-21", "2026-12-21", 77)]);
    assert.equal(out.length, 2);
    assert.equal(out.filter(isNameBox)[0].source_key, "names:2026-12-21");
    assert.ok(out.includes(other));
  });
  it("plain words, no 'add the label by hand'", () => {
    const p = plainNameBox(box("names:2026-12-21", "x", 77));
    assert.equal(p.title, "77 contacts have a client's name, no action needed");
    assert.doesNotMatch(p.detail, /by hand/);
    assert.match(p.detail, /No action needed/);
    assert.equal(plainNameBox(box("names:x", "x", 1)).title, "1 contact has a client's name, no action needed");
  });
});
