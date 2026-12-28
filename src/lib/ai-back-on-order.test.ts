/* #314b (12/28/2026): a cut-off run's unread leads go first next hour (after the last-48-h ones).
   Run: npx tsx --test src/lib/ai-back-on-order.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { orderCandidates } from "@/lib/ai-back-on";

describe("AI back on: reading order", () => {
  const cut = 1000;
  const leads = [
    { contactId: "old1", activity: 10 }, { contactId: "new1", activity: 1500 }, { contactId: "old2", activity: 20 },
    { contactId: "left", activity: 30 }, { contactId: "new2", activity: 2000 }, { contactId: "old3", activity: 40 },
  ];
  it("newest recent first, then last run's unread, then the rest", () => {
    const { list, carried } = orderCandidates(leads, cut, new Set(["left"]));
    assert.deepEqual(list.slice(0, 3).map((c) => c.contactId), ["new2", "new1", "left"]);
    assert.equal(carried, 1);
    assert.deepEqual(new Set(list.slice(3).map((c) => c.contactId)), new Set(["old1", "old2", "old3"]));
    assert.equal(list.length, leads.length);
  });
  it("no carry list → same as before", () => {
    const { list, carried } = orderCandidates(leads, cut, new Set());
    assert.deepEqual(list.slice(0, 2).map((c) => c.contactId), ["new2", "new1"]);
    assert.equal(carried, 0);
  });
});
