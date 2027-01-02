import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ptLocalMs } from "@/lib/ghl-local-time";
import { getAppLocationToken } from "@/lib/ghl-app";
import { fileAlert, ghlContactUrl } from "@/lib/alerts";
import { getCheckSettings, pushTheOwner, textTheOwner } from "@/lib/discovery-call-check";

// ── "The setter agreed a next call but nobody booked it" ────────────────────
// Owner, 12/04/2026: after a discovery / demo / strategy call the setter
// sometimes forgets to book the next call, and reschedule requests can fall
// through. Once a day, for every sales appointment that started 20 h – 4 days
// ago, read the lead's calls (with transcripts) and texts since the
// appointment. If no newer appointment exists, AI decides:
//   missed  → a next meeting / callback / reschedule was agreed or asked for
//             and is due now → alert the owner (phone push + text).
//   later   → they agreed to talk again on a later date ("in January") →
//             kept, and alerted on that date if still nothing is booked.
//   ok      → no, not a fit, "I'll text you", nothing agreed.
// Backtest 10/20–12/04 (162 discoveries + every no-show/cancel, read by hand
// and by AI): Cynthia Contreras (callback promised end of Nov, never made),
// Trinh (demo no-show, asked to reschedule, never booked), Kelly (January).

const LOC = "SfpNMJ5YU9lBkxss47lK"; // PMU Bookings On Demand (agency account)
const BASE = "https://services.leadconnectorhq.com";
const MODEL = "claude-opus-5-5";
const SETTINGS_KEY = "missed_booking_check";
const ALERT_TYPE = "missed_booking" as const;

// Sales calls a booking can be missing after.
export const SALES_CALENDARS: Record<string, string> = {
  sM5ENt37b5MGwKDOSOrl: "Discovery",
  FCh30J8vxsFdVKQsBEMH: "PPS Discovery",
  "8N5925C8NxX7E0Cbw1oF": "Demo",
  RP7VFqOadCAfpKAfwM9F: "Demo (reschedule)",
  AMoGjbDqJENonYdUnJuL: "Quick Start",
  "0t39pSQHCKKGUtVYLEnr": "Free Demo Call",
  "4FG5yV50RFMPGndIsk0w": "Strategy (Stephanie)",
  "9klo32r1Vj08Oq4AtmAV": "Strategy",
  KTN7xrdgH7jn6TVA8LJP: "Strategy (Viridiana)",
  NW3xtMOcKWlsy2w0AFHC: "Strategy (Nicolas)",
  fuMZ70vIoDxAid9KEGrl: "Strategy",
  uUHtU77nekeJKYnAa9dW: "Strategy (Viridiana)",
};
// Any booking here after the appointment counts as "the next call is booked".
const NEXT_CALENDARS = new Set([...Object.keys(SALES_CALENDARS), "cxvzMMBnJvcp0LK6CYsy" /* Launch Call */]);

const CHECK_AFTER_MS = 20 * 3600_000;
const LOOK_BACK_MS = 4 * 86400_000;

type Svc = SupabaseClient;
type CalEvent = { id: string; calendarId: string; contactId?: string; startTime: string; appointmentStatus?: string; appoinmentStatus?: string; dateAdded?: string; assignedUserId?: string };
type Msg = { id: string; messageType: string; direction?: string; body?: string; subject?: string; dateAdded: string; meta?: { call?: { duration?: number; status?: string } } };
export type Judgement = { verdict: "missed" | "later" | "ok"; what: string; quote: string | null; due_date: string | null };
export type MissedResult = { checked: number; judged: number; missed: string[]; later: string[]; ok: string[]; dueAlerts: string[]; skipped: string[]; errors: string[] };

async function ghl<T>(tok: string, path: string, version = "2021-07-28"): Promise<T> {
  let last = "";
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}`, Version: version, Accept: "application/json" }, cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      last = `${r.status}`;
      if (r.status === 401 || r.status === 403 || r.status === 404) break;
    } catch (e) { last = e instanceof Error ? e.message : "fetch failed"; }
    await new Promise((res) => setTimeout(res, (last === "429" ? 3000 : 800) * (i + 1))); // GHL rate limit: wait longer
  }
  throw new Error(`GHL ${path.split("?")[0]} failed (${last})`);
}

const statusOf = (e: CalEvent) => String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase();
const ptDay = (ms: number) => new Date(ms).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" });
const todayIso = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

export async function getMissedSettings(svc: Svc): Promise<{ enabled: boolean; text: boolean }> {
  const { data } = await svc.from("app_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle();
  const v = ((data as { value?: { enabled?: boolean; text?: boolean } } | null)?.value ?? {});
  return { enabled: v.enabled !== false, text: v.text !== false };
}

// Every appointment on the agency calendars in [from, to] (14-day pages).
async function events(tok: string, calendarIds: string[], from: number, to: number): Promise<CalEvent[]> {
  const out: CalEvent[] = [];
  for (const cal of calendarIds) {
    for (let f = from; f < to; f += 14 * 86400_000) {
      const r = await ghl<{ events?: CalEvent[] }>(tok, `/calendars/events?locationId=${LOC}&calendarId=${cal}&startTime=${f}&endTime=${Math.min(f + 14 * 86400_000, to)}`, "2021-04-15");
      out.push(...(r.events ?? []).filter((e) => e.contactId));
    }
  }
  return out;
}

// Is a newer booking there? (any sales / launch appointment made after this
// one started, or starting later than it — not counting junk "invalid" ones)
const isNewer = (e: CalEvent, afterMs: number, exceptId: string) =>
  e.id !== exceptId && NEXT_CALENDARS.has(e.calendarId) && statusOf(e) !== "invalid" && statusOf(e) !== "cancelled"
  && (ptLocalMs(e.startTime) > afterMs || ptLocalMs(e.dateAdded) > afterMs); // contact list times have no offset (Pacific)

// Every sales / launch booking per lead, read from the calendars themselves.
// 12/10/2026: Lesley M Stokes got a false alert — her demo was booked and
// confirmed on the Demo calendar, but GHL's per-lead appointment list came
// back empty (her contact page showed no appointments either). The calendar
// is the real source, so it is checked first; the per-lead list stays as a
// second chance.
type CalIndex = Map<string, CalEvent[]>;
async function calendarIndex(tok: string, from: number, to: number): Promise<CalIndex> {
  const idx: CalIndex = new Map();
  for (const e of await events(tok, [...NEXT_CALENDARS], from, to)) {
    const list = idx.get(e.contactId!) ?? [];
    list.push(e);
    idx.set(e.contactId!, list);
  }
  return idx;
}

async function hasNewerBooking(tok: string, idx: CalIndex, contactId: string, afterMs: number, exceptId: string): Promise<boolean> {
  if ((idx.get(contactId) ?? []).some((e) => isNewer(e, afterMs, exceptId))) return true;
  const r = await ghl<{ events?: CalEvent[] }>(tok, `/contacts/${contactId}/appointments`);
  return (r.events ?? []).some((e) => isNewer(e, afterMs, exceptId));
}

// A closed client (Client Journey deal) is the coaches' job, not a missed sale.
async function isClient(tok: string, contactId: string, journeyPipelines: Set<string>): Promise<boolean> {
  const r = await ghl<{ opportunities?: { pipelineId?: string }[] }>(tok, `/opportunities/search?location_id=${LOC}&contact_id=${contactId}`);
  return (r.opportunities ?? []).some((o) => journeyPipelines.has(o.pipelineId ?? ""));
}

// Calls (with what was said) and texts since 12 h before the appointment.
export async function leadStory(tok: string, contactId: string, sinceMs: number): Promise<{ name: string; text: string; talked: boolean }> {
  const c = await ghl<{ contact?: { firstName?: string; lastName?: string; contactName?: string } }>(tok, `/contacts/${contactId}`);
  const name = [c.contact?.firstName, c.contact?.lastName].filter(Boolean).join(" ").trim() || c.contact?.contactName || "the lead";
  const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${LOC}&contactId=${contactId}`);
  const msgs: Msg[] = [];
  for (const cv of conv.conversations ?? []) {
    const m = await ghl<{ messages?: Msg[] }>(tok, `/conversations/messages/export?locationId=${LOC}&conversationId=${cv.id}&limit=200`);
    msgs.push(...(m.messages ?? []).filter((y) => Date.parse(y.dateAdded) >= sinceMs));
  }
  msgs.sort((a, b) => (a.dateAdded < b.dateAdded ? -1 : 1));
  let talked = false;
  const lines: string[] = [];
  for (const y of msgs) {
    const when = ptDay(Date.parse(y.dateAdded));
    const who = y.direction === "inbound" ? "LEAD" : "TEAM";
    if (/CALL/.test(y.messageType)) {
      const dur = y.meta?.call?.duration ?? 0;
      if (dur < 60) { lines.push(`[${when}] ${who} call, ${dur}s (no talk)`); continue; }
      talked = true;
      let said = "";
      try {
        const t = await ghl<Array<{ mediaChannel?: number; transcript?: string }>>(tok, `/conversations/locations/${LOC}/messages/${y.id}/transcription`);
        said = (Array.isArray(t) ? t : []).map((s) => `${s.mediaChannel === 1 ? "S1" : "S2"}: ${s.transcript ?? ""}`).join("\n");
      } catch { said = "(no transcript)"; }
      lines.push(`[${when}] CALL ${Math.round(dur / 60)} min:\n${said.slice(0, 9000)}`);
    } else {
      const body = String(y.body ?? y.subject ?? "").replace(/\s+/g, " ").trim();
      if (!body) continue;
      if (who === "LEAD") talked = true;
      lines.push(`[${when}] ${who} ${y.messageType.replace("TYPE_", "")}: ${body.slice(0, 400)}`);
    }
  }
  return { name, text: lines.join("\n"), talked };
}

export async function judge(anthropic: Anthropic, p: { calendar: string; startMs: number; status: string; story: string; nowMs: number }): Promise<Judgement> {
  // Two tries: a long quote could cut the answer off, and the 12/04 test had 3 of 88 unreadable answers.
  for (let attempt = 1; ; attempt++) {
  const res = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1200,
    system: [
      `Today is ${todayIso(p.nowMs)} (Pacific time).`,
      "PMU Bookings On Demand sells a lead service to permanent-makeup artists. Sales path: Discovery call with the setter → Demo / Strategy call with a closer, or a Quick Start call with a coach. The team must BOOK the next call in the calendar.",
      `This lead had a ${p.calendar} call at ${ptDay(p.startMs)} PT (status: ${p.status}). NO newer call is booked in the calendar. Below are the calls (S1/S2 = the two speakers) and texts since then.`,
      "Decide:",
      "- missed: the lead and the team AGREED a next call / demo / callback, or the lead ASKED to reschedule or meet again, or the team PROMISED to call back — and it is due by today, yet nothing is booked.",
      "- later: they agreed to talk again at a specific LATER time (e.g. 'in January', 'after the holidays', 'end of the month') that is still in the future.",
      "- ok: the lead said no / not a fit / disqualified / not interested, the lead said SHE will text or call back with no date, nothing was agreed, or the lead is already a client.",
      "- ALSO ok: after the agreement or request, a person on the team DID follow up (called the lead, or texted to set a time / offer times) and the lead stopped answering. The team did its job; the lead went quiet. (Live test 12/04: Alexis Vo, Carmela Carfagno and Julie Nguyen were wrongly flagged this way.)",
      "So missed means: the agreed call/callback/reschedule was NOT made and NOT offered again by the team — e.g. a promised callback with no call that day, or a reschedule request the team never answered with new times.",
      "Be strict: missed/later need clear words in the calls or texts. Automated reminder texts from the team are not an agreement.",
      'Reply ONLY with JSON: {"verdict":"missed"|"later"|"ok","what":string,"quote":string|null,"due_date":string|null}. what = one short plain-English line of what was agreed (or why ok). quote = exact words (max 200 chars). due_date = YYYY-MM-DD for later (null otherwise).',
    ].join("\n"),
    messages: [{ role: "user", content: p.story.slice(0, 40000) || "(no calls or texts)" }],
  });
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  try {
    const j = JSON.parse((text.match(/\{[\s\S]*\}/) ?? [text])[0]) as Partial<Judgement>;
    const verdict = j.verdict === "missed" || j.verdict === "later" ? j.verdict : "ok";
    const due = typeof j.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.due_date) ? j.due_date : null;
    return { verdict: verdict === "later" && !due ? "missed" : verdict, what: String(j.what ?? "").slice(0, 300), quote: j.quote ? String(j.quote).slice(0, 300) : null, due_date: verdict === "later" ? due : null };
  } catch {
    if (attempt < 2) continue;
    throw new Error("AI answer was not JSON");
  }
  }
}

async function alertOwner(svc: Svc, row: { appt_id: string; contact_id: string; contact_name: string; calendar: string; appt_start: string; what: string; quote: string | null }, text: boolean, errors: string[]): Promise<boolean> {
  const startMs = Date.parse(row.appt_start);
  const filed = await fileAlert(svc, {
    type: ALERT_TYPE,
    severity: "high",
    title: `No call booked for ${row.contact_name} — ${row.what}`.slice(0, 200),
    detail: `${row.calendar} call ${ptDay(startMs)} PT. Nothing newer is booked in the calendar.${row.quote ? ` They said: "${row.quote}"` : ""} Lead: ${ghlContactUrl(LOC, row.contact_id)}`,
    source_key: row.appt_id,
    meta: { contactId: row.contact_id, appt: row.appt_id },
  });
  if (!filed) return false;
  const s = await getCheckSettings(svc);
  const msg = `📅 No call booked for ${row.contact_name}: ${row.what}`.slice(0, 300);
  const e1 = await pushTheOwner(s.pushWebhook, { contactId: row.contact_id, title: `📅 No call booked: ${row.contact_name}`, message: `${row.what}. Tap to open the chat.` });
  if (e1) errors.push(`push: ${e1}`);
  if (text) {
    const e2 = await textTheOwner(s.phone, `${msg}\n${row.quote ? `"${row.quote.slice(0, 160)}"\n` : ""}${ghlContactUrl(LOC, row.contact_id)}`);
    if (e2) errors.push(`text: ${e2}`);
  }
  return true;
}

export async function runMissedBookingCheck(svc: Svc, opts: { now?: number; dry?: boolean; lookBackDays?: number; deadlineMs?: number } = {}): Promise<MissedResult & { rows?: unknown[] }> {
  const now = opts.now ?? Date.now();
  const started = Date.now();
  const deadline = opts.deadlineMs ?? 270_000;
  const res: MissedResult & { rows?: unknown[] } = { checked: 0, judged: 0, missed: [], later: [], ok: [], dueAlerts: [], skipped: [], errors: [] };
  if (opts.dry) res.rows = [];
  const settings = await getMissedSettings(svc);
  if (!settings.enabled && !opts.dry) { res.skipped.push("switched off"); return res; }
  const { token: tok, error } = await getAppLocationToken(LOC);
  if (!tok) { res.errors.push(`no GHL token: ${error ?? "unknown"}`); return res; }
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const pipes = await ghl<{ pipelines?: { id: string; name: string }[] }>(tok, `/opportunities/pipelines?locationId=${LOC}`);
  const journey = new Set((pipes.pipelines ?? []).filter((p) => /client journey/i.test(p.name)).map((p) => p.id));

  // Every booking from the look-back start to 90 days ahead, by lead.
  const lookBack = (opts.lookBackDays ? opts.lookBackDays * 86400_000 : LOOK_BACK_MS);
  let idx: CalIndex;
  try { idx = await calendarIndex(tok, now - lookBack, now + 90 * 86400_000); }
  catch (e) { res.errors.push(`calendar read failed: ${e instanceof Error ? e.message : "unknown"}`); return res; } // never alert without the calendar

  /* 0) What makes an open alert normal again (lib/alert-rules): a newer
     call is on the calendar now. Before 12/11/2026 an alert never closed by
     itself (Lesley M Stokes: her demo WAS booked, the alert stayed on the
     board). The calendar is the proof; a failed read keeps the alert. */
  if (!opts.dry) {
    const { data: openRows } = await svc.from("alerts").select("id, meta").eq("type", ALERT_TYPE).eq("status", "open");
    for (const a of (openRows ?? []) as Array<{ id: string; meta: { appt?: string; contactId?: string } | null }>) {
      const appt = a.meta?.appt, contactId = a.meta?.contactId;
      if (!appt || !contactId) continue;
      try {
        const { data: chk } = await svc.from("missed_booking_checks").select("appt_start").eq("appt_id", appt).maybeSingle();
        const startMs = Date.parse(String((chk as { appt_start?: string } | null)?.appt_start ?? ""));
        if (!Number.isFinite(startMs)) continue;
        if (await hasNewerBooking(tok, idx, contactId, startMs, appt)) {
          await svc.from("alerts").update({ status: "resolved", resolved_by: "system (a newer call is booked on the calendar)", resolved_at: new Date().toISOString() }).eq("id", a.id);
        }
      } catch (e) { res.errors.push(`self-close: ${e instanceof Error ? e.message : "failed"}`); }
    }
  }

  // 1) "Later" promises that are now due.
  if (!opts.dry) {
    const { data: due } = await svc.from("missed_booking_checks").select("*").eq("status", "waiting").lte("due_date", todayIso(now));
    for (const r of (due ?? []) as Array<{ appt_id: string; contact_id: string; contact_name: string; calendar: string; appt_start: string; what: string; quote: string | null }>) {
      try {
        if (await hasNewerBooking(tok, idx, r.contact_id, Date.parse(r.appt_start), r.appt_id)) {
          await svc.from("missed_booking_checks").update({ status: "booked", checked_at: new Date().toISOString() }).eq("appt_id", r.appt_id);
          continue;
        }
        const sent = await alertOwner(svc, { ...r, what: `due today — ${r.what}` }, settings.text, res.errors);
        await svc.from("missed_booking_checks").update({ status: "alerted", alerted_at: sent ? new Date().toISOString() : null, checked_at: new Date().toISOString() }).eq("appt_id", r.appt_id);
        res.dueAlerts.push(r.contact_name);
      } catch (e) { res.errors.push(`${r.contact_name}: ${e instanceof Error ? e.message : "failed"}`); }
    }
  }

  // 2) Appointments that started 20 h – N days ago, not judged yet.
  let evs: CalEvent[] = [];
  try { evs = await events(tok, Object.keys(SALES_CALENDARS), now - lookBack, now - CHECK_AFTER_MS); }
  catch (e) { res.errors.push(e instanceof Error ? e.message : "calendar read failed"); return res; }
  evs = evs.filter((e) => statusOf(e) !== "invalid" && Date.parse(e.startTime) <= now - CHECK_AFTER_MS);
  // Latest appointment per lead only.
  const latest = new Map<string, CalEvent>();
  for (const e of evs) { const cur = latest.get(e.contactId!); if (!cur || Date.parse(cur.startTime) < Date.parse(e.startTime)) latest.set(e.contactId!, e); }
  const ids = [...latest.values()].map((e) => e.id);
  const { data: done } = opts.dry ? { data: [] } : await svc.from("missed_booking_checks").select("appt_id").in("appt_id", ids.length ? ids : ["-"]);
  const judged = new Set(((done ?? []) as { appt_id: string }[]).map((r) => r.appt_id));

  const todo = [...latest.values()].filter((ev) => !judged.has(ev.id));
  let next = 0, timedOut = false;
  const worker = async () => { for (;;) {
    const ev = todo[next++];
    if (!ev) return;
    if (Date.now() - started > deadline) { timedOut = true; return; }
    res.checked++;
    const startMs = Date.parse(ev.startTime);
    const calendar = SALES_CALENDARS[ev.calendarId] ?? "Sales";
    const base = { appt_id: ev.id, contact_id: ev.contactId!, calendar, appt_start: new Date(startMs).toISOString(), checked_at: new Date().toISOString() };
    try {
      const save = async (row: Record<string, unknown>) => {
        if (opts.dry) { res.rows!.push({ ...base, ...row }); return; }
        const { error: e } = await svc.from("missed_booking_checks").upsert({ ...base, ...row }, { onConflict: "appt_id" });
        if (e) res.errors.push(`save: ${e.message}`);
      };
      if (await hasNewerBooking(tok, idx, ev.contactId!, startMs, ev.id)) { await save({ status: "booked" }); continue; }
      if (await isClient(tok, ev.contactId!, journey)) { await save({ status: "client" }); continue; }
      const story = await leadStory(tok, ev.contactId!, startMs - 12 * 3600_000);
      if (!story.talked) { await save({ contact_name: story.name, status: "no_talk" }); continue; } // the lead never answered — the follow-up texts handle that
      const j = await judge(anthropic, { calendar, startMs, status: statusOf(ev), story: story.text, nowMs: now });
      res.judged++;
      const label = `${story.name} (${calendar} ${ptDay(startMs)}): ${j.what}`;
      if (j.verdict === "ok") { res.ok.push(label); await save({ contact_name: story.name, status: "ok", verdict: "ok", what: j.what, quote: j.quote }); continue; }
      if (j.verdict === "later" && j.due_date && j.due_date > todayIso(now)) {
        res.later.push(`${label} → ${j.due_date}`);
        await save({ contact_name: story.name, status: "waiting", verdict: "later", what: j.what, quote: j.quote, due_date: j.due_date });
        continue;
      }
      res.missed.push(label);
      let sent = false;
      if (!opts.dry) sent = await alertOwner(svc, { ...base, contact_name: story.name, what: j.what, quote: j.quote }, settings.text, res.errors);
      await save({ contact_name: story.name, status: "alerted", verdict: "missed", what: j.what, quote: j.quote, alerted_at: sent ? new Date().toISOString() : null });
    } catch (e) { res.errors.push(`${ev.id}: ${e instanceof Error ? e.message : "failed"}`); } // not saved → tried again next run
  } };
  await Promise.all(Array.from({ length: 2 }, worker)); // 2 leads at a time (4 hit GHL's rate limit)
  if (timedOut) res.skipped.push("time limit — the rest are checked next run");
  return res;
}
