import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bookingFormula, needsRows } from "./report-sheet-rows";

describe("reports sheet rows (#125)", () => {
  it("adds rows when the next row is past the end (12/23: 2664 > 2663)", () => {
    assert.equal(needsRows(2664, 2663), true);
    assert.equal(needsRows(2663, 2663), false);
    assert.equal(needsRows(100, 2663), false);
  });
  it("copies the sheet's own Booking % formula", () => {
    assert.equal(bookingFormula("G", "I", 2664), "=IFERROR(G2664/I2664)");
  });
});
