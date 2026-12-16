import type { SupabaseClient } from "@supabase/supabase-js";
import { acctFamily } from "@/lib/ad-account-status";
import { ptLocalMs } from "@/lib/ghl-local-time";
import { readCampaignStatus, switchCampaign, type SwitchInput, type SwitchResult } from "@/lib/fb-campaign-switch";

/* Pause dates for one Facebook campaign (owner yes 12/16/2026, task #96):
   "pause my campaign from in 2 days and only continue it after 10 days".
   Performance tab → Campaigns → "Pause dates…" next to the on/off switch.

   - Owner/admins only, like the switch. One open pause per campaign; he
     can change it or cancel it.
   - Off at 8:00 AM CLIENT time on the start day, back on at 8:00 AM on the
     back-on day. A 30-minute timer does it (so 8:00–8:30), through the SAME
     switch (switchCampaign): same checks, same change log.
   - Already off on the start day → left off, and still turned back on at
     the end (he was warned when setting it).
   - Someone turns it back ON during the pause (the client herself, or a
     teammate) → we do NOT turn it off again; the pause ends and he is told.
     Turned OFF by someone in between → we still turn it on at the end,
     unless he cancels.
   - Facebook refuses → red Alerts box + one text, and we try again every
     30 minutes until it works; then the box closes and he gets a text.
   - Never touches the client's status, billing or anything but the
     campaign's own on/off.
   - Every action (set, change, cancel, off, on, failure) is written in the
     pause's history; every Facebook change also in fb_campaign_switch_log. */

export const TABLE = "campaign_pauses";
export const ALERT_TYPE = "campaign_pause";
export const HOUR = "08:00:00";
const MAX_DAYS = 120;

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
export const zoneLabel = (tz: string) => ZONES.find((z) => z.tz === tz)?.label ?? tz;
export const validTz = (tz: unknown): tz is string => {
  if (typeof tz !== "string" || !tz) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
};

/* 8:00 AM on that day in that zone, as a moment. */
export const at8 = (day: string, tz: string) => ptLocalMs(`${day} ${HOUR}`, tz);
/* Today's date (YYYY-MM-DD) in that zone. */
export function dayIn(tz: string, now: number): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
  return p; // en-CA formats as YYYY-MM-DD
}
export const mmdd = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;
const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(`${d}T00:00:00Z`));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);

export type PauseRow = {
  id: number; campaign_id: string; account_id: string; campaign_name: string | null; client: string | null; sheet_row: number | null;
  tz: string; off_on: string; back_on: string; status: "scheduled" | "paused" | "done" | "cancelled" | "ended_by_hand";
  was_off_already: boolean; off_at: string | null; on_at: string | null; tries: number; last_error: string | null;
  set_by: string; history: HistoryItem[]; created_at: string; updated_at: string;
};
export type HistoryItem = { at: string; what: string; by?: string; detail?: string };
const OPEN = ["scheduled", "paused"];

type Svc = SupabaseClient;
export type Deps = {
  now?: number;
  switcher?: (svc: Svc, inp: SwitchInput) => Promise<SwitchResult>;
  readStatus?: (campaignId: string) => Promise<{ ok: true; status: string } | { ok: false; error: string }>;
  notify?: (svc: Svc, message: string) => Promise<string | null>;
};
const sw = (d: Deps) => d.switcher ?? ((svc: Svc, inp: SwitchInput) => switchCampaign(svc, inp));
const rd = (d: Deps) => d.readStatus ?? ((id: string) => readCampaignStatus(id));
async function defaultNotify(svc: Svc, message: string): Promise<string | null> {
  const { getCheckSettings, textTheOwner } = await import("@/lib/discovery-call-check");
  const s = await getCheckSettings(svc);
  return textTheOwner(s.phone, message);
}
const nt = (d: Deps) => d.notify ?? defaultNotify;

const hist = (row: Pick<PauseRow, "history">, item: Omit<HistoryItem, "at">, now: number): HistoryItem[] =>
  [...(Array.isArray(row.history) ? row.history : []), { at: new Date(now).toISOString(), ...item }].slice(-100);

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
  const { data: known } = await svc.from("meta_ad_status").select("campaign_name").eq("campaign_id", campaignId).eq("account_id", accountId).limit(1);
  if (!known?.length) return { ok: false, error: "This campaign is not in our nightly Facebook read for this ad account." };
  const { data: row } = await svc.from("performance_overview").select("business_name, ad_account_name, acct_key").eq("sheet_row", sheetRow).maybeSingle();
  if (!row) return { ok: false, error: "Client not found." };
  const fams = new Set([acctFamily(row.acct_key), acctFamily(row.ad_account_name), acctFamily(row.business_name)].filter(Boolean));
  const { data: acct } = await svc.from("meta_ad_accounts").select("name").eq("account_id", accountId).maybeSingle();
  if (!acct || !fams.has(acctFamily(acct.name))) return { ok: false, error: `This campaign is in ad account "${acct?.name ?? accountId}", which is not this client's ad account.` };
  return { ok: true, client: String(row.business_name ?? ""), name: (known[0]?.campaign_name as string | null) ?? null };
}

/* ── Set or change ────────────────────────────────────────────────────── */
export type SetInput = { campaignId: string; accountId: string; sheetRow: number; offOn: string; backOn: string; tz: string; who: string };
export async function setPause(svc: Svc, inp: SetInput, deps: Deps = {}): Promise<{ ok: true; pause: PauseRow; changed: boolean } | { ok: false; error: string }> {
  const now = deps.now ?? Date.now();
  const { data: open } = await svc.from(TABLE).select("*").eq("campaign_id", inp.campaignId).in("status", OPEN).limit(1);
  const cur = (open?.[0] as PauseRow | undefined) ?? null;

  if (cur?.status === "paused") {
    /* Already off for this pause: only the back-on day can change. */
    if (inp.offOn !== cur.off_on) return { ok: false, error: "The campaign is already off for this pause, so only the back-on day can change." };
    const bad = checkDates({ offOn: cur.off_on, backOn: inp.backOn, tz: cur.tz }, now, { offAlreadyHappened: true });
    if (bad) return { ok: false, error: bad };
    const patch = { back_on: inp.backOn, updated_at: new Date(now).toISOString(), history: hist(cur, { what: `changed back-on day ${mmdd(cur.back_on)} → ${mmdd(inp.backOn)}`, by: inp.who }, now) };
    const { data, error } = await svc.from(TABLE).update(patch).eq("id", cur.id).select("*").single();
    return error || !data ? { ok: false, error: "Could not save the change." } : { ok: true, pause: data as PauseRow, changed: true };
  }

  const bad = checkDates(inp, now);
  if (bad) return { ok: false, error: bad };
  const own = await campaignBelongs(svc, inp.campaignId, inp.accountId, inp.sheetRow);
  if (!own.ok) return { ok: false, error: own.error };

  if (cur) {
    const what = `changed ${mmdd(cur.off_on)}–${mmdd(cur.back_on)} (${zoneLabel(cur.tz)}) → ${mmdd(inp.offOn)}–${mmdd(inp.backOn)} (${zoneLabel(inp.tz)})`;
    const patch = { off_on: inp.offOn, back_on: inp.backOn, tz: inp.tz, updated_at: new Date(now).toISOString(), history: hist(cur, { what, by: inp.who }, now) };
    const { data, error } = await svc.from(TABLE).update(patch).eq("id", cur.id).select("*").single();
    return error || !data ? { ok: false, error: "Could not save the change." } : { ok: true, pause: data as PauseRow, changed: true };
  }
  const row = {
    campaign_id: inp.campaignId, account_id: inp.accountId, campaign_name: own.name, client: own.client, sheet_row: inp.sheetRow,
    tz: inp.tz, off_on: inp.offOn, back_on: inp.backOn, status: "scheduled", set_by: inp.who,
    history: [{ at: new Date(now).toISOString(), what: `set ${mmdd(inp.offOn)}–${mmdd(inp.backOn)}, 8:00 AM ${zoneLabel(inp.tz)}`, by: inp.who }],
  };
  const { data, error } = await svc.from(TABLE).insert(row).select("*").single();
  return error || !data ? { ok: false, error: "Could not save the pause." } : { ok: true, pause: data as PauseRow, changed: false };
}

/* ── Cancel ───────────────────────────────────────────────────────────── */
export async function cancelPause(svc: Svc, campaignId: string, who: string, deps: Deps = {}): Promise<{ ok: true; turnedOn: boolean; note?: string } | { ok: false; error: string }> {
  const now = deps.now ?? Date.now();
  const { data: open } = await svc.from(TABLE).select("*").eq("campaign_id", campaignId).in("status", OPEN).limit(1);
  const cur = (open?.[0] as PauseRow | undefined) ?? null;
  if (!cur) return { ok: false, error: "There is no pause set for this campaign." };
  let turnedOn = false;
  let note: string | undefined;
  if (cur.status === "paused") {
    /* Cancel during the pause = turn it back on now. */
    const r = await sw(deps)(svc, { campaignId: cur.campaign_id, accountId: cur.account_id, to: "ACTIVE", client: cur.client ?? "", who: `${who} (cancel pause)`, ...(cur.sheet_row != null ? { sheetRow: cur.sheet_row } : {}) });
    if (!r.ok) {
      await svc.from(TABLE).update({ history: hist(cur, { what: "cancel failed: could not turn it back on", by: who, detail: r.error }, now), updated_at: new Date(now).toISOString() }).eq("id", cur.id);
      return { ok: false, error: `Could not turn it back on, so the pause stays: ${r.error}` };
    }
    turnedOn = !r.same;
    if (r.same) note = "It was already on.";
  }
  await svc.from(TABLE).update({
    status: "cancelled", ...(cur.status === "paused" ? { on_at: new Date(now).toISOString() } : {}), updated_at: new Date(now).toISOString(),
    history: hist(cur, { what: cur.status === "paused" ? (turnedOn ? "cancelled: turned back on now" : "cancelled (it was already on)") : "cancelled before the off day", by: who }, now),
  }).eq("id", cur.id);
  await resolveAlerts(svc, cur.id, `cancelled by ${who}`);
  return { ok: true, turnedOn, note };
}

/* ── Alerts box helpers ───────────────────────────────────────────────── */
async function openAlert(svc: Svc, p: PauseRow, step: "off" | "on", error: string): Promise<boolean> {
  const key = `pause:${p.id}:${step}`;
  const { data: existing } = await svc.from("alerts").select("id").eq("type", ALERT_TYPE).eq("source_key", key).eq("status", "open").limit(1);
  const title = step === "on"
    ? `🔴 Could not turn "${p.campaign_name ?? p.campaign_id}" back ON after the pause — ${p.client ?? ""}`
    : `🔴 Could not turn "${p.campaign_name ?? p.campaign_id}" OFF for the pause — ${p.client ?? ""}`;
  const detail = `${error} We try again every 30 minutes.${step === "on" ? " Please turn it on by hand on the Performance tab." : ""}`;
  if (existing?.length) { await svc.from("alerts").update({ detail }).eq("id", existing[0].id); return false; }
  await svc.from("alerts").insert({ type: ALERT_TYPE, severity: "high", title: title.slice(0, 300), detail, source_key: key, meta: { pause: p.id, campaign: p.campaign_id, step } });
  return true;
}
async function resolveAlerts(svc: Svc, pauseId: number, by: string) {
  await svc.from("alerts").update({ status: "resolved", resolved_by: by, resolved_at: new Date().toISOString() })
    .eq("type", ALERT_TYPE).in("source_key", [`pause:${pauseId}:off`, `pause:${pauseId}:on`]).eq("status", "open");
}

/* ── The 30-minute timer ──────────────────────────────────────────────── */
export type RunResult = { checked: number; off: number; on: number; endedByHand: number; failed: number; texts: number; errors: string[] };
export async function runPauses(svc: Svc, deps: Deps = {}): Promise<RunResult> {
  const now = deps.now ?? Date.now();
  const res: RunResult = { checked: 0, off: 0, on: 0, endedByHand: 0, failed: 0, texts: 0, errors: [] };
  const { data, error } = await svc.from(TABLE).select("*").in("status", OPEN).order("id");
  if (error) { res.errors.push(`read: ${error.message}`); return res; }
  const text = async (m: string) => { const e = await nt(deps)(svc, m); if (e) res.errors.push(`text: ${e}`); else res.texts++; };

  for (const p of (data ?? []) as PauseRow[]) {
    res.checked++;
    const name = `"${p.campaign_name ?? p.campaign_id}"`;
    const who = `pause timer (set by ${p.set_by})`;
    const base = { campaignId: p.campaign_id, accountId: p.account_id, client: p.client ?? "", who, ...(p.sheet_row != null ? { sheetRow: p.sheet_row } : {}) };
    const offMs = at8(p.off_on, p.tz);
    const onMs = at8(p.back_on, p.tz);
    const iso = new Date(now).toISOString();
    try {
      if (p.status === "scheduled") {
        if (now < offMs) continue;
        if (now >= onMs) {
          /* The pause ended before it could ever turn the campaign off (Facebook refused the whole time). */
          await svc.from(TABLE).update({ status: "done", updated_at: iso, history: hist(p, { what: "ended: the back-on day came before we could turn it off; left as it is" }, now) }).eq("id", p.id);
          await resolveAlerts(svc, p.id, "system (pause ended)");
          await text(`${p.client}: the pause for ${name} ended before we could ever turn it off, so nothing changed. Pause closed.`);
          continue;
        }
        const r = await sw(deps)(svc, { ...base, to: "PAUSED" });
        if (r.ok) {
          await svc.from(TABLE).update({
            status: "paused", was_off_already: !!r.same, off_at: iso, tries: 0, last_error: null, updated_at: iso,
            history: hist(p, { what: r.same ? "start day: it was already off, left off" : "turned off", detail: `Facebook says ${r.now}` }, now),
          }).eq("id", p.id);
          await resolveAlerts(svc, p.id, "system (turned off)");
          res.off++;
          await text(r.same
            ? `⏸ ${p.client}: ${name} was already off on ${mmdd(p.off_on)}, so we left it off. It will be turned back on ${mmdd(p.back_on)}, 8:00 AM her time.`
            : `⏸ ${p.client}: ${name} turned off as planned (${mmdd(p.off_on)}, 8:00 AM her time). Back on ${mmdd(p.back_on)}.`);
        } else {
          res.failed++;
          await svc.from(TABLE).update({ tries: p.tries + 1, last_error: r.error, updated_at: iso, history: hist(p, { what: "could not turn off", detail: r.error }, now) }).eq("id", p.id);
          if (await openAlert(svc, p, "off", r.error)) await text(`🔴 ${p.client}: could NOT turn ${name} off for the pause. ${r.error} We try again every 30 min.`);
        }
        continue;
      }

      /* status === "paused" */
      if (now < onMs) {
        /* During the pause: did someone turn it back on by hand? Then we stop and tell him. */
        const s = await rd(deps)(p.campaign_id);
        if (s.ok && s.status === "ACTIVE") {
          await svc.from(TABLE).update({ status: "ended_by_hand", updated_at: iso, history: hist(p, { what: "someone turned it back on during the pause; we did not turn it off again" }, now) }).eq("id", p.id);
          await resolveAlerts(svc, p.id, "system (turned on by hand)");
          res.endedByHand++;
          await text(`ℹ️ ${p.client}: ${name} was turned back ON by someone else during the pause. We did not turn it off again. The pause is ended.`);
        }
        continue;
      }
      const hadAlert = p.tries > 0;
      const r = await sw(deps)(svc, { ...base, to: "ACTIVE" });
      if (r.ok) {
        await svc.from(TABLE).update({
          status: "done", on_at: iso, tries: 0, last_error: null, updated_at: iso,
          history: hist(p, { what: r.same ? "back-on day: it was already on" : "turned back on", detail: `Facebook says ${r.now}` }, now),
        }).eq("id", p.id);
        await resolveAlerts(svc, p.id, "system (back on)");
        res.on++;
        await text(r.same
          ? `▶ ${p.client}: ${name} was already on when the pause ended (${mmdd(p.back_on)}). Nothing to do.`
          : `▶ ${p.client}: ${name} is back on (${mmdd(p.back_on)}, ${hadAlert ? "after a retry" : "8:00 AM her time"}).`);
      } else {
        res.failed++;
        await svc.from(TABLE).update({ tries: p.tries + 1, last_error: r.error, updated_at: iso, history: hist(p, { what: "could not turn back on", detail: r.error }, now) }).eq("id", p.id);
        if (await openAlert(svc, p, "on", r.error)) await text(`🔴 ${p.client}: could NOT turn ${name} back on. ${r.error} Please turn it on by hand. We try again every 30 min.`);
      }
    } catch (e) {
      res.errors.push(`pause ${p.id}: ${e instanceof Error ? e.message : "failed"}`);
    }
  }
  return res;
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
