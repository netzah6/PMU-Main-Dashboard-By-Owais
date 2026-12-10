/* Card-on-file form → Square profile (owner, 12/08/2026).
   Run: npx tsx --test src/lib/card-form-square.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkCardFormClient, idempotencyKey, pickInput, slackText, type CardFormDeps } from "@/lib/card-form-square";
import type { SquareCard, SquareCustomer } from "@/lib/square";

const cust = (id: string, name: string, email: string | null, phone: string | null, company: string | null = null): SquareCustomer => ({ id, name, email, phone, company });
const card = (last4: string, m: number, y: number, enabled = true): SquareCard => ({ id: "c" + last4, brand: "VISA", last4, expMonth: m, expYear: y, cardholderName: null, enabled, cardType: null, fingerprint: null });

function world(customers: SquareCustomer[], cards: Record<string, SquareCard[]> = {}) {
  const created: Array<Record<string, unknown>> = [];
  const deps: CardFormDeps = {
    searchByEmail: async (e) => customers.filter((c) => (c.email ?? "").toLowerCase() === e),
    searchByPhone: async (p) => customers.filter((c) => (c.phone ?? "").replace(/\D/g, "").includes(p)),
    listAll: async () => ({ customers, truncated: false }),
    listCards: async (id) => cards[id] ?? [],
    create: async (a) => { created.push(a); return cust("NEW1", `${a.givenName ?? ""} ${a.familyName ?? ""}`.trim(), a.email ?? null, a.phone ?? null, a.company ?? null); },
    now: () => new Date("2026-12-08T12:00:00Z"),
  };
  return { deps, created };
}
const jane = { name: "Jane Doe", email: "Jane@Example.com ", phone: "(555) 010-1234", company: "Jane Brows" };

describe("card form → Square", () => {
  it("found by email, lists cards and marks expired ones", async () => {
    const w = world([cust("A", "Jane Doe", "jane@example.com", null)], { A: [card("1111", 5, 2027), card("2222", 11, 2026), card("3333", 12, 2026)] });
    const r = await checkCardFormClient(jane, w.deps);
    assert.equal(r.status, "found");
    assert.equal(r.profiles[0].matchedBy, "email");
    assert.equal(r.profiles[0].link, "https://app.squareup.com/dashboard/customers/directory/customer/A");
    assert.deepEqual(r.profiles[0].cards!.map((c) => c.expired), [false, true, false]); // 12/2026 still works in December
    assert.equal(w.created.length, 0);
    assert.match(slackText(jane, r), /FOUND Jane Doe by email[\s\S]*••2222 exp 11\/2026 \(EXPIRED\)/);
  });

  it("found by phone (last 10 digits) when the email is different", async () => {
    const w = world([cust("B", "J Doe", "other@example.com", "+15550101234")]);
    const r = await checkCardFormClient(jane, w.deps);
    assert.equal(r.status, "found");
    assert.equal(r.profiles[0].matchedBy, "phone");
    assert.equal(w.created.length, 0);
    assert.match(slackText(jane, r), /Cards: none on file/);
  });

  it("several profiles: lists them all (max 5) and creates nothing", async () => {
    const many = Array.from({ length: 7 }, (_, i) => cust("M" + i, "Jane " + i, i < 4 ? "jane@example.com" : null, i >= 3 ? "5550101234" : null));
    const w = world(many);
    const r = await checkCardFormClient(jane, w.deps);
    assert.equal(r.status, "several");
    assert.equal(r.profiles.length, 5);
    assert.equal(r.moreNotListed, 2);
    assert.equal(r.profiles.find((p) => p.id === "M3")!.matchedBy, "email+phone");
    assert.equal(w.created.length, 0);
  });

  it("name-only is NOT a match: says possible match, creates nothing", async () => {
    const w = world([cust("N", "jane DOE", "old@example.com", "5559998888")]);
    const r = await checkCardFormClient(jane, w.deps);
    assert.equal(r.status, "possible_name");
    assert.equal(r.created, false);
    assert.equal(w.created.length, 0);
    assert.match(slackText(jane, r), /possible match by name[\s\S]*customer\/N/);
  });

  it("business-name-only is also only a possible match", async () => {
    const w = world([cust("Z", "Someone Else", null, null, "JANE BROWS")]);
    const r = await checkCardFormClient(jane, w.deps);
    assert.equal(r.status, "possible_name");
    assert.equal(r.profiles[0].matchedBy, "business");
    assert.equal(w.created.length, 0);
  });

  it("none → creates ONE profile with a stable idempotency key", async () => {
    const w = world([cust("X", "Other Person", "x@example.com", "5550000000")]);
    const r = await checkCardFormClient(jane, w.deps);
    assert.equal(r.status, "new");
    assert.equal(r.created, true);
    assert.equal(w.created.length, 1);
    assert.deepEqual(
      { g: w.created[0].givenName, f: w.created[0].familyName, e: w.created[0].email, p: w.created[0].phone, c: w.created[0].company },
      { g: "Jane", f: "Doe", e: "jane@example.com", p: "+15550101234", c: "Jane Brows" },
    );
    assert.equal(w.created[0].idempotencyKey, idempotencyKey("JANE@example.com", "+1 555 010 1234"));
    assert.match(slackText(jane, r), /NEW profile created for Jane Doe/);
  });

  it("Square refuses the phone → profile made once without it", async () => {
    const w = world([]);
    const real = w.deps.create;
    w.deps.create = async (a) => { if (a.phone) throw new Error("Square refused to create the customer (400): Expected phone_number to be a valid phone number"); return real(a); };
    const r = await checkCardFormClient(jane, w.deps);
    assert.equal(r.status, "new");
    assert.equal(w.created.length, 1);
    assert.equal(w.created[0].phone, undefined);
    assert.match(slackText(jane, r), /did not accept her phone/);
  });

  it("dry run never creates", async () => {
    const w = world([]);
    const r = await checkCardFormClient(jane, w.deps, { dryRun: true });
    assert.equal(r.status, "dry_would_create");
    assert.equal(w.created.length, 0);
  });

  it("a failed search stops everything (no create after an error)", async () => {
    const w = world([]);
    w.deps.searchByEmail = async () => { throw new Error("Square 429"); };
    await assert.rejects(checkCardFormClient(jane, w.deps));
    assert.equal(w.created.length, 0);
  });

  it("name only (today's form): never creates; lists same-name profiles as possible", async () => {
    const none = world([]);
    const r0 = await checkCardFormClient({ name: "Jane Doe", email: "", phone: "123", company: "" }, none.deps);
    assert.equal(r0.status, "nothing_to_match");
    assert.equal(none.created.length, 0);
    const w = world([cust("N1", "Jane Doe", "a@example.com", null), cust("N2", "Jane Doe", "b@example.com", null)], { N2: [card("4242", 1, 2030)] });
    const r = await checkCardFormClient({ name: "Jane Doe", email: "", phone: "", company: "" }, w.deps);
    assert.equal(r.status, "possible_name");
    assert.equal(r.profiles.length, 2);
    assert.equal(w.created.length, 0);
    assert.match(slackText({ name: "Jane Doe", email: "", phone: "", company: "" }, r), /possible match by name[\s\S]*••4242/);
  });

  it("only name, email, phone, company are taken from the request", () => {
    const got = pickInput({ name: " A B ", email: "a@b.co", phone: "1", company: "C", card_number: "4111111111111111", cvv: "123", zip: "90210", expiry: "01/30" });
    assert.deepEqual(got, { name: "A B", email: "a@b.co", phone: "1", company: "C" });
  });

  const refused = () => { throw new Error('Square customer search 400: {"errors": [{"code": "INVALID_VALUE","detail": "The provided email address is invalid.","field":"email_address"}]}'); };
  const typo = { name: "Val Vidal", email: "val@gmail.clm", phone: "(484) 555-0199", company: "" };

  it("mistyped email that Square refuses → still found by phone", async () => {
    const w = world([cust("V", "Val Vidal", "val@gmail.com", "+14845550199")], { V: [card("4444", 5, 2027)] });
    w.deps.searchByEmail = async () => refused();
    const r = await checkCardFormClient(typo, w.deps);
    assert.equal(r.status, "found");
    assert.equal(r.profiles[0].matchedBy, "phone");
    assert.equal(w.created.length, 0);
    assert.match(slackText(typo, r), /FOUND Val Vidal by phone[\s\S]*email looks mistyped \(val@gmail\.clm\)/);
  });

  it("mistyped email and no match by phone or name → creates nothing", async () => {
    const w = world([]);
    w.deps.searchByEmail = async () => refused();
    const r = await checkCardFormClient(typo, w.deps);
    assert.equal(r.status, "nothing_to_match");
    assert.equal(w.created.length, 0);
    assert.match(slackText(typo, r), /No profile was created/);
  });

  it("any other failed email search still stops everything", async () => {
    const w = world([cust("V", "Val Vidal", null, "+14845550199")]);
    w.deps.searchByEmail = async () => { throw new Error("Square customer search 500: boom"); };
    await assert.rejects(() => checkCardFormClient(typo, w.deps), /500/);
    assert.equal(w.created.length, 0);
  });
});
