import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canSwitch, switchRequest, type SwitchDeps } from "./switch-access";
import type { SwitchInput, AdSwitchInput } from "./fb-campaign-switch";

/* The switch request with Facebook faked: records what would be sent, and the owner's notes. */
function fake() {
  const sent: (SwitchInput | AdSwitchInput)[] = [];
  const notes: string[] = [];
  const svc = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { business_name: "Archery Brow Bar" } }) }) }) }) } as never;
  const deps: SwitchDeps = {
    campaign: async (_s, inp) => { sent.push(inp); return { ok: true, from: "ACTIVE", to: inp.to, now: inp.to, effective: inp.to, logId: 1 }; },
    ad: async (_s, inp) => { sent.push(inp); return { ok: true, from: "ACTIVE", to: inp.to, now: inp.to, effective: inp.to, logId: 2 }; },
    tellOwner: async (_s, m) => { notes.push(m); },
    name: async () => "Stephanie",
  };
  return { svc, deps, sent, notes };
}
const camp = { campaignId: "12345678", accountId: "99999", to: "PAUSED", client: "Archery Brow Bar" };
const ad = { kind: "ad", adId: "55555555", sheetRow: 7, to: "ACTIVE" };
const as = (role: string | null) => ({ userId: "u1", email: `${role ?? "none"}@studio.test`, role });

describe("switch access by role (#97)", () => {
  it("allowed: admin, coach (editor), media buyer", () => {
    for (const r of ["admin", "editor", "media_buyer"]) assert.equal(canSwitch(r), true, r);
  });
  it("refused: sales, closer, setter, va, no role, unknown, look-alikes", () => {
    for (const r of ["sales", "closer", "setter", "va", null, undefined, "", "Editor", "ADMIN", "media buyer", "coach"]) assert.equal(canSwitch(r), false, String(r));
  });

  for (const role of ["admin", "editor", "media_buyer"]) {
    it(`${role}: campaign and ad switch go through, with who + role recorded`, async () => {
      const f = fake();
      const a = await switchRequest(f.svc, as(role), camp, f.deps);
      const b = await switchRequest(f.svc, as(role), ad, f.deps);
      assert.equal(a.status, 200); assert.equal(b.status, 200);
      assert.equal(f.sent.length, 2);
      for (const s of f.sent) { assert.equal(s.who, `${role}@studio.test`); assert.equal(s.role, role); }
    });
  }

  for (const role of ["sales", "closer", "va", null]) {
    it(`${role ?? "no role"}: refused on the server, nothing sent to Facebook`, async () => {
      const f = fake();
      const a = await switchRequest(f.svc, as(role), camp, f.deps);
      const b = await switchRequest(f.svc, as(role), ad, f.deps);
      assert.equal(a.status, 403); assert.equal(b.status, 403);
      assert.equal(f.sent.length, 0);
      assert.equal(f.notes.length, 0);
    });
  }

  it("not signed in: 401, nothing sent", async () => {
    const f = fake();
    assert.equal((await switchRequest(f.svc, null, camp, f.deps)).status, 401);
    assert.equal(f.sent.length, 0);
  });

  it("owner gets a note when a coach or media buyer switches, not when an admin does", async () => {
    const f = fake();
    await switchRequest(f.svc, as("admin"), camp, f.deps);
    assert.equal(f.notes.length, 0);
    await switchRequest(f.svc, as("editor"), camp, f.deps);
    await switchRequest(f.svc, as("media_buyer"), ad, f.deps);
    assert.equal(f.notes.length, 2);
    assert.match(f.notes[0], /Stephanie \(coach\) turned OFF a campaign .* Archery Brow Bar/);
    assert.match(f.notes[1], /\(media buyer\) turned ON an ad/);
    assert.match(f.notes[1], /Archery Brow Bar/);
  });

  it("only on or off is allowed, even for an allowed role", async () => {
    const f = fake();
    const r = await switchRequest(f.svc, as("editor"), { ...camp, to: "DELETED" }, f.deps);
    assert.equal(r.status, 400);
    assert.equal(f.sent.length, 0);
  });
});
