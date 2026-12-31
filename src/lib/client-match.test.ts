/* Run: npx tsx --test src/lib/client-match.test.ts */
import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { clientRowOf, matchContacts, summarize, AI_LABEL, planGuard } from "./client-match";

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

describe("weekly guard plan", () => {
  const live = clientRowOf(1, { "Business Name": "Live Studio", col_1: "Live", Phone: "(848) 200-9716", "Owner Full Name": "Ana Lopez" });
  const former = clientRowOf(2, { "Business Name": "Old Studio", col_1: "Offboarded", Email: "old@x.com", "Owner Full Name": "Bea Kim" });
  const plan = planGuard([
    { id: "A", name: "Ana Lopez", phone: "8482009716", email: "", tags: ["noshow demo ai", "ppa ai on", "noshow outreach start"] },
    { id: "B", name: "Bea Kim", phone: "", email: "old@x.com", tags: ["ppa ai on", "client match"] },
    { id: "C", name: "Bea  Kim", phone: "5550100", email: "", tags: [] },
    { id: "D", name: "Bea Kim Test", phone: "", email: "", tags: [] },
    { id: "E", name: "Someone", phone: "", email: "", tags: ["noshow disc ai"] },
  ], [live, former]);
  it("labels proven matches that miss the label", () => assert.deepEqual(plan.addLabel.map((x) => x.contactId), ["A"]));
  it("takes AI labels off a current client, ppa ai on too; keeps the outreach marker as list only", () => {
    assert.deepEqual(plan.remove, [{ contactId: "A", name: "Ana Lopez", business: "Live Studio", status: "Live", labels: ["noshow demo ai", "ppa ai on"] }]);
    assert.deepEqual(plan.listOnly.map((x) => x.contactId), ["A"]);
  });
  it("leaves ppa ai on for a former client and lists it", () => {
    assert.ok(!plan.remove.some((x) => x.contactId === "B"));
    assert.deepEqual(plan.keptFormerOffer.map((x) => x.contactId), ["B"]);
  });
  it("name-only match is listed, never labelled; test names skipped; non-clients untouched", () => {
    assert.deepEqual(plan.nameOnly.map((x) => x.contactId), ["C"]);
    assert.ok(!plan.addLabel.some((x) => ["C", "D", "E"].includes(x.contactId)));
    assert.deepEqual(plan.currentIds, ["A"]);
  });
});

test("label box: none when the check fixed everything; opens on a failed fix or missed-call texts", async () => {
  const { guardBoxLines } = await import("./client-match");
  assert.equal(guardBoxLines([], []), null);
  const f = guardBoxLines(["Ana Lopez: 422"], []);
  assert.match(f!.title, /1 client contact\(s\) still have/);
  assert.match(f!.detail, /Could NOT take the label off: Ana Lopez/);
  const l = guardBoxLines([], [{ contactId: "B", name: "Bea", business: "S", status: "Live", labels: ["noshow outreach start"] }]);
  assert.match(l!.title, /missed-call texts/);
});
