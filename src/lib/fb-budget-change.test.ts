import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { changeBudget, type BudgetSettings } from "./fb-budget-change";
import { budgetRuleError, isBudgetPerson, isExcluded } from "./budget-rules";
import type { Fetcher } from "./fb-campaign-switch";

const ON: BudgetSettings = { on: true, maxDaily: 100, stepPct: 30 };

function fakeSvc(o: { client?: string; acctName?: string; known?: boolean; recent?: boolean; logFails?: boolean } = {}) {
  const log: Record<string, unknown>[] = [];
  const statusUpdates: Record<string, unknown>[] = [];
  const chain = (table: string) => {
    const self: Record<string, unknown> = new Proxy({}, {
      get(_t, k: string) {
        if (k === "maybeSingle") return async () => ({
          data: table === "performance_overview" ? { business_name: o.client ?? "Test Studio", ad_account_name: o.client ?? "Test Studio", acct_key: (o.client ?? "Test Studio").toLowerCase() }
            : table === "meta_ad_accounts" ? { name: o.acctName ?? o.client ?? "Test Studio" } : null, error: null });
        if (k === "then") {
          const rows = table === "meta_ad_status" ? (o.known === false ? [] : [{ campaign_name: "Brows FU" }]) : o.recent ? [{ id: 9 }] : [];
          return (res: (v: unknown) => void) => res({ data: rows, error: null });
        }
        if (k === "insert") return (row: Record<string, unknown>) => {
          if (!o.logFails) log.push({ ...row, id: log.length + 1 });
          return { select: () => ({ single: async () => (o.logFails ? { data: null, error: { message: "x" } } : { data: { id: log.length }, error: null }) }) };
        };
        if (k === "update") return (patch: Record<string, unknown>) => ({ eq: async () => { if (table === "meta_ad_status") statusUpdates.push(patch); else Object.assign(log[log.length - 1], patch); return { error: null }; } });
        return () => self;
      },
    });
    return self;
  };
  return { svc: { from: chain } as never, log, statusUpdates };
}

function fakeFb(o: { daily?: number | null; lifetime?: number; acct?: string; postError?: { code: number; message: string }; ignorePost?: boolean } = {}) {
  let daily = o.daily === undefined ? 4000 : o.daily;
  const calls: { method: string; url: string; body?: string }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ method: init?.method ?? "GET", url, body: init?.body?.toString() });
    if (init?.method === "POST") {
      if (o.postError) return { ok: false, status: 400, json: async () => ({ error: o.postError }) };
      if (!o.ignorePost) daily = Number(init.body!.get("daily_budget"));
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    return { ok: true, status: 200, json: async () => ({ id: "123456", account_id: o.acct ?? "999888", name: "Brows FU", ...(daily != null ? { daily_budget: String(daily) } : {}), ...(o.lifetime ? { lifetime_budget: String(o.lifetime) } : {}) }) };
  };
  return { fetcher, calls };
}

const inp = { campaignId: "123456", accountId: "999888", sheetRow: 5, newDaily: 48, confirm: "48", shownDaily: 40, who: "coach@x", role: "editor" };
const posts = (fb: ReturnType<typeof fakeFb>) => fb.calls.filter((c) => c.method === "POST");

describe("budget rules", () => {
  it("allows up to ±30% and up to $100/day", () => {
    assert.equal(budgetRuleError(40, 52, ON), null);
    assert.equal(budgetRuleError(40, 28, ON), null);
    assert.match(budgetRuleError(40, 53, ON)!, /30%/);
    assert.match(budgetRuleError(40, 27, ON)!, /30%/);
    assert.match(budgetRuleError(90, 110, ON)!, /top limit/);
    assert.equal(budgetRuleError(100, 100, ON), "That is the budget it has now.");
  });
  it("lowering a campaign already above the top limit is allowed", () => {
    assert.equal(budgetRuleError(150, 120, ON), null);
    assert.match(budgetRuleError(150, 160, ON)!, /top limit/);
  });
  it("refuses fractions of a cent and nonsense", () => {
    assert.match(budgetRuleError(40, 45.555, ON)!, /cents/);
    assert.ok(budgetRuleError(40, NaN, ON));
    assert.ok(budgetRuleError(40, 0, ON));
  });
  it("only the named people may change budgets", () => {
    for (const e of ["nicolas@pmu-bookings.com", "Stephanie@pmu-bookings.com", "viridiana@pmu-bookings.com", "maritesmedequiso8@gmail.com"]) assert.equal(isBudgetPerson(e), true, e);
    assert.equal(isBudgetPerson("anquillanomarie08@gmail.com"), false, "old email no longer allowed");
    for (const e of ["aiagent@pmu-bookings.com", "nicolad@pmu-bookings.com", "", null]) assert.equal(isBudgetPerson(e), false, String(e));
  });
  it("protected and 'not connected by choice' studios are excluded", () => {
    for (const n of ["Nu U Beauty Studio", "Framed Brow Studio", "faces by design"]) assert.equal(isExcluded(n), true, n);
    // owner 12/22/2026: Alluring + Yeni get the budget button like every studio
    for (const n of ["Alluring PMU & Aesthetics.", "Permanent Make Up By Yeni"]) assert.equal(isExcluded(n), false, n);
    assert.equal(isExcluded("Test Studio"), false);
  });
});

describe("change one campaign's daily budget", () => {
  it("is OFF until switched on: nothing is sent", async () => {
    const { svc } = fakeSvc(); const fb = fakeFb();
    const r = await changeBudget(svc, inp, { settings: { ...ON, on: false }, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0);
  });

  it("changes $40 → $48: sends ONLY daily_budget in cents, reads back, logs who/old/new", async () => {
    const { svc, log, statusUpdates } = fakeSvc(); const fb = fakeFb();
    const r = await changeBudget(svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, true);
    assert.equal(posts(fb).length, 1);
    const body = new URLSearchParams(posts(fb)[0].body);
    assert.deepEqual([...body.keys()].sort(), ["access_token", "daily_budget"]);
    assert.equal(body.get("daily_budget"), "4800");
    assert.equal(fb.calls.at(-1)!.method, "GET");
    assert.equal(log[0].kind, "budget"); assert.equal(log[0].who, "coach@x"); assert.equal(log[0].who_role, "editor");
    assert.equal(log[0].from_status, "$40.00"); assert.equal(log[0].to_status, "$48.00");
    assert.equal(log[0].result, "done"); assert.equal(log[0].read_back, "$48.00");
    assert.deepEqual(statusUpdates, [{ campaign_daily_budget: 48 }]);
  });

  it("refuses when the two typed amounts differ", async () => {
    const { svc } = fakeSvc(); const fb = fakeFb();
    const r = await changeBudget(svc, { ...inp, confirm: "84" }, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0);
  });

  it("refuses more than 30% or above $100, judged on Facebook's real amount", async () => {
    const { svc, log } = fakeSvc(); const fb = fakeFb({ daily: 9000 });
    const r = await changeBudget(svc, { ...inp, newDaily: 110, confirm: "110", shownDaily: 90 }, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(posts(fb).length, 0); assert.equal(log.length, 0);
  });

  it("refuses when Facebook's amount is not what the screen showed", async () => {
    const { svc } = fakeSvc(); const fb = fakeFb({ daily: 3500 });
    const r = await changeBudget(svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.match((r as { error: string }).error, /\$35\.00/); assert.equal(posts(fb).length, 0);
  });

  it("refuses a second change within the hour", async () => {
    const { svc } = fakeSvc({ recent: true }); const fb = fakeFb();
    const r = await changeBudget(svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0);
  });

  it("budget on ad sets or lifetime budget: show-only, nothing sent", async () => {
    for (const fbo of [{ daily: null }, { daily: null, lifetime: 50000 }]) {
      const { svc } = fakeSvc(); const fb = fakeFb(fbo);
      const r = await changeBudget(svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
      assert.equal(r.ok, false); assert.equal(posts(fb).length, 0);
    }
  });

  it("not-connected-by-choice studios: nothing sent", async () => {
    const { svc } = fakeSvc({ client: "Framed Brow Studio" }); const fb = fakeFb();
    const r = await changeBudget(svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0);
  });

  it("refuses another client's ad account and campaigns our nightly read doesn't know", async () => {
    let s = fakeSvc({ acctName: "Other Studio" }); let fb = fakeFb();
    assert.equal((await changeBudget(s.svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher })).ok, false); assert.equal(fb.calls.length, 0);
    s = fakeSvc({ known: false }); fb = fakeFb();
    assert.equal((await changeBudget(s.svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher })).ok, false); assert.equal(fb.calls.length, 0);
    s = fakeSvc(); fb = fakeFb({ acct: "111222" });
    assert.equal((await changeBudget(s.svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher })).ok, false); assert.equal(posts(fb).length, 0);
  });

  it("no log = no change", async () => {
    const { svc } = fakeSvc({ logFails: true }); const fb = fakeFb();
    const r = await changeBudget(svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(posts(fb).length, 0);
  });

  it("Facebook refuses or ignores the change: logged, error shown", async () => {
    let s = fakeSvc(); let fb = fakeFb({ postError: { code: 200, message: "no" } });
    let r = await changeBudget(s.svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(s.log[0].result, "refused"); assert.equal(s.log[0].read_back, "$40.00");
    s = fakeSvc(); fb = fakeFb({ ignorePost: true });
    r = await changeBudget(s.svc, inp, { settings: ON, token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(s.log[0].result, "not_applied");
  });
});
