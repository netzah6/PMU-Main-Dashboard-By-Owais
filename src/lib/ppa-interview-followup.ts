import type { SupabaseClient } from "@supabase/supabase-js";
import { agencyToken, fetchContact, findLaunchCall, welcomeLink, summary, type Row } from "@/lib/ppa-onboarding";

/* Interview follow-up (owner, 12/10/2026): clients who watch the Tracey +
   Martha interviews believe in the process and stay longer.
   1) 1 day after the launch call is booked, interviews under 90% →
      reminder text + email (from the agency account, speaking as Nicolas).
   2) Morning of the launch call, still under 90% → note on her contact +
      a task for her assigned user (the coach): "open the call with them".
   Watched → nothing.

   Ships OFF: app_settings ppa_interview_followup = {"on": false}.
   The WORDS below wait for the owner's OK — nothing goes to a client before.
   {"on": false, "testIds": ["<contactId>"]} runs it for test contacts only. */

export const FOLLOWUP_KEY = "ppa_interview_followup";
const GHL = "https://services.leadconnectorhq.com";
const TZ = "America/Los_Angeles";

// ── Words (DRAFT — owner approves before it goes on) ─────────────────────────
export function reminderSms(first: string, callAt: string, link: string): string {
  return `Hi ${first || "there"}, it's Nicolas from PMU Bookings On Demand 👋 Before our launch call on ${callDay(callAt)}, please watch the 2 client interviews (Tracey and Martha). They show how artists like you make much more from every client, and they make our call more useful for you: ${link}`;
}
export function reminderEmail(first: string, callAt: string, link: string): { subject: string; html: string } {
  return {
    subject: "Before our launch call: watch these 2 interviews",
    html: `<p>Hi ${esc(first || "there")},</p>
<p>It's Nicolas. I'm excited for our launch call on <b>${esc(callDay(callAt))}</b>.</p>
<p>Before we meet, please watch the 2 client interviews:</p>
<ul><li><b>Tracey</b> — $1,475 from one brows client</li><li><b>Martha</b> — $1,000 from a $350 client</li></ul>
<p>They show what is possible for you, and they make our call much more useful.</p>
<p><a href="${link}" style="display:inline-block;background:#28c4bc;color:#fff;padding:12px 20px;border-radius:10px;font-weight:bold;text-decoration:none">Watch the interviews</a></p>
<p>See you soon,<br>Nicolas<br>PMU Bookings On Demand</p>`,
  };
}
export function coachNote(name: string, tracey: number, martha: number): string {
  return `🎬 ${name || "This client"} has NOT watched the success interviews yet (Tracey ${tracey}%, Martha ${martha}%). Open today's launch call with them.`;
}
// ─────────────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
function callDay(iso: string) {
  return new Date(iso).toLocaleString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });
}
const laDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const laHour = (d: Date) => Number(d.toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hour12: false }));

async function ghlPost(token: string, path: string, body: unknown, version = "2021-07-28"): Promise<{ ok: boolean; detail: string }> {
  try {
    const r = await fetch(`${GHL}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Version: version, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    return { ok: r.ok, detail: r.ok ? "ok" : `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}` };
  } catch (e) { return { ok: false, detail: e instanceof Error ? e.message : String(e) }; }
}

export type FollowupAction = { contactId: string; name: string | null; action: "reminder" | "coach_note"; detail: string };

export async function runInterviewFollowup(svc: SupabaseClient, opts: { dry: boolean; now?: Date }): Promise<{ on: boolean; testIds: string[]; actions: FollowupAction[]; checked: number }> {
  const now = opts.now ?? new Date();
  const { data: sw } = await svc.from("app_settings").select("value").eq("key", FOLLOWUP_KEY).maybeSingle();
  const cfg = (sw?.value ?? {}) as { on?: boolean; testIds?: string[] };
  const on = cfg.on === true;
  const testIds = Array.isArray(cfg.testIds) ? cfg.testIds.map(String) : [];
  const actions: FollowupAction[] = [];
  if (!on && !testIds.length && !opts.dry) return { on, testIds, actions, checked: 0 };

  // Clients who reached the booking step in the last 30 days.
  const since = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const { data } = await svc.from("ppa_onboarding").select("*").gte("last_seen_at", since).limit(500);
  const rows = ((data ?? []) as Row[]).filter((r) => r.steps?.["9"]?.opened || r.launch_call_at);
  const tok = await agencyToken();
  if (!tok) throw new Error("no GHL token for the agency account");

  for (const r of rows) {
    const live = on || testIds.includes(r.contact_id);
    // Fresh launch call from GHL (it may have been moved or cancelled).
    const call = await findLaunchCall(tok, r.contact_id);
    if (!opts.dry) await svc.from("ppa_onboarding").update({ launch_call_at: call?.at ?? null, launch_checked_at: now.toISOString(), launch_booked_at: call ? (r.launch_booked_at ?? call.booked ?? now.toISOString()) : r.launch_booked_at }).eq("contact_id", r.contact_id);
    if (!call || Date.parse(call.at) < now.getTime()) continue;
    const s = summary(r);
    if (s.interviewsWatched) continue;
    const booked = r.launch_booked_at ?? call.booked;

    // 1) Reminder — a day after booking, texting hours only (9 AM–6 PM PT).
    if (!r.reminder_sent_at && booked && now.getTime() - Date.parse(booked) >= 24 * 3600_000 && laHour(now) >= 9 && laHour(now) < 18) {
      const c = await fetchContact(tok, r.contact_id);
      if (!c || String(c.id) !== r.contact_id) continue;
      const link = welcomeLink(r.contact_id, 10);
      const sms = reminderSms(c.firstName, call.at, link);
      if (opts.dry || !live) { actions.push({ contactId: r.contact_id, name: r.name, action: "reminder", detail: `would send: ${sms}` }); }
      else {
        const em = reminderEmail(c.firstName, call.at, link);
        const a = c.phone ? await ghlPost(tok, "/conversations/messages", { type: "SMS", contactId: r.contact_id, message: sms }, "2021-04-15") : { ok: false, detail: "no phone" };
        const b = c.email ? await ghlPost(tok, "/conversations/messages", { type: "Email", contactId: r.contact_id, subject: em.subject, html: em.html }, "2021-04-15") : { ok: false, detail: "no email" };
        if (a.ok || b.ok) await svc.from("ppa_onboarding").update({ reminder_sent_at: now.toISOString() }).eq("contact_id", r.contact_id);
        actions.push({ contactId: r.contact_id, name: r.name, action: "reminder", detail: `text ${a.detail} · email ${b.detail}` });
      }
    }

    // 2) Coach note — morning of the call (from 7 AM PT).
    if (!r.coach_note_at && laDate(new Date(call.at)) === laDate(now) && laHour(now) >= 7) {
      const note = coachNote(r.name ?? "", s.pct("tracey"), s.pct("martha"));
      if (opts.dry || !live) { actions.push({ contactId: r.contact_id, name: r.name, action: "coach_note", detail: `would note: ${note}` }); continue; }
      const c = await fetchContact(tok, r.contact_id);
      const n = await ghlPost(tok, `/contacts/${r.contact_id}/notes`, { body: note });
      const t = c?.assignedTo
        ? await ghlPost(tok, `/contacts/${r.contact_id}/tasks`, { title: "🎬 Interviews not watched — open the launch call with them", body: note, dueDate: new Date(Math.min(Date.parse(call.at), now.getTime() + 3600_000)).toISOString(), completed: false, assignedTo: c.assignedTo })
        : { ok: false, detail: "no assigned user" };
      if (n.ok || t.ok) await svc.from("ppa_onboarding").update({ coach_note_at: now.toISOString() }).eq("contact_id", r.contact_id);
      actions.push({ contactId: r.contact_id, name: r.name, action: "coach_note", detail: `note ${n.detail} · task ${t.detail}` });
    }
  }
  return { on, testIds, actions, checked: rows.length };
}
