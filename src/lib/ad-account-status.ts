import type { SupabaseClient } from "@supabase/supabase-js";

/* ONE answer to "what state is this client's Facebook ad account in"
   (owner 12/08/2026: VY Tatlock's ad account was unsettled on Facebook but
   the Performance tab showed "—").

   Two sources:
   - the sheet: performance_overview.campaign_status = the "Account status"
     column of the 7-day Facebook export in the Google Sheet. An ad account
     with no spend in the last 7 days has no line in that export, so its
     status is empty, and the export itself can be a day or more old.
   - Facebook: meta_ad_accounts.account_status, read every night by
     src/lib/ad-stats.ts (AdsReader) for every ad account it can see, also
     the ones that spend nothing.

   Rule: when Facebook's own reading exists and is fresh (read in the last
   36 hours), it wins. Otherwise the sheet's value stays, as before.

   Which Facebook account belongs to a row: the same family key the
   performance_overview view uses (public.acct_norm: lowercase, one space,
   no punctuation at the start/end, so "Blossom Beauty" = "Blossom Beauty.").
   The row's acct_key (the account the view itself picked) is tried first,
   then its ad account name. When a family has several accounts (old disabled
   one + new one with a dot), the one named exactly like acct_key wins, then
   one that is fine on Facebook, then the worst problem. */

export const FB_FRESH_MS = 36 * 3_600_000;

/* Meta's account_status numbers → the same words the sheet uses. */
export const FB_ACCOUNT_STATUS: Record<number, string> = {
  1: "ACTIVE", 2: "DISABLED", 3: "UNSETTLED", 7: "PENDING_RISK_REVIEW", 8: "PENDING_SETTLEMENT",
  9: "IN_GRACE_PERIOD", 100: "PENDING_CLOSURE", 101: "CLOSED", 201: "ACTIVE", 202: "CLOSED",
};
/* Worst first: which problem to show when a family has only problem accounts. */
const SEVERITY = [3, 9, 2, 8, 7, 100, 101, 202];

export type FbAccount = { account_id: string; name: string | null; account_status: number | null; checked_at: string | null };
export type AdAccountRow = { campaign_status?: string | null; acct_key?: string | null; ad_account_name?: string | null };
export type ResolvedStatus = {
  /** What every screen should show (null = nothing known, shown as "—"). */
  status: string | null;
  source: "facebook" | "sheet" | null;
  /** The sheet's own value, kept for the hover text. */
  sheet: string | null;
  /** Facebook's account name and when it was last read (source = facebook). */
  fbName: string | null;
  checkedAt: string | null;
  /** Facebook's number for that same account (the one in use now; source = facebook), for the owner's "open on Facebook" link. */
  accountId?: string | null;
};

/* Same as public.acct_norm (supabase/acct-norm.sql). */
export const acctFamily = (t: unknown): string =>
  String(t ?? "").toLowerCase().replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const exactKey = (t: unknown) => String(t ?? "").trim().toLowerCase();

export type FbIndex = Map<string, FbAccount[]>;

/* Fresh, known readings only, grouped by family key. */
export function fbIndex(accounts: FbAccount[], now = Date.now()): FbIndex {
  const out: FbIndex = new Map();
  for (const a of accounts) {
    if (a.account_status == null || !FB_ACCOUNT_STATUS[Number(a.account_status)]) continue;
    if (!a.checked_at || now - Date.parse(a.checked_at) > FB_FRESH_MS) continue;
    const fam = acctFamily(a.name);
    if (!fam) continue;
    if (!out.has(fam)) out.set(fam, []);
    out.get(fam)!.push(a);
  }
  return out;
}

function pick(list: FbAccount[], acctKey: string): FbAccount {
  if (list.length === 1) return list[0];
  const exact = list.filter((a) => exactKey(a.name) === acctKey);
  if (exact.length === 1) return exact[0];
  const pool = exact.length ? exact : list;
  const fine = pool.find((a) => FB_ACCOUNT_STATUS[Number(a.account_status)] === "ACTIVE");
  if (fine) return fine;
  const rank = (a: FbAccount) => { const i = SEVERITY.indexOf(Number(a.account_status)); return i < 0 ? 99 : i; };
  return [...pool].sort((a, b) => rank(a) - rank(b) || String(a.account_id).localeCompare(String(b.account_id)))[0];
}

export function resolveAccountStatus(row: AdAccountRow, idx: FbIndex): ResolvedStatus {
  const sheet = String(row.campaign_status ?? "").trim() || null;
  const acctKey = exactKey(row.acct_key);
  const list = idx.get(acctFamily(row.acct_key)) ?? idx.get(acctFamily(row.ad_account_name));
  if (!list?.length) return { status: sheet, source: sheet ? "sheet" : null, sheet, fbName: null, checkedAt: null, accountId: null };
  const a = pick(list, acctKey);
  return { status: FB_ACCOUNT_STATUS[Number(a.account_status)], source: "facebook", sheet, fbName: a.name, checkedAt: a.checked_at, accountId: String(a.account_id) };
}

/* Owner 12/15/2026 (Task 71 add-on): one click from the Performance tab to the
   right Facebook page, to approve a client's payment faster. LINKS ONLY: the
   owner clicks them in his own browser; the dashboard never opens, pays or
   changes anything on Facebook. Built from Facebook's public address
   patterns (billing hub "asset_id", Ads Manager "act"); the opened page was
   NOT tested by us (owner rule 11/30: we never open the ad account). */
export const fbBillingUrl = (accountId: string) => `https://business.facebook.com/billing_hub/accounts/details?asset_id=${encodeURIComponent(accountId)}`;
export const fbAdsManagerUrl = (accountId: string) => `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(accountId)}`;

/* ── server side ── */
export async function loadFbIndex(svc: SupabaseClient): Promise<FbIndex> {
  const { data, error } = await svc.from("meta_ad_accounts").select("account_id, name, account_status, checked_at");
  if (error) return new Map(); // no Facebook reading → every screen keeps the sheet's value
  return fbIndex((data ?? []) as FbAccount[]);
}

/* Put the resolved status into rows read from performance_overview (they must
   carry campaign_status, acct_key and ad_account_name). */
export function applyFbStatus<T extends AdAccountRow>(rows: T[], idx: FbIndex): T[] {
  for (const r of rows) r.campaign_status = resolveAccountStatus(r, idx).status;
  return rows;
}

/* Resolved status per Clients Master row (performance_overview.sheet_row). */
export async function accountStatusByRow(svc: SupabaseClient, sheetRow?: number): Promise<Map<number, ResolvedStatus>> {
  let q = svc.from("performance_overview").select("sheet_row, campaign_status, acct_key, ad_account_name");
  if (sheetRow != null) q = q.eq("sheet_row", sheetRow);
  const [{ data, error }, idx, card] = await Promise.all([q, loadFbIndex(svc),
    svc.from("app_settings").select("value").eq("key", "card_recheck").maybeSingle().then((r) => r.data, () => null)]);
  if (error) throw new Error(error.message);
  /* Card problems are read again during the day (src/lib/card-recheck.ts):
     the hover then says when the STATUS was last read, not the nightly time. */
  const dayRead = ((card?.value ?? {}) as { byAccount?: Record<string, { at: string }> }).byAccount ?? {};
  return new Map(((data ?? []) as (AdAccountRow & { sheet_row: number })[]).map((r) => {
    const s = resolveAccountStatus(r, idx);
    const d = s.accountId ? dayRead[s.accountId]?.at : undefined;
    if (d && (!s.checkedAt || Date.parse(d) > Date.parse(s.checkedAt))) s.checkedAt = d;
    return [r.sheet_row, s];
  }));
}
