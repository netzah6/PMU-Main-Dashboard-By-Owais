/* The owner's notes on an AI Agent card must all reach the planner
   (owner, 12/07/2026: a second note made the plan forget the first).
   Run: npx tsx --test src/lib/agent-notes.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { OWNER_NOTES_MAX, mergeOwnerNotes, ownerNotesBlock, ownerNotesRule, splitOwnerNotes } from "@/lib/agent-notes";

describe("owner notes on an AI Agent card", () => {
  it("keeps the earlier notes when a new one is added", () => {
    const one = mergeOwnerNotes(null, "Instead of Sidney say it's Marie, Sidney's assistant");
    const two = mergeOwnerNotes(one, "And on Go High Level as well");
    assert.deepEqual(splitOwnerNotes(two), ["Instead of Sidney say it's Marie, Sidney's assistant", "And on Go High Level as well"]);
  });

  it("a note typed over several lines stays one note", () => {
    assert.deepEqual(splitOwnerNotes(mergeOwnerNotes("first", "second line a\nsecond line b")), ["first", "second line a second line b"]);
  });

  it("does not add the same note twice in a row", () => {
    assert.equal(mergeOwnerNotes("say Marie", "Say Marie "), "say Marie");
  });

  it("an empty new note changes nothing", () => {
    assert.equal(mergeOwnerNotes("say Marie", "   "), "say Marie");
  });

  it("drops the oldest notes first when the list is too long", () => {
    const long = "x".repeat(1400);
    const all = mergeOwnerNotes(mergeOwnerNotes(mergeOwnerNotes(null, `old ${long}`), `mid ${long}`), `new ${long}`);
    assert.ok(all.length <= OWNER_NOTES_MAX);
    const lines = splitOwnerNotes(all);
    assert.ok(lines[lines.length - 1].startsWith("new "));
    assert.ok(!lines.some((l) => l.startsWith("old ")));
  });

  it("the planner sees every note, numbered, and is told they all apply", () => {
    const block = ownerNotesBlock("say it's Marie, Sidney's assistant\nAnd on Go High Level as well");
    assert.match(block, /1\. """say it's Marie, Sidney's assistant"""/);
    assert.match(block, /2\. """And on Go High Level as well"""/);
    assert.match(block, /ALL of them apply together/);
  });

  it("one note: no 'oldest first' wording", () => {
    const block = ownerNotesBlock("say Marie");
    assert.match(block, /1\. """say Marie"""/);
    assert.doesNotMatch(block, /oldest first|ALL of them apply/);
  });

  it("no notes: no block and no extra rule", () => {
    assert.equal(ownerNotesBlock(null), "");
    assert.equal(ownerNotesBlock("  \n "), "");
    assert.equal(ownerNotesRule(undefined), "");
  });

  it("with notes the rule says replace, not remove", () => {
    const rule = ownerNotesRule("say Marie");
    assert.match(rule, /REPLACES X with Y/);
    assert.match(rule, /Never plan to only remove X/);
    assert.match(rule, /owner_notes_check/);
  });
});
