import type { SupabaseClient } from "@supabase/supabase-js";
import { acctFamily } from "@/lib/ad-account-status";

/* Owner's on/off switch for one Facebook campaign, on the Performance tab
   (owner 12/15/2026, Task 71: "can we do that we can turn on / off
   campaigns from there as well?").

   Owner said "be very careful" with Facebook (12/06/2026), so:
   - ONLY the campaign's own on/off (status ACTIVE / PAUSED) is ever sent.
     Never budget, ad sets, ads, audiences or anything else: the POST body
     is built here from a fixed list, nothing from the browser is passed on.
   - A SEPARATE key, META_ADS_MANAGE_TOKEN (server secret only). The nightly
     read key (META_ADS_TOKEN, ads_read) is never used to change anything.
     No key set = the switch is OFF and the screen says so.
   - Only campaigns our nightly read already knows (meta_ad_status), in the
     ad account that read saw them in. Before switching, Facebook is asked
     for the campaign's account and status; if the account differs, nothing
     is sent.
   - Every try is written to fb_campaign_switch_log BEFORE Facebook is
     called (who, when, client, campaign, from → to); if that write fails,
     nothing is sent. The row is then finished with the real status read
     back from Facebook, or Facebook's error.
   - One switch at a time per campaign (a row still "sending" from the last
     2 minutes blocks a second one). */

export const GRAPH = "https://graph.facebook.com/v25.0";
export const SWITCH_LOG = "fb_campaign_switch_log";
export type Target = "ACTIVE" | "PAUSED";

/* The switch key is a server secret only (Vercel → Production). No key = switch off.
   Since 12/15/2026 this one key (AdsReader, read + manage) also does the
   nightly ad read (adsReadTokens in ad-names.ts); META_ADS_TOKEN is only a
   fallback when this one is not saved. */
export const manageToken = (): string => (process.env.META_ADS_MANAGE_TOKEN ?? "").trim();
export const switchOn = (): boolean => manageToken().length > 0;

/* 12/15/2026 (owner, #92): a SECOND helper key, made in our other business
   manager, for client ad accounts only that business manager can see
   (Framed Brow Studio, Faces By Design, Nu U Beauty Studio). Saved by the
   owner as META_ADS_TOKEN_2 (server secret only, like the first). The
   nightly read already reads with every key (adsReadTokens in ad-names.ts)
   and saves each ad account once, so nothing is counted twice. Here: the
   switch uses the first key that can read the campaign or ad — the main
   key first. With no second key saved, this is the main key alone, as before. */
export function switchTokens(): string[] {
  const out: string[] = [];
  for (const v of [manageToken(), ...Array.from({ length: 8 }, (_, i) => process.env[`META_ADS_TOKEN_${i + 2}`])]) {
    const t = (v ?? "").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

type FbError = { code?: number; error_subcode?: number; message?: string; error_user_msg?: string };
type FbAnswer = Record<string, unknown> & { error?: FbError };
export type Fetcher = (url: string, init?: { method?: string; body?: URLSearchParams }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/* Facebook's error → one plain line for the screen.
   Owner 12/23/2026 (#130): show Facebook's REAL reason. Nakkid Skinn's Off was
   refused with "no right" while the key did have the right on every account:
   her ad account had an unpaid charge. So the ad account's own state (from our
   nightly read: 3 unsettled, 8 pending settlement, 9 grace period = card
   problem; 2 / 100 / 101 = disabled or closed) and Facebook's own words decide
   the line, and Facebook's words + code are always kept after it. */
export const CARD_STATES = new Set([3, 8, 9]);
export const CLOSED_STATES = new Set([2, 100, 101]);
const CARD_WORDS = /unpaid|unsettled|outstanding balance|balance due|payment (method|issue|failed)|billing|grace period|charge/i;

/** Facebook's own words and code, short, for after the plain line and the change log. */
export function fbWords(e: FbError | undefined): string {
  if (!e) return "";
  const msg = (e.error_user_msg || e.message || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const code = e.code != null ? `code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ""}` : "";
  return [msg && `"${msg}"`, code].filter(Boolean).join(", ");
}

export function plainError(e: FbError | undefined, httpStatus?: number, accountStatus?: number | null): string {
  const code = Number(e?.code ?? 0);
  const words = fbWords(e);
  const tail = words ? ` Facebook said: ${words}.` : "";
  const text = `${e?.error_user_msg ?? ""} ${e?.message ?? ""}`;
  const noRight = code === 200 || code === 10 || code === 3 || (code >= 200 && code < 300);
  if (code === 190 || code === 102) return `Facebook refused: the switch key is not valid any more (expired or removed). A new key is needed.${tail}`;
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code >= 80000 && code <= 80014))
    return `Facebook said: too many changes right now. Wait a few minutes and try again.${tail}`;
  if (CARD_WORDS.test(text) || (accountStatus != null && CARD_STATES.has(accountStatus)))
    return `Card problem: Facebook blocks changes until the charge is paid. Ask the client to approve the Facebook charge (💳 Ask to approve).${tail}`;
  if (accountStatus != null && CLOSED_STATES.has(accountStatus))
    return `This ad account is disabled or closed on Facebook, so its campaigns can't be changed here.${tail}`;
  if (noRight)
    return `Facebook refused: our switch key does not have the right to change this ad account's campaigns. Give the switch helper "Manage campaigns" on this ad account.${tail}`;
  if (code === 100) return `Facebook refused this change: ${e?.error_user_msg || e?.message || "bad request"}.${e?.code != null ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ""})` : ""}`;
  const msg = e?.error_user_msg || e?.message;
  return msg ? `Facebook refused: ${msg}${e?.code != null ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ""})` : ""}` : `Facebook did not answer properly${httpStatus ? ` (HTTP ${httpStatus})` : ""}.`;
}

/* Read one campaign or ad with the first key that can see it; that key is then used to switch it. */
export async function readWithKeys(fetcher: Fetcher, url: string, keys: string[]): Promise<{ ok: true; data: FbAnswer; token: string } | { ok: false; error: string }> {
  let first: { ok: false; error: string } | null = null;
  for (const k of keys) {
    const r = await call(fetcher, url, k);
    if (r.ok) return { ...r, token: k };
    first ??= r;
  }
  return first ?? { ok: false, error: "The switch is off: Facebook has not given us the right to change campaigns yet." };
}

export async function call(fetcher: Fetcher, url: string, token: string, body?: Record<string, string>): Promise<{ ok: true; data: FbAnswer } | { ok: false; error: string; fb?: FbError; http?: number }> {
  try {
    const r = body
      ? await fetcher(url, { method: "POST", body: new URLSearchParams({ ...body, access_token: token }) })
      : await fetcher(`${url}${url.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`);
    const j = ((await r.json().catch(() => ({}))) ?? {}) as FbAnswer;
    if (!r.ok || j.error) return { ok: false, error: plainError(j.error, r.status), fb: j.error, http: r.status };
    return { ok: true, data: j };
  } catch {
    return { ok: false, error: "Could not reach Facebook (no answer in 20 seconds). Nothing is known to have changed; the status below is what we last read." };
  }
}

/* A refused change: the plain line again, now knowing the ad account's state
   from our nightly read (#130). Nothing is asked from Facebook for this. */
async function refusedLine(svc: SupabaseClient, sent: { error: string; fb?: FbError; http?: number }, accountId: string): Promise<string> {
  if (!sent.fb) return sent.error;
  const { data } = await svc.from("meta_ad_accounts").select("account_status").eq("account_id", accountId).maybeSingle();
  const st = Number((data as { account_status?: unknown } | null)?.account_status);
  return plainError(sent.fb, sent.http, Number.isFinite(st) && st > 0 ? st : null);
}

export type SwitchInput = { campaignId: string; accountId: string; to: Target; client: string; who: string; sheetRow?: number; role?: string | null };
export type SwitchResult =
  | { ok: true; from: string; to: Target; now: string; effective: string; logId: number | null; same?: boolean }
  | { ok: false; error: string; now?: string; logId?: number | null };

export const defaultFetcher: Fetcher = (url, init) =>
  fetch(url, { method: init?.method ?? "GET", body: init?.body, cache: "no-store", signal: AbortSignal.timeout(20000) });

export async function switchCampaign(svc: SupabaseClient, inp: SwitchInput, opts: { token?: string; fetcher?: Fetcher } = {}): Promise<SwitchResult> {
  const keys = opts.token ? [opts.token] : switchTokens();
  let token = keys[0] ?? "";
  const fetcher = opts.fetcher ?? defaultFetcher;
  if (!token) return { ok: false, error: "The switch is off: Facebook has not given us the right to change campaigns yet." };
  if (inp.to !== "ACTIVE" && inp.to !== "PAUSED") return { ok: false, error: "Only on or off is allowed." };
  if (!/^\d{5,25}$/.test(inp.campaignId) || !/^\d{5,25}$/.test(inp.accountId)) return { ok: false, error: "Unknown campaign." };

  /* 1. Must be a campaign our nightly read saw, in this ad account. */
  const { data: known } = await svc.from("meta_ad_status").select("campaign_name").eq("campaign_id", inp.campaignId).eq("account_id", inp.accountId).limit(1);
  const name = (known?.[0]?.campaign_name as string | null | undefined) ?? null;
  if (!known?.length) return { ok: false, error: "This campaign is not in our nightly Facebook read for this ad account, so it can't be switched here." };

  /* 1b. From the opened row panel: the client comes from our own Performance row, and the ad account must be in its name family. */
  if (inp.sheetRow != null) {
    if (!Number.isInteger(inp.sheetRow)) return { ok: false, error: "Client not found." };
    const { data: row } = await svc.from("performance_overview").select("business_name, ad_account_name, acct_key").eq("sheet_row", inp.sheetRow).maybeSingle();
    if (!row) return { ok: false, error: "Client not found." };
    const fams = new Set([acctFamily(row.acct_key), acctFamily(row.ad_account_name), acctFamily(row.business_name)].filter(Boolean));
    const { data: acct } = await svc.from("meta_ad_accounts").select("name").eq("account_id", inp.accountId).maybeSingle();
    if (!acct || !fams.has(acctFamily(acct.name))) return { ok: false, error: `This campaign is in ad account "${acct?.name ?? inp.accountId}", which is not this client's ad account. Nothing was changed.` };
    inp = { ...inp, client: String(row.business_name ?? inp.client) };
  }

  /* 2. No second switch while one is still being sent. */
  const { data: busy } = await svc.from(SWITCH_LOG).select("id").eq("campaign_id", inp.campaignId).eq("result", "sending").gte("created_at", new Date(Date.now() - 120_000).toISOString()).limit(1);
  if (busy?.length) return { ok: false, error: "A switch for this campaign is already being sent. Wait a minute." };

  /* 3. Ask Facebook what it is now, and that it really is in this ad account. */
  const before = await readWithKeys(fetcher, `${GRAPH}/${inp.campaignId}?fields=account_id,name,status,effective_status`, keys);
  if (!before.ok) return { ok: false, error: before.error };
  token = before.token;
  const acct = String(before.data.account_id ?? "");
  if (acct !== inp.accountId) return { ok: false, error: "Facebook says this campaign is in another ad account. Nothing was changed." };
  const from = String(before.data.status ?? "");
  if (from === inp.to) return { ok: true, from, to: inp.to, now: from, effective: String(before.data.effective_status ?? from), logId: null, same: true };
  if (from !== "ACTIVE" && from !== "PAUSED") return { ok: false, error: `This campaign is "${from.toLowerCase()}" on Facebook, so it can't be switched on or off here.`, now: from };

  /* 4. Log first; no log = no change. */
  const { data: logRow, error: logErr } = await svc.from(SWITCH_LOG).insert({
    who: inp.who, who_role: inp.role ?? null, client: inp.client, account_id: inp.accountId, campaign_id: inp.campaignId,
    campaign_name: String(before.data.name ?? name ?? ""), from_status: from, to_status: inp.to, result: "sending",
  }).select("id").single();
  if (logErr || !logRow) return { ok: false, error: "Could not write the change log, so nothing was sent to Facebook." };
  const logId = Number(logRow.id);
  const finish = (patch: Record<string, unknown>) => svc.from(SWITCH_LOG).update({ ...patch, finished_at: new Date().toISOString() }).eq("id", logId);

  /* 5. The change itself: the status field only. */
  const sent = await call(fetcher, `${GRAPH}/${inp.campaignId}`, token, { status: inp.to });

  /* 6. Read the REAL status back, whatever the answer was. */
  const after = await call(fetcher, `${GRAPH}/${inp.campaignId}?fields=status,effective_status`, token);
  const now = after.ok ? String(after.data.status ?? "") : null;
  const effective = after.ok ? String(after.data.effective_status ?? "") : null;

  if (!sent.ok) {
    const line = await refusedLine(svc, sent, inp.accountId);
    await finish({ result: "refused", error: line, read_back: now });
    return { ok: false, error: line, now: now ?? undefined, logId };
  }
  if (!after.ok) {
    await finish({ result: "unconfirmed", error: `Sent, but the read-back failed: ${after.error}` });
    return { ok: false, error: "Facebook accepted the change, but we could not read it back to confirm. Check again in a minute.", logId };
  }
  if (now !== inp.to) {
    await finish({ result: "not_applied", read_back: now, error: `Facebook still says ${now}` });
    return { ok: false, error: `Facebook answered OK but still shows the campaign as ${now === "ACTIVE" ? "on" : now === "PAUSED" ? "off" : now?.toLowerCase()}.`, now: now ?? undefined, logId };
  }
  await finish({ result: "done", read_back: now });
  /* Keep our copy in step until the next nightly read. */
  await svc.from("meta_ad_status").update({ campaign_status: effective || now }).eq("campaign_id", inp.campaignId);
  return { ok: true, from, to: inp.to, now, effective: effective || now, logId };
}

/* Read-only: a campaign's on/off on Facebook right now (pause dates, #96:
   "did someone turn it back on by hand during the pause?"). Nothing is changed. */
export async function readCampaignStatus(campaignId: string, opts: { token?: string; fetcher?: Fetcher } = {}): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const keys = opts.token ? [opts.token] : switchTokens();
  if (!keys.length) return { ok: false, error: "The switch is off." };
  if (!/^\d{5,25}$/.test(campaignId)) return { ok: false, error: "Unknown campaign." };
  const r = await readWithKeys(opts.fetcher ?? defaultFetcher, `${GRAPH}/${campaignId}?fields=status`, keys);
  return r.ok ? { ok: true, status: String(r.data.status ?? "") } : { ok: false, error: r.error };
}

/* ── Single ad (owner yes 12/15/2026, Task 71 add-on) ─────────────────────
   Same care as the campaign switch above, plus: the ad must belong to THIS
   client's ad account. The server looks the client up itself (Performance
   row → its "Ad account Name", else business name) and checks that the ad's
   ad account (our nightly read AND Facebook's own answer) is in the same
   name family (old disabled account "X" + new "X." count as one, see
   pmu-ad-account-dot-rename). Only the ad's own on/off is sent; its ad set
   and campaign are never touched. If the ad is on but its campaign or ad set
   is off, the read-back says so. */

export type AdSwitchInput = { adId: string; sheetRow: number; to: Target; who: string; role?: string | null };
export type AdSwitchResult =
  | { ok: true; from: string; to: Target; now: string; effective: string; logId: number | null; same?: boolean; note?: string }
  | { ok: false; error: string; now?: string; logId?: number | null };

const effectiveNote = (eff: string) =>
  eff === "CAMPAIGN_PAUSED" ? "The ad is on, but its campaign is off, so it still does not run."
    : eff === "ADSET_PAUSED" ? "The ad is on, but its ad set is off, so it still does not run."
    : undefined;

export async function switchAd(svc: SupabaseClient, inp: AdSwitchInput, opts: { token?: string; fetcher?: Fetcher } = {}): Promise<AdSwitchResult> {
  const keys = opts.token ? [opts.token] : switchTokens();
  let token = keys[0] ?? "";
  const fetcher = opts.fetcher ?? defaultFetcher;
  if (!token) return { ok: false, error: "The switch is off: Facebook has not given us the right to change ads yet." };
  if (inp.to !== "ACTIVE" && inp.to !== "PAUSED") return { ok: false, error: "Only on or off is allowed." };
  if (!/^\d{5,25}$/.test(inp.adId) || !Number.isInteger(inp.sheetRow)) return { ok: false, error: "Unknown ad." };

  /* 1. The client, from our own Performance row (not from the browser). */
  const { data: row } = await svc.from("performance_overview").select("business_name, ad_account_name, acct_key").eq("sheet_row", inp.sheetRow).maybeSingle();
  if (!row) return { ok: false, error: "Client not found." };
  const client = String(row.business_name ?? "");
  const fams = new Set([acctFamily(row.acct_key), acctFamily(row.ad_account_name), acctFamily(row.business_name)].filter(Boolean));

  /* 2. The ad must be in our nightly read, in an ad account of this client's name family. */
  const { data: known } = await svc.from("meta_ad_status").select("account_id, ad_name, campaign_id, campaign_name").eq("ad_id", inp.adId).limit(1);
  const k = known?.[0] as { account_id: string; ad_name: string | null; campaign_id: string | null; campaign_name: string | null } | undefined;
  if (!k) return { ok: false, error: "This ad is not in our nightly Facebook read, so it can't be switched here." };
  const { data: acct } = await svc.from("meta_ad_accounts").select("name").eq("account_id", k.account_id).maybeSingle();
  if (!acct || !fams.has(acctFamily(acct.name))) return { ok: false, error: `This ad is in ad account "${acct?.name ?? k.account_id}", which is not this client's ad account. Nothing was changed.` };

  /* 3. One at a time. */
  const { data: busy } = await svc.from(SWITCH_LOG).select("id").eq("ad_id", inp.adId).eq("result", "sending").gte("created_at", new Date(Date.now() - 120_000).toISOString()).limit(1);
  if (busy?.length) return { ok: false, error: "A switch for this ad is already being sent. Wait a minute." };

  /* 4. Ask Facebook first. */
  const before = await readWithKeys(fetcher, `${GRAPH}/${inp.adId}?fields=account_id,name,status,effective_status,campaign_id`, keys);
  if (!before.ok) return { ok: false, error: before.error };
  token = before.token;
  if (String(before.data.account_id ?? "") !== String(k.account_id)) return { ok: false, error: "Facebook says this ad is in another ad account. Nothing was changed." };
  const from = String(before.data.status ?? "");
  if (from === inp.to) { const eff = String(before.data.effective_status ?? from); return { ok: true, from, to: inp.to, now: from, effective: eff, logId: null, same: true, note: effectiveNote(eff) }; }
  if (from !== "ACTIVE" && from !== "PAUSED") return { ok: false, error: `This ad is "${from.toLowerCase()}" on Facebook, so it can't be switched on or off here.`, now: from };

  /* 5. Log first; no log = no change. */
  const { data: logRow, error: logErr } = await svc.from(SWITCH_LOG).insert({
    kind: "ad", who: inp.who, who_role: inp.role ?? null, client, account_id: String(k.account_id), campaign_id: String(before.data.campaign_id ?? k.campaign_id ?? ""),
    campaign_name: k.campaign_name, ad_id: inp.adId, ad_name: String(before.data.name ?? k.ad_name ?? ""), from_status: from, to_status: inp.to, result: "sending",
  }).select("id").single();
  if (logErr || !logRow) return { ok: false, error: "Could not write the change log, so nothing was sent to Facebook." };
  const logId = Number(logRow.id);
  const finish = (patch: Record<string, unknown>) => svc.from(SWITCH_LOG).update({ ...patch, finished_at: new Date().toISOString() }).eq("id", logId);

  /* 6. The ad's own status only. */
  const sent = await call(fetcher, `${GRAPH}/${inp.adId}`, token, { status: inp.to });

  /* 7. Read back. */
  const after = await call(fetcher, `${GRAPH}/${inp.adId}?fields=status,effective_status`, token);
  const now = after.ok ? String(after.data.status ?? "") : null;
  const effective = after.ok ? String(after.data.effective_status ?? "") : null;
  if (!sent.ok) { const line = await refusedLine(svc, sent, String(k.account_id)); await finish({ result: "refused", error: line, read_back: now }); return { ok: false, error: line, now: now ?? undefined, logId }; }
  if (!after.ok) { await finish({ result: "unconfirmed", error: `Sent, but the read-back failed: ${after.error}` }); return { ok: false, error: "Facebook accepted the change, but we could not read it back to confirm. Check again in a minute.", logId }; }
  if (now !== inp.to) { await finish({ result: "not_applied", read_back: now, error: `Facebook still says ${now}` }); return { ok: false, error: `Facebook answered OK but still shows the ad as ${now === "ACTIVE" ? "on" : now === "PAUSED" ? "off" : now?.toLowerCase()}.`, now: now ?? undefined, logId }; }
  await finish({ result: "done", read_back: effective || now });
  await svc.from("meta_ad_status").update({ status: effective || now }).eq("ad_id", inp.adId);
  return { ok: true, from, to: inp.to, now, effective: effective || now, logId, note: effectiveNote(effective || "") };
}
