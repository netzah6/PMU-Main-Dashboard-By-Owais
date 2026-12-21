/* Client login Off (owner via Max, 12/16/2026): the "Off" button keeps the
   bigger saved access, and the daily check finds a switched-off login that
   came back on (the 12/16 case).
   Pure functions only — nothing leaves this machine.
   Run: npx tsx --test src/lib/login-back-on.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keepSaved, type SavedLogin } from "@/lib/client-access";
import { isBackOn, switchedOff } from "@/lib/login-back-on";

const HIDDEN_SCOPES = ["events-management/tickets.write", "restaurants/menus.readonly", "meet.read", "meet.write"];
const login = (permissions: Record<string, boolean>, scopes: string[] = [], role = "user"): SavedLogin =>
  ({ id: "u1", name: "Client One", email: "client@example.com", role, permissions, scopes });

const FULL = login({ conversationsEnabled: true, contactsEnabled: true, appointmentsEnabled: true, dashboardStatsEnabled: true }, ["conversations.readonly", "contacts.write"], "admin");
const LEFTOVER = login({ dashboardStatsEnabled: true, phoneCallEnabled: true }, ["dashboard/stats.readonly", ...HIDDEN_SCOPES]);
const ALL_OFF = login({ phoneCallEnabled: true, attributionsReportingEnabled: true }, HIDDEN_SCOPES);

describe("keepSaved: the Off button never shrinks the saved access", () => {
  it("first Off: nothing saved before → saves what GHL shows now", () => {
    assert.equal(keepSaved(FULL, undefined), FULL);
  });
  it("12/16 case: only Dashboard came back → keeps the full saved access", () => {
    assert.equal(keepSaved(LEFTOVER, FULL), FULL);
  });
  it("already fully off → keeps the saved access", () => {
    assert.equal(keepSaved(ALL_OFF, FULL), FULL);
  });
  it("saved access was Admin, now User with a leftover → keeps Admin", () => {
    assert.equal(keepSaved(login({ conversationsEnabled: true, contactsEnabled: true, appointmentsEnabled: true, opportunitiesEnabled: true, dashboardStatsEnabled: true }), FULL), FULL);
  });
  it("the team gave her MORE than before (turned on by hand after paying) → saves the new, bigger set", () => {
    const bigger = login({ ...FULL.permissions, opportunitiesEnabled: true, marketingEnabled: true }, [...FULL.scopes, "opportunities.write"], "admin");
    assert.equal(keepSaved(bigger, FULL), bigger);
  });
});

describe("isBackOn: what counts as a switched-off login being on again", () => {
  it("one real switch on → back on", () => assert.equal(isBackOn(LEFTOVER), true));
  it("only old hidden switches and Events/Restaurants scopes → still off", () => assert.equal(isBackOn(ALL_OFF), false));
  it("Admin again with nothing ticked → back on", () => assert.equal(isBackOn({ role: "admin", permissions: {}, scopes: [] }), true));
});

describe("switchedOff: which clients the daily check reads", () => {
  const row = (loc: string, kind: string, status: string, at: string) =>
    ({ conversation_id: `access:${loc}:${kind}`, status, created_at: at, contact_name: `Studio ${loc}` });
  it("last task a finished Off → checked; later On, open Off, protected Demo → skipped", () => {
    const out = switchedOff([
      row("A", "off", "done", "2026-12-02T09:00:00Z"),
      row("B", "off", "done", "2026-12-01T09:00:00Z"), row("B", "on", "done", "2026-12-05T09:00:00Z"),
      row("C", "off", "queued_browser", "2026-12-16T09:00:00Z"),
      row("asaIf2fxizaCNJ71iywk", "off", "done", "2026-12-03T09:00:00Z"),
      row("D", "off", "needs_teammate", "2026-12-02T08:00:00Z"), row("D", "off", "done", "2026-12-02T09:00:00Z"),
      { conversation_id: "dana-check:login-read:1", status: "done", created_at: "2026-12-16T09:00:00Z", contact_name: "x" },
    ]);
    assert.deepEqual(out.map((c) => c.loc).sort(), ["A", "D"]);
    assert.equal(out.find((c) => c.loc === "A")?.business, "Studio A");
  });
});

describe("12/21/2026: GHL's new hidden online-store items", () => {
  const store = ["products/collection.write", "store.readonly", "store/funnel.write", "store/shipping.readonly", "store/shipping.write", "store/website.write"];
  it("a login with only the 6 store items (every switch off) is NOT back on", () => {
    assert.equal(isBackOn({ role: "user", permissions: {}, scopes: store }), false);
  });
  it("a real switch turned on still raises the box", () => {
    assert.equal(isBackOn({ role: "user", permissions: { dashboardStatsEnabled: true }, scopes: store }), true);
    assert.equal(isBackOn({ role: "user", permissions: {}, scopes: [...store, "contacts.write"] }), true);
    assert.equal(isBackOn({ role: "admin", permissions: {}, scopes: store }), true);
  });
  it("products other than collections still count", () => {
    assert.equal(isBackOn({ role: "user", permissions: {}, scopes: ["products.write"] }), true);
  });
});
