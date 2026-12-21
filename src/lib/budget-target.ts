import type { SupabaseClient } from "@supabase/supabase-js";
import { budgetTargetError, isBudgetPerson, usd } from "@/lib/budget-rules";
import { changeBudget, getBudgetSettings, stepToward, type BudgetSettings } from "@/lib/fb-budget-change";
import { SWITCH_LOG, type Fetcher } from "@/lib/fb-campaign-switch";

/* Budget TARGET (owner 12/21/2026, via Max): "Can you just let us save the 10
   and you on the backend will reduce the budget gradually or increase the
   budget gradually?" (Ad Shark (FU), $20 → $10, blocked by the 30% rule.)

   - Save any target ONCE (up or down) in the Performance "✏️ Budget" box.
   - We move the real Facebook budget toward it: at most stepPct (30%) per
     change, at most one change per campaign per hour (the same checks as a
     hand change — src/lib/fb-budget-change.ts does every step, and logs it
     in the budget log BEFORE Facebook is called).
   - First step right away when the hour allows; then the timer
     (/api/cron/budget-steps, every 10 min) takes the next step when due.
   - One target per campaign: app_settings "budget_target:<campaignId>".
     A new save replaces it. Deleted when reached or cancelled.
   - Stops (row kept, shown red) when the budget was changed by hand since our
     last step, after MAX_FAILS refusals in a row (a refused step is retried at
     most once an hour), or when the person who saved it may no longer change
     budgets. The error shows in the status line. */

export const TARGET_PREFIX = "budget_target:";
const HOUR = 3_600_000;
const TICK = 10 * 60_000;
export const MAX_FAILS = 3;

export type BudgetTarget = {
  campaignId: string; accountId: string; sheetRow: number; target: number; who: string; role: string | null;
  client: string; campaign: string; setAt: string; fails?: number; lastError?: string | null; stopped?: boolean;
  /* The amount we expect on Facebook: the screen's amount at save, then each step's read-back.
     Different before a step = changed by hand → stop (Max 12/21). */
  expect?: number; lastTryAt?: string | null;
};
export type TargetStatus = BudgetTarget & { nextAmount: number | null; nextAt: string | null };

const cents = (n: number) => Math.round(n * 100);
const key = (campaignId: string) => `${TARGET_PREFIX}${campaignId}`;

async function put(svc: SupabaseClient, t: BudgetTarget) {
  const { error } = await svc.from("app_settings").upsert({ key: key(t.campaignId), value: t, updated_by: t.who, updated_at: new Date().toISOString() }, { onConflict: "key" });
  return error;
}
async function drop(svc: SupabaseClient, campaignId: string) { await svc.from("app_settings").delete().eq("key", key(campaignId)); }

export async function readTargets(svc: SupabaseClient, campaignIds?: string[]): Promise<BudgetTarget[]> {
  let q = svc.from("app_settings").select("key, value");
  q = campaignIds ? q.in("key", campaignIds.map(key)) : q.like("key", `${TARGET_PREFIX}%`);
  const { data } = await q;
  return (data ?? []).map((r) => r.value as BudgetTarget).filter((t) => t && t.campaignId && Number(t.target) > 0);
}

/* When may the next step go? One hour after the last budget change, then the next timer tick. */
export function nextStepAt(lastChange: string | null, now: number): number {
  const due = lastChange ? Date.parse(lastChange) + HOUR : now;
  return Math.ceil(Math.max(due, now) / TICK) * TICK;
}

async function lastChanges(svc: SupabaseClient, campaignIds: string[], now: number): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  if (!campaignIds.length) return m;
  const { data } = await svc.from(SWITCH_LOG).select("campaign_id, created_at").eq("kind", "budget").in("campaign_id", campaignIds)
    .in("result", ["sending", "done", "unconfirmed"]).gte("created_at", new Date(now - HOUR).toISOString()).order("created_at", { ascending: false });
  for (const r of data ?? []) if (!m.has(String(r.campaign_id))) m.set(String(r.campaign_id), String(r.created_at));
  return m;
}

/* For the screen: each open target + the next step amount (from our copy of the
   budget, updated after every change) and when it will go. */
export async function targetStatus(svc: SupabaseClient, campaignIds: string[], now = Date.now()): Promise<TargetStatus[]> {
  const ts = await readTargets(svc, campaignIds);
  if (!ts.length) return [];
  const s = await getBudgetSettings(svc);
  const last = await lastChanges(svc, ts.map((t) => t.campaignId), now);
  const { data: cur } = await svc.from("meta_ad_status").select("campaign_id, campaign_daily_budget").in("campaign_id", ts.map((t) => t.campaignId));
  const daily = new Map<string, number>();
  for (const r of cur ?? []) if (Number(r.campaign_daily_budget) > 0) daily.set(String(r.campaign_id), Number(r.campaign_daily_budget));
  return ts.map((t) => {
    const d = daily.get(t.campaignId);
    const nextAmount = d != null && cents(d) !== cents(t.target) ? stepToward(d, t.target, s) : null;
    const lastAt = [last.get(t.campaignId), t.lastTryAt].filter(Boolean).sort().pop() ?? null;
    return { ...t, nextAmount, nextAt: t.stopped ? null : new Date(nextStepAt(lastAt, now)).toISOString() };
  });
}

type StepOpts = { settings?: BudgetSettings; token?: string; fetcher?: Fetcher; now?: number };
export type StepResult = { campaignId: string; result: "moved" | "reached" | "wait" | "failed" | "stopped"; from?: number; to?: number; now?: number | null; error?: string };

/* One step for one target (the save does one right away, the timer the rest). */
export async function stepTarget(svc: SupabaseClient, t: BudgetTarget, opts: StepOpts = {}): Promise<StepResult> {
  const settings = opts.settings ?? (await getBudgetSettings(svc));
  if (t.stopped) return { campaignId: t.campaignId, result: "stopped", error: t.lastError ?? undefined };
  if (!isBudgetPerson(t.who.replace(/ \(.*\)$/, ""))) {
    await put(svc, { ...t, stopped: true, lastError: "The person who saved this target may no longer change budgets." });
    return { campaignId: t.campaignId, result: "stopped" };
  }
  const r = await changeBudget(svc, {
    campaignId: t.campaignId, accountId: t.accountId, sheetRow: t.sheetRow, newDaily: 0, confirm: "", shownDaily: 0,
    who: `${t.who} (step to ${usd(t.target)})`, role: t.role, towardTarget: t.target, expectOld: t.expect,
  }, { settings, token: opts.token, fetcher: opts.fetcher, now: opts.now });
  if (r.ok) {
    const reached = cents(r.now) === cents(t.target);
    if (reached) await drop(svc, t.campaignId);
    else await put(svc, { ...t, expect: r.now, fails: 0, lastError: null, lastTryAt: null });
    return { campaignId: t.campaignId, result: reached ? "reached" : "moved", from: r.from, to: r.to, now: r.now };
  }
  if (r.reached) { await drop(svc, t.campaignId); return { campaignId: t.campaignId, result: "reached", now: r.now }; }
  if (r.wait) return { campaignId: t.campaignId, result: "wait" };
  if (r.handChanged) {
    await put(svc, { ...t, stopped: true, lastError: r.error });
    return { campaignId: t.campaignId, result: "stopped", error: r.error, now: r.now };
  }
  const fails = (t.fails ?? 0) + 1;
  await put(svc, { ...t, fails, lastError: r.error, stopped: fails >= MAX_FAILS, lastTryAt: new Date(opts.now ?? Date.now()).toISOString() });
  return { campaignId: t.campaignId, result: fails >= MAX_FAILS ? "stopped" : "failed", error: r.error, now: r.now };
}

/* Save (or replace) a target, then take the first step if the hour allows. */
export async function saveTarget(svc: SupabaseClient, inp: { campaignId: string; accountId: string; sheetRow: number; target: number; shownDaily: number; client: string; campaign: string; who: string; role: string | null }, opts: StepOpts = {}): Promise<{ ok: boolean; error?: string; step?: StepResult }> {
  const settings = opts.settings ?? (await getBudgetSettings(svc));
  if (!settings.on) return { ok: false, error: "Budget changes are switched off for now." };
  if (!/^\d{5,25}$/.test(inp.campaignId) || !/^\d{5,25}$/.test(inp.accountId) || !Number.isInteger(inp.sheetRow)) return { ok: false, error: "Unknown campaign." };
  const rule = budgetTargetError(Number(inp.shownDaily), Number(inp.target), settings);
  if (rule) {
    /* Same amount as now: just cancel any open target. */
    if (rule.startsWith("That is the budget")) await drop(svc, inp.campaignId);
    return { ok: false, error: rule };
  }
  const t: BudgetTarget = { campaignId: inp.campaignId, accountId: inp.accountId, sheetRow: inp.sheetRow, target: Number(inp.target), who: inp.who, role: inp.role,
    client: inp.client.slice(0, 200), campaign: inp.campaign.slice(0, 300), setAt: new Date(opts.now ?? Date.now()).toISOString(), expect: Number(inp.shownDaily) };
  const err = await put(svc, t);
  if (err) return { ok: false, error: "Could not save the target. Nothing was changed." };
  const step = await stepTarget(svc, t, { ...opts, settings });
  return { ok: true, step };
}

export async function cancelTarget(svc: SupabaseClient, campaignId: string): Promise<void> {
  if (/^\d{5,25}$/.test(campaignId)) await drop(svc, campaignId);
}

/* The timer: one step for every target that is due. Never two changes per campaign per hour (changeBudget checks). */
export async function runTargets(svc: SupabaseClient, opts: StepOpts = {}): Promise<{ targets: number; results: StepResult[] }> {
  const ts = (await readTargets(svc)).filter((t) => !t.stopped);
  const settings = opts.settings ?? (await getBudgetSettings(svc));
  const now = opts.now ?? Date.now();
  const last = await lastChanges(svc, ts.map((t) => t.campaignId), now);
  const results: StepResult[] = [];
  for (const t of ts) {
    /* One change per hour, and a refused step is retried at most once an hour. */
    if (last.has(t.campaignId) || (t.lastTryAt && Date.parse(t.lastTryAt) > now - HOUR)) { results.push({ campaignId: t.campaignId, result: "wait" }); continue; }
    results.push(await stepTarget(svc, t, { ...opts, settings, now }));
  }
  return { targets: ts.length, results };
}
