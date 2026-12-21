import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { stepToward, type BudgetSettings } from "./fb-budget-change";
import { budgetRuleError, budgetTargetError } from "./budget-rules";
import { nextStepAt, runTargets, saveTarget, stepTarget, cancelTarget, TARGET_PREFIX, type BudgetTarget } from "./budget-target";
import type { Fetcher } from "./fb-campaign-switch";

const ON: BudgetSettings = { on: true, maxDaily: 100, stepPct: 30 };
const HOUR = 3_600_000;

/* In-memory stand-in for the few tables used. */
function fakeDb(o: { recentAt?: string } = {}) {
  const settings = new Map<string, unknown>();
  const log: Record<string, unknown>[] = [];
  if (o.recentAt) log.push({ id: 1, kind: "budget", campaign_id: "123456", result: "done", created_at: o.recentAt });
  const from = (table: string) => {
    const st: { op: string; row?: Record<string, unknown>; patch?: Record<string, unknown>; eq: Record<string, unknown>; inKey?: string[]; like?: string; single?: boolean } = { op: "select", eq: {} };
    const result = () => {
      if (table === "app_settings") {
        if (st.op === "upsert") { settings.set(String(st.row!.key), st.row!.value); return { data: null, error: null }; }
        if (st.op === "delete") { settings.delete(String(st.eq.key)); return { data: null, error: null }; }
        const rows = [...settings].filter(([k]) => (st.inKey ? st.inKey.includes(k) : st.like ? k.startsWith(st.like.replace("%", "")) : true)).map(([key, value]) => ({ key, value }));
        return { data: rows, error: null };
      }
      if (table === "performance_overview") return { data: { business_name: "Test Studio", ad_account_name: "Test Studio", acct_key: "test studio" }, error: null };
      if (table === "meta_ad_accounts") return { data: { name: "Test Studio" }, error: null };
      if (table === "meta_ad_status") return { data: st.op === "select" ? [{ campaign_name: "Brows FU", campaign_id: "123456", campaign_daily_budget: 20 }] : null, error: null };
      if (table === "fb_campaign_switch_log") {
        if (st.op === "insert") { const r = { ...st.row!, id: log.length + 1, created_at: new Date().toISOString() }; log.push(r); return { data: { id: r.id }, error: null }; }
        if (st.op === "update") { Object.assign(log.find((r) => r.id === st.eq.id)!, st.patch); return { data: null, error: null }; }
        return { data: log.filter((r) => r.kind === "budget" && ["sending", "done", "unconfirmed"].includes(String(r.result)) && Date.parse(String(r.created_at)) > Date.now() - HOUR), error: null };
      }
      return { data: [], error: null };
    };
    const self: Record<string, unknown> = {
      select: () => self, limit: () => self, order: () => self, gte: () => self,
      eq: (k: string, v: unknown) => { st.eq[k] = v; return self; },
      in: (k: string, v: string[]) => { if (k === "key") st.inKey = v; return self; },
      like: (_k: string, v: string) => { st.like = v; return self; },
      upsert: (row: Record<string, unknown>) => { st.op = "upsert"; st.row = row; return self; },
      insert: (row: Record<string, unknown>) => { st.op = "insert"; st.row = row; return self; },
      update: (patch: Record<string, unknown>) => { st.op = "update"; st.patch = patch; return self; },
      delete: () => { st.op = "delete"; return self; },
      single: async () => result(), maybeSingle: async () => result(),
      then: (res: (v: unknown) => void) => res(result()),
    };
    return self;
  };
  return { svc: { from } as never, settings, log };
}

function fakeFb(startCents = 2000, o: { refuse?: boolean } = {}) {
  let daily = startCents;
  const posts: number[] = [];
  const fetcher: Fetcher = async (_url, init) => {
    if (init?.method === "POST") {
      if (o.refuse) return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: "Nope" } }) };
      daily = Number(init.body!.get("daily_budget")); posts.push(daily);
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    return { ok: true, status: 200, json: async () => ({ id: "123456", account_id: "999888", name: "Ad Shark (FU)", daily_budget: String(daily) }) };
  };
  return { fetcher, posts, get daily() { return daily; } };
}

const save = { campaignId: "123456", accountId: "999888", sheetRow: 5, target: 10, shownDaily: 20, client: "Test Studio", campaign: "Ad Shark (FU)", who: "nicolas@pmu-bookings.com", role: "admin" };

describe("one step toward a target", () => {
  it("$20 → $10 goes 14, then 10 (never past the target)", () => {
    assert.equal(stepToward(20, 10, ON), 14);
    assert.equal(stepToward(14, 10, ON), 10);
  });
  it("up: $20 → $60 goes 26, 33.8, 43.94, 57.12, 60; never above the top limit", () => {
    const seen: number[] = []; let d = 20;
    while (d !== 60) { d = stepToward(d, 60, ON); seen.push(d); }
    assert.deepEqual(seen, [26, 33.8, 43.94, 57.12, 60]);
    assert.equal(stepToward(90, 100, ON), 100);
  });
  it("every step passes the normal 30% rule", () => {
    for (const [a, b] of [[20, 10], [7.77, 1], [40, 99], [3, 1]]) { const n = stepToward(a, b, ON); assert.equal(budgetRuleError30(a, n), null, `${a}→${n}`); }
  });
  it("a target of any size is fine; above $100 or the same amount is not", () => {
    assert.equal(budgetTargetError(20, 10, ON), null);
    assert.equal(budgetTargetError(20, 90, ON), null);
    assert.match(budgetTargetError(20, 120, ON)!, /top limit/);
    assert.match(budgetTargetError(20, 20, ON)!, /budget it has now/);
  });
  it("next step time: one hour after the last change, on the next 10-minute tick", () => {
    const last = Date.parse("2026-12-21T14:03:00Z");
    assert.equal(new Date(nextStepAt(new Date(last).toISOString(), last + 60_000)).toISOString(), "2026-12-21T15:10:00.000Z");
    assert.equal(new Date(nextStepAt(null, Date.parse("2026-12-21T14:31:00Z"))).toISOString(), "2026-12-21T14:40:00.000Z");
  });
});
const budgetRuleError30 = (a: number, b: number) => budgetRuleError(a, b, ON);

describe("saved target, walked by the timer", () => {
  it("save $10 on a $20 campaign: first step $14 now, target kept, step logged", async () => {
    const db = fakeDb(); const fb = fakeFb(2000);
    const r = await saveTarget(db.svc, save, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.ok, true); assert.equal(r.step?.result, "moved");
    assert.deepEqual(fb.posts, [1400]);
    assert.equal((db.settings.get(`${TARGET_PREFIX}123456`) as BudgetTarget).target, 10);
    assert.equal(db.log.length, 1);
    assert.equal(db.log[0].to_status, "$14.00"); assert.equal(db.log[0].result, "done");
    assert.match(String(db.log[0].who), /nicolas@pmu-bookings\.com \(step to \$10\.00\)/);
  });
  it("the timer waits while the last change is under an hour old: nothing sent", async () => {
    const db = fakeDb(); const fb = fakeFb(2000);
    await saveTarget(db.svc, save, { settings: ON, token: "t", fetcher: fb.fetcher });
    const r = await runTargets(db.svc, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.results[0].result, "wait"); assert.deepEqual(fb.posts, [1400]);
  });
  it("after the hour: last step to $10, target removed", async () => {
    const db = fakeDb({ recentAt: new Date(Date.now() - 2 * HOUR).toISOString() }); const fb = fakeFb(1400);
    db.settings.set(`${TARGET_PREFIX}123456`, { ...save, setAt: "x" });
    const r = await runTargets(db.svc, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.results[0].result, "reached"); assert.deepEqual(fb.posts, [1000]);
    assert.equal(db.settings.size, 0);
  });
  it("save while the hour is not over: target kept, nothing sent yet", async () => {
    const db = fakeDb({ recentAt: new Date(Date.now() - 10 * 60_000).toISOString() }); const fb = fakeFb(2000);
    const r = await saveTarget(db.svc, save, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.step?.result, "wait"); assert.deepEqual(fb.posts, []); assert.equal(db.settings.size, 1);
  });
  it("a new save replaces the old target (one per campaign); cancel removes it", async () => {
    const db = fakeDb({ recentAt: new Date().toISOString() }); const fb = fakeFb(2000);
    await saveTarget(db.svc, save, { settings: ON, token: "t", fetcher: fb.fetcher });
    await saveTarget(db.svc, { ...save, target: 40 }, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(db.settings.size, 1); assert.equal((db.settings.get(`${TARGET_PREFIX}123456`) as BudgetTarget).target, 40);
    await cancelTarget(db.svc, "123456"); assert.equal(db.settings.size, 0);
  });
  it("Facebook refuses 3 times: stops and shows the reason; no more tries", async () => {
    const db = fakeDb(); const fb = fakeFb(2000, { refuse: true });
    await saveTarget(db.svc, save, { settings: ON, token: "t", fetcher: fb.fetcher });
    const key = `${TARGET_PREFIX}123456`;
    /* Retried at most once an hour: a second run right away does nothing. */
    assert.equal((await runTargets(db.svc, { settings: ON, token: "t", fetcher: fb.fetcher })).results[0].result, "wait");
    assert.match(String((db.settings.get(key) as BudgetTarget).lastError), /Nope/);
    for (let i = 0; i < 2; i++) {
      db.settings.set(key, { ...(db.settings.get(key) as BudgetTarget), lastTryAt: new Date(Date.now() - 2 * HOUR).toISOString() });
      await runTargets(db.svc, { settings: ON, token: "t", fetcher: fb.fetcher });
    }
    const t = db.settings.get(`${TARGET_PREFIX}123456`) as BudgetTarget;
    assert.equal(t.stopped, true); assert.equal(t.fails, 3);
    db.log.length = 0;
    const r = await runTargets(db.svc, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.targets, 0);
  });
  it("changed by hand since our last step: stops, sends nothing, says so", async () => {
    const db = fakeDb({ recentAt: new Date(Date.now() - 2 * HOUR).toISOString() }); const fb = fakeFb(1800);
    db.settings.set(`${TARGET_PREFIX}123456`, { ...save, setAt: "x", expect: 14 });
    const r = await runTargets(db.svc, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.results[0].result, "stopped"); assert.deepEqual(fb.posts, []);
    const t = db.settings.get(`${TARGET_PREFIX}123456`) as BudgetTarget;
    assert.equal(t.stopped, true); assert.equal(t.lastError, "someone changed the budget by hand to $18.00/day. Save again to restart.");
  });
  it("each step remembers the new amount, so the next step is not taken as a hand change", async () => {
    const db = fakeDb(); const fb = fakeFb(2000);
    await saveTarget(db.svc, save, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal((db.settings.get(`${TARGET_PREFIX}123456`) as BudgetTarget).expect, 14);
    db.log.length = 0;
    const r = await runTargets(db.svc, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.results[0].result, "reached"); assert.deepEqual(fb.posts, [1400, 1000]);
  });
  it("switched off or a person not on the list: nothing sent", async () => {
    const db = fakeDb(); const fb = fakeFb(2000);
    assert.equal((await saveTarget(db.svc, save, { settings: { ...ON, on: false }, token: "t", fetcher: fb.fetcher })).ok, false);
    const r = await stepTarget(db.svc, { ...save, who: "someone@else.com", setAt: "x" }, { settings: ON, token: "t", fetcher: fb.fetcher });
    assert.equal(r.result, "stopped"); assert.deepEqual(fb.posts, []);
  });
});
