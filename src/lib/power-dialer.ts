import { waitUntil } from "@vercel/functions";
import { getAppLocationToken } from "@/lib/ghl-app";
import { AREA_ZONE, ZONE_TZ } from "@/lib/dialer-areacodes";
import { createServiceClient } from "@/lib/supabase/server";

// Power dialer (owner 11/14/2026): call lists for the setter and the closer,
// built LIVE from the 💸 SALES PIPELINE stages in the main GHL sub-account.
// Calling itself happens in GHL's own one-at-a-time dialer (Conversations →
// Manual Actions): "Start" enrolls the ticked contacts into that person's
// "Power Dialer" workflow, whose only step is a Manual Action → Call. Calls
// therefore go out from our GHL numbers, are recorded, and fire the existing
// call workflows exactly like a normal call.

export const LOC = process.env.GHL_LOCATION_ID || "SfpNMJ5YU9lBkxss47lK";
export const BASE = "https://services.leadconnectorhq.com";
const DEMO_CALENDARS = ["8N5925C8NxX7E0Cbw1oF", "RP7VFqOadCAfpKAfwM9F"];

export type DialerListKey = "discovery_noshow" | "demo_noshow" | "showed_no_close" | "followup" | "demo_no_update";

/** Which stage feeds each list, and whose list it is. Stage names are matched
 *  loosely (emoji + spacing stripped) so a renamed emoji doesn't break it. */
export const DIALER_LISTS: Record<DialerListKey, { label: string; side: "setter" | "closer"; stage: RegExp }> = {
  discovery_noshow: { label: "Discovery no-shows", side: "setter", stage: /discovery no show/ },
  demo_noshow: { label: "Demo no-shows", side: "setter", stage: /demo no show/ },
  showed_no_close: { label: "Showed, didn't close", side: "closer", stage: /showed didn t close/ },
  followup: { label: "Follow-up", side: "closer", stage: /didn t close follow up/ },
  demo_no_update: { label: "Demo done, no update", side: "closer", stage: /demo booked/ },
};

/** The two daily call windows, Pacific time (from 7,021 team calls in 2026:
 *  pick-up ≈24% from 9 AM–8 PM lead-local, 8–17% before 9 AM). */
export const CALL_WINDOWS = [
  { label: "Window 1", start: "10:00", end: "12:00" },
  { label: "Window 2", start: "14:30", end: "16:30" },
];
/** Lead-local hours we call in: 9:00 to 19:59. */
export const LOCAL_OK_FROM = 9;
export const LOCAL_OK_TO = 20;

export type DialerRow = {
  contactId: string;
  name: string;
  phone: string;
  email?: string;
  zone?: string;          // E/C/M/A/P/K/H
  tz?: string;
  stageAt?: string;       // when the card moved into this stage (ISO)
  demoAt?: string;        // demo appointment time, Pacific ("YYYY-MM-DD HH:MM:SS")
  assignedTo?: string;    // GHL user name
  lastCallAt?: string;    // last OUTBOUND call attempt (ISO), last 45 days
  lastTalkAt?: string;    // last call ≥60 s either way (ISO), last 45 days
  calls45?: number;       // outbound attempts in the last 45 days
  tags: string[];
};

export type DialerData = {
  lists: Record<DialerListKey, DialerRow[]>;
  users: Array<{ id: string; name: string }>;
  builtAt: string;
};

type Opp = {
  contactId?: string; assignedTo?: string; lastStageChangeAt?: string | null; updatedAt?: string; createdAt?: string; status?: string;
  contact?: { id?: string; name?: string; phone?: string; email?: string; tags?: string[] };
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export function zoneForPhone(phone: string): string | undefined {
  const d = phone.replace(/\D/g, "");
  if (d.length !== 11 || d[0] !== "1") return undefined;
  return AREA_ZONE[d.slice(1, 4)];
}

export async function token(): Promise<Record<string, string>> {
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error || "Could not mint a GHL location token");
  return { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" };
}

export async function getJson<T>(url: string, H: Record<string, string>, signal?: AbortSignal): Promise<T> {
  // 5 tries, waits 1.5 s → 7.5 s (12/29/2026: "GHL rate limit" broke list refreshes while a Start was running).
  for (let i = 0; i < 5; i++) {
    const r = await fetch(url, { headers: H, cache: "no-store", signal });
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 1500 * (i + 1))); continue; }
    if (!r.ok) throw new Error(`GHL ${r.status} on ${url.split("?")[0].replace(BASE, "")}`);
    return (await r.json()) as T;
  }
  throw new Error("GHL rate limit");
}

async function stageOpps(H: Record<string, string>, pipelineId: string, stageId: string, max: number, signal: AbortSignal): Promise<Opp[]> {
  const out: Opp[] = [];
  let url: string | null = `${BASE}/opportunities/search?location_id=${LOC}&pipeline_id=${pipelineId}&pipeline_stage_id=${stageId}&status=open&limit=100`;
  while (url && out.length < max) {
    const r: { opportunities?: Opp[]; meta?: { nextPageUrl?: string | null } } = await getJson(url, H, signal);
    out.push(...(r.opportunities ?? []));
    url = r.opportunities?.length ? (r.meta?.nextPageUrl ?? null) : null;
  }
  return out;
}

/** One call from GHL's call history (both directions). */
type CallRec = { id: string; contactId: string; at: string; outbound: boolean; talked: boolean };
const CALL_DAYS = 45;
/** A call's length is written after it ends, so the newest few hours are
 *  always read again (and replace the saved copy of those calls). */
const CALL_OVERLAP_MS = 3 * 3_600_000;

/** A signal that fires when `parent` does or after `ms`. `done()` clears the timer. */
function withTimeout(parent: AbortSignal, ms: number): { signal: AbortSignal; done: () => void } {
  const ctl = new AbortController();
  const stop = () => ctl.abort(parent.reason);
  if (parent.aborted) ctl.abort(parent.reason); else parent.addEventListener("abort", stop, { once: true });
  const t = setTimeout(() => ctl.abort(new Error("GHL page took too long")), ms);
  return { signal: ctl.signal, done: () => { clearTimeout(t); parent.removeEventListener("abort", stop); } };
}
/** A call-history page may run this long past the reading budget. */
const PAGE_GRACE_MS = 45_000;

/** Last 45 days of calls from GHL's message export (newest first).
 *  GHL's export can take up to a minute for ONE page (seen 11/30/2026) and the
 *  full 45 days is ~16 pages, so the history is kept in the saved copy:
 *  1) newest pass: only the calls since the saved copy's newest one (minus
 *     the overlap) — usually one page;
 *  2) older pass: while the saved history does not yet reach back 45 days
 *     (`from`), keep reading older pages (endDate = from) until it does or the
 *     time runs out. Each refresh carries on where the last one stopped.
 *  `from` = the oldest time the history is complete from. */
async function syncCalls(
  H: Record<string, string>, prev: CallRec[] | null, prevFrom: string | null, signal: AbortSignal, stopReadingAt: number,
): Promise<{ calls: CallRec[]; from: string; complete: boolean }> {
  const since = Date.now() - CALL_DAYS * 86_400_000;
  type Msg = { id?: string; contactId?: string; dateAdded?: string; direction?: string; messageType?: string; meta?: { call?: { duration?: number } } };
  const add = (into: Map<string, CallRec>, ms: Msg[]) => {
    for (const m of ms) {
      if (!m.id || !m.contactId || !m.dateAdded) continue;
      if (m.messageType !== "TYPE_CALL" && m.messageType !== "TYPE_CAMPAIGN_CALL") continue;
      into.set(m.id, { id: m.id, contactId: m.contactId, at: m.dateAdded, outbound: m.direction === "outbound", talked: (m.meta?.call?.duration ?? 0) >= 60 });
    }
  };
  /** Pages newest → older (optionally only up to `endIso`) until older than
   *  `stopAt`, the end of the history, or out of time. */
  const readBack = async (into: Map<string, CallRec>, stopAt: number, endIso: string | null) => {
    let cursor: string | null = null;
    let oldest = endIso ? Date.parse(endIso) : Date.now();
    for (let page = 0; page < 40; page++) {
      // Out of time: keep what was read; the next refresh carries on.
      if (page > 0 && Date.now() > stopReadingAt) return { reached: false, oldest };
      // Each page has its own time limit (ends well before the whole refresh's
      // limit), so one very slow page can not cost the pages already read.
      const page$ = withTimeout(signal, Math.max(15_000, stopReadingAt + PAGE_GRACE_MS - Date.now()));
      let r: { messages?: Msg[]; nextCursor?: string };
      try {
        r = await getJson(
          `${BASE}/conversations/messages/export?locationId=${LOC}&channel=Call&limit=100${endIso ? `&endDate=${encodeURIComponent(endIso)}` : ""}${cursor ? `&cursor=${cursor}` : ""}`, H, page$.signal);
      } catch (e) {
        if (page$.signal.aborted) return { reached: false, oldest };
        throw e;
      } finally { page$.done(); }
      const ms = r.messages ?? [];
      add(into, ms);
      if (ms.length) oldest = Math.min(oldest, Date.parse(ms[ms.length - 1].dateAdded ?? "") || oldest);
      if (!ms.length || !r.nextCursor) return { reached: true, oldest: Math.min(oldest, stopAt) }; // start of the history
      if (oldest < stopAt) return { reached: true, oldest };
      cursor = r.nextCursor;
    }
    return { reached: false, oldest };
  };

  const prevOk = (prev ?? []).filter((c) => c && typeof c.id === "string" && typeof c.at === "string" && Date.parse(c.at) >= since);
  const newestPrev = prevOk.reduce((m, c) => Math.max(m, Date.parse(c.at)), 0);
  const all = new Map<string, CallRec>();
  let from: number;

  // 1) Newest pass.
  const fresh = new Map<string, CallRec>();
  if (prevOk.length) {
    const n = await readBack(fresh, Math.max(since, newestPrev - CALL_OVERLAP_MS), null);
    if (n.reached || fresh.size === 0) {
      // Saved calls stay; anything read again wins. (Nothing read at all = GHL
      // too slow this time: keep the saved history, the next refresh reads
      // the newest calls again.)
      for (const c of prevOk) all.set(c.id, c);
      from = prevFrom ? Math.max(since, Date.parse(prevFrom) || since) : since;
    } else {
      // Did not reach the saved part (unknown gap): start over from what was read.
      from = n.oldest;
    }
  } else {
    from = (await readBack(fresh, since, null)).oldest;
  }
  for (const [id, c] of fresh) all.set(id, c);

  // 2) Older pass, while the history does not reach back 45 days yet.
  if (from > since && Date.now() < stopReadingAt) {
    const older = new Map<string, CallRec>();
    const o = await readBack(older, since, new Date(from).toISOString());
    for (const [id, c] of older) if (!all.has(id)) all.set(id, c);
    from = o.oldest;
  }

  from = Math.max(from, since);
  const calls = [...all.values()].filter((c) => Date.parse(c.at) >= since).sort((a, b) => b.at.localeCompare(a.at));
  return { calls, from: new Date(from).toISOString(), complete: from <= since };
}

/** Latest demo appointment per contact over the last 120 days (Pacific). */
async function demoTimes(H: Record<string, string>, signal: AbortSignal): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const end = Date.now() + 30 * 86_400_000, start = Date.now() - 120 * 86_400_000;
  for (const cal of DEMO_CALENDARS) {
    const r = await getJson<{ events?: Array<{ contactId?: string; startTime?: string; appointmentStatus?: string; deleted?: boolean }> }>(
      `${BASE}/calendars/events?locationId=${LOC}&calendarId=${cal}&startTime=${start}&endTime=${end}`, H, signal);
    for (const e of r.events ?? []) {
      if (!e.contactId || !e.startTime || e.deleted || /cancel|invalid/i.test(e.appointmentStatus ?? "")) continue;
      const prev = out.get(e.contactId);
      if (!prev || e.startTime > prev) out.set(e.contactId, e.startTime);
    }
  }
  return out;
}

/** "YYYY-MM-DD HH:MM:SS" in Pacific for now. */
function nowPacific(): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/* Saved list (11/30/2026). Building the lists live took 30–130 s (GHL's call
   history is slow), longer than the server limit, so Jennifer saw a raw error.
   The built lists are now kept in `dialer_cache`: the page opens from that
   copy at once, and a refresh runs in the background (on open when the copy is
   older than 5 min, on ↻ Refresh, and every 10 min by the dialer-refresh job). */
const CACHE_KEY = "lists";
const FRESH_MS = 5 * 60_000;         // older than this → refresh in the background
const LOCK_MS = 6 * 60_000;          // a refresh never runs longer (route limit 300 s)
const BUILD_BUDGET_MS = 240_000;     // stop GHL reads after this, keep the old copy
const CALLS_BUDGET_MS = 150_000;     // stop paging the call history after this (keeps what was read)
const FAIL_BACKOFF_MS = 3 * 60_000;  // after a failed refresh, wait before trying again on page opens

/** Last copy this server read or built (with when it read it). */
let cache: { at: number; data: DialerData } | null = null;

/** Just the GHL users of the agency account (id + name), cached 10 min —
 *  for routes that need to know who is who without building every list. */
let usersCache: { at: number; users: Array<{ id: string; name: string }> } | null = null;
export async function dialerUsers(): Promise<Array<{ id: string; name: string }>> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.data.users;
  if (usersCache && Date.now() - usersCache.at < 10 * 60_000) return usersCache.users;
  const H = await token();
  const r = await getJson<{ users?: Array<{ id: string; name?: string; firstName?: string; lastName?: string }> }>(`${BASE}/users/?locationId=${LOC}`, H);
  const users = (r.users ?? []).map((u) => ({ id: u.id, name: u.name || `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() }));
  usersCache = { at: Date.now(), users };
  return users;
}

/** Build every list from GHL (no saving). `prevCalls` = the saved call history. */
async function buildLists(prevCalls: CallRec[] | null, prevFrom: string | null, signal: AbortSignal): Promise<{ data: DialerData; calls: CallRec[]; callsFrom: string; note: string | null }> {
  const H = await token();
  const callsUntil = Date.now() + CALLS_BUDGET_MS;
  const pipes = await getJson<{ pipelines?: Array<{ id: string; name: string; stages?: Array<{ id: string; name: string }> }> }>(`${BASE}/opportunities/pipelines?locationId=${LOC}`, H, signal);
  const sales = (pipes.pipelines ?? []).find((p) => /sales pipeline/i.test(p.name));
  const journey = (pipes.pipelines ?? []).find((p) => /client journey/i.test(p.name));
  if (!sales) throw new Error("Sales pipeline not found in GHL");

  const usersRes = await getJson<{ users?: Array<{ id: string; name?: string; firstName?: string; lastName?: string }> }>(`${BASE}/users/?locationId=${LOC}`, H, signal);
  const users = (usersRes.users ?? []).map((u) => ({ id: u.id, name: u.name || `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() }));
  const userName = new Map(users.map((u) => [u.id, u.name]));

  const stageFor = (re: RegExp) => (sales.stages ?? []).find((s) => re.test(norm(s.name)));
  const keys = Object.keys(DIALER_LISTS) as DialerListKey[];

  // Everyone with a Client Journey deal is already a client — never dial them
  // from a sales list (any stage there, including paused clients).
  const [oppsByKey, clientOpps, callSync, demos] = await Promise.all([
    Promise.all(keys.map(async (k) => { const st = stageFor(DIALER_LISTS[k].stage); return st ? stageOpps(H, sales.id, st.id, 1500, signal) : []; })),
    journey ? Promise.all((journey.stages ?? []).map((s) => stageOpps(H, journey.id, s.id, 3000, signal))).then((x) => x.flat()) : Promise.resolve([] as Opp[]),
    syncCalls(H, prevCalls, prevFrom, signal, callsUntil),
    demoTimes(H, signal),
  ]);
  const clients = new Set(clientOpps.map((o) => o.contactId).filter(Boolean) as string[]);

  const callInfo = new Map<string, { lastCallAt?: string; lastTalkAt?: string; calls45: number }>();
  for (const c of callSync.calls) {
    const x = callInfo.get(c.contactId) ?? { calls45: 0 };
    if (c.outbound) { x.calls45++; if (!x.lastCallAt || c.at > x.lastCallAt) x.lastCallAt = c.at; }
    if (c.talked && (!x.lastTalkAt || c.at > x.lastTalkAt)) x.lastTalkAt = c.at;
    callInfo.set(c.contactId, x);
  }

  const nowPT = nowPacific();
  const lists = {} as Record<DialerListKey, DialerRow[]>;
  keys.forEach((k, i) => {
    const seen = new Set<string>();
    const rows: DialerRow[] = [];
    for (const o of oppsByKey[i]) {
      const id = o.contactId || o.contact?.id;
      const phone = o.contact?.phone || "";
      if (!id || !phone || seen.has(id) || clients.has(id)) continue;
      const demoAt = demos.get(id);
      // "Demo done, no update" = the card still says Demo - Booked but the
      // demo time has already passed (the team didn't move the card).
      if (k === "demo_no_update" && (!demoAt || demoAt.replace("T", " ").slice(0, 19) >= nowPT)) continue;
      seen.add(id);
      const zone = zoneForPhone(phone);
      const ci = callInfo.get(id);
      rows.push({
        contactId: id,
        name: o.contact?.name || "(no name)",
        phone,
        email: o.contact?.email || undefined,
        zone,
        tz: zone ? ZONE_TZ[zone] : undefined,
        // Old cards have no lastStageChangeAt — fall back to the card's dates.
        stageAt: o.lastStageChangeAt || o.updatedAt || o.createdAt || undefined,
        demoAt: demoAt?.replace("T", " ").slice(0, 19),
        assignedTo: o.assignedTo ? userName.get(o.assignedTo) ?? undefined : undefined,
        lastCallAt: ci?.lastCallAt,
        lastTalkAt: ci?.lastTalkAt,
        calls45: ci?.calls45 ?? 0,
        tags: o.contact?.tags ?? [],
      });
    }
    lists[k] = rows;
  });

  const note = callSync.complete ? null : `Call history read back to ${callSync.from} so far (GHL slow); the next refreshes keep reading`;
  return { data: { lists, users, builtAt: new Date().toISOString() }, calls: callSync.calls, callsFrom: callSync.from, note };
}

type SavedMeta = { built_at: string | null; building_since: string | null; last_error: string | null; last_error_at: string | null; calls_from: string | null };
type Saved = { data: DialerData | null; buildingSince: string | null; failedAt: string | null; failure: string | null; callsFrom: string | null };

/** The saved copy. The small status columns are read every time (so the
 *  "being refreshed" / "last refresh failed" answers are never stale); the big
 *  list is downloaded only when it is newer than this server's memory copy. */
async function readSaved(): Promise<Saved> {
  const svc = createServiceClient();
  const { data: meta, error } = await svc.from("dialer_cache")
    .select("built_at, building_since, last_error, last_error_at, calls_from").eq("key", CACHE_KEY).maybeSingle<SavedMeta>();
  if (error) throw new Error(`Saved list could not be read: ${error.message}`);
  if (!meta) {
    await svc.from("dialer_cache").upsert({ key: CACHE_KEY }, { onConflict: "key", ignoreDuplicates: true });
    return { data: null, buildingSince: null, failedAt: null, failure: null, callsFrom: null };
  }
  let data: DialerData | null = null;
  if (meta.built_at) {
    if (cache && Date.parse(cache.data.builtAt) === Date.parse(meta.built_at)) data = cache.data;
    else {
      const { data: row, error: e2 } = await svc.from("dialer_cache").select("data").eq("key", CACHE_KEY).maybeSingle<{ data: DialerData | null }>();
      if (e2) throw new Error(`Saved list could not be read: ${e2.message}`);
      data = row?.data && row.data.lists && row.data.builtAt ? row.data : null;
      if (data) cache = { at: Date.now(), data };
    }
  }
  // A refresh failed AFTER the last good copy. (A note saved together with a
  // good copy carries that copy's own time, so it never counts as a failure.)
  const failed = !!meta.last_error && !!meta.last_error_at && (!meta.built_at || Date.parse(meta.last_error_at) > Date.parse(meta.built_at));
  return {
    data, buildingSince: meta.building_since,
    failedAt: failed ? meta.last_error_at : null, failure: failed ? meta.last_error : null,
    callsFrom: meta.calls_from,
  };
}

const building = (since: string | null) => !!since && Date.now() - Date.parse(since) < LOCK_MS;

/** Take the refresh lock (one refresh at a time across all servers). */
async function claimRefresh(): Promise<boolean> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - LOCK_MS).toISOString();
  const { data, error } = await createServiceClient().from("dialer_cache")
    .update({ building_since: now.toISOString() })
    .eq("key", CACHE_KEY)
    .or(`building_since.is.null,building_since.lt.${staleBefore}`)
    .select("key");
  if (error) { console.error("dialer refresh lock:", error.message); return false; }
  return (data?.length ?? 0) > 0;
}

/** Rebuild from GHL and save. Call only after claimRefresh() returned true.
 *  On failure the old copy stays and the error is written down. */
async function refreshSaved(): Promise<DialerData> {
  const svc = createServiceClient();
  try {
    const { data: row, error: readErr } = await svc.from("dialer_cache").select("calls, calls_from").eq("key", CACHE_KEY).maybeSingle<{ calls: CallRec[] | null; calls_from: string | null }>();
    // Never treat a failed read as "no saved history" (that would replace the
    // full 45 days with whatever one slow read gets).
    if (readErr) throw new Error(`Saved call history could not be read: ${readErr.message}`);
    const built = await buildLists(Array.isArray(row?.calls) ? row.calls : null, row?.calls_from ?? null, AbortSignal.timeout(BUILD_BUDGET_MS));
    const { error } = await svc.from("dialer_cache").update({
      data: built.data, calls: built.calls, calls_from: built.callsFrom, built_at: built.data.builtAt, building_since: null,
      last_error: built.note, last_error_at: built.note ? built.data.builtAt : null,
    }).eq("key", CACHE_KEY);
    if (error) throw new Error(`Saving the list failed: ${error.message}`);
    cache = { at: Date.now(), data: built.data };
    return built.data;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await svc.from("dialer_cache").update({ building_since: null, last_error: msg.slice(0, 500), last_error_at: new Date().toISOString() }).eq("key", CACHE_KEY);
    throw e;
  }
}

export type DialerServe = {
  data: DialerData | null;
  /** A newer copy is being built right now. */
  refreshing: boolean;
  /** The last refresh failed after this copy was built (null when fine). */
  lastError: string | null;
  /** False while the saved call history does not reach back the full 45 days yet. */
  historyComplete: boolean;
  /** The call history is complete from this time (ISO). */
  callsFrom: string | null;
};

/** The call lists for a page or action.
 *  - "auto": saved copy; refresh in the background when it is older than 5 min
 *    (not again within 3 min of a failed refresh).
 *  - "now":  saved copy; refresh in the background right away (↻ Refresh).
 *  - "never": saved copy only (Start dialer: same rows the person is looking at).
 *  With no saved copy at all (first run), the first refresh runs while waiting.
 *  `data` is null only while that first build is still running elsewhere. */
export async function getDialerData(mode: "auto" | "now" | "never" = "auto"): Promise<DialerServe> {
  const saved = await readSaved();
  const out = (data: DialerData | null, refreshing: boolean): DialerServe => ({
    data, refreshing,
    lastError: refreshing ? null : saved.failure,
    historyComplete: !data || !saved.callsFrom || Date.parse(saved.callsFrom) <= Date.parse(data.builtAt) - CALL_DAYS * 86_400_000 + 3_600_000,
    callsFrom: saved.callsFrom,
  });
  const old = !saved.data || Date.now() - Date.parse(saved.data.builtAt) > FRESH_MS;
  const backoff = !!saved.failedAt && Date.now() - Date.parse(saved.failedAt) < FAIL_BACKOFF_MS;
  const want = mode === "now" || (mode === "auto" && old && !backoff) || (mode === "never" && !saved.data);
  if (!want) return out(saved.data, building(saved.buildingSince));
  if (building(saved.buildingSince) || !(await claimRefresh())) return out(saved.data, true);
  const job = refreshSaved();
  if (!saved.data) return { ...out(await job, false), lastError: null };
  waitUntil(job.catch((e) => console.error("dialer refresh failed:", e instanceof Error ? e.message : e)));
  return out(saved.data, true);
}

/** For the 10-minute job: refresh unless one is already running. */
export async function refreshDialerData(): Promise<{ ok: boolean; skipped?: boolean; builtAt?: string; error?: string }> {
  if (!(await claimRefresh())) return { ok: true, skipped: true };
  try {
    const d = await refreshSaved();
    return { ok: true, builtAt: d.builtAt };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Enroll contacts into a GHL workflow (the person's Power Dialer workflow).
 *  One at a time with a small gap — GHL rate-limits bursts. */
export async function enrollInWorkflow(
  workflowId: string, contactIds: string[], opts: { timeoutMs?: number; tries?: number } = {},
): Promise<{ ok: string[]; failed: Array<{ id: string; error: string }> }> {
  const H = await token();
  const ok: string[] = [], failed: Array<{ id: string; error: string }> = [];
  const tries = opts.tries ?? 3;
  for (const id of contactIds) {
    let done = false;
    for (let i = 0; i < tries && !done; i++) {
      const r = await fetch(`${BASE}/contacts/${id}/workflow/${workflowId}`, {
        method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: "{}",
        ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
      });
      if (r.status === 429) { await new Promise((x) => setTimeout(x, 1500 * (i + 1))); continue; }
      if (r.ok) ok.push(id); else failed.push({ id, error: `${r.status} ${(await r.text()).slice(0, 120)}` });
      done = true;
    }
    if (!done) failed.push({ id, error: "rate limit" });
    await new Promise((x) => setTimeout(x, 120));
  }
  return { ok, failed };
}

/** Take one contact out of a Power Dialer workflow (the lead answered:
 *  no second call, no text). */
export async function removeFromWorkflow(workflowId: string, contactId: string): Promise<{ ok: boolean; error?: string }> {
  const H = await token();
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${BASE}/contacts/${contactId}/workflow/${workflowId}`, { method: "DELETE", headers: { ...H, "Content-Type": "application/json" }, body: "{}" });
    if (r.status === 429) { await new Promise((x) => setTimeout(x, 1200 * (i + 1))); continue; }
    return r.ok ? { ok: true } : { ok: false, error: `${r.status} ${(await r.text()).slice(0, 120)}` };
  }
  return { ok: false, error: "rate limit" };
}

let smsFieldId: string | null = null;
/** The no-answer text we wrote for this lead ("Dialer SMS"). The Autopilot
 *  helper only presses Send when GHL's text box holds exactly this text. */
export async function dialerSmsOf(contactId: string): Promise<string> {
  return (await dialerTextInfo(contactId)).text;
}

/** True when GHL will refuse a text to this contact: all-channel DND, or DND on
 *  SMS (GHL also sets that by itself after a carrier error, e.g. 30005 = dead number). */
export function textsBlocked(c: { dnd?: boolean; dndSettings?: { SMS?: { status?: string } } } | null | undefined): boolean {
  return !!c && (c.dnd === true || c.dndSettings?.SMS?.status === "active");
}

/** The no-answer text + whether GHL will refuse to send it (12/29/2026: one lead
 *  with texts blocked kept the Autopilot on her text task, first in line every time). */
export async function dialerTextInfo(contactId: string): Promise<{ text: string; blocked: boolean }> {
  const H = await token();
  if (!smsFieldId) {
    const r = await getJson<{ customFields?: Array<{ id: string; fieldKey: string }> }>(`${BASE}/locations/${LOC}/customFields`, H);
    smsFieldId = r.customFields?.find((f) => f.fieldKey === "contact.dialer_sms")?.id ?? null;
  }
  const c = (await getJson<{ contact?: { dnd?: boolean; dndSettings?: { SMS?: { status?: string } }; customFields?: Array<{ id: string; value?: unknown }> } }>(`${BASE}/contacts/${contactId}`, H)).contact;
  const text = smsFieldId ? String(c?.customFields?.find((f) => f.id === smsFieldId)?.value ?? "").trim() : "";
  return { text, blocked: textsBlocked(c) };
}

// ── No-answer text ──────────────────────────────────────────────────────────
// Owner 11/14/2026: call → no answer → wait (3 s since 11/23) → call again → still no
// answer → text. The text is written per lead into the contact field
// "Dialer SMS" just before enrolling; the workflow's Manual SMS step sends
// {{contact.dialer_sms}} with one click. Any missing survey answer drops out
// of the sentence instead of leaving a blank.
const CF_KEYS = {
  area: "contact.what_area_do_you_serve",
  bookings: "contact.how_many_brows_bookings_can_you_handle_every_week",
  goal: "contact.goal_desire",
  sms: "contact.dialer_sms",
};

function cleanFirst(first: string): string {
  const f = first.trim().split(/\s+/)[0] ?? "";
  if (!f || f.length < 2 || /[0-9@/:.]/.test(f)) return "";
  return f[0].toUpperCase() + f.slice(1).toLowerCase();
}
function cleanArea(a: string): string {
  // The new artist page saves "Miami, FL 33130" (or only the code): the text says the city.
  const x = a.trim().replace(/\s+/g, " ").replace(/[, ]*(\b\d{5}(-\d{4})?|\b[A-Z]\d[A-Z] \d[A-Z]\d)$/, "");
  if (!x || /^\d{5}/.test(x) || x.length > 30) return "";
  // "lancaster ca" → "Lancaster CA"
  return x.split(" ").map((w) => (/^[a-z]{2}$/i.test(w) && /^(ca|ny|nj|tx|fl|ga|wa|or|nv|az|co|il|mi|oh|pa|va|nc|sc|tn|md|ma|ct|mn|wi|mo|la|al|ky|ut|ok|ks|ne|ia|ar|ms|nm|id|mt|wy|sd|nd|me|nh|vt|ri|de|dc|hi|ak|wv|in)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(" ");
}
function cleanBookings(b: string): string {
  const m = b.match(/(\d+)\s*[-–]\s*(\d+)|(\d+)\+/);
  if (!m) return "";
  return m[3] ? `${m[3]}+ bookings` : `${m[1]}-${m[2]} bookings`;
}
function cleanGoal(g: string): string {
  // Only clear goals: a number + clients/bookings ("2/3 clients Daily" →
  // "2-3 clients daily"). Anything else ("5 week") uses the no-goal text.
  const x = g.trim().replace(/\s+/g, " ").replace(/\.$/, "").replace(/(\d)\s*\/\s*(\d)/g, "$1-$2").toLowerCase();
  return x && x.length <= 30 && /\d/.test(x) && /client|booking/.test(x) ? x : "";
}

export function dialerText(list: DialerListKey, caller: string, f: { first: string; area: string; bookings: string; goal: string }): string {
  const hi = f.first ? `Hi ${f.first}` : "Hi there";
  const area = cleanArea(f.area), bookings = cleanBookings(f.bookings), goal = cleanGoal(f.goal);
  if (list === "discovery_noshow")
    return `${hi}, it's ${caller} from PMU Bookings On Demand. Just tried calling about more brow clients ${area ? `in ${area}` : "in your area"}. Today or tomorrow for a quick 10-min call?`;
  if (list === "demo_noshow")
    return `${hi}, it's ${caller} from PMU Bookings On Demand. We missed you on the demo. Your plan${bookings ? ` for ${bookings} a week` : ""} is still ready. Want 2 new times?`;
  return `${hi}, it's ${caller} from the demo. Just tried calling. ${goal ? `Still aiming for ${goal}?` : `Still want more brow clients ${area ? `in ${area}` : "in your area"}?`} I can hold a spot this week. When's good to talk?`;
}

/** Write each lead's no-answer text, then enroll them in the caller's
 *  Power Dialer workflow. A lead whose text can't be written is NOT enrolled
 *  (it would get an empty text). */
const START_LANES = 4;
export async function startDialer(workflowId: string, caller: string, items: Array<{ id: string; list: DialerListKey }>) {
  const H = await token();
  const cfRes = await getJson<{ customFields?: Array<{ id: string; fieldKey: string }> }>(`${BASE}/locations/${LOC}/customFields`, H);
  const idOf = (k: string) => cfRes.customFields?.find((f) => f.fieldKey === k)?.id;
  const smsId = idOf(CF_KEYS.sms);
  if (!smsId) throw new Error('GHL custom field "Dialer SMS" is missing');
  const ok: string[] = [], failed: Array<{ id: string; error: string }> = [];
  const texts: Record<string, string> = {}; // contact id → the no-answer text written for it (kept in the dialer log)
  const callerFirst = caller.split(" ")[0] || caller;
  /* 4 leads at a time (12/29/2026): one by one, 49 leads took about 5 minutes, so
     "Sending…" looked stuck and the same list was sent again and again. */
  const one = async (it: { id: string; list: DialerListKey }) => {
    try {
      const c = (await getJson<{ contact?: { firstName?: string; customFields?: Array<{ id: string; value?: unknown }> } }>(`${BASE}/contacts/${it.id}`, H)).contact ?? {};
      const val = (k: string) => { const id = idOf(k); return String(c.customFields?.find((f) => f.id === id)?.value ?? ""); };
      const text = dialerText(it.list, callerFirst, { first: cleanFirst(c.firstName ?? ""), area: val(CF_KEYS.area), bookings: val(CF_KEYS.bookings), goal: val(CF_KEYS.goal) });
      let put: Response | null = null;
      for (let i = 0; i < 3; i++) {
        put = await fetch(`${BASE}/contacts/${it.id}`, { method: "PUT", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ customFields: [{ id: smsId, field_value: text }] }) });
        if (put.status !== 429) break;
        await new Promise((x) => setTimeout(x, 1500 * (i + 1)));
      }
      if (!put?.ok) { failed.push({ id: it.id, error: `text not saved (${put?.status})` }); return; }
      const r = await enrollInWorkflow(workflowId, [it.id]);
      if (r.ok.length) { ok.push(it.id); texts[it.id] = text; } else failed.push(r.failed[0]);
    } catch (e) { failed.push({ id: it.id, error: e instanceof Error ? e.message : "failed" }); }
  };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(START_LANES, items.length) }, async () => {
    while (next < items.length) await one(items[next++]);
  }));
  return { ok, failed, texts };
}
