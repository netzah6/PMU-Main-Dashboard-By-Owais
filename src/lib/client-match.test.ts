/* Run: npx tsx --test src/lib/client-match.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clientRowOf, matchContacts, summarize, AI_LABEL } from "./client-match";

describe("client guard (report only)", () => {
  const live = clientRowOf(689, { "Business Name": "Studio A", col_1: "Live", "Contact ID": "C1", Phone: "(848) 200-9716", Email: "Owner@StudioA.com" });
  const former = clientRowOf(493, { "Business Name": "Studio B", col_1: "Offboarded", Phone: "(469) 623-2123 calls + (972) 730-3628" });
  it("reads every phone in a phone column and lower-case emails", () => {
    assert.deepEqual(former.phones, ["4696232123", "9727303628"]);
    assert.deepEqual(live.emails, ["owner@studioa.com"]);
  });
  it("matches by contact id, phone or email — never by name", () => {
    const m = matchContacts([
      { id: "C1", name: "Owner", phone: "", email: "", tags: ["closed"] },
      { id: "X2", name: "Second contact", phone: "8482009716", email: "", tags: ["noshow demo ai", "demo no show"] },
      { id: "X3", name: "Old", phone: "9727303628", email: "", tags: ["ai off"] },
      { id: "X4", name: "Owner", phone: "1112223333", email: "other@x.com", tags: ["survey ai"] },
    ], [live, former]);
    assert.deepEqual(m.map((x) => [x.contactId, x.by.join("+")]), [["C1", "contact id"], ["X2", "phone"], ["X3", "phone"]]);
    const r = summarize(m, 4, 2, Date.parse("2026-12-17T21:00:00Z"));
    assert.equal(r.matched, 3); assert.equal(r.current, 2); assert.equal(r.former, 1);
    assert.equal(r.withoutClientLabel, 2); assert.equal(r.withAiLabel, 1);
    assert.deepEqual(r.withAiLabelList[0].labels, ["noshow demo ai"]);
  });
  it("AI label pattern", () => {
    for (const t of ["noshow demo ai", "survey ai", "ppa ai on", "noshow outreach start", "ai test only"]) assert.ok(AI_LABEL.test(t), t);
    for (const t of ["demo no show", "closed", "paid", "rain", "email"]) assert.ok(!AI_LABEL.test(t), t);
  });
});
