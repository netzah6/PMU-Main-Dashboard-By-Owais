/* Sheet notes vs the dashboard fee (owner 12/01/2026). Real notes from the
   11/30/2026 run. Run: npx tsx --test src/lib/ppa-fee.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { feeFromNotes, notesHaveAmount } from "@/lib/ppa";

describe("sheet fee", () => {
  it("reader alone can't tell these", () => {
    assert.equal(feeFromNotes("$50 deposit + $50 per show"), null);
    assert.equal(feeFromNotes("PPS $50 + $70"), null);
  });
  it("dashboard fee written in the notes = agree", () => {
    assert.equal(notesHaveAmount("$50 deposit + $50 per show", 50), true);
    assert.equal(notesHaveAmount("PPS $50 + $70", 70), true);
    assert.equal(notesHaveAmount("PPS $50 + $70", 40), false);
    assert.equal(notesHaveAmount(null, 50), false);
  });
});
