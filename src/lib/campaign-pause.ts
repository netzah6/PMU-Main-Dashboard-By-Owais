import type { SupabaseClient } from "@supabase/supabase-js";
import { acctFamily } from "@/lib/ad-account-status";
import { failWords } from "@/lib/pause-words";
import { readCampaignStatus, switchCampaign, type SwitchInput, type SwitchResult } from "@/lib/fb-campaign-switch";

/* Pause dates for one Facebook campaign (owner yes 12/16/2026, task #96):
   "pause my campaign from in 2 days and only continue it after 10 days".
   Performance tab → Campaigns → "Pause dates…" next to the on/off switch.

   - Same people as the switch: owner, admins, coaches, media buyers (ONE
     shared check, src/lib/switch-roles.ts). Texts always go to the owner;
     who set / changed / cancelled (with role) is in set_by + history. One open pause per campaign; he
     can change it or cancel it ("Cancel and turn on now" / "Cancel and
     leave it off" — the second always works, even when Facebook refuses).
   - Off at 8:00 AM CLIENT time on the start day, back on at 8:00 AM on the
     back-on day. A 30-minute timer does it (so 8:00–8:30), through the SAME
     switch (switchCampaign): same checks, same change log. The timer finds
     the client by the campaign's ad account (stable), not the saved sheet
     row (rows move).
   - Already off on the start day → left off, and still turned back on at
     the end (he is told, also in the heads-up text the day before).
   - Someone turns it back ON during the pause → we do NOT turn it off
     again; the pause ends and he is told who (dashboard user, or outside
     the dashboard). Turned OFF by someone in between → still turned on at
     the end, unless he cancels.
   - Back-on day: only if the client is still Live on the Performance tab
     at that moment; otherwise left OFF and he is told (fail safe).
   - Facebook refuses → red Alerts box + ONE text, retry every 30 minutes,
     at most MAX_TRIES times for the back-on (then one final red box and
     the pause ends as "failed"). Closing a box by hand never makes a new
     box or text for the same step.
   - Safe against a change seconds before the timer and two timers at once:
     each pause is re-read and "claimed" (version check + 3-minute lock)
     right before Facebook is called; set/change/cancel wait for the lock.
   - Never touches the client's status, billing or anything but the
     campaign's own on/off. Every action is in the pause's history; every
     Facebook change also in fb_campaign_switch_log. */

export const TABLE = "campaign_pauses";
export const ALERT_TYPE = "campaign_pause";
const MAX_DAYS = 120;
export const MAX_TRIES = 48; // back-on retries: 48 × 30 min = 1 day
const LOCK_MS = 3 * 60_000;

/* Time zones the picker offers (US + Canada clients only, rule 12/12). */
export const ZONES: { tz: string; label: string }[] = [
  { tz: "America/New_York", label: "Eastern" },
  { tz: "America/Chicago", label: "Central" },
  { tz: "America/Denver", label: "Mountain" },
  { tz: "America/Phoenix", label: "Arizona" },
  { tz: "America/Los_Angeles", label: "Pacific" },
  { tz: "America/Anchorage", label: "Alaska" },
  { tz: "Pacific/Honolulu", label: "Hawaii" },
  { tz: "America/Halifax", label: "Atlantic" },
];
/* Studios' saved zones also use other names for the same clock
   (US/Eastern, America/Detroit, US/Arizona…, 26 of 141 live studios on
   12/18/2026): say them in plain words ("Eastern Time"), never the raw name. */
export const zoneLabel = (tz: string) => {
  const hit = ZONES.find((z) => z.tz === tz)?.label;
  if (hit) return hit;
  try {
    const n = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((x) => x.type === "timeZoneName")?.value;
    return n || tz;
  } catch { return tz; }
};
export const validTz = (tz: unknown): tz is string => {
  if (typeof tz !== "string" || !tz) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
};

/* How far the zone's wall clock is ahead of UTC at that moment (ms). */
function zoneOffset(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second")) - Math.floor(ms / 1000) * 1000;
}
/* 8:00 AM on that day in that zone, as a moment. Two passes, so clock-change days are right too. */
export function at8(day: string, tz: string): number {
  const wall = Date.parse(`${day}T08:00:00Z`);
  let t = wall - zoneOffset(wall, tz);
  const o2 = zoneOffset(t, tz);
  t = wall - o2;
  return t;
}
/* Today's date (YYYY-MM-DD) in that zone. */
export function dayIn(tz: string, now: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}
export const mmdd = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;
const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(`${d}T00:00:00Z`));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);

export type PauseStatus = "scheduled" | "paused" | "done" | "cancelled" | "ended_by_hand" | "failed" | "skipped";
export type PauseRow = {
  id: number; campaign_id: string; account_id: string; campaign_name: string | null; client: string | null; sheet_row: number | null;
  tz: string; off_on: string; back_on: string; status: PauseStatus;
  was_off_already: boolean; off_at: string | null; on_at: string | null; tries: number; last_error: string | null;
  set_by: string; history: HistoryItem[]; created_at: string; updated_at: string;
  lock_until: string | null; pending_step: "off" | "on" | null; alerted: string | null; headsup_sent: boolean; off_at_set: boolean | null;
};
export type HistoryItem = { at: string; what: string; by?: string; detail?: string };
const OPEN: PauseStatus[] = ["scheduled", "paused"];

type Svc = SupabaseClient;
export type Deps = {
  now?: number;
  switcher?: (svc: Svc, inp: SwitchInput) => Promise<SwitchResult>;
  readStatus?: (campaignId: string) => Promise<{ ok: true; status: string } | { ok: false; error: string }>;
  notify?: (svc: Svc, message: string) => Promise<string | null>;
  /* Task 142: a GHL task to the person who SET the pause (not the owner) when Facebook refuses. Tests pass their own. */
  setterTask?: (svc: Svc, p: PauseRow, title: string, body: string) => Promise<string>;
};
const sw = (d: Deps) => d.switcher ?? ((svc: Svc, inp: SwitchInput) => switchCampaign(svc, inp));
const rd = (d: Deps) => d.readStatus ?? ((id: string) => readCampaignStatus(id));
/* No owner texts about pauses any more (owner 12/18/2026, Task 137: "Don't send me those
   notifications about the ads of the clients, I only care about the discovery call alerts").
   Every step is still written to the pause's history on the Performance tab. A test or a
   caller may still pass its own notify. */
const nt = (d: Deps) => d.notify ?? null;

/* Task 142 (Max 12/18/2026): when Facebook refuses, ONE GHL task to the person who set the pause,
   on the client's contact in our agency account. Built OFF: app_settings "pause_fail_task" {"on": true}
   only after the owner's yes (it is a note to a team member). Returns a history line. */
export const SETTER_TASK_KEY = "pause_fail_task";
async function setterTaskOn(svc: Svc): Promise<boolean> {
  const { data } = await svc.from("app_settings").select("value").eq("key", SETTER_TASK_KEY).maybeSingle();
  return (data?.value as { on?: boolean } | null)?.on === true;
}
async function ghlSetterTask(svc: Svc, p: PauseRow, title: string, body: string): Promise<string> {
  const email = p.set_by.split(" (")[0].trim();
  if (!/@/.test(email)) return "no task: no email for who set it";
  const { getPmuTasksAccount, ghlUserIdForEmail, GHL_BASE, GHL_VERSION } = await import("@/lib/ghl-tasks");
  const acct = await getPmuTasksAccount().catch(() => null);
  if (!acct) return "no task: no access to our GHL account";
  const user = await ghlUserIdForEmail(acct, email).catch(() => null);
  if (!user) return `no task: ${email} is not a user in our GHL account`;
  const norm = (x: unknown) => String(x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const { data: cm } = await svc.from("clients_master").select("data");
  const row = (cm ?? []).map((r) => r.data as Record<string, unknown>).find((d) => norm(d["Business Name"]) && norm(d["Business Name"]) === norm(p.client));
  const cid = String(row?.["Contact ID"] ?? "").trim();
  if (!cid) return "no task: client contact not found";
  const r = await fetch(`${GHL_BASE}/contacts/${cid}/tasks`, {
    method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${acct.token}`, Version: GHL_VERSION, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ title: title.slice(0, 200), body, dueDate: new Date(Date.now() + 3600_000).toISOString(), completed: false, assignedTo: user }),
  }).catch(() => null);
  return r?.ok ? `task sent to ${email}` : `no task: GHL said ${r?.status ?? "no answer"}`;
}

const hist = (row: Pick<PauseRow, "history">, item: Omit<HistoryItem, "at">, now: number): HistoryItem[] =>
  [...(Array.isArray(row.history) ? row.history : []), { at: new Date(now).toISOString(), ...item }].slice(-100);
const locked = (p: Pick<PauseRow, "lock_until">, now: number) => !!p.lock_until && Date.parse(p.lock_until) > now;
const who_ = (p: Pick<PauseRow, "client">) => (p.client ?? "").trim() || "This client";
const camp = (p: Pick<PauseRow, "campaign_name" | "campaign_id">) => `"${(p.campaign_name ?? "").trim() || `campaign …${p.campaign_id.slice(-6)}`}"`;

/* Update one pause only if nobody changed it since `version` (updated_at). Returns the new row, or null. */
async function guarded(svc: Svc, p: Pick<PauseRow, "id" | "updated_at">, patch: Record<string, unknown>, now: number): Promise<PauseRow | null> {
  const { data, error } = await svc.from(TABLE).update({ ...patch, updated_at: new Date(Math.max(now, Date.parse(p.updated_at) + 1)).toISOString() })
    .eq("id", p.id).eq("updated_at", p.updated_at).select("*");
  if (error || !data?.length) return null;
  return data[0] as PauseRow;
}
async function fresh(svc: Svc, id: number): Promise<PauseRow | null> {
  const { data, error } = await svc.from(TABLE).select("*").eq("id", id).maybeSingle();
  return error ? null : ((data as PauseRow | null) ?? null);
}

/* ── Checks for the dates he picked ───────────────────────────────────── */
export function checkDates(p: { offOn: unknown; backOn: unknown; tz: unknown }, now: number, opts: { offAlreadyHappened?: boolean } = {}): string | null {
  if (!validTz(p.tz)) return "Pick the client's time zone.";
  if (!isDay(p.offOn) || !isDay(p.backOn)) return "Pick both dates.";
  if (p.backOn <= p.offOn) return "The back-on day must be after the off day.";
  if (daysBetween(p.offOn, p.backOn) > MAX_DAYS) return `A pause can be at most ${MAX_DAYS} days.`;
  const today = dayIn(p.tz, now);
  if (!opts.offAlreadyHappened && p.offOn < today) return "The off day can't be in the past.";
  if (p.backOn < today) return "The back-on day can't be in the past.";
  return null;
}

/* The campaign must be one our nightly read knows, in THIS client's ad account (same check as the row panel switch). */
export async function campaignBelongs(svc: Svc, campaignId: string, accountId: string, sheetRow: number): Promise<{ ok: true; client: string; name: string | null } | { ok: false; error: string }> {
  if (!/^\d{5,25}$/.test(campaignId) || !/^\d{5,25}$/.test(accountId) || !Number.isInteger(sheetRow)) return { ok: false, error: "Unknown campaign." };
  const tryAgain = { ok: false as const, error: "Could not check this campaign just now. Try again in a minute." };
  const { data: known, error: e1 } = await svc.from("meta_ad_status").select("campaign_name").eq("campaign_id", campaignId).eq("account_id", accountId).limit(1);
  if (e1) return tryAgain;
  if (!known?.length) return { ok: false, error: "This campaign is not in our nightly Facebook read for this ad account." };
  const { data: row, error: e2 } = await svc.from("performance_overview").select("business_name, ad_account_name, acct_key").eq("sheet_row", sheetRow).maybeSingle();
  if (e2) return tryAgain;
  if (!row) return { ok: false, error: "Client not found." };
  const fams = new Set([acctFamily(row.acct_key), acctFamily(row.ad_account_name), acctFamily(row.business_name)].filter(Boolean));
  const { data: acct, error: e3 } = await svc.from("meta_ad_accounts").select("name").eq("account_id", accountId).maybeSingle();
  if (e3) return tryAgain;
  if (!acct || !fams.has(acctFamily(acct.name))) return { ok: false, error: `This campaign is in ad account "${acct?.name ?? accountId}", which is not this client's ad account.` };
  return { ok: true, client: String(row.business_name ?? "").trim(), name: (known[0]?.campaign_name as string | null) ?? null };
}

/* Is the client behind this pause still Live right now?
   Exact client first: the sheet row saved with the pause, if that row is still in this ad account's family.
   Else by ad account family, but only if exactly ONE client row matches. Any read error, a cut-short list,
   no match or several matches → "unknown" (the caller retries; it never treats unknown as "not Live"). */
type PoRow = { sheet_row?: number | null; business_name: string | null; ad_account_name: string | null; acct_key: string | null; client_status: string | null };
export type ClientNow = { state: "live" | "not_live"; status: string | null } | { state: "unknown"; why: string };
export async function clientNow(svc: Svc, accountId: string, sheetRow: number | null): Promise<ClientNow> {
  const { data: acct, error: e1 } = await svc.from("meta_ad_accounts").select("name").eq("account_id", accountId).maybeSingle();
  if (e1) return { state: "unknown", why: `could not read the ad account (${e1.message})` };
  const fam = acctFamily(acct?.name);
  if (!fam) return { state: "unknown", why: "the ad account is not in our Facebook list" };
  const famsOf = (r: PoRow) => [acctFamily(r.acct_key), acctFamily(r.ad_account_name), acctFamily(r.business_name)];
  const verdict = (r: PoRow): ClientNow => {
    const st = (r.client_status ?? "").trim();
    return st.toLowerCase() === "live" ? { state: "live", status: "Live" } : { state: "not_live", status: st || null };
  };
  if (sheetRow != null) {
    const { data: row, error: e2 } = await svc.from("performance_overview").select("sheet_row, business_name, ad_account_name, acct_key, client_status").eq("sheet_row", sheetRow).maybeSingle();
    if (e2) return { state: "unknown", why: `could not read the client (${e2.message})` };
    if (row && famsOf(row as PoRow).includes(fam)) return verdict(row as PoRow);
  }
  const { data: rows, error: e3, count } = await svc.from("performance_overview").select("sheet_row, business_name, ad_account_name, acct_key, client_status", { count: "exact" }).range(0, 4999);
  if (e3) return { state: "unknown", why: `could not read the client list (${e3.message})` };
  const list = (rows ?? []) as PoRow[];
  if (count != null && list.length < count) return { state: "unknown", why: "the client list came back cut short" };
  const mine = list.filter((r) => famsOf(r).includes(fam));
  if (mine.length === 1) return verdict(mine[0]);
  return { state: "unknown", why: mine.length ? `${mine.length} client rows match this ad account` : "no client row matches this ad account" };
}

/* ── Set or change ────────────────────────────────────────────────────── */
export type SetInput = { campaignId: string; accountId: string; sheetRow: number; offOn: string; backOn: string; tz: string; who: string };
export async function setPause(svc: Svc, inp: SetInput, deps: Deps = {}): Promise<{ ok: true; pause: PauseRow; changed: boolean } | { ok: false; error: string }> {
  const now = deps.now ?? Date.now();
  const { data: open, error: e0 } = await svc.from(TABLE).select("*").eq("campaign_id", inp.campaignId).in("status", OPEN).limit(1);
  if (e0) return { ok: false, error: "Could not read the pauses just now. Try again in a minute." };
  const cur = (open?.[0] as PauseRow | undefined) ?? null;
  if (cur && locked(cur, now)) return { ok: false, error: "The timer is switching this campaign right now. Try again in a minute." };

  if (cur && isStartOn(cur)) return { ok: false, error: "This campaign has a start date set. Cancel it first." };
  if (cur?.status === "paused") {
    /* Already off for this pause: only the back-on day can change. */
    if (inp.offOn !== cur.off_on) return { ok: false, error: "The campaign is already off for this pause, so only the back-on day can change." };
    const bad = checkDates({ offOn: cur.off_on, backOn: inp.backOn, tz: cur.tz }, now, { offAlreadyHappened: true });
    if (bad) return { ok: false, error: bad };
    const row = await guarded(svc, cur, { back_on: inp.backOn, headsup_sent: false, history: hist(cur, { what: `changed back-on day ${mmdd(cur.back_on)} → ${mmdd(inp.backOn)}`, by: inp.who }, now) }, now);
    return row ? { ok: true, pause: row, changed: true } : { ok: false, error: "It changed meanwhile (the timer or someone else). Close and open it again." };
  }

  const bad = checkDates(inp, now);
  if (bad) return { ok: false, error: bad };
  const own = await campaignBelongs(svc, inp.campaignId, inp.accountId, inp.sheetRow);
  if (!own.ok) return { ok: false, error: own.error };

  if (cur) {
    const what = `changed ${mmdd(cur.off_on)}–${mmdd(cur.back_on)} (${zoneLabel(cur.tz)}) → ${mmdd(inp.offOn)}–${mmdd(inp.backOn)} (${zoneLabel(inp.tz)})`;
    const row = await guarded(svc, cur, { off_on: inp.offOn, back_on: inp.backOn, tz: inp.tz, headsup_sent: false, history: hist(cur, { what, by: inp.who }, now) }, now);
    return row ? { ok: true, pause: row, changed: true } : { ok: false, error: "It changed meanwhile (the timer or someone else). Close and open it again." };
  }
  /* Read-only: was it already off when he set the pause? (heads-up text says so) */
  const st = await rd(deps)(inp.campaignId).catch(() => null);
  const offAtSet = st && st.ok ? st.status === "PAUSED" : null;
  const row = {
    campaign_id: inp.campaignId, account_id: inp.accountId, campaign_name: own.name, client: own.client || null, sheet_row: inp.sheetRow,
    tz: inp.tz, off_on: inp.offOn, back_on: inp.backOn, status: "scheduled", set_by: inp.who, off_at_set: offAtSet,
    created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
    history: [{ at: new Date(now).toISOString(), what: `set ${mmdd(inp.offOn)}–${mmdd(inp.backOn)}, 8:00 AM ${zoneLabel(inp.tz)}${offAtSet ? " (campaign was already off)" : ""}`, by: inp.who }],
  };
  const { data, error } = await svc.from(TABLE).insert(row).select("*").single();
  return error || !data ? { ok: false, error: "Could not save the pause." } : { ok: true, pause: data as PauseRow, changed: false };
}

/* ── "Start on" (owner 12/18/2026, Task 141) ────────────────────────────
   For a campaign that is OFF now: ONE date, it is turned ON at 8:00 AM her
   time on that day. Stored as a pause that is already "paused" (off_on =
   the day it was set, back_on = the start day) with NO off_at — we never
   turned it off — so the same timer, the same Live check, the same "someone
   turned it on by hand → stop" rule, the same retries and the same change
   log do the turn-on. No owner texts (Task 137). */
export const isStartOn = (p: Pick<PauseRow, "status" | "off_at">) => p.status === "paused" && !p.off_at;
export type StartInput = { campaignId: string; accountId: string; sheetRow: number; startOn: string; tz: string; who: string };
export async function setStartOn(svc: Svc, inp: StartInput, deps: Deps = {}): Promise<{ ok: true; pause: PauseRow; changed: boolean } | { ok: false; error: string }> {
  const now = deps.now ?? Date.now();
  if (!validTz(inp.tz)) return { ok: false, error: "Pick the client's time zone." };
  if (!isDay(inp.startOn)) return { ok: false, error: "Pick the start date." };
  const today = dayIn(inp.tz, now);
  if (inp.startOn <= today) return { ok: false, error: "The start date must be tomorrow or later. To start it today, use the On switch." };
  if (daysBetween(today, inp.startOn) > MAX_DAYS) return { ok: false, error: `The start date can be at most ${MAX_DAYS} days ahead.` };
  const { data: open, error: e0 } = await svc.from(TABLE).select("*").eq("campaign_id", inp.campaignId).in("status", OPEN).limit(1);
  if (e0) return { ok: false, error: "Could not read the pauses just now. Try again in a minute." };
  const cur = (open?.[0] as PauseRow | undefined) ?? null;
  if (cur && locked(cur, now)) return { ok: false, error: "The timer is switching this campaign right now. Try again in a minute." };
  if (cur && !isStartOn(cur)) return { ok: false, error: "This campaign already has a pause. Cancel it first." };
  if (cur) {
    if (inp.startOn <= cur.off_on) return { ok: false, error: "The start date must be tomorrow or later." };
    const row = await guarded(svc, cur, { back_on: inp.startOn, headsup_sent: false, history: hist(cur, { what: `changed start date ${mmdd(cur.back_on)} → ${mmdd(inp.startOn)}`, by: inp.who }, now) }, now);
    return row ? { ok: true, pause: row, changed: true } : { ok: false, error: "It changed meanwhile (the timer or someone else). Close and open it again." };
  }
  const own = await campaignBelongs(svc, inp.campaignId, inp.accountId, inp.sheetRow);
  if (!own.ok) return { ok: false, error: own.error };
  /* Read-only, live: it must really be OFF now (else "Pause" is the right tool). */
  const st = await rd(deps)(inp.campaignId).catch(() => null);
  if (!st || !st.ok) return { ok: false, error: "Could not read the campaign on Facebook just now. Try again in a minute." };
  if (st.status === "ACTIVE") return { ok: false, error: "This campaign is ON now. Use Pause instead." };
  const iso = new Date(now).toISOString();
  const row = {
    campaign_id: inp.campaignId, account_id: inp.accountId, campaign_name: own.name, client: own.client || null, sheet_row: inp.sheetRow,
    tz: inp.tz, off_on: today, back_on: inp.startOn, status: "paused", was_off_already: false, off_at: null, off_at_set: true, set_by: inp.who,
    created_at: iso, updated_at: iso,
    history: [{ at: iso, what: `set: start (turn ON) on ${mmdd(inp.startOn)}, 8:00 AM ${zoneLabel(inp.tz)}; it was OFF`, by: inp.who }],
  };
  const { data, error } = await svc.from(TABLE).insert(row).select("*").single();
  return error || !data ? { ok: false, error: "Could not save the start date." } : { ok: true, pause: data as PauseRow, changed: false };
}

/* ── Cancel ───────────────────────────────────────────────────────────── */
export async function cancelPause(svc: Svc, campaignId: string, who: string, opts: { turnOn: boolean }, deps: Deps = {}): Promise<{ ok: true; turnedOn: boolean; note?: string } | { ok: false; error: string; canLeaveOff?: boolean }> {
  const now = deps.now ?? Date.now();
  const { data: open, error: e0 } = await svc.from(TABLE).select("*").eq("campaign_id", campaignId).in("status", OPEN).limit(1);
  if (e0) return { ok: false, error: "Could not read the pauses just now. Try again in a minute." };
  const cur = (open?.[0] as PauseRow | undefined) ?? null;
  if (!cur) return { ok: false, error: "There is no pause set for this campaign." };
  if (locked(cur, now)) return { ok: false, error: "The timer is switching this campaign right now. Try again in a minute." };
  let turnedOn = false;
  let note: string | undefined;
  let what = "cancelled before the off day";
  if (isStartOn(cur)) {
    what = "start date cancelled: left off";
  } else if (cur.status === "paused") {
    if (opts.turnOn) {
      const r = await sw(deps)(svc, { campaignId: cur.campaign_id, accountId: cur.account_id, to: "ACTIVE", client: who_(cur), who: `${who} (cancel pause)` });
      if (!r.ok) {
        const saved = await guarded(svc, cur, { history: hist(cur, { what: "cancel + turn on failed", by: who, detail: r.error }, now) }, now);
        return { ok: false, error: `Could not turn it back on: ${r.error} You can still close the pause with "Cancel and leave it off".${saved ? "" : " (This failed try could not be written to the pause history.)"}`, canLeaveOff: true };
      }
      turnedOn = !r.same;
      if (r.same) note = "It was already on.";
      what = turnedOn ? "cancelled: turned back on now" : "cancelled (it was already on)";
    } else {
      what = "cancelled: left off";
      note = "It stays off.";
    }
  }
  const row = await guarded(svc, cur, {
    status: "cancelled", ...(turnedOn ? { on_at: new Date(now).toISOString() } : {}),
    history: hist(cur, { what, by: who }, now),
  }, now);
  if (!row) return { ok: false, error: turnedOn ? "It is back on, but the pause could not be closed (it changed meanwhile). Open it again and cancel." : "It changed meanwhile. Close and open it again." };
  const e = await resolveAlerts(svc, cur.id, `cancelled by ${who}`);
  if (e) note = `${note ? `${note} ` : ""}The red box on the Alerts tab could not be closed; close it by hand.`;
  return { ok: true, turnedOn, note };
}

/* ── Alerts box helpers ───────────────────────────────────────────────── */
type Step = "off" | "on" | "gaveup" | "client";
/* One box per pause and step, ever: an open box gets its text updated; a box he closed by hand is NOT re-made. */
async function raise(svc: Svc, p: PauseRow, step: Step, error: string, errors: string[]): Promise<void> {
  const key = `pause:${p.id}:${step}`;
  const title = step === "on"
    ? `🔴 Could not turn ${camp(p)} back ON after the pause — ${who_(p)}`
    : step === "off" ? `🔴 Could not turn ${camp(p)} OFF for the pause — ${who_(p)}`
    : step === "client" ? `🔴 Could not check if ${who_(p)} is Live, so ${camp(p)} is still OFF after the pause`
    : `🔴 Gave up turning ${camp(p)} back ON — ${who_(p)}`;
  const detail = step === "gaveup"
    ? `Facebook refused for a whole day (${MAX_TRIES} tries). Last answer: ${error} The campaign is still OFF. Turn it on by hand on the Performance tab.`
    : step === "client"
    ? `For a whole day (${MAX_TRIES} tries) we could not confirm her status: ${error}. The campaign is still OFF. If she is Live, turn it on by hand on the Performance tab.`
    : `${error} We try again every 30 minutes.${step === "on" ? " Or turn it on by hand on the Performance tab." : ""}`;
  const { data: existing, error: e1 } = await svc.from("alerts").select("id, status").eq("type", ALERT_TYPE).eq("source_key", key).limit(1);
  if (e1) { errors.push(`alert read: ${e1.message}`); return; }
  const ex = existing?.[0] as { id: number; status: string } | undefined;
  if (ex) {
    if (ex.status === "open") { const { error: e2 } = await svc.from("alerts").update({ detail }).eq("id", ex.id); if (e2) errors.push(`alert update: ${e2.message}`); }
    return;
  }
  const { error: e3 } = await svc.from("alerts").insert({ type: ALERT_TYPE, severity: "high", title: title.slice(0, 300), detail, source_key: key, meta: { pause: p.id, campaign: p.campaign_id, step } });
  if (e3) errors.push(`alert insert: ${e3.message}`);
}
/* Returns an error text, or null when it worked. */
async function resolveAlerts(svc: Svc, pauseId: number, by: string, steps: Step[] = ["off", "on", "gaveup", "client"]): Promise<string | null> {
  const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: by, resolved_at: new Date().toISOString() })
    .eq("type", ALERT_TYPE).in("source_key", steps.map((s) => `pause:${pauseId}:${s}`)).eq("status", "open");
  return error ? `alert resolve (pause ${pauseId}): ${error.message}` : null;
}

/* Who turned it back on during the pause? From the dashboard's own change log; else outside the dashboard. */
async function whoTurnedOn(svc: Svc, p: PauseRow): Promise<string> {
  const { data } = await svc.from("fb_campaign_switch_log").select("who, created_at").eq("campaign_id", p.campaign_id).eq("to_status", "ACTIVE").eq("result", "done")
    .order("created_at", { ascending: false }).limit(1);
  const last = data?.[0] as { who: string | null; created_at: string } | undefined;
  const since = p.off_at ?? p.created_at; // a "Start on" was never turned off by us
  if (last && since && Date.parse(last.created_at) > Date.parse(since) && last.who && !last.who.startsWith("pause timer")) return `by ${last.who} on the dashboard`;
  return "outside the dashboard (on Facebook, maybe by the client)";
}

/* ── The 30-minute timer ──────────────────────────────────────────────── */
export type RunResult = { checked: number; off: number; on: number; endedByHand: number; skipped: number; failed: number; gaveUp: number; headsUp: number; busy: number; texts: number; errors: string[] };
export async function runPauses(svc: Svc, deps: Deps = {}): Promise<RunResult> {
  const now = () => deps.now ?? Date.now();
  const res: RunResult = { checked: 0, off: 0, on: 0, endedByHand: 0, skipped: 0, failed: 0, gaveUp: 0, headsUp: 0, busy: 0, texts: 0, errors: [] };
  const { data, error } = await svc.from(TABLE).select("id").in("status", OPEN).order("id");
  if (error) { res.errors.push(`read: ${error.message}`); return res; }
  const text = async (m: string) => { const n = nt(deps); if (!n) return; const e = await n(svc, m); if (e) res.errors.push(`text: ${e}`); else res.texts++; };
  const resolved = async (id: number, by: string, steps?: Step[]) => { const e = await resolveAlerts(svc, id, by, steps); if (e) res.errors.push(e); };

  for (const { id } of (data ?? []) as { id: number }[]) {
    res.checked++;
    try {
      /* Fresh read right before acting: a cancel or change seconds ago wins. */
      const p = await fresh(svc, id);
      if (!p || !OPEN.includes(p.status)) continue;
      if (locked(p, now())) { res.busy++; continue; }
      const offMs = at8(p.off_on, p.tz);
      const onMs = at8(p.back_on, p.tz);
      const t = now();

      if (p.status === "scheduled") {
        if (t < offMs) continue;
        if (t >= onMs) {
          /* The back-on day came before we could ever turn it off (Facebook refused the whole time). */
          const row = await guarded(svc, p, { status: "done", history: hist(p, { what: "ended: the back-on day came before we could turn it off; left as it is" }, t) }, t);
          if (!row) { res.busy++; continue; }
          await resolved(p.id, "system (pause ended)");
          await text(`${who_(p)}: the pause for ${camp(p)} ended before we could ever turn it off, so nothing changed. Pause closed.`);
          continue;
        }
        await step(p, "off");
        continue;
      }

      /* status === "paused" */
      if (t < onMs) {
        /* Heads-up the day before the back-on day (8 AM her time). A 1-day pause: right after it turns off
           (the day before IS the off day); a back-on day moved to less than a day away: at the next run. */
        if (!p.headsup_sent && t >= at8(dayBefore(p.back_on), p.tz)) {
          const row = await guarded(svc, p, { headsup_sent: true, history: hist(p, { what: p.off_at ? "heads-up: pause ends tomorrow" : "heads-up: starts tomorrow" }, t) }, t);
          if (row) {
            res.headsUp++;
            const day = daysBetween(dayIn(p.tz, t), p.back_on) <= 0 ? "today" : "tomorrow";
            if (p.was_off_already) {
              await text(`⏰ ${who_(p)}: the pause for ${camp(p)} ends ${day} (${mmdd(p.back_on)}). It was already OFF when the pause started, so we will leave it OFF.`);
            } else {
              const c = await clientNow(svc, p.account_id, p.sheet_row);
              const notLive = c.state === "not_live" ? ` She is marked "${c.status ?? "not Live"}" now, so we will NOT turn it on unless she is Live again.`
                : c.state === "unknown" ? ` We could not check her status just now (${c.why}); we check again before turning it on.` : "";
              await text(`⏰ ${who_(p)}: ${day} (${mmdd(p.back_on)}) 8:00 AM her time we turn ${camp(p)} back ON.${notLive} To keep it off, cancel the pause on the Performance tab.`);
            }
          }
          continue;
        }
        /* During the pause: did someone turn it back on by hand? Then we stop and tell him. */
        const s = await rd(deps)(p.campaign_id);
        if (s.ok && s.status === "ACTIVE") {
          const by = await whoTurnedOn(svc, p);
          const row = await guarded(svc, p, { status: "ended_by_hand", history: hist(p, { what: `turned back on during the pause ${by}; we did not turn it off again` }, t) }, t);
          if (!row) { res.busy++; continue; }
          await resolved(p.id, "system (turned on by hand)");
          res.endedByHand++;
          await text(`ℹ️ ${who_(p)}: ${camp(p)} was turned back ON ${by} during the pause. We did not turn it off again. The pause is ended.`);
        }
        continue;
      }
      /* Back-on day. It was already OFF when the pause started → it stays off (we only undo our own change). */
      if (p.was_off_already) {
        const row = await guarded(svc, p, { status: "done", history: hist(p, { what: "back-on day: left OFF, it was already off when the pause started" }, t) }, t);
        if (!row) { res.busy++; continue; }
        await resolved(p.id, "system (pause ended)");
        await text(`⏸ ${who_(p)}: the pause for ${camp(p)} ended (${mmdd(p.back_on)}). It was already OFF before the pause, so we left it OFF.`);
        continue;
      }
      /* Only for a client confirmed Live right now. Could not check → keep the pause, try again next run;
         only after a whole day of failed checks: red box + text. Only a CONFIRMED not-Live client is skipped. */
      const c = await clientNow(svc, p.account_id, p.sheet_row);
      if (c.state === "unknown") {
        const tries = p.tries + 1;
        const gaveUp = tries >= MAX_TRIES;
        const row = await guarded(svc, p, {
          tries, last_error: `client check: ${c.why}`, ...(gaveUp ? { status: "failed", alerted: "client" } : {}),
          history: hist(p, { what: gaveUp ? `back-on day: could not check the client for ${tries} tries, gave up` : "back-on day: could not check the client, try again next run", detail: c.why }, t),
        }, t);
        if (!row) { res.busy++; continue; }
        if (!gaveUp) { res.busy++; continue; }
        res.gaveUp++;
        await raise(svc, p, "client", c.why, res.errors);
        await text(`🔴 ${who_(p)}: for a whole day we could not check if she is Live (${c.why}), so ${camp(p)} is still OFF after the pause. If she is Live, please turn it on by hand.`);
        continue;
      }
      if (c.state === "not_live") {
        const why = `she is marked "${c.status ?? "not Live"}" now`;
        const row = await guarded(svc, p, { status: "skipped", history: hist(p, { what: `back-on day: not turned on, ${why}` }, t) }, t);
        if (!row) { res.busy++; continue; }
        await resolved(p.id, "system (pause skipped)");
        res.skipped++;
        await text(`⏸ ${who_(p)}: back-on day for ${camp(p)}, but ${why}, so we left it OFF. Turn it on by hand if it should run.`);
        continue;
      }
      await step(p, "on");
    } catch (e) {
      res.errors.push(`pause ${id}: ${e instanceof Error ? e.message : "failed"}`);
    }
  }
  return res;

  /* Claim → Facebook → save. */
  async function step(p: PauseRow, which: "off" | "on") {
    const t = now();
    const prevPending = p.pending_step;
    /* Claim: version check + lock. A second timer, a cancel or a change in the meantime makes this fail → do nothing. */
    const claimed = await guarded(svc, p, { lock_until: new Date(t + LOCK_MS).toISOString(), pending_step: which }, t);
    if (!claimed) { res.busy++; return; }
    const r = await sw(deps)(svc, { campaignId: p.campaign_id, accountId: p.account_id, to: which === "off" ? "PAUSED" : "ACTIVE", client: who_(p), who: `pause timer (set by ${p.set_by})` });
    const t2 = now();
    if (r.ok) {
      /* "same" after OUR earlier send whose save failed is still our change, not "was already off". */
      const ours = !r.same || prevPending === which;
      const already = !ours;
      const patch = which === "off"
        ? { status: "paused", was_off_already: already, off_at: new Date(t2).toISOString(), tries: 0, last_error: null, alerted: null, lock_until: null, pending_step: null,
            history: hist(p, { what: already ? "start day: it was already off, left off" : "turned off", detail: `Facebook says ${r.now}` }, t2) }
        : { status: "done", on_at: new Date(t2).toISOString(), last_error: null, lock_until: null, pending_step: null,
            history: hist(p, { what: already ? (p.off_at ? "back-on day: it was already on" : "start date: it was already on") : (p.off_at ? "turned back on" : "turned on (start date)"), detail: `Facebook says ${r.now}` }, t2) };
      const row = await guarded(svc, claimed, patch, t2);
      if (!row) { res.errors.push(`pause ${p.id}: turned ${which} on Facebook, but the save failed; the next run finishes it`); return; }
      await resolved(p.id, `system (turned ${which})`);
      if (which === "off") {
        res.off++;
        await text(already
          ? `⏸ ${who_(p)}: ${camp(p)} was already off on ${mmdd(p.off_on)}, so we left it off. It will be turned back on ${mmdd(p.back_on)}, 8:00 AM her time.`
          : `⏸ ${who_(p)}: ${camp(p)} turned off as planned (${mmdd(p.off_on)}, 8:00 AM her time). Back on ${mmdd(p.back_on)}. Set by ${p.set_by}.`);
      } else {
        res.on++;
        await text(already
          ? `▶ ${who_(p)}: ${camp(p)} was already on when the pause ended (${mmdd(p.back_on)}). Nothing to do.`
          : `▶ ${who_(p)}: ${camp(p)} is back on (${mmdd(p.back_on)}, ${p.tries > 0 ? "after a retry" : "8:00 AM her time"}).`);
      }
      return;
    }
    /* Facebook refused (or could not be reached). */
    res.failed++;
    const tries = p.tries + 1;
    const gaveUp = which === "on" && tries >= MAX_TRIES;
    const firstAlert = p.alerted !== which;
    const row = await guarded(svc, claimed, {
      tries, last_error: r.error, lock_until: null,
      pending_step: which, // Facebook may have taken it even so (no read-back)
      alerted: gaveUp ? "gaveup" : which,
      ...(gaveUp ? { status: "failed" } : {}),
      history: hist(p, { what: gaveUp ? `gave up turning back on after ${tries} tries` : `could not turn ${which}`, detail: r.error }, t2),
    }, t2);
    if (!row) { res.errors.push(`pause ${p.id}: could not save the failed try`); return; }
    if (gaveUp) {
      res.gaveUp++;
      await resolved(p.id, "system (gave up)", ["on"]);
      await raise(svc, p, "gaveup", r.error, res.errors);
      await text(`🔴 ${who_(p)}: gave up turning ${camp(p)} back on after a whole day of tries. ${r.error} It is still OFF. Please turn it on by hand.`);
      return;
    }
    await raise(svc, p, which, r.error, res.errors);
    if (firstAlert) {
      try {
        const send = deps.setterTask ?? ((await setterTaskOn(svc)) ? ghlSetterTask : null);
        if (send) {
          const words = failWords(r.error);
          const title = which === "off" ? `⚠ Not paused: ${camp(p)} — ${who_(p)}` : `⚠ Not back on: ${camp(p)} — ${who_(p)}`;
          const body = `${words}. ${which === "off" ? "The campaign is still ON." : "The campaign is still OFF."} We try again every 30 minutes. Fix the rights or cancel the pause on the Performance tab.`;
          const line = await send(svc, p, title, body);
          const cur = await fresh(svc, p.id);
          if (cur) await guarded(svc, cur, { history: hist(cur, { what: line }, now()) }, now());
        }
      } catch (e) { res.errors.push(`setter task: ${e instanceof Error ? e.message : "failed"}`); }
      await text(which === "on"
        ? `🔴 ${who_(p)}: could NOT turn ${camp(p)} back on. ${r.error} Please turn it on by hand. We try again every 30 min.`
        : `🔴 ${who_(p)}: could NOT turn ${camp(p)} off for the pause. ${r.error} We try again every 30 min.`);
    }
  }
}

/* Best guess of the client's time zone: her studio's own setting, found by business name. The owner can always change it in the picker. */
export async function guessTz(svc: Svc, sheetRow: number): Promise<{ tz: string | null; from: string | null }> {
  const { data: row } = await svc.from("performance_overview").select("business_name").eq("sheet_row", sheetRow).maybeSingle();
  const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const want = norm(row?.business_name);
  if (!want) return { tz: null, from: null };
  const { data: boxes } = await svc.from("onebox_clients").select("location_id, client_name");
  const hit = (boxes ?? []).find((b) => norm(b.client_name) === want && b.location_id);
  if (!hit) return { tz: null, from: null };
  const { locationTimezone } = await import("@/lib/blast");
  const tz = await locationTimezone(String(hit.location_id)).catch(() => null);
  return validTz(tz) ? { tz, from: "her studio's own time zone" } : { tz: null, from: null };
}
