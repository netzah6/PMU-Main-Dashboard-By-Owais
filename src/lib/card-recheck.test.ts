import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { recheckCardProblems } from "./card-recheck";

function fakeDb(accounts: { account_id: string; name: string; account_status: number; checked_at: string }[]) {
  const settings = new Map<string, unknown>();
  const updates: { id: string; v: Record<string, unknown> }[] = [];
  return {
    settings, updates, accounts,
    from(table: string) {
      if (table === "meta_ad_accounts") {
        return {
          select: () => ({ in: async (_c: string, codes: number[]) => ({ data: accounts.filter((a) => codes.includes(a.account_status)), error: null }) }),
          update: (v: Record<string, unknown>) => ({ eq: async (_c: string, id: string) => { updates.push({ id, v }); return { error: null }; } }),
        };
      }
      if (table === "app_settings") {
        let key = "";
        const q: Record<string, unknown> = {
          select: () => q, eq: (_c: string, v: string) => { key = v; return q; },
          maybeSingle: async () => ({ data: settings.has(key) ? { value: settings.get(key) } : null }),
          upsert: async (row: { key: string; value: unknown }) => { settings.set(row.key, row.value); return { error: null }; },
        };
        return q;
      }
      throw new Error(table);
    },
  };
}
const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response;
const pause = async () => {};
const now = new Date().toISOString();

describe("recheckCardProblems", () => {
  it("a client who paid turns Active; one who didn't stays; old readings are skipped", async () => {
    const db = fakeDb([
      { account_id: "111", name: "Paid Studio", account_status: 3, checked_at: now },
      { account_id: "222", name: "Still Owes", account_status: 3, checked_at: now },
      { account_id: "333", name: "Old Reading", account_status: 3, checked_at: "2026-11-01T00:00:00Z" },
      { account_id: "444", name: "Fine", account_status: 1, checked_at: now },
    ]);
    const urls: string[] = [];
    const fetcher = (async (u: string) => { urls.push(u); return json({ account_status: u.includes("act_111") ? 1 : 3, disable_reason: 0 }); }) as unknown as typeof fetch;
    const r = await recheckCardProblems(db as never, { tokens: ["t"], fetcher, pause });
    assert.deepEqual(r.results.map((x) => [x.accountId, x.before, x.after]), [["111", "UNSETTLED", "ACTIVE"], ["222", "UNSETTLED", "UNSETTLED"]]);
    assert.deepEqual(db.updates, [{ id: "111", v: { account_status: 1, disable_reason: 0 } }]);
    assert.equal(urls.length, 2);
    assert.ok(urls.every((u) => u.includes("fields=account_status,disable_reason")));
    const stamp = db.settings.get("card_recheck") as { byAccount: Record<string, { status: string }> };
    assert.equal(stamp.byAccount["111"].status, "ACTIVE");
  });
  it("stops at once when Facebook says slow down, changes nothing", async () => {
    const db = fakeDb([{ account_id: "111", name: "A", account_status: 3, checked_at: now }, { account_id: "222", name: "B", account_status: 9, checked_at: now }]);
    let calls = 0;
    const fetcher = (async () => { calls++; return json({ error: { code: 17 } }, false); }) as unknown as typeof fetch;
    const r = await recheckCardProblems(db as never, { tokens: ["t"], fetcher, pause });
    assert.match(String(r.stopped), /code 17/);
    assert.equal(calls, 1);
    assert.equal(db.updates.length, 0);
  });
});
