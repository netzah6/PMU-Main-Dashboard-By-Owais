/* Returning client on a NEW sub-account (owner 12/04/2026, Serafina Ink
   Studio): Add-client moves her old, not-live funnel to the new account
   instead of refusing, keeps its history and pictures, and drops the OLD
   account's payment link so deposits follow the new account.
   The database is an in-memory fake and GHL a stubbed fetch — nothing leaves
   this machine. Run: npx tsx --test src/lib/onebox-add-returning.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { addOneboxFunnel } from "@/lib/onebox-add";
import { clientHookUrl, isDashboardRouted } from "@/lib/payment-router";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const q = (name: string) => {
    const t = (tables[name] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "update" | "delete" = "select";
    let patch: Row = {};
    const rows = () => t.filter((r) => filters.every((f) => f(r)));
    const api: Record<string, unknown> = {
      select: () => api,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return api; },
      neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return api; },
      in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return api; },
      order: () => api, limit: () => api,
      update: (p: Row) => { op = "update"; patch = p; return api; },
      delete: () => { op = "delete"; return api; },
      insert: (r: Row) => { t.push({ ...r }); return Promise.resolve({ data: null, error: null }); },
      upsert: () => Promise.resolve({ data: null, error: null }),
      maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        let data: unknown = null;
        if (op === "update") for (const r of rows()) Object.assign(r, patch);
        else if (op === "delete") { const del = rows(); tables[name] = t.filter((r) => !del.includes(r)); }
        else data = rows();
        return Promise.resolve({ data, error: null }).then(res, rej);
      },
    };
    return api;
  };
  return { from: q, tables } as unknown as Parameters<typeof addOneboxFunnel>[0] & { tables: Record<string, Row[]> };
}

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const stubGhl = () => { globalThis.fetch = (async () => new Response("{}", { status: 404 })) as typeof fetch; };

describe("returning client on a new sub-account", () => {
  it("moves her old funnel to the new account, keeps history, drops the old payment link", async () => {
    stubGhl();
    const db = fakeDb({
      onebox_clients: [
        { slug: "serafina-ink-studio", client_name: "Serafina Ink Studio", location_id: "OLDLOC", status: "offboarded",
          extras: { metaPixelId: "1658312988811629", igFeed: "keep", paymentRouter: "yes",
            fanbasisHookUrl: "https://services.leadconnectorhq.com/hooks/OLDLOC/webhook-trigger/abc" } },
        { slug: "my-browstiful", client_name: "My Browstiful", location_id: "NEWLOC", status: "offboarded", extras: {} },
      ],
    });
    const r = await addOneboxFunnel(db, { slug: "serafina-ink-studio", locationId: "NEWLOC", clientName: "Serafina Ink Studio" });
    assert.ok(!("error" in r), JSON.stringify(r));
    const rows = db.tables.onebox_clients;
    assert.equal(rows.length, 1, "the recycled account's old funnel is retired, hers is moved (not duplicated)");
    const row = rows[0];
    assert.equal(row.slug, "serafina-ink-studio");
    assert.equal(row.location_id, "NEWLOC");
    assert.equal(row.status, "paused");
    const ex = row.extras as Record<string, unknown>;
    assert.equal(ex.metaPixelId, "1658312988811629");
    assert.equal(ex.igFeed, "keep");
    assert.equal(ex.fanbasisHookUrl, undefined, "old account's payment link removed");
    assert.equal(ex.paymentRouter, undefined);
    // Deposits: the new account's own webhook (custom value, filled by Start Setup) is the one used.
    const newHook = "https://services.leadconnectorhq.com/hooks/NEWLOC/webhook-trigger/xyz";
    assert.equal(clientHookUrl({ fanbasisHookUrl: newHook }, ex), newHook);
    assert.equal(isDashboardRouted({ fanbasisHookUrl: newHook }, ex, "NEWLOC"), true);
  });

  it("still refuses when the slug belongs to a LIVE funnel", async () => {
    stubGhl();
    const db = fakeDb({ onebox_clients: [{ slug: "serafina-ink-studio", client_name: "Serafina Ink Studio", location_id: "OLDLOC", status: "live", extras: {} }] });
    const r = await addOneboxFunnel(db, { slug: "serafina-ink-studio", locationId: "NEWLOC", clientName: "Serafina Ink Studio" });
    assert.ok("error" in r);
    assert.equal(db.tables.onebox_clients[0].location_id, "OLDLOC");
  });

  it("still refuses when the old funnel is a different business", async () => {
    stubGhl();
    const db = fakeDb({ onebox_clients: [{ slug: "glow", client_name: "Glow Studio Miami", location_id: "OLDLOC", status: "offboarded", extras: {} }] });
    const r = await addOneboxFunnel(db, { slug: "glow", locationId: "NEWLOC", clientName: "Glow Brows" });
    assert.ok("error" in r);
    assert.equal(db.tables.onebox_clients[0].location_id, "OLDLOC");
  });
});
