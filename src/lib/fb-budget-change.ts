import type { SupabaseClient } from "@supabase/supabase-js";
import { acctFamily } from "@/lib/ad-account-status";
import { budgetRuleError, isExcluded, usd } from "@/lib/budget-rules";
import { GRAPH, SWITCH_LOG, call, defaultFetcher, readWithKeys, switchTokens, type Fetcher } from "@/lib/fb-campaign-switch";

/* Change ONE campaign's daily budget from the Performance tab (Task 125).
   Owner 12/17/2026: "I want to be able to also manage budget of the campaign
   through our performance main menu tab" … "You can build it, yes. You can
   also give access to the media buyer … and to the client success coaches as
   well. And you can let us put a budget for up to 100."

   Same care as the on/off switch (fb-campaign-switch.ts), plus:
   - OFF until switched on: app_settings "budget_edit" { on: true }. No row,
     or on ≠ true = nobody can change a budget (the budget still shows).
   - Only the campaign's own daily budget (campaign budget). Budgets on ad
     sets and lifetime budgets are show-only: nothing is sent.
   - The POST body is ONLY daily_budget (in cents), built here.
   - Top limit per campaign (setting max_daily, default $100/day) and a max
     step of ±30% (setting step_pct) from what FACEBOOK says now (not what
     the browser says).
   - The person types the new amount twice; the browser also sends the old
     amount it showed: if Facebook's amount differs, nothing is sent.
   - One budget change per campaign per hour.
   - Log row (who, role, client, campaign, old $ → new $) BEFORE Facebook is
     called; no log = no change. Then the real amount read back from Facebook.
   - Never for protected studios or "not connected by choice" studios. */

export const BUDGET_SETTING = "budget_edit";
export type BudgetSettings = { on: boolean; maxDaily: number; stepPct: number };
export const BUDGET_DEFAULTS: BudgetSettings = { on: false, maxDaily: 100, stepPct: 30 };
const HOUR = 3_600_000;
const cents = (n: number) => Math.round(n * 100);
export { usd };

export async function getBudgetSettings(svc: SupabaseClient): Promise<BudgetSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", BUDGET_SETTING).maybeSingle();
  const v = (data?.value ?? {}) as { on?: unknown; max_daily?: unknown; step_pct?: unknown };
  const n = (x: unknown, d: number) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : d);
  return { on: v.on === true, maxDaily: n(v.max_daily, BUDGET_DEFAULTS.maxDaily), stepPct: n(v.step_pct, BUDGET_DEFAULTS.stepPct) };
}

/* towardTarget (owner 12/21/2026, src/lib/budget-target.ts): a saved target.
   newDaily / confirm / shownDaily are then ignored: the step is worked out
   here from FACEBOOK's real amount (at most stepPct, never past the target). */
export type BudgetInput = { campaignId: string; accountId: string; sheetRow: number; newDaily: number; confirm: string; shownDaily: number; who: string; role?: string | null; towardTarget?: number; expectOld?: number };
export type BudgetResult =
  | { ok: true; from: number; to: number; now: number; client: string; campaign: string; logId: number }
  | { ok: false; error: string; now?: number | null; logId?: number | null; wait?: boolean; reached?: boolean; handChanged?: boolean };

/* One step from old toward target: at most stepPct, never past the target, never above
   maxDaily when going up, whole cents, never below $1. */
export function stepToward(old: number, target: number, s: { maxDaily: number; stepPct: number }): number {
  if (target < old) return Math.max(target, Math.ceil(old * (1 - s.stepPct / 100) * 100) / 100, 1);
  return Math.min(target, Math.floor(old * (1 + s.stepPct / 100) * 100) / 100, Math.max(s.maxDaily, old));
}

export async function changeBudget(svc: SupabaseClient, inp: BudgetInput, opts: { settings: BudgetSettings; token?: string; fetcher?: Fetcher; now?: number }): Promise<BudgetResult> {
  const s = opts.settings;
  if (!s.on) return { ok: false, error: "Budget changes are switched off for now." };
  const keys = opts.token ? [opts.token] : switchTokens();
  if (!keys[0]) return { ok: false, error: "The switch is off: Facebook has not given us the right to change campaigns yet." };
  const fetcher = opts.fetcher ?? defaultFetcher;
  if (!/^\d{5,25}$/.test(inp.campaignId) || !/^\d{5,25}$/.test(inp.accountId) || !Number.isInteger(inp.sheetRow)) return { ok: false, error: "Unknown campaign." };
  const toward = inp.towardTarget != null ? Number(inp.towardTarget) : null;
  if (toward != null && !(Number.isFinite(toward) && toward > 0)) return { ok: false, error: "Unknown target." };
  let next = Number(inp.newDaily);
  /* Typed twice: the confirm box must say the same amount. */
  if (toward == null && (!Number.isFinite(Number(String(inp.confirm).replace(/[$,\s]/g, ""))) || cents(Number(String(inp.confirm).replace(/[$,\s]/g, ""))) !== cents(next)))
    return { ok: false, error: "The two amounts you typed are not the same. Nothing was changed." };

  /* 1. Client from our own Performance row; not protected / not "by choice"; ad account in its name family. */
  const { data: row } = await svc.from("performance_overview").select("business_name, ad_account_name, acct_key").eq("sheet_row", inp.sheetRow).maybeSingle();
  if (!row) return { ok: false, error: "Client not found." };
  const client = String(row.business_name ?? "");
  if (isExcluded(row.business_name, row.ad_account_name, row.acct_key)) return { ok: false, error: `${client}'s budget can't be changed here (protected or not connected by choice).` };
  const fams = new Set([acctFamily(row.acct_key), acctFamily(row.ad_account_name), acctFamily(row.business_name)].filter(Boolean));
  const { data: acct } = await svc.from("meta_ad_accounts").select("name").eq("account_id", inp.accountId).maybeSingle();
  if (!acct || !fams.has(acctFamily(acct.name))) return { ok: false, error: `This campaign is in ad account "${acct?.name ?? inp.accountId}", which is not this client's ad account. Nothing was changed.` };
  if (isExcluded(acct.name)) return { ok: false, error: `${client}'s budget can't be changed here (protected or not connected by choice).` };

  /* 2. A campaign our nightly read saw, in this ad account. */
  const { data: known } = await svc.from("meta_ad_status").select("campaign_name").eq("campaign_id", inp.campaignId).eq("account_id", inp.accountId).limit(1);
  if (!known?.length) return { ok: false, error: "This campaign is not in our nightly Facebook read for this ad account, so its budget can't be changed here." };

  /* 3. One budget change per campaign per hour (also blocks a double click). */
  const since = new Date((opts.now ?? Date.now()) - HOUR).toISOString();
  const { data: recent } = await svc.from(SWITCH_LOG).select("id").eq("campaign_id", inp.campaignId).eq("kind", "budget").in("result", ["sending", "done", "unconfirmed"]).gte("created_at", since).limit(1);
  if (recent?.length) return { ok: false, wait: true, error: "This campaign's budget was changed less than an hour ago. Wait, then change it again." };

  /* 4. Ask Facebook what the budget is now. */
  const before = await readWithKeys(fetcher, `${GRAPH}/${inp.campaignId}?fields=account_id,name,daily_budget,lifetime_budget`, keys);
  if (!before.ok) return { ok: false, error: before.error };
  const token = before.token;
  if (String(before.data.account_id ?? "") !== inp.accountId) return { ok: false, error: "Facebook says this campaign is in another ad account. Nothing was changed." };
  if (Number(before.data.lifetime_budget ?? 0) > 0) return { ok: false, error: "This campaign has a total (lifetime) budget. It can only be seen here, not changed." };
  const oldCents = Number(before.data.daily_budget ?? 0);
  if (!(oldCents > 0)) return { ok: false, error: "This campaign's budget is set on its ad sets, not on the campaign. It can only be changed in Facebook." };
  const old = oldCents / 100;
  if (toward != null) {
    /* Max 12/21: someone changed it by hand since our last step → stop, send nothing. */
    if (inp.expectOld != null && cents(Number(inp.expectOld)) !== oldCents)
      return { ok: false, handChanged: true, error: `changed by hand (Facebook says ${usd(old)}/day, we left it at ${usd(Number(inp.expectOld))})`, now: old };
    if (cents(toward) === oldCents) return { ok: false, reached: true, error: `The budget is already ${usd(old)} a day.`, now: old };
    next = stepToward(old, toward, s);
    if (cents(next) === oldCents) return { ok: false, error: `The top limit is ${usd(s.maxDaily)} a day per campaign.`, now: old };
  } else if (cents(Number(inp.shownDaily)) !== oldCents) return { ok: false, error: `Facebook says the budget is ${usd(old)} a day now, not ${usd(Number(inp.shownDaily) || 0)}. Nothing was changed; check the new amount again.`, now: old };
  const rule = budgetRuleError(old, next, s);
  if (rule) return { ok: false, error: rule, now: old };
  const campaign = String(before.data.name ?? known[0]?.campaign_name ?? "");

  /* 5. Log first; no log = no change. */
  const { data: logRow, error: logErr } = await svc.from(SWITCH_LOG).insert({
    kind: "budget", who: inp.who, who_role: inp.role ?? null, client, account_id: inp.accountId, campaign_id: inp.campaignId,
    campaign_name: campaign, from_status: usd(old), to_status: usd(next), result: "sending",
  }).select("id").single();
  if (logErr || !logRow) return { ok: false, error: "Could not write the change log, so nothing was sent to Facebook." };
  const logId = Number(logRow.id);
  const finish = (patch: Record<string, unknown>) => svc.from(SWITCH_LOG).update({ ...patch, finished_at: new Date().toISOString() }).eq("id", logId);

  /* 6. The change itself: daily_budget only, in cents. */
  const sent = await call(fetcher, `${GRAPH}/${inp.campaignId}`, token, { daily_budget: String(cents(next)) });

  /* 7. Read the REAL budget back. */
  const after = await call(fetcher, `${GRAPH}/${inp.campaignId}?fields=daily_budget`, token);
  const nowC = after.ok ? Number(after.data.daily_budget ?? NaN) : NaN;
  const now = Number.isFinite(nowC) ? nowC / 100 : null;
  if (!sent.ok) { await finish({ result: "refused", error: sent.error, read_back: now != null ? usd(now) : null }); return { ok: false, error: sent.error, now, logId }; }
  if (now == null) { await finish({ result: "unconfirmed", error: `Sent, but the read-back failed: ${after.ok ? "no budget in the answer" : after.error}` }); return { ok: false, error: "Facebook accepted the change, but we could not read it back to confirm. Check again in a minute.", logId }; }
  if (cents(now) !== cents(next)) { await finish({ result: "not_applied", read_back: usd(now), error: `Facebook still says ${usd(now)}` }); return { ok: false, error: `Facebook answered OK but still shows ${usd(now)} a day.`, now, logId }; }
  await finish({ result: "done", read_back: usd(now) });
  /* Keep our copy in step until the next nightly read. */
  await svc.from("meta_ad_status").update({ campaign_daily_budget: now }).eq("campaign_id", inp.campaignId);
  return { ok: true, from: old, to: next, now, client, campaign, logId };
}
