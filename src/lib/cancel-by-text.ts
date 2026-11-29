import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { locationTimezone, wallToIso } from "@/lib/onebox";
import { firstName, readContact } from "@/lib/pick-email";
import { AUTOMATED_SOURCES, lowerTags } from "@/lib/pick-sms";
import { loadDirectory } from "@/lib/closebot-coverage";
import { fileAlert, ghlContactUrl } from "@/lib/alerts";
import { leaveWorkflows, type LeaveResult } from "@/lib/appointment-cancel";
import { ensureContactOwner } from "@/lib/artist-notify";

type Svc = ReturnType<typeof createServiceClient>;

/* "She cancels or moves by text, reminders keep coming" (leak fix 4, research
   11/28–11/29/2026).

   THE LEAK: the studio's "CC - Bookings Appointment Confirmation + Reminders"
   workflow only follows the calendar. When a client texts "I need to cancel"
   or "can we do next week?", the artist answers in the chat but often never
   changes the calendar, so the 48 h / 24 h / 2 h reminders for the OLD time
   keep going (124 wrong reminders to 69 clients in 60 days; one client
   answered "Cancel", which GHL treats as STOP, so the studio can't text her
   any more).

   THE JOB (hourly, a lease so two runs never overlap):
   1. Watch list, LIVE from GHL: every studio not on a skip list → every
      calendar → CONFIRMED bookings in the next 14 days (the synced
      ghl_appointments table updates every 12 h and misses most of them).
   2. Which of those clients texted since the last run: one conversation
      search per studio, then her message history (export) for the ones with
      new activity. Only new INBOUND texts count, each read once.
   3. A model reads her last ~24 messages and ALL her future bookings and
      gives ONE answer: still_coming / cancel / move / calendar_wrong /
      unclear (+ same_day: she still comes that day, only another hour).
   4. The plan (planFor, pure): a clear cancel / move / calendar_wrong on a
      DIFFERENT day, the visit more than 2 hours away, and ALL her future
      bookings (any status but cancelled / hold) on that one day (copies of
      one visit count as one) → STOP: she is taken out of the CC workflow
      (the calendar's own one when a studio has two) — reminders for that
      visit end. The appointment itself is NEVER changed. Anything else
      that is a clear change (same day, under 2 hours, bookings on 2+ days)
      → the artist is told only. still_coming / unclear → nothing. Any
      booking created or changed after her text (cancelled ones too) = the
      artist already acted → nothing.
   5. Right before acting her bookings are read again; the job acts only on
      the SAME booking the model judged, and never does more than planned
      (an "artist only" never turns into a stop).
   6. The artist is told by a GHL workflow: we give the contact an owner
      (ensureContactOwner) and add the tag "client-change-request"; the
      studio's "CC - Client Asked to Cancel/Move -> Notify Artist" workflow
      texts the contact owner the owner-approved text and removes the tag
      (spec: docs/cancel-by-text-ghl-workflow.md). A studio without that
      workflow published gets no tag, and the card says the artist was NOT
      texted.
   7. A card on the Alerts tab (type client_change) with her text and the
      booked time. It closes by itself when the booking is cancelled or
      moved, or when the start time passes.
   ONE stop and ONE artist text per booking (appointment id + start), even
   if she texts the same thing three times: the row is claimed before
   anything is done in GHL, and a GHL call is never retried by itself (it
   may have gone through). An "artist only" can later become a stop for the
   same booking (the artist is not texted twice). A claim left behind by a
   run that was cut off gets a card on the next run. Watch-mode rows never
   take that slot. A client on Do Not Disturb still gets her reminders
   stopped and the artist told; the card says to CALL her.

   Never: the agency account, the Demo (only with a test flag), studios in
   app_settings address_check_skip (keep-out list) or cancel_by_text_skip
   (this feature's own list: studios whose reminders are off on purpose);
   test contacts. A skip list that can't be read (or, for a real run, is
   missing) stops the whole run.

   Ships OFF (app_settings "cancel_by_text"), and when switched on it starts
   in "watch" mode (cards only, nothing changed in GHL) for the pilot. The
   switch is read strictly (only a real true turns it on; a studios value
   that isn't a list of ids runs on no studio). Test scripts that name their
   contacts (`only`) can pass their own mode, so a Demo test never touches
   the shared switch. ?dry=1 on the cron lists who WOULD be affected and
   writes nothing. */

export const CANCEL_BY_TEXT_KEY = "cancel_by_text";
export const CANCEL_BY_TEXT_SKIP_KEY = "cancel_by_text_skip";
const KEEP_OUT_KEY = "address_check_skip";
const CURSOR_KEY = "cancel_by_text_cursor";
const LOCK_KEY = "cancel_by_text_lock";
/* Optional, studios with two CC workflows (5 on 11/28): { workflowId: [calendarId] }.
   GHL's public API can't show which calendar a workflow's trigger is on, so
   this map (read from the GHL tab) narrows the removal to that calendar's
   workflow. Without an entry every CC workflow of the studio is left —
   safe, because a STOP only happens when all her future bookings are one
   visit. */
const CC_CALENDARS_KEY = "cancel_by_text_cc_calendars";
const TABLE = "cancel_by_text_events";
export const CHANGE_TAG = "client-change-request";
export const CC_WORKFLOW = /^\s*CC\s*-\s*Bookings Appointment Confirmation \+ Reminders\b/i;
/** The studio's workflow that texts the artist when CHANGE_TAG lands (docs/cancel-by-text-ghl-workflow.md). */
export const NOTIFY_WORKFLOW = /^\s*CC\s*-\s*Client Asked to Cancel\s*\/\s*Move\s*(?:-+\s*>|→)\s*Notify Artist\b/i;

const GHL = "https://services.leadconnectorhq.com";
const AGENCY_LOCATION_ID = process.env.GHL_LOCATION_ID || "SfpNMJ5YU9lBkxss47lK";
const DEMO_LOCATION = "asaIf2fxizaCNJ71iywk";
const MODEL = process.env.CANCEL_BY_TEXT_MODEL || "claude-opus-5-5";
/* Owner 11/29/2026: "When a client texts to cancel or move, that's the
   permanent makeup artist's responsibility, not mine as the agency owner" →
   no cards on the dashboard Alerts tab, in watch or act mode. Every decision
   is kept in cancel_by_text_events (Claude reviews it); the artist gets the
   GHL text when the job acts. */
const ALERTS_TAB_CARDS = false;
const EFFORT = process.env.CANCEL_BY_TEXT_EFFORT || "medium";

const H = 3600_000;
const WATCH_AHEAD_MS = 14 * 24 * H;  // confirmed bookings in the next 14 days
const MIN_LEAD_MS = 2 * H;           // the 2-hour reminder: under this there is nothing left to stop
const FIRST_LOOKBACK_MS = 2 * H;     // first run ever: texts from the last 2 hours
const MAX_LOOKBACK_MS = 6 * H;       // never reach further back than this (a stuck cursor)
const OVERLAP_MS = 10 * 60_000;      // re-read the edge of the last run (each text is read once anyway)
const THREAD_MAX = 24;               // her last ~20 messages
const ROUTE_LIMIT_MS = 300_000;     // the cron route's maxDuration (Vercel kills the run there)
const ACT_RESERVE_MS = 90_000;      // no new claim this close to the limit (re-read + GHL writes need the time)
const WRITE_RESERVE_MS = 45_000;    // after the re-read: no GHL write this close to the limit
const STALE_CLAIM_MS = 15 * 60_000; // a claim this old belongs to a run that was cut off (runs never overlap)
const LOCK_MS = ROUTE_LIMIT_MS + 10_000;
const STUDIO_CONCURRENCY = 6;
const CONTACT_CONCURRENCY = 4;

// ─── Switch ─────────────────────────────────────────────────────────────────
export type CancelByTextSettings = {
  enabled: boolean;
  mode: "watch" | "act";        // watch = Alerts-tab card only (pilot); act = stop reminders + tell the artist + card
  studios: string[] | null;     // pilot: only these location ids; null = every studio not skipped; [] = none
  includePaused: boolean;       // also studios that are Paused on Clients Master (owner decides)
  startAt: string | null;
  updatedBy?: string | null;
  problem?: string | null;      // a switch value of the wrong type (it was read the safe way)
};

/* Strict, fails closed: the switch is edited by hand in app_settings, so
   only a real true turns something on ("false" as text is off), a mode
   other than "act" is watch, and a studios value that is not a non-empty
   list of location ids runs on NO studio (never on the whole fleet). */
export function cleanSettings(raw: unknown): CancelByTextSettings {
  const v = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const problems: string[] = [];
  for (const k of ["enabled", "includePaused"]) if (v[k] != null && typeof v[k] !== "boolean") problems.push(`${k} is not true/false (read as false)`);
  if (v.mode != null && v.mode !== "watch" && v.mode !== "act") problems.push(`mode "${String(v.mode)}" is not watch/act (read as watch)`);
  let studios: string[] | null = null;
  if (v.studios != null) {
    const list = Array.isArray(v.studios) ? (v.studios as unknown[]) : [];
    if (list.length && list.every((s) => typeof s === "string" && s.trim())) studios = list.map((s) => String(s).trim());
    else { studios = []; problems.push("studios is not a list of location ids (runs on no studio)"); }
  }
  return {
    enabled: v.enabled === true,
    mode: v.mode === "act" ? "act" : "watch",
    studios,
    includePaused: v.includePaused === true,
    startAt: typeof v.startAt === "string" && v.startAt ? v.startAt : null,
    updatedBy: typeof v.updatedBy === "string" ? v.updatedBy : null,
    problem: problems.length ? problems.join("; ") : null,
  };
}

export async function getCancelByTextSettings(svc: Svc): Promise<CancelByTextSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", CANCEL_BY_TEXT_KEY).maybeSingle();
  return cleanSettings(data?.value ?? null);
}

const isMissingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(String(e.message ?? "")));

/** On → counting starts now. Refuses while the table is missing. */
export async function setCancelByTextSettings(svc: Svc, patch: Partial<Pick<CancelByTextSettings, "enabled" | "mode" | "studios" | "includePaused">>, by: string): Promise<CancelByTextSettings> {
  const prev = await getCancelByTextSettings(svc);
  const merged = cleanSettings({ ...prev, ...patch, updatedBy: by });
  if (merged.problem) throw new Error(`Switch not changed: ${merged.problem}`);
  const next: CancelByTextSettings = { enabled: merged.enabled, mode: merged.mode, studios: merged.studios, includePaused: merged.includePaused, startAt: merged.startAt, updatedBy: by };
  if (next.enabled) {
    const probe = await svc.from(TABLE).select("id").limit(1);
    if (isMissingTable(probe.error)) throw new Error(`The ${TABLE} table isn't created yet (supabase/cancel-by-text.sql) — it stays off.`);
    if (probe.error) throw new Error(probe.error.message);
    if (!prev.enabled) next.startAt = new Date().toISOString();
  }
  const { error } = await svc.from("app_settings").upsert({ key: CANCEL_BY_TEXT_KEY, value: next, updated_by: by, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return next;
}

// ─── What the model reads ───────────────────────────────────────────────────
export type ThreadMsg = {
  id: string; at: number; dir: "in" | "out";
  auto: boolean;                 // sent by an automation (reminders, confirmations, follow-ups)
  kind: "text" | "call";
  body: string; callSecs?: number;
  isNew?: boolean;               // her text since the last check (the reason we read)
};
export type Booking = { id: string; calendarId: string; startMs: number; status: string; title?: string; changedMs?: number /* last created / changed */ };
export type Answer = "still_coming" | "cancel" | "move" | "calendar_wrong" | "unclear";
export type Verdict = { answer: Answer; same_day: boolean; quote: string; why: string };
export const ANSWERS: Answer[] = ["still_coming", "cancel", "move", "calendar_wrong", "unclear"];

const lower = (s: unknown) => String(s ?? "").toLowerCase();
export const isConfirmed = (b: Booking) => lower(b.status) === "confirmed";
/** A clear "she won't come at the booked time" answer. */
export const isChange = (v: Verdict) => v.answer === "cancel" || v.answer === "move" || v.answer === "calendar_wrong";

/** "Thu 11/05 10:00 AM" on the studio's clock. */
export function wallTime(ms: number, tz: string): string {
  const d = new Date(ms);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "2-digit", day: "2-digit" }).format(d).replace(",", "");
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d).replace(/[  ]/g, " ");
  return `${day} ${time}`;
}
/** Calendar day on the studio's clock, e.g. "2026-11-05". */
export const localDay = (ms: number, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

function inWords(ms: number): string {
  const h = Math.round(ms / H);
  if (h < 1) return "in under 1 hour";
  if (h < 48) return `in about ${h} hour${h === 1 ? "" : "s"}`;
  return `in about ${Math.round(h / 24)} days`;
}

export const CLASSIFIER_SYSTEM = `You read the text messages between a permanent-makeup (PMU) studio and a client who has a booked visit.
The studio sends automatic reminders for the booked time (2 days, 1 day and 2 hours before). When a client says she won't come at the booked time, the artist often answers in the chat but forgets to change the calendar, so reminders for the old time keep coming. We want to stop those wrong reminders and tell the artist to fix the calendar — but a client who still plans to come must keep her reminders.

Decide: will she come to her NEXT booked visit (marked NEXT) on its booked DAY? Read her NEW message(s) (the reason we are reading) together with the whole thread before AND after them, and the bookings as they are in the calendar right now. Judge her plan as of the END of the thread.

Answer with exactly one of:
- "still_coming": she is coming on the booked day. Examples: she confirms; asks a question (price, address, parking, prep, how long, payment, aftercare); is running late or on her way; asks for or accepts an earlier or later hour on the SAME day; asks if an earlier day is free but keeps her booking if not ("if not, I'll keep my time", "let me know if anything opens up"); asked to move earlier in the thread but later kept the booked time; the studio offered a change and she said no or kept her time; the calendar already shows the new day she asked for; jokes and what-ifs ("unless a tornado hits", "can I cancel if it rains?", "what is your cancellation policy?"); negations ("I'm not canceling", "please don't make me reschedule", "I don't want to move it"); offers that leave it to the studio with nothing agreed ("if you need to reschedule me we can", "I can come earlier if you want"); dropping or changing one service but still coming; she has two records the same day and says which hour is hers; a message about someone else's visit, another service or another business.
- "cancel": she clearly will not come and is not asking for a new day ("I have to cancel", "I can't make it, I'll reach out when I'm ready", "please refund my deposit", "I changed my mind"), or the studio cancelled and she accepted. A one-word reply "Cancel" to a reminder counts as cancel. A serious reason she can't be there, given as her answer (she is in the hospital, a family emergency, a fever or Covid, an accident blocks her), counts as cancel even without the word — unless she says she will still come or will decide later.
- "move": she clearly will not come on the booked day and wants, or already agreed to, ANOTHER day ("can I reschedule to next week?", "I need to move my appointment, I have to work Monday", "can we push it until I'm back from vacation?", she accepts another day the studio offered, or the studio moved her to another day and she said ok).
- "calendar_wrong": she says the booked day or time we have is not her real appointment ("We changed it to 2pm on the 8th, remember?", "My appointment is wrong", "the appointment we scheduled is at 3:00 not 11", "I thought we booked Saturday", "we canceled this last week").
- "unclear": she MIGHT not come but has not decided ("I may have to reschedule", "I'm sick, I'll let you know tomorrow"), or she asks whether she could switch to another day without saying she can't make hers and nobody answered yet ("any way you could do Thursday instead of Friday?"), or the thread is too confusing to tell.

"same_day": true only when the answer is "move" or "calendar_wrong" AND she still comes on the SAME calendar day as the NEXT visit, only at another hour. Otherwise false.

Rules:
- Never guess a change. If you are torn between a change and still_coming, answer "unclear".
- A reminder or confirmation from the studio naming the booked time is not her agreement.
- Moving to another hour of the same day is NOT a cancel or a move of the day: answer "move" with same_day true only if the booked hour is wrong, else "still_coming".
- "quote": her own words that show the answer (at most 120 characters, copied from her messages; "" if none).
- "why": at most 15 plain words.`;

/* The model's answer is pinned to this shape with output_config.format (same
   as leak-scan: the current models refuse a forced tool call). */
const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string", enum: ANSWERS },
    same_day: { type: "boolean" },
    quote: { type: "string" },
    why: { type: "string" },
  },
  required: ["answer", "same_day", "quote", "why"],
  additionalProperties: false,
};

/** The text the model reads. `bookings` = everything GHL has for her; only future ones are shown. */
export function classifierInput(o: { msgs: ThreadMsg[]; bookings: Booking[]; now: number; tz: string }): string {
  const { now, tz } = o;
  const future = o.bookings
    .filter((b) => b.startMs > now && !["invalid", "deleted"].includes(lower(b.status)))
    .sort((a, b) => a.startMs - b.startMs);
  const next = future.find(isConfirmed);
  const books = future.length
    ? future.map((b, i) => `${i + 1}. ${wallTime(b.startMs, tz)} (${inWords(b.startMs - now)}) — ${lower(b.status) || "unknown"}${b === next ? "  ← NEXT visit" : ""}`).join("\n")
    : "(none)";
  const thread = [...o.msgs].sort((a, b) => a.at - b.at).slice(-THREAD_MAX).map((m) => {
    const who = m.dir === "in" ? "CLIENT" : m.auto ? "AUTO" : "STUDIO";
    const body = m.kind === "call"
      ? `(phone call${m.callSecs ? `, ${Math.max(1, Math.round(m.callSecs / 60))} min` : ""})`
      : (m.body || "(no text)").replace(/\s+/g, " ").trim().slice(0, 500);
    return `[${wallTime(m.at, tz)}] ${who}${m.isNew ? " (NEW)" : ""}: ${body}`;
  }).join("\n");
  return `Now: ${wallTime(now, tz)} (studio time)\n\nHer bookings in the calendar right now (studio time):\n${books}\n\nMessages, oldest first (CLIENT = her; STUDIO = the artist or the studio's assistant; AUTO = automatic texts):\n${thread}\n\nWill she come to the NEXT visit on its booked day? JSON only.`;
}

export type Judge = (input: string) => Promise<Verdict | null>;

/** One model read. Null = no usable answer (the run counts it as an error and tries again next text). */
export async function modelVerdict(client: Anthropic, input: string): Promise<Verdict | null> {
  try {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000, // room for the model's own thinking
      system: CLASSIFIER_SYSTEM,
      messages: [{ role: "user", content: input }],
      betas: ["server-side-fallback-2026-07-01"],
      // The installed SDK predates these fields in its types, so they are passed through as-is.
      ...({ fallbacks: "default", output_config: { effort: EFFORT, format: { type: "json_schema", schema: VERDICT_SCHEMA } } } as Record<string, unknown>),
    });
    if (res.stop_reason === "refusal") return null;
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    return parseVerdict(text);
  } catch {
    return null;
  }
}

export function parseVerdict(text: string): Verdict | null {
  try {
    const m = text.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : text) as Partial<Verdict>;
    if (!ANSWERS.includes(j.answer as Answer)) return null;
    const answer = j.answer as Answer;
    return {
      answer,
      same_day: (answer === "move" || answer === "calendar_wrong") && j.same_day === true,
      quote: String(j.quote ?? "").slice(0, 160),
      why: String(j.why ?? "").slice(0, 160),
    };
  } catch {
    return null;
  }
}

// ─── The plan (pure) ────────────────────────────────────────────────────────
export type Plan =
  | { kind: "none"; why: string }
  | { kind: "alert"; why: string; booking: Booking; visit: Booking[] }   // tell the artist; reminders stay
  | { kind: "stop"; booking: Booking; visit: Booking[] };                // stop this visit's reminders + tell the artist

const INACTIVE = ["cancelled", "canceled", "invalid", "deleted"];
/** Her bookings still on the calendar after `now` — ANY status but cancelled / hold / deleted ("new" counts too), soonest first. */
export const futureActive = (bookings: Booking[], now: number) =>
  bookings.filter((b) => b.startMs > now && !INACTIVE.includes(lower(b.status))).sort((a, b) => a.startMs - b.startMs);
/* Was the calendar changed after `atMs`? = a booking that was still ahead at
   that moment (ANY status — a cancelled one too) was created or changed
   after it. "next": such a booking is on or before the day of her next
   visit — the artist acted on the visit she wrote about, or cancelled /
   moved an earlier one so that "her next visit" is now ANOTHER booking.
   "later": only bookings after that day (e.g. the artist booked the new day
   but left the old booking). null: no change. */
export function changedAfter(bookings: Booking[], next: Booking, atMs: number, tz: string): "next" | "later" | null {
  const day = localDay(next.startMs, tz);
  let later = false;
  for (const b of bookings) {
    if (!(b.startMs > atMs && (b.changedMs ?? 0) > atMs)) continue;
    if (localDay(b.startMs, tz) <= day) return "next";
    later = true;
  }
  return later ? "later" : null;
}

/* STOP only when all of these hold: a clear change of DAY (cancel / move /
   calendar_wrong, not same-day), the next confirmed visit more than 2 hours
   away, and every future booking she has that is not cancelled / a hold
   (a "new" one too) falls on that same day (copies of one visit — 7 of the
   96 real cases had two records). Past bookings don't count: 88% of them
   stay "confirmed" forever.
   `firstTextMs` = her first judged text. A booking (cancelled ones too) on
   or before her next visit's day that was created or changed AFTER it = the
   artist already acted → nothing (changedAfter "next"). (Dry run 11/29: two
   clients asked to move and the artist moved the booking minutes later —
   stopping then would have stopped the reminders for the NEW, right time.
   Review 11/29: she has Monday + a touch-up, says "cancel Monday", the
   artist cancels Monday — without this the touch-up would become her "next
   visit" and be stopped.) Only a LATER booking changed → the artist is told,
   never a stop. */
export function planFor(v: Verdict, bookings: Booking[], now: number, tz: string, firstTextMs?: number): Plan {
  if (!isChange(v)) return { kind: "none", why: v.answer };
  const future = futureActive(bookings, now);
  const next = future.find(isConfirmed);
  if (!next) return { kind: "none", why: "no future confirmed booking" };
  const changed = firstTextMs != null ? changedAfter(bookings, next, firstTextMs, tz) : null;
  if (changed === "next") return { kind: "none", why: "the calendar was changed after her text" };
  const day = localDay(next.startMs, tz);
  const visit = future.filter((b) => localDay(b.startMs, tz) === day);
  if (v.same_day) return { kind: "alert", why: "same-day time change", booking: next, visit };
  const days = new Set(future.map((b) => localDay(b.startMs, tz))).size;
  if (days > 1) return { kind: "alert", why: `bookings on ${days} different days`, booking: next, visit };
  if (next.startMs - now <= MIN_LEAD_MS) return { kind: "alert", why: "less than 2 hours left", booking: next, visit };
  if (changed === "later") return { kind: "alert", why: "a later booking was changed after her text", booking: next, visit };
  return { kind: "stop", booking: next, visit };
}

/* The plan again, right before acting (her bookings were read again). Act
   only on the SAME booking the model judged (id + start), and never do more
   than planned: an "artist only" never turns into a stop here. */
export function recheckPlan(plan: Exclude<Plan, { kind: "none" }>, fresh: Plan): Plan {
  if (fresh.kind === "none") return fresh;
  if (bookingKey(fresh.booking) !== bookingKey(plan.booking)) return { kind: "none", why: "her next booking changed" };
  if (plan.kind === "alert") return fresh.kind === "alert" ? fresh : plan;
  return fresh;
}

/* Which of her new texts to judge: not those after which the calendar of
   her next visit was changed (changedAfter "next": that visit, or an earlier
   booking, cancelled ones too, created or changed after the text). Such a
   text was already answered by the calendar (dry run 11/29: "can we
   reschedule?" → the artist moved her 3 hours later). None left → nothing
   to do, the model is not asked. */
export function textsToJudge<T extends { at: number }>(fresh: T[], bookings: Booking[], now: number, tz: string): T[] {
  const next = futureActive(bookings, now).find(isConfirmed);
  if (!next) return [];
  return fresh.filter((m) => changedAfter(bookings, next, m.at, tz) !== "next");
}

/** One action per booking: a moved booking (same id, new start) is a new one. */
export const bookingKey = (b: Booking) => `${b.id}@${new Date(b.startMs).toISOString()}`;
/** The card of one booking: watch-mode cards and act cards apart, so a pilot card never hides the real one. */
export const cardKey = (action: "watch" | "alert" | "stopped", key: string) =>
  action === "watch" ? `client_change:watch:${key}` : action === "stopped" ? `client_change:stop:${key}` : `client_change:${key}`;

// ─── GHL reads ──────────────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** GET that waits and retries on 429 / 5xx / no answer. Null = still no answer. */
async function ghlGet(url: string, tok: string, version: string): Promise<Response | null> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${tok}`, Version: version, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r && r.status !== 429 && r.status < 500) return r;
    if (i < 3) await sleep(1_500 * (i + 1) + Math.floor(Math.random() * 1_000));
    else return r;
  }
  return null;
}
async function ghlJson<T>(url: string, tok: string, version: string): Promise<T | null> {
  const r = await ghlGet(url, tok, version);
  if (!r || !r.ok) return null;
  return (await r.json().catch(() => null)) as T | null;
}

const toMs = (v: unknown, tz: string) => {
  const s = String(v ?? "");
  if (!s) return NaN;
  return Date.parse(/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : wallToIso(s, tz));
};
const statusOf = (e: Record<string, unknown>) => lower(e.appointmentStatus ?? e.appoinmentStatus); // GHL ships both spellings

function toBooking(e: Record<string, unknown>, tz: string): Booking | null {
  if (e.deleted === true) return null;
  const startMs = toMs(e.startTime, tz);
  if (!e.id || !Number.isFinite(startMs)) return null;
  // The contact endpoint gives "2026-11-28 20:55:15" on the studio's clock, the calendar ones ISO with Z.
  const changed = Math.max(...[toMs(e.dateAdded, tz), toMs(e.dateUpdated, tz)].filter(Number.isFinite), 0);
  return { id: String(e.id), calendarId: String(e.calendarId ?? ""), startMs, status: statusOf(e), title: String(e.title ?? ""), changedMs: changed || undefined };
}

/** Confirmed bookings with a contact on every calendar of the studio, next 14 days. Null = a calendar couldn't be read. */
async function upcomingBookings(tok: string, loc: string, tz: string, now: number): Promise<Map<string, Booking[]> | null> {
  const cj = await ghlJson<{ calendars?: { id: string }[] }>(`${GHL}/calendars/?locationId=${encodeURIComponent(loc)}`, tok, "2021-04-15");
  if (!cj) return null;
  const byContact = new Map<string, Booking[]>();
  for (const cal of cj.calendars ?? []) {
    const ej = await ghlJson<{ events?: Record<string, unknown>[] }>(
      `${GHL}/calendars/events?locationId=${encodeURIComponent(loc)}&calendarId=${encodeURIComponent(cal.id)}&startTime=${now}&endTime=${now + WATCH_AHEAD_MS}`, tok, "2021-04-15");
    if (!ej) return null;
    for (const e of ej.events ?? []) {
      const b = toBooking(e, tz);
      const cid = String(e.contactId ?? "");
      if (!b || !cid || b.status !== "confirmed" || b.startMs <= now) continue;
      if (!byContact.has(cid)) byContact.set(cid, []);
      byContact.get(cid)!.push({ ...b, calendarId: b.calendarId || cal.id });
    }
  }
  return byContact;
}

/** Contacts whose conversation had any message since `sinceMs` (newest first, up to 5 pages). Null = unreadable. */
async function activeContacts(tok: string, loc: string, sinceMs: number): Promise<Set<string> | null> {
  const out = new Set<string>();
  let startAfter: number | null = null;
  for (let p = 0; p < 5; p++) {
    const j: { conversations?: Record<string, unknown>[] } | null = await ghlJson(
      `${GHL}/conversations/search?locationId=${encodeURIComponent(loc)}&limit=100&sortBy=last_message_date&sort=desc${startAfter ? `&startAfterDate=${startAfter}` : ""}`, tok, "2021-04-15");
    if (!j) return null;
    const convos: Record<string, unknown>[] = j.conversations ?? [];
    for (const c of convos) if (Number(c.lastMessageDate) >= sinceMs && c.contactId) out.add(String(c.contactId));
    const last: number = Number(convos[convos.length - 1]?.lastMessageDate);
    if (convos.length < 100 || !last || last < sinceMs) return out;
    startAfter = last;
  }
  return out;
}

const NOT_A_MESSAGE = /ACTIVITY|COMMENT|EMAIL|REVIEW/i;
/** Her texts and calls, newest first (one export page of 100). Null = unreadable. */
async function messagesOf(tok: string, loc: string, contactId: string): Promise<ThreadMsg[] | null> {
  const j = await ghlJson<{ messages?: Record<string, unknown>[] }>(
    `${GHL}/conversations/messages/export?locationId=${encodeURIComponent(loc)}&contactId=${encodeURIComponent(contactId)}&limit=100`, tok, "2021-04-15");
  if (!j) return null;
  const out: ThreadMsg[] = [];
  for (const m of j.messages ?? []) {
    const type = String(m.messageType ?? "");
    if (NOT_A_MESSAGE.test(type)) continue;
    const at = Date.parse(String(m.dateAdded ?? ""));
    const dir = lower(m.direction);
    if (!Number.isFinite(at) || (dir !== "inbound" && dir !== "outbound")) continue;
    const call = /CALL/i.test(type);
    const body = String(m.body ?? "").trim();
    if (!call && !body) continue;
    const meta = (m.meta ?? {}) as { marketplace?: { appName?: string }; call?: { duration?: number } };
    out.push({
      id: String(m.id ?? ""), at, dir: dir === "inbound" ? "in" : "out",
      auto: dir === "outbound" && AUTOMATED_SOURCES.includes(lower(m.source)),
      kind: call ? "call" : "text", body, callSecs: Number(meta.call?.duration ?? 0) || 0,
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Every booking GHL has for her (all calendars, past and future). Null = unreadable. */
async function bookingsOf(tok: string, contactId: string, tz: string): Promise<Booking[] | null> {
  const j = await ghlJson<{ events?: Record<string, unknown>[] }>(`${GHL}/contacts/${encodeURIComponent(contactId)}/appointments`, tok, "2021-07-28");
  if (!j) return null;
  return (j.events ?? []).map((e) => toBooking(e, tz)).filter((b): b is Booking => !!b);
}

/** The appointment as it is now (for the self-closing card). "gone" = deleted / not found. */
async function appointmentNow(tok: string, id: string, tz: string): Promise<Booking | "gone" | null> {
  const r = await ghlGet(`${GHL}/calendars/events/appointments/${encodeURIComponent(id)}`, tok, "2021-04-15");
  if (!r) return null;
  if (r.status === 404 || r.status === 400) return "gone";
  if (!r.ok) return null;
  const j = (await r.json().catch(() => null)) as { appointment?: Record<string, unknown>; event?: Record<string, unknown> } | null;
  const a = j?.appointment ?? j?.event;
  if (!a) return null;
  if (a.deleted === true) return "gone";
  return toBooking(a, tz) ?? "gone";
}

// ─── GHL writes (real runs only) ────────────────────────────────────────────
/** Add the alert tag (additive endpoint — an upsert body would wipe her tags). Already on → off and on again so the GHL trigger fires. */
async function tagForArtist(tok: string, contactId: string, hasTag: boolean): Promise<{ ok: boolean; note: string }> {
  const url = `${GHL}/contacts/${encodeURIComponent(contactId)}/tags`;
  const headers = { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" };
  try {
    if (hasTag) await fetch(url, { method: "DELETE", headers, body: JSON.stringify({ tags: [CHANGE_TAG] }), signal: AbortSignal.timeout(20_000) });
    const r = await fetch(url, { method: "POST", headers, body: JSON.stringify({ tags: [CHANGE_TAG] }), signal: AbortSignal.timeout(20_000) });
    return r.ok ? { ok: true, note: hasTag ? "tag re-added" : "tag added" } : { ok: false, note: `tag HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, note: `tag: ${e instanceof Error ? e.message : String(e)}`.slice(0, 160) };
  }
}

/* Take her out of the CC workflow(s) for this visit. With a calendar map
   entry, only the workflows on the visit's calendars; a CC workflow the map
   doesn't name is left too (we can't tell its calendar). */
const ccKeep = (visit: Booking[], ccMap: Record<string, string[]>) => {
  const cals = new Set(visit.map((b) => b.calendarId).filter(Boolean));
  return (w: { id: string }) => {
    const mapped = ccMap[w.id];
    return !Array.isArray(mapped) || !mapped.length || mapped.some((c) => cals.has(String(c)));
  };
};
async function stopReminders(tok: string, loc: string, contactId: string, visit: Booking[], ccMap: Record<string, string[]>): Promise<LeaveResult> {
  return leaveWorkflows(tok, loc, contactId, [CC_WORKFLOW], ccKeep(visit, ccMap));
}
/* Stopped = GHL took her out of at least one CC workflow. In a studio with two
   CC workflows and no calendar map, the one she is not in may refuse — that
   alone is not a failure (the card says so). */
const stoppedOk = (l: LeaveResult | null) => !!l && l.listed && l.removed.length > 0;

type Wf = { id: string; name: string; status: string };
/** The studio's workflows (read only). Null = list unreadable. */
async function workflowList(tok: string, loc: string): Promise<Wf[] | null> {
  const j = await ghlJson<{ workflows?: { id?: string; name?: string; status?: string }[] }>(`${GHL}/workflows/?locationId=${encodeURIComponent(loc)}`, tok, "2021-07-28");
  if (!j) return null;
  return (j.workflows ?? []).filter((w) => w.id).map((w) => ({ id: String(w.id), name: String(w.name ?? ""), status: lower(w.status) }));
}
/** Is the studio's "Notify Artist" workflow there and published? Null = unknown (list unreadable). */
export const hasNotifyWorkflow = (wfs: Wf[] | null): boolean | null =>
  wfs ? wfs.some((w) => NOTIFY_WORKFLOW.test(w.name) && w.status === "published") : null;
/** Dry run: the CC workflows a stop WOULD leave. Null = list unreadable. */
function ccWorkflowsFor(wfs: Wf[] | null, visit: Booking[], ccMap: Record<string, string[]>): string[] | null {
  if (!wfs) return null;
  const keep = ccKeep(visit, ccMap);
  return wfs.filter((w) => CC_WORKFLOW.test(w.name) && keep(w)).map((w) => `${w.id} (${w.status || "?"})`);
}

// ─── Lock + cursor ──────────────────────────────────────────────────────────
async function takeLock(svc: Svc): Promise<string | null> {
  const nowIso = new Date().toISOString();
  await svc.from("app_settings").upsert({ key: LOCK_KEY, value: { until: "1970-01-01T00:00:00.000Z", run: null }, updated_at: nowIso }, { onConflict: "key", ignoreDuplicates: true });
  const run = randomUUID();
  const { data, error } = await svc.from("app_settings")
    .update({ value: { until: new Date(Date.now() + LOCK_MS).toISOString(), run }, updated_at: nowIso })
    .eq("key", LOCK_KEY).lt("value->>until", nowIso).select("key");
  return !error && data?.length ? run : null;
}
async function dropLock(svc: Svc, run: string) {
  await svc.from("app_settings").update({ value: { until: new Date().toISOString(), run: null }, updated_at: new Date().toISOString() })
    .eq("key", LOCK_KEY).eq("value->>run", run);
}

/* Skip lists. Fails closed: a list that can't be read (or isn't a list)
   stops the run — nobody is touched this time. `ownMissing`: this feature's
   own list (Archery Brow Bar + Tonni Petty, seeded by the SQL) isn't there
   yet — a real run refuses then; a dry run may go on (extraSkip). */
async function skipSet(svc: Svc): Promise<{ set: Set<string>; ownMissing: boolean } | null> {
  const { data, error } = await svc.from("app_settings").select("key, value").in("key", [KEEP_OUT_KEY, CANCEL_BY_TEXT_SKIP_KEY]);
  if (error) return null;
  const rows = (data ?? []) as { key: string; value: unknown }[];
  const keepOut = rows.find((r) => r.key === KEEP_OUT_KEY);
  if (!keepOut || !Array.isArray(keepOut.value)) return null; // the keep-out list must exist
  const own = rows.find((r) => r.key === CANCEL_BY_TEXT_SKIP_KEY);
  if (own && !Array.isArray(own.value)) return null;
  return { set: new Set([...(keepOut.value as unknown[]), ...((own?.value as unknown[] | undefined) ?? [])].map(String)), ownMissing: !own };
}

// ─── The run ────────────────────────────────────────────────────────────────
export type CbtPreview = {
  studio: string; locationId: string; contactId: string; name: string;
  booking: string; bookingId: string; futureDays: number; dnd: boolean;
  texts: string[]; answer: Answer | "error" | "not read"; sameDay: boolean; quote: string; why: string;
  plan: Plan["kind"] | "repeat" | "error"; planWhy: string;
  workflows?: string[] | null;       // stop: the CC workflows it would leave
  notifyWorkflow?: boolean | null;   // stop / alert: the studio's Notify Artist workflow is published (null = unknown)
};
export type CbtRun = {
  enabled: boolean; mode: CancelByTextSettings["mode"]; dryRun: boolean; locked?: boolean; tableMissing?: boolean;
  since: string; studios: number; studiosSkipped: number; studiosFailed: number;
  watched: number; bookings: number; active: number; withNewTexts: number; classified: number;
  answers: Record<string, number>; plans: Record<string, number>;
  stopped: number; alerted: number; watchCards: number; failed: number; cardsClosed: number; stuckClaims: number;
  skipped: Record<string, number>; errors: string[]; partial: boolean;
  list?: CbtPreview[];
};

type Studio = { locationId: string; name: string; tok: string; tz: string };
type Note = { ok: boolean; note: string };
const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
const TEST_NAME = /\btest\b/i;
const NOTIFY_NAME = "CC - Client Asked to Cancel/Move -> Notify Artist";

/* dryRun: nothing is written in our database or GHL and nobody is texted —
   returns who WOULD be affected now. Test runs only (scripts, never the
   cron): `only` limits the run to named contacts, `judge` stands in for the
   model (no model key on a laptop), `includeDemo` adds the Demo account,
   `sinceMs` reaches further back than the cursor, `mode` replaces the shared
   switch's mode for this run (a Demo test in "act" while the pilot stays in
   "watch"). */
export async function runCancelByText(svc: Svc, opts: {
  dryRun?: boolean; now?: Date; budgetMs?: number; sinceMs?: number; listAll?: boolean;
  only?: { locationId: string; contactId: string }[]; judge?: Judge; includeDemo?: boolean;
  mode?: CancelByTextSettings["mode"]; // with `only` only
  extraSkip?: string[]; // dry runs only: studios to treat as skipped (e.g. before the skip list is applied)
} = {}): Promise<CbtRun> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const now = (opts.now ?? new Date()).getTime();
  const dryRun = !!opts.dryRun;
  const budget = opts.budgetMs ?? 240_000;
  // Vercel cuts the route off at ROUTE_LIMIT_MS; a script on a laptop has no such limit.
  const hardLimit = process.env.VERCEL ? ROUTE_LIMIT_MS : Number.POSITIVE_INFINITY;
  const settings = await getCancelByTextSettings(svc);
  const mode: CancelByTextSettings["mode"] = opts.only && opts.mode ? (opts.mode === "act" ? "act" : "watch") : settings.mode;
  const res: CbtRun = {
    enabled: settings.enabled, mode, dryRun, since: "", studios: 0, studiosSkipped: 0, studiosFailed: 0,
    watched: 0, bookings: 0, active: 0, withNewTexts: 0, classified: 0, answers: {}, plans: {},
    stopped: 0, alerted: 0, watchCards: 0, failed: 0, cardsClosed: 0, stuckClaims: 0, skipped: {}, errors: [], partial: false,
    ...(dryRun ? { list: [] } : {}),
  };
  if (settings.problem) res.errors.push(`switch: ${settings.problem}`);
  // Off → nothing happens. (Test scripts that name their contacts in `only` may act on those — never the cron.)
  if (!dryRun && !settings.enabled && !opts.only) return res;

  let lock: string | null = null;
  if (!dryRun) {
    lock = await takeLock(svc);
    if (!lock) { res.locked = true; return res; }
  }
  try {
    await runInner();
  } finally {
    if (lock) await dropLock(svc, lock).catch(() => undefined);
  }
  return res;

  async function runInner() {
    // Table + memory of what was already read / acted on.
    const probe = await svc.from(TABLE).select("id").limit(1);
    if (isMissingTable(probe.error)) {
      res.tableMissing = true;
      if (!dryRun) { res.errors.push(`${TABLE} table missing (supabase/cancel-by-text.sql)`); return; }
    }

    // Since when.
    const { data: cur } = await svc.from("app_settings").select("value").eq("key", CURSOR_KEY).maybeSingle();
    const cursorAt = Date.parse(String((cur?.value as { at?: string } | null)?.at ?? ""));
    let since = Number.isFinite(cursorAt) ? cursorAt - OVERLAP_MS : now - FIRST_LOOKBACK_MS;
    since = Math.max(since, now - MAX_LOOKBACK_MS);
    if (settings.startAt) since = Math.max(since, Date.parse(settings.startAt) || 0);
    if (opts.sinceMs != null && (dryRun || opts.only)) since = opts.sinceMs;
    res.since = new Date(since).toISOString();

    // Studios.
    const skips = await skipSet(svc);
    if (!skips) { res.errors.push("a skip list (address_check_skip / cancel_by_text_skip) can't be read — nothing done"); return; }
    if (skips.ownMissing && !dryRun) { res.errors.push("the cancel_by_text_skip list is missing (supabase/cancel-by-text.sql) — nothing done"); return; }
    const skip = skips.set;
    if (dryRun) for (const id of opts.extraSkip ?? []) skip.add(id);
    const dir = await loadDirectory(svc);
    const names = new Map<string, string>();
    const studios = new Map<string, string>();
    for (const c of dir.clients) {
      if (c.locationId) names.set(c.locationId, c.business);
      const st = c.status.toLowerCase();
      if (!c.locationId || !(st === "live" || (settings.includePaused && st === "paused"))) continue;
      if (c.locationId === AGENCY_LOCATION_ID || c.locationId === DEMO_LOCATION) continue;
      if (skip.has(c.locationId)) { res.studiosSkipped++; continue; }
      if (settings.studios && !settings.studios.includes(c.locationId)) continue;
      studios.set(c.locationId, c.business);
    }
    if (opts.includeDemo && (dryRun || opts.only) && !skip.has(DEMO_LOCATION)) studios.set(DEMO_LOCATION, "Demo");
    if (opts.only) for (const k of [...studios.keys()]) if (!opts.only.some((o) => o.locationId === k)) studios.delete(k);
    res.studios = studios.size;

    // A run that was cut off while acting left its claim behind: card it.
    if (!res.tableMissing) await stuckClaims(names);

    const { data: ccRow } = await svc.from("app_settings").select("value").eq("key", CC_CALENDARS_KEY).maybeSingle();
    const ccRaw = ccRow?.value;
    const ccMap = (ccRaw && typeof ccRaw === "object" && !Array.isArray(ccRaw) ? ccRaw : {}) as Record<string, string[]>;

    // The studio's workflows, read once per run (Notify Artist check, dry-run CC list).
    const wfCache = new Map<string, Wf[]>();
    const workflowsOf = async (st: Studio): Promise<Wf[] | null> => {
      const hit = wfCache.get(st.locationId);
      if (hit) return hit;
      const wfs = await workflowList(st.tok, st.locationId);
      if (wfs) wfCache.set(st.locationId, wfs);
      return wfs;
    };

    // 1 + 2. Watch list and who texted, per studio.
    type Cand = { st: Studio; contactId: string; booked: Booking[] };
    const cands: Cand[] = [];
    const locs = [...studios.keys()];
    let li = 0;
    await Promise.all(Array.from({ length: STUDIO_CONCURRENCY }, async () => {
      while (li < locs.length) {
        const loc = locs[li++];
        const name = studios.get(loc) ?? loc;
        if (elapsed() > budget * 0.45) { res.partial = true; continue; }
        try {
          const tok = (await getAppLocationToken(loc)).token;
          if (!tok) { res.studiosFailed++; res.errors.push(`${name}: no token`); continue; }
          const tz = await locationTimezone(loc, tok);
          if (!tz) { res.studiosFailed++; res.errors.push(`${name}: time zone unreadable`); continue; }
          const st: Studio = { locationId: loc, name, tok, tz };
          const upcoming = await upcomingBookings(tok, loc, tz, now);
          if (!upcoming) { res.studiosFailed++; res.errors.push(`${name}: calendars unreadable`); continue; }
          res.watched += upcoming.size;
          for (const v of upcoming.values()) res.bookings += v.length;
          let ids = [...upcoming.keys()];
          if (opts.only) ids = ids.filter((id) => opts.only!.some((o) => o.locationId === loc && o.contactId === id));
          if (!ids.length) continue;
          const active = await activeContacts(tok, loc, since);
          if (!active) { res.studiosFailed++; res.errors.push(`${name}: conversations unreadable`); continue; }
          for (const id of ids) if (active.has(id)) cands.push({ st, contactId: id, booked: upcoming.get(id)! });
        } catch (e) {
          res.studiosFailed++;
          res.errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }));
    res.active = cands.length;

    // Texts already read (each inbound text is read once) — rows of the last 3 days for these contacts.
    const seen = new Set<string>();
    if (!res.tableMissing) {
      const ids = [...new Set(cands.map((c) => c.contactId))];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await svc.from(TABLE).select("message_ids").in("contact_id", ids.slice(i, i + 200)).gte("created_at", new Date(now - 3 * 86400_000).toISOString());
        if (error) { res.errors.push(`memory: ${error.message}`); if (!dryRun) return; }
        for (const r of (data ?? []) as { message_ids: string[] | null }[]) for (const m of r.message_ids ?? []) seen.add(String(m));
      }
    }

    // One model try of up to 75 s, one retry: a slow answer can't eat the whole run.
    const client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 75_000 }) : null;
    const judge: Judge | null = opts.judge && (dryRun || opts.only) ? opts.judge : client ? (input) => modelVerdict(client, input) : null;

    const record = async (row: Record<string, unknown>): Promise<{ id: number } | "duplicate" | null> => {
      if (dryRun) return null;
      const { data, error } = await svc.from(TABLE).insert(row).select("id").maybeSingle();
      if (error) {
        if (/duplicate key|23505/i.test(`${error.code ?? ""} ${error.message}`)) return "duplicate";
        res.errors.push(`record: ${error.message}`);
        return null;
      }
      return (data as { id: number } | null) ? { id: (data as { id: number }).id } : null;
    };

    // 3–7. Each client with new texts.
    let next = 0;
    let retry = false; // a client could not be read, judged or acted on in time → the cursor stays, her text is read next run
    async function one(c: Cand) {
      const { st, contactId } = c;
      const msgs = await messagesOf(st.tok, st.locationId, contactId);
      if (!msgs) { bump(res.skipped, "error"); retry = true; res.errors.push(`${st.name}: messages unreadable (${contactId})`); return; }
      const fresh = msgs.filter((m) => m.dir === "in" && m.kind === "text" && m.at > since && m.at <= now && !seen.has(m.id));
      if (!fresh.length) { bump(res.skipped, "no new text from her"); return; }
      res.withNewTexts++;
      const cr = await readContact(st.tok, contactId).catch((e) => ({ kind: "error" as const, why: String(e) }));
      if (cr.kind === "gone") { bump(res.skipped, "contact deleted"); return; }
      if (cr.kind === "error") { bump(res.skipped, "error"); retry = true; res.errors.push(`${st.name}: ${cr.why}`); return; }
      const ct = cr.c;
      const tags = lowerTags(ct);
      const fullName = String(ct.contactName ?? ct.name ?? `${ct.firstName ?? ""} ${ct.lastName ?? ""}`).trim();
      if (TEST_NAME.test(fullName) || tags.some((t) => TEST_NAME.test(t))) { bump(res.skipped, "test contact"); return; }
      const smsSt = lower((ct.dndSettings as Record<string, { status?: string } | undefined> | undefined)?.SMS?.status);
      const dnd = ct.dnd === true || (!!smsSt && smsSt !== "inactive");
      const first = firstName(String(ct.firstName ?? ""), fullName);

      const bookings = await bookingsOf(st.tok, contactId, st.tz);
      if (!bookings) { bump(res.skipped, "error"); retry = true; res.errors.push(`${st.name}: appointments unreadable (${contactId})`); return; }
      // The calendar read found her; a booking the contact list doesn't show yet still counts.
      for (const b of c.booked) if (!bookings.some((x) => x.id === b.id)) bookings.push(b);

      fresh.sort((a, b) => a.at - b.at);
      const texts = fresh.map((m) => m.body.replace(/\s+/g, " ").slice(0, 300));
      const seenIds = fresh.map((m) => m.id); // all of them are read now, judged or not
      const judged = textsToJudge(fresh, bookings, now, st.tz);
      const newIds = new Set(judged.map((m) => m.id));
      if (!judged.length) {
        const why = bookings.some((b) => isConfirmed(b) && b.startMs > now) ? "the calendar was changed after her texts" : "no future confirmed booking";
        bump(res.plans, `none: ${why}`);
        if (dryRun && opts.listAll) res.list!.push({ studio: st.name, locationId: st.locationId, contactId, name: first, booking: "", bookingId: "", futureDays: 0, dnd, texts, answer: "not read", sameDay: false, quote: "", why: "", plan: "none", planWhy: why });
        await record({ location_id: st.locationId, contact_id: contactId, message_id: fresh[0].id, message_ids: seenIds, texts, dnd, action: "none", status: "done", reason: why });
        return;
      }
      const thread = msgs.slice(0, THREAD_MAX).map((m) => ({ ...m, isNew: newIds.has(m.id) }));
      if (!judge) { retry = true; bump(res.skipped, "no model key"); res.errors.push("no model key (ANTHROPIC_API_KEY)"); return; }
      const v = await judge(classifierInput({ msgs: thread, bookings, now, tz: st.tz }));
      res.classified++;
      const future = futureActive(bookings, now);
      const days = new Set(future.map((b) => localDay(b.startMs, st.tz))).size;
      const nextB = future.find(isConfirmed);
      const base = {
        location_id: st.locationId, contact_id: contactId, message_id: fresh[0].id, message_ids: seenIds,
        texts, dnd,
      };
      const preview = (p: Partial<CbtPreview>): CbtPreview => ({
        studio: st.name, locationId: st.locationId, contactId, name: first, booking: nextB ? wallTime(nextB.startMs, st.tz) : "", bookingId: nextB?.id ?? "",
        futureDays: days, dnd, texts, answer: v?.answer ?? "error", sameDay: !!v?.same_day, quote: v?.quote ?? "", why: v?.why ?? "",
        plan: "none", planWhy: "", ...p,
      });
      if (!v) {
        bump(res.answers, "error");
        retry = true;
        res.errors.push(`${st.name}: the model gave no answer (${contactId})`);
        if (dryRun) res.list!.push(preview({ plan: "error", planWhy: "no model answer" }));
        return; // not recorded → read again next run
      }
      bump(res.answers, v.answer);
      const firstTextMs = judged[0].at; // a change after this (seen in the re-read before acting) = the artist acted
      const plan = planFor(v, bookings, now, st.tz, firstTextMs);
      const verdictCols = { answer: v.answer, same_day: v.same_day, quote: v.quote, why: v.why };

      if (plan.kind === "none") {
        bump(res.plans, `none: ${plan.why}`);
        if (dryRun && (opts.listAll || v.answer !== "still_coming")) res.list!.push(preview({ plan: "none", planWhy: plan.why }));
        await record({ ...base, ...verdictCols, action: "none", status: "done", reason: plan.why });
        return;
      }
      const key = bookingKey(plan.booking);
      const planWhy = plan.kind === "alert" ? plan.why : "";
      const bookingCols = { appointment_id: plan.booking.id, booking_start: new Date(plan.booking.startMs).toISOString(), booking_key: key };
      if (dryRun) {
        bump(res.plans, plan.kind === "stop" ? "stop" : `alert: ${planWhy}`);
        const wfs = await workflowsOf(st);
        const workflows = plan.kind === "stop" ? ccWorkflowsFor(wfs, plan.visit, ccMap) : undefined;
        res.list!.push(preview({ plan: plan.kind, planWhy: planWhy || `would stop reminders (${plan.visit.length} record${plan.visit.length === 1 ? "" : "s"} that day)`, workflows, notifyWorkflow: hasNotifyWorkflow(wfs) }));
        return;
      }

      // Watch mode (pilot): a card only, nothing changed in GHL. No claim —
      // a watch row never takes the booking's one-action slot (the card
      // itself is one per booking).
      if (mode === "watch") {
        const notify = hasNotifyWorkflow(await workflowsOf(st));
        bump(res.plans, `watch → ${plan.kind === "stop" ? "stop" : `alert: ${planWhy}`}`);
        await card({ st, contactId, first, v, plan, action: "watch", dnd, texts, notify });
        res.watchCards++;
        await record({ ...base, ...verdictCols, action: "watch", status: "done", reason: planWhy || "would stop reminders", ...bookingCols });
        return;
      }

      // Act. One stop and one artist text per booking. An earlier "artist
      // only" for this booking may still become a stop (no second artist text).
      const { data: priorRows, error: priorErr } = await svc.from(TABLE).select("action, status").eq("booking_key", key).in("action", ["alert", "stopped"]);
      if (priorErr) { bump(res.skipped, "error"); retry = true; res.errors.push(`memory: ${priorErr.message}`); return; }
      const prior = (priorRows ?? []) as { action: string; status: string }[];
      const priorAlert = prior.find((r) => r.action === "alert");
      if (prior.some((r) => r.action === "stopped") || (plan.kind === "alert" && priorAlert)) {
        bump(res.plans, "repeat (already handled for this booking)");
        await record({ ...base, ...verdictCols, action: "repeat", status: "done", ...bookingCols });
        return;
      }
      const upgrade = plan.kind === "stop" && !!priorAlert;          // "artist only" earlier, now a stop
      const artistTold = upgrade && priorAlert!.status === "done";   // that earlier artist text went out
      // Too close to the time limit to finish: don't start (nothing recorded → read again next run).
      if (elapsed() > hardLimit - ACT_RESERVE_MS) {
        res.partial = true; retry = true; bump(res.skipped, "out of time (read again next run)");
        return;
      }

      // Claim first: the unique index keeps it to one per booking.
      const claimAction = plan.kind === "stop" ? "stopped" : "alert";
      const claim = await record({ ...base, ...verdictCols, action: claimAction, status: "claimed", reason: planWhy || null, ...bookingCols });
      if (claim === "duplicate") {
        bump(res.plans, "repeat (already handled for this booking)");
        await record({ ...base, ...verdictCols, action: "repeat", status: "done", ...bookingCols });
        return;
      }
      if (!claim) { res.failed++; retry = true; return; }
      const finish = async (cols: Record<string, unknown>) => {
        const { error } = await svc.from(TABLE).update({ ...cols, updated_at: new Date().toISOString() }).eq("id", claim.id);
        if (error) res.errors.push(`record: ${error.message}`);
      };
      // Nothing written in GHL yet → give the booking's slot back and forget her texts (read again next run).
      const release = async (why: string) => {
        retry = true;
        bump(res.skipped, why.startsWith("out of time") ? "out of time (read again next run)" : "error");
        await finish({ action: "none", status: "failed", message_ids: [], reason: `${why} — nothing changed in GHL, read again next run`.slice(0, 300) });
      };

      let did = plan.kind === "stop" ? "stop" : `alert: ${planWhy}`;
      let wrote = false;
      let leave: LeaveResult | null = null;
      let owner: Note | null = null;
      let tag: Note | null = null;
      let notify: boolean | null = null;
      let livePlan: Plan = plan;
      try {
        // Read her bookings again right before acting: the artist may have just changed them.
        const again = await bookingsOf(st.tok, contactId, st.tz);
        if (!again) {
          res.errors.push(`${st.name}: appointments unreadable just before acting (${contactId})`);
          await release("appointments unreadable just before acting");
          return;
        }
        for (const b of c.booked) if (!again.some((x) => x.id === b.id)) again.push(b);
        livePlan = recheckPlan(plan, planFor(v, again, Date.now(), st.tz, firstTextMs));
        if (livePlan.kind === "none") {
          did = `none: ${livePlan.why} (before acting)`;
          await finish({ action: "none", status: "done", reason: did });
          bump(res.plans, did);
          return;
        }
        if (upgrade && livePlan.kind !== "stop") {
          // The artist was told about this booking already, and stopping is not safe any more.
          did = `repeat (artist already told; no stop: ${livePlan.why})`;
          await finish({ action: "repeat", status: "done", reason: did });
          bump(res.plans, "repeat (already handled for this booking)");
          return;
        }
        if (elapsed() > hardLimit - WRITE_RESERVE_MS) {
          res.partial = true;
          await release("out of time before acting");
          return;
        }
        notify = hasNotifyWorkflow(await workflowsOf(st));

        wrote = true; // from here on GHL may change → the claim stays, never redone by itself
        if (livePlan.kind === "stop") {
          leave = await stopReminders(st.tok, st.locationId, contactId, livePlan.visit, ccMap);
        } else {
          did = `alert: ${livePlan.why}`;
        }
        if (!artistTold) {
          if (notify === false) {
            tag = { ok: false, note: `no published "${NOTIFY_NAME}" workflow in this studio — tag not added` };
          } else {
            owner = await ensureContactOwner(st.locationId, contactId);
            tag = await tagForArtist(st.tok, contactId, tags.includes(CHANGE_TAG));
          }
        }
        const finalAction = livePlan.kind === "stop" ? "stopped" : "alert";
        bump(res.plans, upgrade ? `${did} (after an earlier artist-only)` : did);
        const stopOk = stoppedOk(leave);
        const ok = (livePlan.kind !== "stop" || stopOk) && (artistTold || !!tag?.ok);
        if (livePlan.kind === "stop" && stopOk) res.stopped++;
        else if (livePlan.kind !== "stop") res.alerted++;
        if (!ok) res.failed++;
        await card({ st, contactId, first, v, plan: livePlan, action: finalAction, dnd, texts, leave, tag, owner, notify, artistTold });
        await finish({
          action: finalAction, status: ok ? "done" : "failed", reason: did,
          workflows: leave, owner_result: owner?.note ?? null, tag_result: tag?.note ?? (artistTold ? "artist already told (earlier alert)" : null),
        });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        res.errors.push(`${st.name}: ${why} (${contactId})`);
        if (!wrote) { await release(why.slice(0, 200)).catch(() => undefined); return; }
        res.failed++;
        await finish({ status: "failed", reason: why.slice(0, 300), workflows: leave, owner_result: owner?.note ?? null, tag_result: tag?.note ?? null }).catch(() => undefined);
        if (livePlan.kind !== "none") {
          await card({ st, contactId, first, v, plan: livePlan, action: livePlan.kind === "stop" ? "stopped" : "alert", dnd, texts, leave, tag, owner, notify, artistTold, error: why }).catch(() => undefined);
        }
      }
    }

    await Promise.all(Array.from({ length: CONTACT_CONCURRENCY }, async () => {
      for (;;) {
        if (elapsed() > budget * 0.85) { if (next < cands.length) res.partial = true; return; }
        const c = cands[next++];
        if (!c) return;
        try {
          await one(c);
        } catch (e) {
          bump(res.skipped, "error"); retry = true;
          res.errors.push(`${c.contactId}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }));

    // Cards close by themselves.
    await closeCards();

    // Next run starts where this one began — only when everything was read
    // (else the next run reads the same window again; each text is still read once).
    if (!dryRun && !opts.only && !res.partial && res.studiosFailed === 0 && !retry) {
      await svc.from("app_settings").upsert({ key: CURSOR_KEY, value: { at: new Date(now).toISOString() }, updated_at: new Date().toISOString() });
    }
  }

  /* Open cards of this booking that the new one replaces (a pilot card once
     the job acts; the "artist only" card once it becomes a stop). */
  async function retireCards(keys: string[], why: string) {
    if (dryRun || !keys.length) return;
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${why})`, resolved_at: new Date().toISOString() })
      .eq("type", "client_change").in("source_key", keys).eq("status", "open");
    if (error) res.errors.push(`cards: ${error.message}`);
  }

  async function card(o: {
    st: Studio; contactId: string; first: string; v: Verdict; plan: Exclude<Plan, { kind: "none" }>; action: "watch" | "alert" | "stopped"; dnd: boolean; texts: string[];
    notify: boolean | null; leave?: LeaveResult | null; tag?: Note | null; owner?: Note | null; artistTold?: boolean; error?: string;
  }) {
    // Owner 11/29/2026: a client's cancel/move is the artist's job → no Alerts-tab card (the row in TABLE is the record).
    if (!ALERTS_TAB_CARDS) return;
    const { st, contactId, first, v, plan, action, dnd, texts, notify, leave = null, tag = null, owner = null, artistTold = false, error } = o;
    const when = wallTime(plan.booking.startMs, st.tz);
    const verb = v.answer === "cancel" ? "cancel" : v.answer === "calendar_wrong" ? "fix the time of" : "move";
    const stopOk = stoppedOk(leave);
    const noNotify = `this studio has no published "${NOTIFY_NAME}" workflow`;
    let what: string;
    let artist = "";
    if (action === "watch") {
      const would = notify === false ? `the artist would NOT get a text (${noNotify} yet)` : "the artist would get a text";
      what = plan.kind === "stop"
        ? `WATCH MODE — nothing was changed. With the switch on 'act', her reminders for this visit would stop and ${would}.`
        : `WATCH MODE — nothing was changed. With the switch on 'act', ${would} (reminders stay: ${plan.why}).`;
    } else {
      if (error) {
        what = `Something went wrong while acting (${error.slice(0, 160)}). Please check her reminders and her booking by hand.`;
      } else if (plan.kind === "stop") {
        what = stopOk
          ? `Her reminders for this visit are stopped (taken out of ${leave!.removed.length} CC workflow${leave!.removed.length === 1 ? "" : "s"}${leave!.failed.length ? `; GHL refused ${leave!.failed.length} more (${leave!.failed.map((f) => f.status).join(", ")}) — she may not have been in it` : ""}). The appointment itself was not changed.`
          : `Stopping her reminders did NOT work (${!leave?.listed ? "workflow list unreadable" : !leave.found.length ? "no CC workflow found" : `GHL refused ${leave.failed.map((f) => f.status).join(", ")}`}) — she may still get reminders for the old time.`;
      } else {
        what = `Her reminders were NOT stopped (${plan.why}).`;
      }
      if (artistTold) artist = " The artist was already told about this visit (earlier card).";
      else if (tag?.ok) artist = ` The artist gets a text from the studio's number (tag "${CHANGE_TAG}"${owner?.ok ? "" : `; contact owner: ${owner?.note ?? "?"}`}${notify === null ? "; the studio's workflow list could not be read to check the Notify Artist workflow" : ""}).`;
      else if (notify === false) artist = ` The artist was NOT texted: ${noNotify}. Please tell the artist.`;
      else artist = ` The artist text did NOT go (${tag?.note ?? "not tried"}). Please tell the artist.`;
    }
    const key = bookingKey(plan.booking);
    const filed = await fileAlert(svc, {
      type: "client_change",
      severity: action === "watch" ? "medium" : "high",
      title: `${st.name}: ${first} wants to ${verb} her ${when} visit — please update her booking`,
      detail: [
        `Her text: "${texts.join(" / ").slice(0, 600)}"`,
        `Booked: ${when} (studio time)${plan.visit.length > 1 ? `, ${plan.visit.length} records that day` : ""}.`,
        `${what}${artist}`,
        dnd ? "She turned off texts (Do Not Disturb), so the studio can't text her — please CALL her." : "",
        `AI read: ${v.answer.replace("_", " ")}${v.why ? ` — ${v.why}` : ""}.`,
        "This card closes by itself when the booking is cancelled or moved, or when the start time passes.",
      ].filter(Boolean).join("\n"),
      source_key: cardKey(action, key),
      meta: {
        link: ghlContactUrl(st.locationId, contactId), contact_name: first, location_id: st.locationId, contact_id: contactId,
        appointment_id: plan.booking.id, start_ms: plan.booking.startMs, tz: st.tz, answer: v.answer, action,
      },
    }).catch((e) => { res.errors.push(`card: ${e instanceof Error ? e.message : String(e)}`); return false; });
    if (filed && action !== "watch") {
      await retireCards(action === "stopped" ? [cardKey("watch", key), cardKey("alert", key)] : [cardKey("watch", key)], action === "stopped" ? "reminders stopped — see the newer card" : "the artist was told — see the newer card");
    }
  }

  /* Claims left by a run that was cut off (Vercel's time limit) between the
     claim and the end: GHL may or may not have changed. Never redone by
     itself — a card tells the team to check by hand, and the row is marked
     failed. Dry run: only counts. */
  async function stuckClaims(names: Map<string, string>) {
    const { data, error } = await svc.from(TABLE)
      .select("id, location_id, contact_id, action, appointment_id, booking_start, booking_key, texts, answer, why")
      .eq("status", "claimed").lt("created_at", new Date(now - STALE_CLAIM_MS).toISOString()).limit(50);
    if (error) { res.errors.push(`stuck claims: ${error.message}`); return; }
    type Row = { id: number; location_id: string; contact_id: string; action: string; appointment_id: string | null; booking_start: string | null; booking_key: string | null; texts: string[] | null; answer: string | null; why: string | null };
    for (const r of (data ?? []) as Row[]) {
      res.stuckClaims++;
      if (dryRun) continue;
      const startMs = Date.parse(String(r.booking_start ?? ""));
      let tz: string | null = null;
      const tok = (await getAppLocationToken(r.location_id).catch(() => ({ token: null }))).token;
      if (tok) tz = await locationTimezone(r.location_id, tok).catch(() => null);
      const when = Number.isFinite(startMs) ? (tz ? `${wallTime(startMs, tz)} (studio time)` : `${new Date(startMs).toISOString().slice(0, 16).replace("T", " ")} UTC`) : "unknown";
      const action = r.action === "stopped" ? "stopped" : "alert";
      if (ALERTS_TAB_CARDS) await fileAlert(svc, {
        type: "client_change",
        severity: "high",
        title: `${names.get(r.location_id) ?? r.location_id}: a client's cancel/move text was only partly handled — please check her booking`,
        detail: [
          `Her text: "${(r.texts ?? []).join(" / ").slice(0, 600)}"`,
          `Booked: ${when}.`,
          `The job stopped in the middle (time limit) while it was going to ${action === "stopped" ? "stop her reminders and text the artist" : "text the artist"}. It may or may not have done it. Please check her reminders and her booking by hand, and tell the artist.`,
          r.answer ? `AI read: ${r.answer.replace("_", " ")}${r.why ? ` — ${r.why}` : ""}.` : "",
          "This card closes by itself when the booking is cancelled or moved, or when the start time passes.",
        ].filter(Boolean).join("\n"),
        source_key: cardKey(action, String(r.booking_key ?? r.id)),
        meta: {
          link: ghlContactUrl(r.location_id, r.contact_id), location_id: r.location_id, contact_id: r.contact_id,
          appointment_id: r.appointment_id, start_ms: Number.isFinite(startMs) ? startMs : null, tz: tz ?? undefined, answer: r.answer, action, stuck: true,
        },
      }).catch((e) => { res.errors.push(`card: ${e instanceof Error ? e.message : String(e)}`); });
      const { error: upErr } = await svc.from(TABLE).update({ status: "failed", reason: "the run stopped while acting (found by a later run) — check by hand", updated_at: new Date().toISOString() })
        .eq("id", r.id).eq("status", "claimed");
      if (upErr) res.errors.push(`stuck claims: ${upErr.message}`);
    }
  }

  /* Open client_change cards: closed when the booking is cancelled, deleted,
     moved (start changed) or the start has passed. Dry run: only counts. */
  async function closeCards() {
    const { data, error } = await svc.from("alerts").select("id, meta").eq("type", "client_change").eq("status", "open").limit(200);
    if (error) { res.errors.push(`cards: ${error.message}`); return; }
    const toks = new Map<string, string | null>();
    for (const a of (data ?? []) as { id: string; meta: Record<string, unknown> | null }[]) {
      if (elapsed() > budget) { res.partial = true; return; }
      const m = a.meta ?? {};
      const loc = String(m.location_id ?? "");
      const startMs = Number(m.start_ms);
      const tz = String(m.tz ?? "") || "America/New_York";
      let why: string | null = null;
      if (Number.isFinite(startMs) && startMs > 0 && Date.now() > startMs) why = "the start time passed";
      else if (loc && m.appointment_id) {
        if (!toks.has(loc)) toks.set(loc, (await getAppLocationToken(loc)).token ?? null);
        const tok = toks.get(loc);
        if (!tok) continue;
        const b = await appointmentNow(tok, String(m.appointment_id), tz);
        if (b === "gone") why = "the booking was deleted";
        else if (b && b.status !== "confirmed") why = `the booking is now ${b.status || "changed"}`;
        else if (b && Number.isFinite(startMs) && startMs > 0 && Math.abs(b.startMs - startMs) > 60_000) why = "the booking was moved";
      }
      if (!why) continue;
      res.cardsClosed++;
      if (dryRun) continue;
      await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${why})`, resolved_at: new Date().toISOString() }).eq("id", a.id).eq("status", "open");
    }
  }
}
