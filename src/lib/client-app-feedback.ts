import { cache } from "react";
import { createServiceClient } from "@/lib/supabase/server";
import { chatAccount, niceName } from "@/lib/client-app";
import { ownAppointment, pastAppointments } from "@/lib/client-app-bookings";
import {
  FB_NOTES_MAX, FB_OUTCOMES, FB_STATUSES,
  type FbAnswer, type FbAppt, type FbOutcome, type FbStatus, type FbView, type TeamFeedback, type TeamFeedbackRow,
} from "@/lib/client-app-feedback-shared";

/* Client app · "How did it go?" (owner, 11/29/2026). In his words: "I want
   the PMU artist to fill in after each appointment: status of the appointment
   (Showed / Reschedule / No Show / Cancelled), lead quality 1-10, what was
   the outcome (Closed / Consultation Only / Disqualified / Other add notes),
   if they closed how much they spent, notes for the team — so we can have a
   feedback on their account."

   The APPOINTMENTS are read live from her own calendars (the ones that
   already started, last 14 days). Her ANSWERS are kept in
   client_app_appt_feedback and shown to the team on her client profile.

   It is information only. Nothing here changes her billing or her credits
   (a "No show" from her is NOT an automatic credit — the team decides), and
   nothing is written back to GoHighLevel: changing an appointment's status
   there would fire her account's workflows and text her client. */

const ASK_DAYS = 14;          // how far back we ask about an appointment
const KEEP_DAYS = 60;         // how far back an answer may still be added or changed
const DONE_SHOWN = 30;        // answered rows on the screen
const MAX_PER_DAY = 200;      // saves per client per day
const MONEY_MAX = 100_000;
/* Never asked about: a hold that was never confirmed (no deposit) and a time
   that was cancelled before it started — neither was an appointment. */
const NOT_AN_APPOINTMENT = /invalid|cancel/;

type Row = {
  appt_id: string; contact_name: string | null; appt_start: string | null; status: string; lead_quality: number;
  outcome: string | null; amount: number | null; notes: string | null; updated_at: string;
};
const COLS = "appt_id, contact_name, appt_start, status, lead_quality, outcome, amount, notes, updated_at";
const answerOf = (r: Row): FbAnswer => ({
  status: (FB_STATUSES.find((s) => s.key === r.status)?.key ?? "showed") as FbStatus,
  quality: Number(r.lead_quality) || 0,
  outcome: (FB_OUTCOMES.find((o) => o.key === r.outcome)?.key ?? null) as FbOutcome | null,
  amount: r.amount != null ? Number(r.amount) : null,
  notes: r.notes ?? "",
});
const whenOf = (tz: string, ms: number) => {
  const d = new Date(ms);
  return `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz })} · ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
};

export const loadFeedback = cache(async (token: string): Promise<FbView | null> => {
  const acct = await chatAccount(token);
  if (!acct) return null;
  const svc = createServiceClient();
  const [past, { data: saved }] = await Promise.all([
    pastAppointments(acct, Date.now() - ASK_DAYS * 86_400_000),
    svc.from("client_app_appt_feedback").select(COLS).eq("owner_key", acct.ownerKey)
      .gte("appt_start", new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString()).order("appt_start", { ascending: false }).limit(500),
  ]);
  const rows = (saved ?? []) as Row[];
  const answered = new Set(rows.map((r) => r.appt_id));
  const open = past.list.filter((a) => !answered.has(a.id) && !NOT_AN_APPOINTMENT.test(a.status));
  const ids = [...new Set(open.map((a) => a.contactId))];
  const { data: people } = ids.length
    ? await svc.from("ghl_contacts").select("id, contact_name").eq("owner_key", acct.ownerKey).in("id", ids)
    : { data: [] };
  const nameOf = new Map(((people ?? []) as Array<{ id: string; contact_name: string | null }>).map((p) => [p.id, (p.contact_name ?? "").trim()]));
  return {
    ok: past.ok,
    todo: open.map((a): FbAppt => ({
      id: a.id, name: niceName(nameOf.get(a.contactId) || a.title || "Appointment"), when: whenOf(acct.tz, a.startMs),
      hint: a.status === "showed" ? "showed" : /no.?show/.test(a.status) ? "no_show" : null,
      answer: null,
    })),
    done: rows.slice(0, DONE_SHOWN).map((r): FbAppt => ({
      id: r.appt_id, name: niceName(r.contact_name), when: r.appt_start ? whenOf(acct.tz, new Date(r.appt_start).getTime()) : "",
      hint: null, answer: answerOf(r),
    })),
  };
});

type Result = { ok: true } | { ok: false; error: string; status: number };
const bad = (error: string, status = 400): Result => ({ ok: false, error, status });

export type FeedbackInput = { id?: unknown; status?: unknown; quality?: unknown; outcome?: unknown; amount?: unknown; notes?: unknown };
export async function saveFeedback(token: string, a: FeedbackInput): Promise<Result> {
  const acct = await chatAccount(token);
  if (!acct) return bad("Not available");
  const status = FB_STATUSES.find((s) => s.key === a.status)?.key;
  if (!status) return bad("Pick the status of the appointment");
  const quality = Number(a.quality);
  if (!Number.isInteger(quality) || quality < 1 || quality > 10) return bad("Pick the lead quality, from 1 to 10");
  // The outcome is about what happened in the chair, so it is only asked when she came.
  const outcome = status === "showed" ? FB_OUTCOMES.find((o) => o.key === a.outcome)?.key ?? null : null;
  if (status === "showed" && !outcome) return bad("Pick the outcome of the appointment");
  let amount: number | null = null;
  if (outcome === "closed") {
    const raw = String(a.amount ?? "").replace(/[$,\s]/g, "");
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n < 0 || n > MONEY_MAX) return bad("Type how much the client spent, like 450");
    amount = Math.round(n * 100) / 100;
  }
  const notes = String(a.notes ?? "").replace(/\r\n/g, "\n").trim().slice(0, FB_NOTES_MAX);
  if (outcome === "other" && !notes) return bad("Add a note, so the team knows what happened");

  // Her own appointment, and one that already started — read live with her account's key.
  const appt = await ownAppointment(acct, String(a.id ?? ""));
  if (!appt) return bad("We couldn't open this appointment. Please try again.", 502);
  const now = Date.now();
  if (appt.startMs > now) return bad("This appointment hasn't happened yet.", 409);
  if (appt.startMs < now - KEEP_DAYS * 86_400_000) return bad("This appointment is too old to change.", 409);

  const svc = createServiceClient();
  const { count } = await svc.from("client_app_appt_feedback").select("appt_id", { count: "exact", head: true })
    .eq("owner_key", acct.ownerKey).gte("updated_at", new Date(now - 86_400_000).toISOString());
  if ((count ?? 0) >= MAX_PER_DAY) return bad("That's a lot for one day — please try again tomorrow.", 429);
  const { data: person } = await svc.from("ghl_contacts").select("contact_name").eq("id", appt.contactId).eq("owner_key", acct.ownerKey).maybeSingle();
  const name = ((person as { contact_name: string | null } | null)?.contact_name ?? "").trim() || appt.title || null;
  const iso = new Date(now).toISOString();
  const { error } = await svc.from("client_app_appt_feedback").upsert({
    owner_key: acct.ownerKey, appt_id: appt.id, contact_id: appt.contactId, contact_name: name,
    appt_start: new Date(appt.startMs).toISOString(), status, lead_quality: quality, outcome, amount, notes: notes || null, updated_at: iso,
  }, { onConflict: "owner_key,appt_id" });
  return error ? bad("Couldn't save — please try again", 500) : { ok: true };
}

/** For the team: what one client told us, newest first (last 90 days). */
export async function teamFeedback(ownerKey: string): Promise<TeamFeedback> {
  const { data } = await createServiceClient().from("client_app_appt_feedback").select(COLS).eq("owner_key", ownerKey)
    .gte("appt_start", new Date(Date.now() - 90 * 86_400_000).toISOString()).order("appt_start", { ascending: false }).limit(300);
  const rows = ((data ?? []) as Row[]).map((r): TeamFeedbackRow => ({ ...answerOf(r), id: r.appt_id, name: niceName(r.contact_name), at: r.appt_start, filledAt: r.updated_at }));
  const n = (s: FbStatus) => rows.filter((r) => r.status === s).length;
  const closed = rows.filter((r) => r.outcome === "closed");
  return {
    rows, count: rows.length,
    avgQuality: rows.length ? Math.round((rows.reduce((t, r) => t + r.quality, 0) / rows.length) * 10) / 10 : null,
    showed: n("showed"), noShow: n("no_show"), rescheduled: n("rescheduled"), cancelled: n("cancelled"),
    closed: closed.length, revenue: Math.round(closed.reduce((t, r) => t + (r.amount ?? 0), 0) * 100) / 100,
  };
}
