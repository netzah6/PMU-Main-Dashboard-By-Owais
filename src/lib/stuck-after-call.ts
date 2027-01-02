import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { ptLocalMs } from "@/lib/ghl-local-time";
import { getCheckSettings, textTheOwner } from "@/lib/discovery-call-check";

// ── "The call happened but nobody moved the stage" ─────────────────────────
// Owner, 12/13/2026: after a discovery call the stage must become no-show /
// cancel / reschedule / demo; after a demo: demo no-show / cancel /
// reschedule / strategy call booked. Setters and closers forget.
//
// Every 30 min we read GHL live (agency account): open deals still at
// "Discovery Call REQUESTED / CONFIRMED" or "Demo - Booked" whose last call of
// that kind ENDED 2+ hours ago (and at most 30 days ago). The list lives on
// the Sales tab and clears itself when the stage moves. Every Sunday morning
// (PT) the owner gets ONE short text with the week's recap (owner 12/13: no
// push per deal — "very bother me"). Same owner-only text path as the
// discovery no-call alert. Nothing goes to leads or the team.
//
// What makes a deal NOT stuck (checked on each run, live):
//   • a sales call (discovery, demo, strategy, quick start, launch) is booked
//     in the future → the next step is set;
//   • the call ended < 2 h ago → give the rep time;
//   • tags disqualified / closed / csm, or an open Client Journey deal → not
//     a sales lead any more;
//   • name contains "test";
//   • no call of that kind on the calendar at all → nothing happened yet.
// The recap runs a fresh live check first, so it never names a moved deal.
// New stages "🔁 Discovery - Reschedule" / "🔁 Demo - Reschedule" (added
// 12/13) are NOT waiting stages → a deal moved there is no longer stuck.
// Backtest 12/13/2026 (live GHL): 450 open deals in those stages → 18 stuck
// with a call in the last 30 days (12 discovery, 6 demo); 90 older ones are
// left out of the list (call > 30 days ago).
// Switch: app_settings.stuck_after_call_check {enabled, recap} (missing = on).

const LOC = "SfpNMJ5YU9lBkxss47lK"; // PMU Bookings On Demand (agency account)
const BASE = "https://services.leadconnectorhq.com";
const STATE_KEY = "stuck_after_call";
const SETTINGS_KEY = "stuck_after_call_check";
export const STUCK_AFTER_MS = 2 * 3600_000;
const WINDOW_MS = 30 * 86400_000;
// Never two recaps within this time (cron retries, manual runs).
const RECAP_GAP_MS = 6 * 86400_000;

const CALL_CALENDARS: Record<string, "discovery" | "demo"> = {
  sM5ENt37b5MGwKDOSOrl: "discovery", // Nicolas (CEO) | Discovery Call
  FCh30J8vxsFdVKQsBEMH: "discovery", // Nicolas (CEO) | PPS Discovery Call
  ttbEAT20nqZNUzQbTQUA: "discovery", // IG DM's - Free Discovery Call
  "8N5925C8NxX7E0Cbw1oF": "demo", // 🖥️ Demo Call
  RP7VFqOadCAfpKAfwM9F: "demo", // 📅↩️ Reschedule - Demo Calendar
};
// A future booking on any of these = the next step is set.
const NEXT_CALENDARS = new Set([
  ...Object.keys(CALL_CALENDARS),
  "AMoGjbDqJENonYdUnJuL", "0t39pSQHCKKGUtVYLEnr", // Quick Start, Free Demo Call (/ppa page)
  "4FG5yV50RFMPGndIsk0w", "9klo32r1Vj08Oq4AtmAV", "KTN7xrdgH7jn6TVA8LJP", "NW3xtMOcKWlsy2w0AFHC", "fuMZ70vIoDxAid9KEGrl", "uUHtU77nekeJKYnAa9dW", // Strategy
  "cxvzMMBnJvcp0LK6CYsy", // Launch Call
]);

export type StuckItem = {
  key: string; // opportunityId:appointmentId
  kind: "discovery" | "demo";
  oppId: string;
  contactId: string;
  name: string;
  stage: string;
  assigned: string | null;
  callAt: string; // ISO
  callEndedAt: string; // ISO
  apptStatus: string;
};
export type StuckState = { items: StuckItem[]; checkedAt: string; lastRecapAt?: string | null; error?: string | null };

type Svc = SupabaseClient;
type Stage = { id: string; name: string };
type Opp = { id: string; contactId?: string; assignedTo?: string | null; pipelineStageId: string; status?: string; name?: string; contact?: { id?: string; name?: string; tags?: string[] } };
type Appt = { id: string; calendarId: string; contactId?: string; startTime: string; endTime?: string; appointmentStatus?: string; appoinmentStatus?: string; deleted?: boolean };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const statusOf = (a: Appt) => String(a.appointmentStatus ?? a.appoinmentStatus ?? "").toLowerCase();
// Contact appointment times have no offset (Pacific) — see ghl-local-time.
const ms = (s?: string | null) => ptLocalMs(s);

/** Which stage names mean "still waiting for the call's outcome". */
export function waitingKind(stageName: string): "discovery" | "demo" | null {
  const n = norm(stageName);
  if (/discovery call (requested|confirmed)/.test(n)) return "discovery";
  if (/demo booked/.test(n)) return "demo";
  return null;
}

async function ghl<T>(tok: string, path: string, version = "2021-07-28"): Promise<T> {
  let last = "";
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}`, Version: version, Accept: "application/json" }, cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      last = `${r.status}`;
      if (r.status === 401 || r.status === 403 || r.status === 404) break;
    } catch (e) { last = e instanceof Error ? e.message : "fetch failed"; }
    await new Promise((res) => setTimeout(res, (last === "429" ? 3000 : 800) * (i + 1)));
  }
  throw new Error(`GHL ${path.split("?")[0]} failed (${last})`);
}

/** Pure rule, tested in stuck-after-call.test.ts. Returns the call that makes
 *  the deal stuck, or a reason it is not. */
export function judgeDeal(p: {
  kind: "discovery" | "demo"; name: string; tags: string[]; isClient: boolean; appts: Appt[]; now: number;
}): { stuck: Appt } | { skip: string } {
  const tags = p.tags.map((t) => t.toLowerCase());
  if (/\btest\b/i.test(p.name)) return { skip: "test" };
  if (tags.some((t) => t.includes("disqualif"))) return { skip: "disqualified" };
  if (tags.includes("closed") || tags.includes("csm") || p.isClient) return { skip: "client" };
  const live = p.appts.filter((a) => !a.deleted && statusOf(a) !== "invalid" && Number.isFinite(ms(a.startTime)));
  if (live.some((a) => NEXT_CALENDARS.has(a.calendarId) && ms(a.startTime) > p.now && statusOf(a) !== "cancelled")) return { skip: "future call" };
  const mine = live.filter((a) => CALL_CALENDARS[a.calendarId] === p.kind && ms(a.startTime) <= p.now).sort((a, b) => ms(b.startTime) - ms(a.startTime));
  const last = mine[0];
  if (!last) return { skip: "no call on calendar" };
  const end = Number.isFinite(ms(last.endTime)) ? ms(last.endTime) : ms(last.startTime);
  if (p.now - end < STUCK_AFTER_MS) return { skip: "call < 2 h ago" };
  if (p.now - end > WINDOW_MS) return { skip: "older than 30 days" };
  return { stuck: last };
}

export async function getStuckState(svc: Svc): Promise<StuckState | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  return ((data as { value?: StuckState } | null)?.value ?? null);
}

async function getSettings(svc: Svc): Promise<{ enabled: boolean; recap: boolean }> {
  const { data } = await svc.from("app_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle();
  const v = ((data as { value?: { enabled?: boolean; recap?: boolean } } | null)?.value ?? {});
  return { enabled: v.enabled !== false, recap: v.recap !== false };
}

const firstName = (n: string | null) => (n ?? "").trim().split(/\s+/)[0] || "nobody";
const nameCase = (n: string) => n.trim().replace(/\s+/g, " ").replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/** The Sunday text. Longest-stuck names first, max 3 per kind. */
export function recapText(items: StuckItem[], now: number): string {
  const day = new Date(now).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit" });
  if (!items.length) return `Sales recap ${day}: nobody is stuck after a call. Every stage was updated.`;
  const part = (kind: "discovery" | "demo", label: string) => {
    const xs = items.filter((i) => i.kind === kind).sort((a, b) => ms(a.callEndedAt) - ms(b.callEndedAt));
    if (!xs.length) return `${label}: 0`;
    const who = [...new Set(xs.map((i) => firstName(i.assigned)))].join(" + ");
    const names = xs.slice(0, 3).map((i) => nameCase(i.name)).join(", ");
    return `${label}: ${xs.length} (${who}) - ${names}${xs.length > 3 ? ` +${xs.length - 3} more` : ""}`;
  };
  return [
    `Sales recap ${day}: ${items.length} leads had their call but the stage was not updated.`,
    part("discovery", "Discovery"),
    part("demo", "Demo"),
    "Full list: Sales tab.",
  ].join("\n");
}

export async function runStuckAfterCall(svc: Svc, opts: { now?: number; dry?: boolean } = {}): Promise<StuckState> {
  const now = opts.now ?? Date.now();
  const settings = await getSettings(svc);
  const prev = await getStuckState(svc);
  if (!settings.enabled && !opts.dry) return prev ?? { items: [], checkedAt: "" };
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error || "no GHL token");

  // 1) Stages + open deals still waiting for an outcome.
  const { pipelines } = await ghl<{ pipelines: { id: string; name: string; stages: Stage[] }[] }>(token, `/opportunities/pipelines?locationId=${LOC}`);
  const sales = pipelines.find((p) => /sales pipeline/i.test(p.name));
  if (!sales) throw new Error("SALES PIPELINE not found");
  const journey = pipelines.find((p) => /client journey/i.test(p.name));
  const stageName = new Map<string, string>(pipelines.flatMap((p) => p.stages.map((s) => [s.id, s.name.trim()] as [string, string])));
  const waiting = sales.stages.filter((s) => waitingKind(s.name));
  if (waiting.length < 3) throw new Error(`expected 3 waiting stages, found ${waiting.length}`); // renamed stages → stop, never guess
  const opps: Opp[] = [];
  for (const s of waiting) {
    let url: string | null = `/opportunities/search?location_id=${LOC}&pipeline_id=${sales.id}&pipeline_stage_id=${s.id}&status=open&limit=100`;
    for (let page = 0; url && page < 20; page++) {
      const r: { opportunities?: Opp[]; meta?: { nextPageUrl?: string | null } } = await ghl(token, url);
      opps.push(...(r.opportunities ?? []));
      const next: string | null = r.opportunities?.length ? (r.meta?.nextPageUrl ?? null) : null;
      url = next ? next.replace(BASE, "") : null;
    }
  }

  // 2) Calls of the last 31 days on the discovery + demo calendars → candidates.
  const recent = new Map<string, Appt[]>();
  for (const cal of Object.keys(CALL_CALENDARS)) {
    for (let from = now - WINDOW_MS - 86400_000; from < now; from += 14 * 86400_000) {
      const to = Math.min(from + 14 * 86400_000, now);
      const r = await ghl<{ events?: Appt[] }>(token, `/calendars/events?locationId=${LOC}&calendarId=${cal}&startTime=${from}&endTime=${to}`, "2021-04-15");
      for (const e of r.events ?? []) if (e.contactId) recent.set(e.contactId, [...(recent.get(e.contactId) ?? []), e]);
    }
  }
  const users = new Map<string, string>();
  try {
    const u = await ghl<{ users?: { id: string; name?: string; firstName?: string; lastName?: string }[] }>(token, `/users/?locationId=${LOC}`);
    for (const x of u.users ?? []) users.set(x.id, (x.name || `${x.firstName ?? ""} ${x.lastName ?? ""}`).trim());
  } catch { /* names are a nice-to-have */ }

  // 3) Judge each candidate with ALL its appointments (future bookings too).
  const items: StuckItem[] = [];
  for (const o of opps) {
    const contactId = o.contactId ?? o.contact?.id;
    const kind = waitingKind(stageName.get(o.pipelineStageId) ?? "");
    if (!contactId || !kind) continue;
    if (!recent.has(contactId)) continue; // no discovery/demo call in the last 31 days
    const { events } = await ghl<{ events?: Appt[] }>(token, `/contacts/${contactId}/appointments`);
    let isClient = false;
    if (journey) {
      const r = await ghl<{ opportunities?: Opp[] }>(token, `/opportunities/search?location_id=${LOC}&contact_id=${contactId}&limit=20`);
      isClient = (r.opportunities ?? []).some((x) => (x as Opp & { pipelineId?: string }).pipelineId === journey.id && x.status === "open");
    }
    const name = o.contact?.name || o.name || "(no name)";
    const v = judgeDeal({ kind, name, tags: o.contact?.tags ?? [], isClient, appts: events ?? [], now });
    if ("skip" in v) continue;
    const a = v.stuck;
    items.push({
      key: `${o.id}:${a.id}`, kind, oppId: o.id, contactId, name,
      stage: stageName.get(o.pipelineStageId) ?? "?",
      assigned: o.assignedTo ? (users.get(o.assignedTo) ?? null) : null,
      callAt: new Date(ms(a.startTime)).toISOString(),
      callEndedAt: new Date(Number.isFinite(ms(a.endTime)) ? ms(a.endTime!) : ms(a.startTime)).toISOString(),
      apptStatus: statusOf(a) || "confirmed",
    });
  }
  items.sort((a, b) => ms(a.callEndedAt) - ms(b.callEndedAt));

  const state: StuckState = { items, checkedAt: new Date(now).toISOString(), lastRecapAt: prev?.lastRecapAt ?? null, error: null };
  if (!opts.dry && settings.enabled) {
    await svc.from("app_settings").upsert({ key: STATE_KEY, value: state, updated_at: new Date().toISOString() });
  }
  return state;
}

/** Sunday morning: fresh live check, then ONE text to the owner. dry = show the text, send nothing. */
export async function runStuckRecap(svc: Svc, opts: { now?: number; dry?: boolean } = {}): Promise<{ text: string; sent: boolean; reason?: string }> {
  const now = opts.now ?? Date.now();
  const settings = await getSettings(svc);
  const prev = await getStuckState(svc);
  const state = await runStuckAfterCall(svc, { now, dry: opts.dry });
  const text = recapText(state.items, now);
  if (opts.dry) return { text, sent: false, reason: "dry run" };
  if (!settings.enabled || !settings.recap) return { text, sent: false, reason: "switched off" };
  if (prev?.lastRecapAt && now - ms(prev.lastRecapAt) < RECAP_GAP_MS) return { text, sent: false, reason: `already sent ${prev.lastRecapAt}` };
  const check = await getCheckSettings(svc);
  const err = await textTheOwner(check.phone, text);
  if (err) return { text, sent: false, reason: err };
  await svc.from("app_settings").upsert({ key: STATE_KEY, value: { ...state, lastRecapAt: new Date(now).toISOString() }, updated_at: new Date().toISOString() });
  return { text, sent: true };
}
