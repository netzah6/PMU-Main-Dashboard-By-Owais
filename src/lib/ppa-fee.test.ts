/* Sheet notes vs the dashboard fee (owner 12/01/2026). Real notes from the
   11/30/2026 run. Run: npx tsx --test src/lib/ppa-fee.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { feeFromNotes, notesHaveAmount } from "@/lib/ppa";

describe("sheet fee", () => {
  it("reads the fee (12/03/2026: no $60 cut-off, one $50 = deposit)", () => {
    assert.equal(feeFromNotes("$50 deposit + $50 per show"), 50);
    assert.equal(feeFromNotes("PPS $50 + $70"), 70);
    assert.equal(feeFromNotes("PPA $50 + $80 start Dec 1st"), 80);
    assert.equal(feeFromNotes("3 Months Plan (2/3) $897 -> PPA $50 + $80"), 80);
    assert.equal(feeFromNotes("5 months $3485 -> $697 -> switched to PPA $50 + $65"), 65);
    assert.equal(feeFromNotes("PPA - $50 + 65"), 65);
    assert.equal(feeFromNotes("$50 deposit + $75 per show"), 75);
    assert.equal(feeFromNotes("$50 + $45 deposit PPS, new card on file ending 1718"), 45);
    assert.equal(feeFromNotes("New card ends with 006 - $50 + $20"), 20);
  });
  it("ignores plans and phone bills", () => {
    assert.equal(feeFromNotes("$197 + $68 phone bill (not live) + V3 - $50 for deposit + $30"), 30);
    assert.equal(feeFromNotes("$597 - Switched to V3 - $50 deposit for each client we book + $40 deposit"), 40);
  });
  it("unclear notes stay unknown", () => {
    assert.equal(feeFromNotes("$50 deposit + $60 PPA -> switched to $500/mo + $50 deposits"), null);
    assert.equal(feeFromNotes("$500"), null);
    assert.equal(feeFromNotes(null), null);
  });
  it("dashboard fee written in the notes = agree", () => {
    assert.equal(notesHaveAmount("$50 deposit + $50 per show", 50), true);
    assert.equal(notesHaveAmount("PPS $50 + $70", 70), true);
    assert.equal(notesHaveAmount("PPS $50 + $70", 40), false);
    assert.equal(notesHaveAmount(null, 50), false);
  });
});
