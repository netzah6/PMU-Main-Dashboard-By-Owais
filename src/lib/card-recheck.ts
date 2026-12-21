import type { SupabaseClient } from "@supabase/supabase-js";
import { adsReadTokens, GRAPH, STOP_CODES, sleep, GAP_MS } from "@/lib/ad-names";
import { FB_ACCOUNT_STATUS, FB_FRESH_MS } from "@/lib/ad-account-status";

/* Card problems re-read during the day (owner 12/21/2026: "I still see
   unsettled accounts here on the dashboard, but they're actually got
   approved"). The Performance Status "Card problem" / "Payment due soon"
   comes from meta_ad_accounts.account_status, read once a night by
   src/lib/ad-stats.ts. Here, every ad account that shows a payment problem
   now (unsettled = 3, grace period = 9) is read again: ONE read per account
   (its status only), the read-only key, 2.5 s apart, stop at once on any
   "slow down". Only account_status / disable_reason change; checked_at stays
   the nightly read's (it orders that read). When and what we read is kept in
   app_settings "card_recheck". Runs with the hourly business-hours check and
   the owner's "Refresh now". */
export const CARD_KEY = "card_recheck";
export const CARD_PROBLEM_CODES = [3, 9];

export type CardResult = { accountId: string; name: string | null; before: string; after: string };
type Opts = { tokens?: string[]; fetcher?: typeof fetch; pause?: (ms: number) => Promise<void>; now?: number };

export async function cardProblemAccounts(svc: SupabaseClient, now = Date.now()) {
  const { data, error } = await svc.from("meta_ad_accounts").select("account_id, name, account_status, checked_at").in("account_status", CARD_PROBLEM_CODES);
  if (error) throw new Error(error.message);
  return (data ?? []).filter((a) => a.checked_at && now - Date.parse(a.checked_at) <= FB_FRESH_MS);
}

export async function recheckCardProblems(svc: SupabaseClient, opts: Opts = {}): Promise<{ results: CardResult[]; stopped: string | null; skipped?: string }> {
  const tokens = opts.tokens ?? adsReadTokens();
  if (!tokens.length) return { results: [], stopped: null, skipped: "no read-ads key" };
  const pause = opts.pause ?? sleep;
  const fetcher = opts.fetcher ?? fetch;
  const accounts = await cardProblemAccounts(svc, opts.now);
  const results: CardResult[] = [];
  let stopped: string | null = null, calls = 0;
  for (const a of accounts) {
    let got: { account_status?: number; disable_reason?: number } | null = null;
    for (const t of tokens) {
      if (calls++) await pause(GAP_MS);
      try {
        const r = await fetcher(`${GRAPH}/act_${a.account_id}?fields=account_status,disable_reason&access_token=${encodeURIComponent(t)}`, { cache: "no-store", signal: AbortSignal.timeout(10000) });
        const j = await r.json().catch(() => ({}));
        const code = Number(j?.error?.code ?? 0);
        if (STOP_CODES.has(code)) { stopped = `Facebook said stop (code ${code})`; break; }
        if (r.ok && typeof j?.account_status === "number") { got = j; break; }
      } catch { /* network: next key */ }
    }
    if (stopped) break;
    const before = FB_ACCOUNT_STATUS[Number(a.account_status)] ?? String(a.account_status);
    if (!got || !FB_ACCOUNT_STATUS[got.account_status!]) { results.push({ accountId: String(a.account_id), name: a.name, before, after: "not read" }); continue; }
    if (got.account_status !== Number(a.account_status)) {
      await svc.from("meta_ad_accounts").update({ account_status: got.account_status, disable_reason: got.disable_reason ?? null }).eq("account_id", a.account_id);
    }
    results.push({ accountId: String(a.account_id), name: a.name, before, after: FB_ACCOUNT_STATUS[got.account_status!] });
  }
  /* Stamp: when each account's status was last read during the day. */
  const at = new Date().toISOString();
  const { data } = await svc.from("app_settings").select("value").eq("key", CARD_KEY).maybeSingle();
  const prev = (data?.value ?? {}) as { byAccount?: Record<string, { at: string; status: string }> };
  const byAccount = { ...(prev.byAccount ?? {}) };
  for (const r of results) if (r.after !== "not read") byAccount[r.accountId] = { at, status: r.after };
  await svc.from("app_settings").upsert({ key: CARD_KEY, updated_by: "card re-check", updated_at: at, value: { ...prev, byAccount, last: { at, results, stopped } } }, { onConflict: "key" });
  return { results, stopped };
}
