/* One payment = one send to the studio's GHL workflow = one Deposits line.
   Owner 12/08/2026 (Noelle Tessitore, Valeria Vidal brows & beauty studio):
   one $50 payment showed as three deposits. GHL was slow on 12/05, two
   sends passed our wait but had landed, each gave its claim back, and every
   echo of the payment (GHL workflow -> Make -> /api/webhooks) was sent
   again. These tests replay that evening and the no-id case.
   The database is an in-memory fake and GHL a stubbed fetch — nothing
   leaves this machine. Run: npx tsx --test src/lib/payment-router-repeat.test.ts */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { routeIncomingPayment, paymentWindowKey, isRealPaymentId, REPEAT_WINDOW_MS } from "@/lib/payment-router";
import { depositDateIso } from "@/lib/ppa-client-drill";

type Row = Record<string, unknown>;
const HOOK = "https://services.leadconnectorhq.com/hooks/LOC1/webhook-trigger/abc-123";

function fakeDb() {
  const tables: Record<string, Row[]> = {
    onebox_clients: [{
      slug: "valeria-vidal", client_name: "Valeria Vidal brows & beauty studio", location_id: "LOC1", status: "live",
      config: { fanbasisProductId: "LrXKv" }, extras: { fanbasisHookUrl: HOOK },
    }],
    payment_router_claims: [],
  };
  const from = (name: string) => {
    const t = (tables[name] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "update" | "delete" = "select";
    let patch: Row = {};
    const rows = () => t.filter((r) => filters.every((f) => f(r)));
    const api: Record<string, unknown> = {
      select: () => api,
      filter: (k: string, _o: string, v: unknown) => {
        if (k === "config->>fanbasisProductId") filters.push((r) => (r.config as Row).fanbasisProductId === v);
        return api;
      },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return api; },
      lt: (k: string, v: string) => { filters.push((r) => String(r[k]) < v); return api; },
      update: (p: Row) => { op = "update"; patch = p; return api; },
      delete: () => { op = "delete"; return api; },
      insert: (r: Row) => {
        if (name === "payment_router_claims" && t.some((x) => x.external_id === r.external_id)) {
          return Promise.resolve({ data: null, error: { code: "23505", message: "duplicate key" } });
        }
        t.push({ routed_at: new Date().toISOString(), ...r });
        return Promise.resolve({ data: null, error: null });
      },
      upsert: (r: Row) => {
        const hit = t.find((x) => x.external_id === r.external_id);
        if (hit) Object.assign(hit, r); else t.push({ ...r });
        return Promise.resolve({ data: null, error: null });
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        let data: unknown = null;
        if (op === "update") { const hit = rows(); for (const r of hit) Object.assign(r, patch); data = hit; }
        else if (op === "delete") { const del = rows(); tables[name] = t.filter((r) => !del.includes(r)); }
        else data = rows();
        return Promise.resolve({ data, error: null }).then(res, rej);
      },
    };
    return api;
  };
  const db = { from } as unknown as NonNullable<Parameters<typeof routeIncomingPayment>[1]>["db"];
  return { db, tables };
}

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/* GHL stand-in: counts the sends; each answer in turn is "ok", "refuse"
   (GHL said no) or "silent" (no answer in time — the 12/05 case). */
function stubGhl(answers: Array<"ok" | "refuse" | "silent">) {
  const sends: unknown[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sends.push(JSON.parse(String(init?.body ?? "{}")));
    const a = answers[Math.min(sends.length - 1, answers.length - 1)];
    if (a === "silent") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return new Response(a === "ok" ? "{}" : "nope", { status: a === "ok" ? 200 : 422 });
  }) as typeof fetch;
  return sends;
}

// The signal Make sends for every payment…
const signal = { route_only: "1", payment_id: "ORD-EB11-59QS-DYQQ", email: "noelle@example.com", name: "Noelle T", fanbasis_product: "LrXKv", fanbasis_total_price: "50" };
// …and the echo that comes back after the studio's GHL workflow ran.
const echo = { "Full Name": "Noelle T", Email: "noelle@example.com", Amount: "$50", "Product ID": "LrXKv", "Business Name": "Valeria Vidal brows & beauty studio" };

describe("one payment is sent to the studio once", () => {
  it("12/05 replay: GHL silent on the first send -> the echoes are NOT sent again", async () => {
    const { db } = fakeDb();
    const sends = stubGhl(["silent", "ok", "ok"]);
    const first = await routeIncomingPayment(signal, { externalId: signal.payment_id, db });
    assert.equal(first.outcome, "unconfirmed");
    // three echoes came back that evening, all with the same order id
    for (let i = 0; i < 3; i++) {
      const r = await routeIncomingPayment(echo, { externalId: signal.payment_id, db });
      assert.equal(r.outcome, "skipped");
    }
    assert.equal(sends.length, 1, "one send, so one workflow run and one sheet line");
  });

  it("a normal payment: sent once, the same order id again is skipped", async () => {
    const { db } = fakeDb();
    const sends = stubGhl(["ok"]);
    assert.equal((await routeIncomingPayment(signal, { externalId: signal.payment_id, db })).outcome, "sent");
    assert.equal((await routeIncomingPayment(signal, { externalId: signal.payment_id, db })).outcome, "skipped");
    assert.equal(sends.length, 1);
  });

  it("GHL refuses the send -> nothing ran, so the next delivery may try again", async () => {
    const { db, tables } = fakeDb();
    const sends = stubGhl(["refuse", "ok"]);
    assert.equal((await routeIncomingPayment(signal, { externalId: signal.payment_id, db })).outcome, "error");
    assert.equal(tables.payment_router_claims.length, 0, "claim given back");
    assert.equal((await routeIncomingPayment(signal, { externalId: signal.payment_id, db })).outcome, "sent");
    assert.equal(sends.length, 2);
  });

  it("no payment id: same email + product + amount within minutes is sent once", async () => {
    const { db } = fakeDb();
    const sends = stubGhl(["ok"]);
    const noId = { email: "Noelle@Example.com ", name: "Noelle T", fanbasis_product: "LrXKv", fanbasis_total_price: "50" };
    assert.equal((await routeIncomingPayment(noId, { db })).outcome, "sent");
    assert.equal((await routeIncomingPayment({ ...noId, email: "noelle@example.com", fanbasis_total_price: "$50.00" }, { db })).outcome, "skipped");
    assert.equal(sends.length, 1);
  });

  it("an echo that carries only our own content hash is not sent after the real payment", async () => {
    const { db } = fakeDb();
    const sends = stubGhl(["ok"]);
    assert.equal((await routeIncomingPayment(signal, { externalId: signal.payment_id, db })).outcome, "sent");
    const r = await routeIncomingPayment(echo, { externalId: "derived:deposits|noellet|noelleexamplecom||valeria|05122026|50", db });
    assert.equal(r.outcome, "skipped");
    assert.equal(sends.length, 1);
  });

  it("two REAL payment ids are two payments: both are sent", async () => {
    const { db } = fakeDb();
    const sends = stubGhl(["ok"]);
    assert.equal((await routeIncomingPayment(signal, { externalId: "ORD-AAAA", db })).outcome, "sent");
    assert.equal((await routeIncomingPayment(signal, { externalId: "ORD-BBBB", db })).outcome, "sent");
    assert.equal(sends.length, 2);
  });

  it("no id, but the last one was long ago (she pays again next month): sent", async () => {
    const { db, tables } = fakeDb();
    const sends = stubGhl(["ok"]);
    const noId = { email: "noelle@example.com", name: "Noelle T", fanbasis_product: "LrXKv", fanbasis_total_price: "50" };
    assert.equal((await routeIncomingPayment(noId, { db })).outcome, "sent");
    const hold = tables.payment_router_claims.find((r) => r.external_id === paymentWindowKey({ email: noId.email, fanbasis_product: "LrXKv", fanbasis_total_price: "50" }));
    assert.ok(hold, "hold row exists");
    hold!.routed_at = new Date(Date.now() - REPEAT_WINDOW_MS - 60_000).toISOString();
    assert.equal((await routeIncomingPayment(noId, { db })).outcome, "sent");
    assert.equal(sends.length, 2);
  });

  it("knows a real payment id from our own content hash", () => {
    assert.equal(isRealPaymentId("ORD-EB11-59QS-DYQQ"), true);
    assert.equal(isRealPaymentId("derived:deposits|x"), false);
    assert.equal(isRealPaymentId(""), false);
    assert.equal(isRealPaymentId(undefined), false);
  });
});

describe("deposit date on the billing screen", () => {
  it("reads the sheet's day/month/year text the right way round", () => {
    const iso = depositDateIso("05/12/2026");
    assert.equal(iso, "2026-12-05T12:00:00");
    assert.equal(new Date(iso!).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), "Dec 5, 2026");
    assert.equal(depositDateIso("5/1/2026"), "2026-01-05T12:00:00");
  });
  it("leaves other shapes alone", () => {
    assert.equal(depositDateIso("2026-12-05T23:02:14Z"), "2026-12-05T23:02:14Z");
    assert.equal(depositDateIso(""), null);
    assert.equal(depositDateIso(null), null);
    assert.equal(depositDateIso("31/31/2026"), "31/31/2026");
  });
});
