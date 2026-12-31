import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { getSurveyFieldMap, locationTimezone, parseReservedTime, wallToIso } from "@/lib/onebox";
import { eligibleFunnels, hasPaidTag, isTest, readContact, type PickFunnel, type PickLead } from "@/lib/pick-email";
import { lowerTags } from "@/lib/pick-sms";
import { loadDirectory } from "@/lib/closebot-coverage";
import { AGENCY_LOCATION } from "@/lib/ask-conversations";
import { hasGoodbyeTag } from "@/lib/goodbye-detect";
import { STOP_TAGS, appointmentsOf, DEAD_APPT, AI_HOLD } from "@/lib/rebook-sms";
import { slotStillFree } from "@/lib/slot-still-free";
import { fileAlert } from "@/lib/alerts";

/* ── 3 real open times for the AI (#337 / INBOX 427, owner 12/31/2026) ──────
   The AI (CloseBot) kept texting leads "Your Monday, Dec 28 … time isn't
   booked yet" days after Dec 28: it copies the saved "Reserved appointment
   time" on her contact. Owner: "will it offer 3 different availability
   options instead?" — yes. Every 15 minutes, for a lead whose saved time
   has passed or is no longer open on the studio's calendar, this:
     1. empties her "Reserved appointment time" field (nothing stale to copy),
     2. writes 3 real open times — 3 different days, daytime only — read from
        the studio's live calendar (GHL free-slots, the same list the booking
        page shows) into her "Next Open Times" field.
   The AI's words (Chloe's part) then offer only those 3. It never texts.
   Scope: V3 studios on the Clients list, live; never Alluring, Yeni, V1, the
   do-not-change list (app_settings address_check_skip), B2B or internal
   funnels, a paid / booked / stopped / goodbye lead, or a test lead.
   Switch: app_settings "open_times_field" = { enabled, versions }. Missing or
   enabled=false → the timed run does nothing at all; a dry run (asked for by
   hand) reads and reports, writes nothing. A test
   run may name Demo contacts (testContacts + testSlugs) and writes only them. */

export const SWITCH_KEY = "open_times_field";
export const FIELD_NAME = "Next Open Times";
const SKIP_KEY = "address_check_skip";
/** Owner: no changes in these studios, ever (11/22/2026), even if a list is wrong. */
const NEVER_LOCS = new Set(["dYwyxDQHMeVYzdEkste0" /* Alluring */, "bfrgIDvy4mFHwaQ2TOOq" /* Yeni */]);
const LOOK_BACK_MS = 21 * 86_400_000;  // picks from the last 3 weeks: the AI is still chatting with them
const AHEAD_DAYS = 21;                 // look this far for 3 open days
export const DAY_FROM = 9, DAY_TO = 18; // daytime by the studio's clock (Demo lists 1 AM slots)
const MAX_PER_RUN = 60;
const DAY = 86_400_000;
const LEAD_COLS = "id, slug, location_id, ghl_contact_id, ghl_status, full_name, phone, picked_time_at, slot_iso, paid_at, created_at, ghl_appointment_id, answers";

/** Wall clock of an offset ISO ("2027-01-07T10:30:00-05:00") without moving it to UTC. */
const wall = (iso: string) => { const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? { ymd: `${m[1]}-${m[2]}-${m[3]}`, h: +m[4], min: +m[5], y: +m[1], mo: +m[2], d: +m[3] } : null; };

export function fmtOpenTime(iso: string): string {
  const w = wall(iso);
  if (!w) return iso;
  const day = new Date(Date.UTC(w.y, w.mo - 1, w.d)).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  return `${day} at ${((w.h + 11) % 12) + 1}:${String(w.min).padStart(2, "0")} ${w.h < 12 ? "AM" : "PM"}`;
}

/** From a free-slots answer: the first daytime opening on each of the next 3 days that have one, after `now`. */
export function pickThreeDays(slots: string[], now: number): string[] {
  const out: string[] = []; const days = new Set<string>();
  const sorted = [...slots].filter((s) => Date.parse(s) > now + 2 * 3600_000).sort((a, b) => Date.parse(a) - Date.parse(b));
  for (const s of sorted) {
    const w = wall(s);
    if (!w || days.has(w.ymd) || w.h < DAY_FROM || w.h >= DAY_TO) continue;
    days.add(w.ymd); out.push(s);
    if (out.length === 3) break;
  }
  return out;
}

/** The field text the AI reads: "Thursday, January 7 at 10:00 AM; Friday, … ; Saturday, …". */
export const openTimesText = (isos: string[]) => isos.map(fmtOpenTime).join("; ");

export type Change = { contactId: string; slug: string; locationId: string; name: string; why: "passed" | "taken"; oldTime: string; clearReserved: boolean; times: string[]; text: string };
export type Failed = { contactId: string; slug: string; why: string };
export type Run = { enabled: boolean; dryRun: boolean; checked: number; wouldChange: number; changed: number; failed: Failed[]; changes: Change[]; skipped: Record<string, number>; studios: number; errors: string[] };

type Svc = SupabaseClient;

async function freeSlotList(calendarId: string, token: string, now: number): Promise<string[] | null> {
  try {
    const r = await fetch(`https://services.leadconnectorhq.com/calendars/${encodeURIComponent(calendarId)}/free-slots?startDate=${now}&endDate=${now + AHEAD_DAYS * DAY}`, {
      headers: { Authorization: `Bearer ${token}`, Version: "2021-04-15", Accept: "application/json" },
    });
    if (!r.ok) return null;
    const j = (await r.json()) as Record<string, { slots?: string[] }>;
    const out: string[] = [];
    for (const [k, v] of Object.entries(j)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Array.isArray(v?.slots)) out.push(...v.slots);
    return out;
  } catch { return null; }
}

async function findOrMakeField(loc: string, token: string, make: boolean): Promise<{ id: string; made: boolean } | null> {
  const H = { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json", "Content-Type": "application/json" };
  const r = await fetch(`https://services.leadconnectorhq.com/locations/${loc}/customFields`, { headers: H }).catch(() => null);
  if (!r || !r.ok) return null;
  const f = (((await r.json()) as { customFields?: { id?: string; name?: string }[] }).customFields ?? []).find((x) => String(x.name ?? "").trim().toLowerCase() === FIELD_NAME.toLowerCase());
  if (f?.id) return { id: f.id, made: false };
  if (!make) return { id: "", made: false };
  const c = await fetch(`https://services.leadconnectorhq.com/locations/${loc}/customFields`, { method: "POST", headers: H, body: JSON.stringify({ name: FIELD_NAME, dataType: "TEXT", model: "contact" }) }).catch(() => null);
  if (!c || !c.ok) return null;
  const id = (((await c.json()) as { customField?: { id?: string } }).customField?.id) ?? null;
  return id ? { id, made: true } : null;
}

export async function runOpenTimesField(svc: Svc, opts: { dryRun?: boolean; now?: number; testContacts?: string[]; testSlugs?: string[]; limit?: number } = {}): Promise<Run> {
  const now = opts.now ?? Date.now();
  const { data: sw } = await svc.from("app_settings").select("value").eq("key", SWITCH_KEY).maybeSingle();
  const s = (sw?.value ?? {}) as { enabled?: boolean; versions?: string[] };
  const testMode = !!opts.testContacts?.length && !!opts.testSlugs?.length;
  const res: Run = { enabled: s.enabled === true, dryRun: false, checked: 0, wouldChange: 0, changed: 0, failed: [], changes: [], skipped: {}, studios: 0, errors: [] };
  // Writes only when switched on, or in a test run that names Demo contacts. Everything else is a dry run.
  res.dryRun = !!opts.dryRun || (!res.enabled && !testMode);
  if (!res.enabled && !testMode && !opts.dryRun) return res; // off: the timed run reads nothing
  const skip = (why: string) => { res.skipped[why] = (res.skipped[why] ?? 0) + 1; };

  // ── Studios ──
  let funnels = await eligibleFunnels(svc, ["noPickSms"]);
  const testSlugs = new Set(opts.testSlugs ?? []);
  if (testMode) {
    const { data } = await svc.from("onebox_clients").select("slug, location_id, client_name, status, config, extras").in("slug", [...testSlugs]);
    funnels = new Map(((data ?? []) as PickFunnel[]).map((f) => [f.slug, f]));
  }
  const { data: skipRow } = await svc.from("app_settings").select("value").eq("key", SKIP_KEY).maybeSingle();
  if (!skipRow || !Array.isArray(skipRow.value)) { res.errors.push(`app_settings ${SKIP_KEY} missing — nothing written`); res.dryRun = true; }
  const skipLocs = new Set<string>([...NEVER_LOCS, ...((Array.isArray(skipRow?.value) ? skipRow!.value : []) as string[])]);
  const versions = new Set((s.versions ?? ["v3"]).map((v) => v.toLowerCase().replace(/[^a-z0-9.]/g, "")));
  const dir = await loadDirectory(svc);
  const studioOk = (loc: string) => {
    const c = dir.byLocation.get(loc)?.client;
    return !!c && c.status.toLowerCase() === "live" && versions.has(c.version.toLowerCase().replace(/[^a-z0-9.]/g, ""));
  };

  // ── Her rows: picked in the last 3 weeks, unpaid, not booked by our page ──
  let q = svc.from("onebox_leads").select(LEAD_COLS).gte("picked_time_at", new Date(now - LOOK_BACK_MS).toISOString())
    .not("ghl_contact_id", "is", null).not("slot_iso", "is", null).is("paid_at", null).is("ghl_appointment_id", null);
  if (testMode) q = q.in("ghl_contact_id", opts.testContacts!);
  const { data: rows, error } = await q.order("picked_time_at", { ascending: false }).limit(2000);
  if (error) { res.errors.push(`lead rows: ${error.message}`); return res; }
  const byContact = new Map<string, PickLead[]>();
  for (const l of (rows ?? []) as PickLead[]) {
    const f = funnels.get(l.slug);
    if (!f) { skip("funnel_off"); continue; }
    byContact.set(String(l.ghl_contact_id), [...(byContact.get(String(l.ghl_contact_id)) ?? []), l]);
  }

  const toks = new Map<string, string | null>(); const tzs = new Map<string, string>(); const slotsByCal = new Map<string, string[] | null>(); const fields = new Map<string, string | null>();
  const studios = new Set<string>(); const madeNow = new Set<string>();
  /* Up to MAX_PER_RUN contacts a run. The rest are not starved: each run
     starts one page further on (pages turn every 15 minutes), so a few
     hundred leads are all looked at within a couple of hours. */
  const all = [...byContact.entries()];
  const per = opts.limit ?? MAX_PER_RUN;
  const pages = Math.max(1, Math.ceil(all.length / per));
  const page = testMode ? 0 : Math.floor(now / (15 * 60_000)) % pages;
  const ordered = [...all.slice(page * per), ...all.slice(0, page * per)];
  for (const [cid, list] of ordered) {
    if (res.checked >= per) { skip("next_run"); continue; }
    const newest = list[0];
    const loc = String(newest.location_id), f = funnels.get(newest.slug)!;
    const test = testSlugs.has(newest.slug);
    if (!test) {
      if (skipLocs.has(loc)) { skip("never_change_list"); continue; }
      if (loc === AGENCY_LOCATION) { skip("agency"); continue; }
      if (!studioOk(loc)) { skip("not_v3_or_not_live"); continue; }
      if (list.some((r) => isTest(r))) { skip("test_lead"); continue; }
    }
    if (list.some((r) => (r.answers ?? {} as Record<string, unknown>).disqualified)) { skip("disqualified"); continue; }
    const calendarId = String((f.config ?? {}).calendarId ?? "");
    if (!calendarId) { skip("no_calendar"); continue; }
    if (!toks.has(loc)) toks.set(loc, (await getAppLocationToken(loc).catch(() => ({ token: undefined }))).token ?? null);
    const tok = toks.get(loc);
    if (!tok) { res.errors.push(`${newest.slug}: no token`); continue; }
    if (!tzs.has(loc)) tzs.set(loc, await locationTimezone(loc, tok));
    const tz = tzs.get(loc)!;
    if (!tz) { res.errors.push(`${newest.slug}: time zone unknown`); continue; }
    res.checked++;
    const cr = await readContact(tok, cid);
    if (cr.kind !== "ok") { skip(cr.kind === "gone" ? "contact_gone" : "contact_unreadable"); continue; }
    const c = cr.c;
    const tags = lowerTags(c);
    if (hasPaidTag(c)) { skip("paid"); continue; }
    if (hasGoodbyeTag(tags) || tags.some((t) => STOP_TAGS.includes(t))) { skip("stopped"); continue; }
    const ap = await appointmentsOf(tok, cid, tz);
    if (!ap) { skip("appointments_unreadable"); continue; }
    if (ap.some((a) => !DEAD_APPT.has(a.status) && a.status !== AI_HOLD)) { skip("booked"); continue; }
    if (ap.some((a) => a.status === AI_HOLD && a.startMs > now)) { skip("ai_hold_ahead"); continue; } // the AI holds a time for her
    // Her saved time: the reserved field if it parses, else her page pick.
    const fm = await getSurveyFieldMap(loc, tok);
    const cf = ((c.customFields as { id?: string; value?: unknown }[] | undefined) ?? []);
    const rf = fm.reserved_time ? cf.find((x) => x.id === fm.reserved_time) : undefined;
    const reservedWall = rf?.value ? parseReservedTime(String(rf.value)) : "";
    const reservedIso = reservedWall ? wallToIso(reservedWall, tz) : "";
    const savedIso = reservedIso || String(newest.slot_iso);
    const savedMs = Date.parse(savedIso);
    if (!Number.isFinite(savedMs)) { skip("no_time"); continue; }
    let why: "passed" | "taken";
    if (savedMs <= now) why = "passed";
    else {
      const free = await slotStillFree(calendarId, savedIso, tok);
      if (free !== false) { skip(free === null ? "calendar_unreadable" : "time_still_open"); continue; }
      why = "taken";
    }
    if (!slotsByCal.has(calendarId)) slotsByCal.set(calendarId, await freeSlotList(calendarId, tok, now));
    const slots = slotsByCal.get(calendarId);
    if (!slots) { skip("calendar_unreadable"); continue; }
    const times = pickThreeDays(slots, now);
    if (!times.length) { skip("no_open_days"); continue; }
    const text = openTimesText(times);
    if (!fields.has(loc)) {
      const got = await findOrMakeField(loc, tok, !res.dryRun);
      fields.set(loc, got?.id ?? null);
      if (got?.made) madeNow.add(loc);
    }
    const fid = fields.get(loc);
    const current = fid ? String(cf.find((x) => x.id === fid)?.value ?? "") : "";
    const clearReserved = !!(rf?.value && fm.reserved_time);
    if (current === text && !clearReserved) { skip("already_up_to_date"); continue; }
    const ch: Change = { contactId: cid, slug: newest.slug, locationId: loc, name: String(newest.full_name ?? ""), why, oldTime: savedIso, clearReserved, times, text };
    res.wouldChange++; studios.add(loc);
    res.changes.push(ch);
    if (res.dryRun) continue;
    if (!fid) { res.errors.push(`${newest.slug}: could not find or make the "${FIELD_NAME}" field`); continue; }
    if (madeNow.has(loc)) { madeNow.delete(loc); await sleep(FRESH_FIELD_WAIT_MS); } // a field made a moment ago drops values (12/31 first run)
    const w = await writeAndCheck(cid, tok, fid, text, clearReserved ? fm.reserved_time! : null);
    if (w !== "ok") { res.failed.push({ contactId: cid, slug: newest.slug, why: w }); res.errors.push(`${newest.slug}/${cid}: ${w}`); continue; }
    res.changed++;
  }
  res.studios = studios.size;
  if (!res.dryRun && !testMode) await failAlarm(svc, res);
  return res;
}

// ── Write, then read back (Max 12/31: the first live run counted 2 writes that GHL dropped) ──
const G = "https://services.leadconnectorhq.com";
export const FRESH_FIELD_WAIT_MS = 3_000;
export const FAIL_ALARM_AT = 3; // this many lost writes in one run → Alerts box
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Fetch = typeof fetch;

/** True when her contact really holds the 3 times (and the old saved time is gone, when we emptied it). */
export function writeLanded(contact: { customFields?: { id?: string; value?: unknown }[] } | null | undefined, fieldId: string, text: string, reservedId: string | null): boolean {
  if (!contact) return false;
  const v = (id: string) => String((contact.customFields ?? []).find((x) => x.id === id)?.value ?? "");
  return v(fieldId) === text && (!reservedId || v(reservedId) === "");
}

/** Save, read her contact back, try once more if the values are not there. "ok" or why it failed. */
export async function writeAndCheck(cid: string, tok: string, fieldId: string, text: string, reservedId: string | null, f: Fetch = fetch, wait = sleep): Promise<string> {
  const H = { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json", "Content-Type": "application/json" };
  const body = JSON.stringify({ customFields: [{ id: fieldId, value: text }, ...(reservedId ? [{ id: reservedId, value: "" }] : [])] });
  let why = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt === 2) await wait(3_000);
    const pu = await f(`${G}/contacts/${cid}`, { method: "PUT", headers: H, body }).catch(() => null);
    if (!pu || !pu.ok) { why = `save refused (${pu?.status ?? "no answer"})`; continue; }
    await wait(1_500);
    const g = await f(`${G}/contacts/${cid}`, { headers: H }).catch(() => null);
    if (!g || !g.ok) { why = `read-back failed (${g?.status ?? "no answer"})`; continue; }
    const c = ((await g.json().catch(() => ({}))) as { contact?: { customFields?: { id?: string; value?: unknown }[] } }).contact;
    if (writeLanded(c, fieldId, text, reservedId)) return "ok";
    why = "saved but the values are not on her contact";
  }
  return `${why}, after 2 tries`;
}

/** Many lost writes in one run → one Alerts box; it closes by itself on the next run that writes with none lost. */
async function failAlarm(svc: Svc, res: Run): Promise<void> {
  const key = "open-times-write";
  if (res.failed.length >= FAIL_ALARM_AT) {
    await fileAlert(svc, {
      type: "open_times_write", severity: "medium", source_key: key, resurfaceAfterDays: 1,
      title: `3 open times: ${res.failed.length} of ${res.failed.length + res.changed} saves did not land on the contact`,
      detail: `The job that gives the AI 3 real open times saved values that were not there when read back. Those leads may still see an old date. ${res.failed.slice(0, 10).map((x) => `${x.slug}/${x.contactId}: ${x.why}`).join(" · ")}`,
      meta: { failed: res.failed.slice(0, 50), changed: res.changed },
    }).catch(() => undefined);
  } else if (res.changed > 0 && res.failed.length === 0) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (next run saved every contact)", resolved_at: new Date().toISOString() })
      .eq("type", "open_times_write").eq("source_key", key).eq("status", "open");
  }
}
