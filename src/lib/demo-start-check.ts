import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { fileAlert, ghlContactUrl } from "@/lib/alerts";
import { getCheckSettings as getDiscoverySettings, judgeCalls, leadCalls, pushTheOwner, textTheOwner } from "@/lib/discovery-call-check";

// ── "Diego hasn't started the demo yet" ─────────────────────────────────────
// Owner (12/10/2026, via Max): if the closer has not opened the Zoom 8 minutes
// after a demo starts, tell the owner (app push + text), like the discovery
// "hasn't called yet" alert. GHL cannot see Zoom, so we ask Zoom itself:
// every demo gets its own Zoom meeting on the closer's Zoom, and the meeting
// number sits in the appointment's link (us06web.zoom.us/j/<number>).
//
// Needs a Zoom "Server-to-Server OAuth" app on the Zoom account that owns the
// closer's Zoom, read-only meeting scopes, and three Vercel settings:
//   ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET.
//
// Ships OFF: app_settings.demo_start_check = { enabled: true } turns it on.
// Missing row = OFF (unlike the discovery alert).
//
// Not alerted (intentional reasons the Zoom may be closed):
//   • demo cancelled / moved / not "confirmed" any more (read fresh each run);
//   • the closer phoned the lead instead (same call check as discovery);
//   • the meeting already started AND ended before we looked (past meeting);
//   • test contacts (name holds "test" / "donotcontact").
// A demo whose link is not a Zoom meeting we can read files a softer
// "can't check this demo" alert instead of a false "not started".

const LOC = "SfpNMJ5YU9lBkxss47lK"; // PMU Bookings On Demand (agency account)
const CALENDARS: Record<string, string> = {
  "8N5925C8NxX7E0Cbw1oF": "Demo",
  RP7VFqOadCAfpKAfwM9F: "Rescheduled demo",
};
const BASE = "https://services.leadconnectorhq.com";
const CHECK_AFTER_MIN = 8;
const GIVE_UP_AFTER_MIN = 20;
const SETTINGS_KEY = "demo_start_check";
const ALERT_TYPE = "demo_not_started" as const;
const TEST_NAME = /\btest|donotcontact|do not contact/i;

type Svc = SupabaseClient;

export type DemoCheckSettings = { enabled: boolean; text: boolean; phone: string | null; pushWebhook: string | null };

// Phone + push default to the discovery alert's (same owner, same app push).
export async function getDemoCheckSettings(svc: Svc): Promise<DemoCheckSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle();
  const v = ((data as { value?: Record<string, unknown> | null } | null)?.value ?? {}) as { enabled?: boolean; text?: boolean; phone?: string; pushWebhook?: string };
  const d = await getDiscoverySettings(svc);
  return { enabled: v.enabled === true, text: v.text !== false, phone: v.phone || d.phone, pushWebhook: v.pushWebhook || d.pushWebhook };
}

// ── Zoom ────────────────────────────────────────────────────────────────────
let zoomTok: { token: string; until: number } | null = null;

export function zoomConfigured(): boolean {
  return !!(process.env.ZOOM_ACCOUNT_ID && process.env.ZOOM_CLIENT_ID && process.env.ZOOM_CLIENT_SECRET);
}

async function zoomToken(): Promise<string> {
  if (zoomTok && zoomTok.until > Date.now() + 60_000) return zoomTok.token;
  if (!zoomConfigured()) throw new Error("Zoom keys not set (ZOOM_ACCOUNT_ID / ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET)");
  const basic = Buffer.from(`${process.env.ZOOM_CLIENT_ID}:${process.env.ZOOM_CLIENT_SECRET}`).toString("base64");
  const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(process.env.ZOOM_ACCOUNT_ID!)}`, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}` },
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`Zoom sign-in failed (${r.status})`);
  const j = (await r.json()) as { access_token: string; expires_in?: number };
  zoomTok = { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

async function zoomGet<T>(path: string): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const tok = await zoomToken();
  const r = await fetch(`https://api.zoom.us/v2${path}`, { headers: { Authorization: `Bearer ${tok}` }, cache: "no-store" });
  if (!r.ok) return { ok: false, status: r.status };
  return { ok: true, data: (await r.json()) as T };
}

export function zoomMeetingId(ev: unknown): string | null {
  const m = JSON.stringify(ev ?? {}).match(/zoom\.us\/(?:j|s|w)\/(\d{9,12})/i);
  return m ? m[1] : null;
}

export type ZoomVerdict =
  | { kind: "started"; at: number | null; how: string; joinBeforeHost: boolean }
  | { kind: "not_started"; joinBeforeHost: boolean }
  | { kind: "unknown"; why: string };

// Live: is the meeting open now, or did it already run since `sinceMs`?
export async function zoomStarted(meetingId: string, sinceMs: number): Promise<ZoomVerdict> {
  const m = await zoomGet<{ status?: string; settings?: { join_before_host?: boolean } }>(`/meetings/${meetingId}`);
  const jbh = m.ok ? !!m.data.settings?.join_before_host : false;
  if (m.ok && m.data.status === "started") return { kind: "started", at: null, how: "Zoom open now", joinBeforeHost: jbh };
  const p = await zoomGet<{ start_time?: string }>(`/past_meetings/${meetingId}`);
  if (p.ok && p.data.start_time) {
    const at = Date.parse(p.data.start_time);
    if (at >= sinceMs) return { kind: "started", at, how: "Zoom ran", joinBeforeHost: jbh };
  }
  if (!m.ok && !(p.ok)) {
    // 404 on both = not a meeting this Zoom account owns (other person's Zoom).
    return { kind: "unknown", why: `Zoom can't see meeting ${meetingId} (${m.status})` };
  }
  return { kind: "not_started", joinBeforeHost: jbh };
}

// ── GHL ─────────────────────────────────────────────────────────────────────
async function ghl<T>(tok: string, path: string, version = "2021-07-28"): Promise<T> {
  let last = "";
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}`, Version: version }, cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      last = `${r.status}`;
      if (r.status === 401 || r.status === 403 || r.status === 404) break;
    } catch (e) {
      last = e instanceof Error ? e.message : "fetch failed";
    }
    await new Promise((res) => setTimeout(res, 600 * (i + 1)));
  }
  throw new Error(`GHL ${path.split("?")[0]} failed (${last})`);
}

type CalEvent = { id: string; calendarId: string; contactId: string; startTime: string; appointmentStatus?: string; assignedUserId?: string; title?: string; address?: string };

const ptTime = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
const ptDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit" });

async function loadUsers(tok: string): Promise<Map<string, string>> {
  try {
    const u = await ghl<{ users?: { id: string; firstName?: string; name?: string }[] }>(tok, `/users/?locationId=${LOC}`);
    return new Map((u.users ?? []).map((x) => [x.id, x.firstName || (x.name ?? "").split(" ")[0] || "The closer"]));
  } catch {
    return new Map();
  }
}

async function demoEvents(tok: string, fromMs: number, toMs: number): Promise<{ ev: CalEvent; cal: string }[]> {
  const out: { ev: CalEvent; cal: string }[] = [];
  for (const [calId, calName] of Object.entries(CALENDARS)) {
    const r = await ghl<{ events?: CalEvent[] }>(tok, `/calendars/events?locationId=${LOC}&calendarId=${calId}&startTime=${fromMs}&endTime=${toMs}`, "2021-04-15");
    for (const ev of r.events ?? []) out.push({ ev, cal: calName });
  }
  return out;
}

async function contactName(tok: string, id: string): Promise<string> {
  try {
    const c = await ghl<{ contact?: { firstName?: string; lastName?: string; contactName?: string } }>(tok, `/contacts/${id}`);
    return ([c.contact?.firstName, c.contact?.lastName].filter(Boolean).join(" ") || c.contact?.contactName || "the lead").trim();
  } catch {
    return "the lead";
  }
}

// ── Every minute ────────────────────────────────────────────────────────────
export type DemoCheckResult = { checked: number; alerted: string[]; okay: string[]; cantCheck: string[]; resolved: number; skipped: string[]; errors: string[] };

export async function runDemoStartCheck(svc: Svc, opts: { now?: number; dry?: boolean } = {}): Promise<DemoCheckResult> {
  const now = opts.now ?? Date.now();
  const res: DemoCheckResult = { checked: 0, alerted: [], okay: [], cantCheck: [], resolved: 0, skipped: [], errors: [] };
  const settings = await getDemoCheckSettings(svc);
  if (!settings.enabled && !opts.dry) { res.skipped.push("switched off"); return res; }
  if (!zoomConfigured()) { res.errors.push("Zoom keys not set"); return res; }
  const { token: tok, error } = await getAppLocationToken(LOC);
  if (!tok) { res.errors.push(`no GHL token: ${error ?? "unknown"}`); return res; }

  const from = now - GIVE_UP_AFTER_MIN * 60_000, to = now - CHECK_AFTER_MIN * 60_000;
  let events: { ev: CalEvent; cal: string }[] = [];
  try { events = await demoEvents(tok, from - 3600_000, now); }
  catch (e) { res.errors.push(e instanceof Error ? e.message : "calendar read failed"); return res; }
  const users = events.length ? await loadUsers(tok) : new Map<string, string>();

  for (const { ev, cal } of events) {
    const start = Date.parse(ev.startTime);
    if (!(start >= from && start <= to)) continue;
    if ((ev.appointmentStatus ?? "").toLowerCase() !== "confirmed") continue;
    const leadName = await contactName(tok, ev.contactId);
    if (TEST_NAME.test(`${leadName} ${ev.title ?? ""}`)) { res.skipped.push(`${leadName}: test contact`); continue; }
    res.checked++;
    const who = users.get(ev.assignedUserId ?? "") ?? "The closer";
    const label = `${leadName} (${cal} ${ptTime(start)}, ${who})`;
    const meetingId = zoomMeetingId(ev);

    let verdict: ZoomVerdict;
    try { verdict = meetingId ? await zoomStarted(meetingId, start - 30 * 60_000) : { kind: "unknown", why: "no Zoom link on the demo" }; }
    catch (e) { res.errors.push(`${label}: ${e instanceof Error ? e.message : "Zoom read failed"}`); continue; } // try next minute
    if (verdict.kind === "started") { res.okay.push(`${label}: ${verdict.how}`); continue; }

    // A phone call to the lead also counts as "the demo started".
    try {
      const v = judgeCalls((await leadCalls(tok, ev.contactId)).calls, start - 30 * 60_000, now, now);
      if (v.reached) { res.okay.push(`${label}: ${v.how} at ${ptTime(v.firstAt!)}`); continue; }
    } catch (e) { res.errors.push(`${label}: ${e instanceof Error ? e.message : "call read failed"}`); continue; }

    if (verdict.kind === "unknown") {
      res.cantCheck.push(`${label}: ${verdict.why}`);
      if (opts.dry) continue;
      await fileAlert(svc, {
        type: ALERT_TYPE, severity: "medium",
        title: `Can't check if ${who} started the demo with ${leadName} (${ptTime(start)} PT)`,
        detail: `${verdict.why}. No alert sent to the phone. Lead: ${ghlContactUrl(LOC, ev.contactId)}`,
        source_key: `cant:${ev.id}@${ev.startTime}`,
        meta: { contactId: ev.contactId, eventId: ev.id, start: ev.startTime, meetingId, cantCheck: true },
      });
      continue;
    }

    res.alerted.push(label);
    if (opts.dry) continue;
    const filed = await fileAlert(svc, {
      type: ALERT_TYPE, severity: "high",
      title: `${who} hasn't started the demo with ${leadName} — demo at ${ptTime(start)} PT`,
      detail: `Checked at ${ptTime(now)} PT: Zoom meeting ${meetingId} not started, and no call to the lead. Closes by itself when the Zoom starts. Lead: ${ghlContactUrl(LOC, ev.contactId)}`,
      source_key: `${ev.id}@${ev.startTime}`,
      meta: { contactId: ev.contactId, eventId: ev.id, start: ev.startTime, meetingId, assignedUserId: ev.assignedUserId ?? null },
    });
    if (filed) {
      const err = await pushTheOwner(settings.pushWebhook, {
        contactId: ev.contactId,
        title: `🖥️ ${who} hasn't started the demo with ${leadName}`,
        message: `Demo was at ${ptTime(start)} PT (now ${ptTime(now)}). Zoom not started yet. Tap to open the chat.`,
      });
      if (err) res.errors.push(`push: ${err}`);
      if (settings.text) {
        const t = await textTheOwner(settings.phone, `🖥️ ${who} hasn't started the demo with ${leadName} yet. Demo was at ${ptTime(start)} PT (now ${ptTime(now)}). Zoom not started. Call ${who}.\n${ghlContactUrl(LOC, ev.contactId)}`);
        if (t) res.errors.push(`text: ${t}`);
      }
    }
  }

  // Close open alerts once the Zoom started (last 3 hours only).
  if (!opts.dry) {
    const { data: open } = await svc.from("alerts").select("id, meta").eq("type", ALERT_TYPE).eq("status", "open").gte("created_at", new Date(now - 3 * 3600_000).toISOString());
    for (const a of (open ?? []) as { id: string; meta: { start?: string; meetingId?: string | null; cantCheck?: boolean } | null }[]) {
      if (!a.meta?.meetingId || !a.meta.start || a.meta.cantCheck) continue;
      try {
        const start = Date.parse(a.meta.start);
        const v = await zoomStarted(a.meta.meetingId, start - 30 * 60_000);
        if (v.kind !== "started") continue;
        const late = v.at ? `, ${Math.round((v.at - start) / 60_000)} min after start` : "";
        await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${v.how}${late})`, resolved_at: new Date().toISOString() }).eq("id", a.id);
        res.resolved++;
      } catch { /* next run */ }
    }
  }
  return res;
}

// ── Practice run on past demos (sends nothing, files nothing) ───────────────
// For each confirmed / showed / no-show demo in the last `days` days: when did
// the Zoom really start? Late by more than 8 min (or never) = the alert would
// have fired.
export type PracticeRow = { day: string; time: string; lead: string; who: string; status: string; zoomStart: string | null; minLate: number | null; wouldAlert: boolean | null; note: string };

export async function practiceDemoStartCheck(days = 14, now = Date.now()): Promise<{ rows: PracticeRow[]; summary: Record<string, number>; errors: string[] }> {
  const errors: string[] = [];
  const rows: PracticeRow[] = [];
  const { token: tok, error } = await getAppLocationToken(LOC);
  if (!tok) return { rows, summary: {}, errors: [`no GHL token: ${error ?? "unknown"}`] };
  const events = await demoEvents(tok, now - days * 86_400_000, now - GIVE_UP_AFTER_MIN * 60_000);
  const users = await loadUsers(tok);
  for (const { ev } of events.sort((a, b) => Date.parse(a.ev.startTime) - Date.parse(b.ev.startTime))) {
    const status = (ev.appointmentStatus ?? "").toLowerCase();
    if (status === "cancelled" || status === "invalid") continue;
    const start = Date.parse(ev.startTime);
    const lead = await contactName(tok, ev.contactId);
    if (TEST_NAME.test(`${lead} ${ev.title ?? ""}`)) continue;
    const row: PracticeRow = { day: ptDay(start), time: ptTime(start), lead, who: users.get(ev.assignedUserId ?? "") ?? "?", status, zoomStart: null, minLate: null, wouldAlert: null, note: "" };
    const id = zoomMeetingId(ev);
    if (!id) { row.note = "no Zoom link"; rows.push(row); continue; }
    if (!zoomConfigured()) { row.note = "Zoom keys not set"; rows.push(row); continue; }
    try {
      const p = await zoomGet<{ start_time?: string }>(`/past_meetings/${id}`);
      if (p.ok && p.data.start_time) {
        const at = Date.parse(p.data.start_time);
        row.zoomStart = ptTime(at);
        row.minLate = Math.round((at - start) / 60_000);
        row.wouldAlert = row.minLate > CHECK_AFTER_MIN;
      } else if (!p.ok && (p.status === 404 || p.status === 400)) {
        const m = await zoomGet<{ id?: number }>(`/meetings/${id}`);
        if (m.ok) { row.wouldAlert = true; row.note = "Zoom never started"; }
        else row.note = `Zoom can't see meeting (${m.status})`;
      } else {
        row.note = `Zoom read failed (${p.ok ? "no start time" : p.status})`;
      }
      if (row.wouldAlert && status === "confirmed") {
        // Would the phone-call rule have stopped it?
        try {
          const v = judgeCalls((await leadCalls(tok, ev.contactId)).calls, start - 30 * 60_000, start + CHECK_AFTER_MIN * 60_000, start + CHECK_AFTER_MIN * 60_000);
          if (v.reached) { row.wouldAlert = false; row.note = `${row.note ? row.note + "; " : ""}${v.how} by min 8 → no alert`; }
        } catch { /* keep verdict */ }
      }
      if (row.wouldAlert && status !== "confirmed") row.note = `${row.note ? row.note + "; " : ""}status "${status}" — live check skips non-confirmed`;
    } catch (e) {
      row.note = e instanceof Error ? e.message : "Zoom failed";
      if (/keys not set|sign-in failed/.test(row.note)) errors.push(row.note);
    }
    rows.push(row);
  }
  const summary = {
    demos: rows.length,
    onTime: rows.filter((r) => r.wouldAlert === false).length,
    wouldAlert: rows.filter((r) => r.wouldAlert === true).length,
    cantCheck: rows.filter((r) => r.wouldAlert === null).length,
  };
  return { rows, summary, errors: [...new Set(errors)] };
}
