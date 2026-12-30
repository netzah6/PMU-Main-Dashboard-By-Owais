import { areasOf } from "@/lib/treated-area";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { locationTimezone } from "@/lib/onebox";
import { firstName, hasPaidTag, leadTimezone, nextDaytime, readContact } from "@/lib/pick-email";
import { AUTOMATED_SOURCES, editTags, keepAiOn, lowerTags, smsSegments, type AiRestore } from "@/lib/pick-sms";
import { CLIENTS_KEY, loadDirectory, type CbClients } from "@/lib/closebot-coverage";
import { fileAlert } from "@/lib/alerts";
import { AI_HANDOFF_TAG } from "@/lib/ai-handoff";
import { enqueueAiOn, flushAiOn } from "@/lib/ai-on-mini";

type Svc = ReturnType<typeof createServiceClient>;

/* AI back on after the artist's hand text (owner, approved 11/22/2026 and
   the check-in text 11/26/2026).

   THE LEAK: when an artist texts a lead by hand, CloseBot's "Bot Auto
   Shutoff" tags her "ai off" within about a minute, so the two never talk
   over each other. That part is on purpose. But nothing ever turns the AI
   back on: if the artist then forgets her, nobody texts her again.

   PROVEN on the Demo (11/26/2026): only taking "ai off" off is NOT enough.
   While the AI was off, CloseBot dropped the follow-up it had planned
   (followUpTime → null) and it sent nothing in the 45 minutes after
   "ai off" came off. CloseBot only talks again when she texts. So the fix
   also sends her ONE short check-in; her reply goes to the AI.

   Who gets the check-in (every check, live in GHL, at the moment of sending):
   - a Live V3 studio on Clients Master whose CloseBot is ON in the daily
     CloseBot check (else nobody would answer her reply), except the studios
     the owner keeps out of all changes (SKIP_LOCATIONS);
   - she has "ai off" and "(v3)"; no paid tag, no goodbye / declining /
     stop / opt-out tag; SMS do-not-disturb off;
   - the AI (CloseBot) talked to her, and after that a PERSON took over: an
     outbound text with no app name that no automation sent, or an outbound
     call (GHL's export names every app's message, so a text with no app
     name was typed by a person — same rule as src/lib/pick-sms.ts). A call
     she ANSWERED for a minute or more counts the same since 12/17/2026
     (owner 12/16: the AI never stays off for good after a phone talk — it
     waits 2 quiet days and comes back, unless booked / paid / said no /
     stop). Phone talks before PHONE_TALK_SINCE are still skipped, so the
     day the rule goes live there is no backlog of old calls to text;
   - that last person touch is 48 hours to 7 days ago, and she has sent
     NOTHING since (any channel, any inbound) — so she has no unanswered
     message the AI would answer days late the moment it comes back;
   - nobody texted her at all (any outbound) in the last 48 hours;
   - her opportunity is open and not in a stage where the artist stopped
     or finished (Declining, booked, deposit, session done,
     5 stars, Reactivation — the Reactivation texts handle her there).
     Call Later and 2nd Attempt DO get it (owner 12/16/2026);
   - no appointment in GHL (only cancelled ones and expired AI holds,
     status "invalid", don't count);
   - a model reads the thread and finds no sign that she booked or paid
     somewhere else, said no, asked to wait, or that the artist moved her
     to a call / DM / in person. When unsure → no text;
   - ONE check-in per lead, ever; daytime for her (10 AM – 6 PM her time);
     a daily cap per studio.

   The leads are found LIVE in GHL each run (contacts tagged "ai off" and
   updated in the last 8 days, per studio) — the synced copy of tags in
   Supabase stops updating about a day after a lead comes in, so it misses
   most takeovers (review 11/26/2026).

   What happens: the check-in goes out from the studio's own number; then
   keepAiOn (pick-sms.ts) takes "ai off" off and puts "ai on" + "(v3)" on,
   and keeps it that way through CloseBot's shutoff, which fires again on
   our own text. If she answers, CloseBot answers her. If the AI can't be
   switched back on, or she replied while it was switching, an alert goes
   to the Alerts tab so a person answers her.

   Vercel stops the run at 300 s and keepAiOn needs up to ~2 min after each
   text, so no text starts after SEND_DEADLINE_MS; the "sent" row is written
   right after the text, before the AI step. A lease in app_settings stops
   two runs from overlapping (Vercel may deliver a cron twice).

   Ships OFF (app_settings "ai_back_on"). ?dry=1 on the cron shows who WOULD
   get the text and writes nothing. */

export const AI_BACK_ON_KEY = "ai_back_on";
const TABLE = "ai_back_on_people";
const GHL = "https://services.leadconnectorhq.com";

const QUIET_MS = 48 * 3600_000;      // owner 11/22: the AI comes back after 48 hours
const MAX_AGE_MS = 7 * 86400_000;    // takeovers from the last week only (older leads are win-back's job)
const MEMORY_MS = 30 * 86400_000;    // how long a model "no" / a failed send is remembered
const SMS_DAY = { from: 10, to: 18, resume: 10 }; // her clock
const PER_STUDIO_DAY = 15;
const MAX_PER_RUN = 25;               // texts per run (each needs ~1.5 min of AI-on watching)
/* 12/28/2026 (#314b): 4 workers read ~400–600 of ~700 leads in the ~145 s a run
   may spend (40 of the 48 runs 12/26–12/28 hit that limit, 0 errors). 8 workers
   read them all; sends stay capped by MAX_PER_RUN. */
const CONCURRENCY = 8;
const CARRY_KEY = "ai_back_on_carry"; // leads a cut-off run did not reach: first in line next run
/* Owner via Max 12/28/2026 (#314b): the 4-hour paths ("answer" and "silent") also
   answer a woman whose text has waited 2–7 days. Ships OFF: only when the
   setting answerWideSince is set. No backlog: a text older than
   (answerWideSince − 48 h) still stays skipped, so the window grows to 7 days
   over the first 5 days instead of texting everyone who ever waited. */
export const ANSWER_WIDE_MS = 7 * 86400_000;
const MODEL = process.env.AI_BACK_ON_MODEL || "claude-opus-5-5";
const TALK_SECONDS = 60;              // an answered call this long = they talked
/* Owner 12/16/2026 (#95): after a real phone talk (1+ min) the AI also comes
   back after 2 quiet days — same text, same skips. Only talks from this
   moment on: older ones stay skipped, so going live texts no backlog. */
export const PHONE_TALK_SINCE = Date.parse("2026-12-17T00:00:00Z");
const ROUTE_LIMIT_MS = 300_000;       // the route's maxDuration
const RESTORE_MS = 135_000;           // keepAiOn: 80 s watch + 45 s hard stop + the last read
const SEND_DEADLINE_MS = ROUTE_LIMIT_MS - RESTORE_MS - 20_000; // no text starts after this
const CB_FRESH_MS = 3 * 86400_000;    // the daily CloseBot check must be this fresh
const LOCK_KEY = "ai_back_on_lock";
const LOCK_MS = ROUTE_LIMIT_MS + 10_000;

/* Studios the owner keeps out of every change (11/22 + 11/26/2026). Since
   11/26 the third one that used to be here is included like everyone. */
export const SKIP_LOCATIONS = new Set(["dYwyxDQHMeVYzdEkste0", "bfrgIDvy4mFHwaQ2TOOq"]);

/* THE TEXT — approved by the owner 11/26/2026:
   "Hi Sarah, still thinking about your Eyebrows? Happy to answer any questions 💜"
   {first} = her clean first name ("there" when junk/empty); {service} = the
   area(s) she picked on the survey, as the Reactivation texts show them.
   No area on file → the same text without it. */
export const AI_BACK_ON_TEXT = "Hi {first}, still thinking about your {service}? Happy to answer any questions 💜";
export const AI_BACK_ON_TEXT_NO_SERVICE = "Hi {first}, still thinking about it? Happy to answer any questions 💜";
const AREA_FIELD_KEY = "contact.which_areas_would_you_like_treated";
const CHECK_IN_SENT = /still thinking about (your .{1,60}|it)\? Happy to answer any questions/i;

/* THE SECOND TEXT — approved by the owner 12/18/2026 (Task 131, "Let's go with
   the 4 hours"): for a lead who wrote after the artist's hand text and got no
   answer for 4 hours (her daytime). Proven on the Demo 12/18/2026: turning
   the AI back on alone does NOT make CloseBot answer her old message — it only
   answers a NEW text from her. So this one short text goes first; her reply
   goes to the AI, which reads the whole thread (her earlier question too). */
export const AI_BACK_ON_ANSWER_TEXT = "Hi {first}, sorry for the wait! Let me help you with that 😊";
const ANSWER_SENT = /sorry for the wait! Let me help you with that/i;
export const ANSWER_WAIT_MS = 4 * 3600_000; // owner 12/18/2026: 4 hours unanswered, then the AI comes back
/* Her last text needs no answer: only ok / thanks / an emoji / a reaction. */
export const NO_ANSWER_NEEDED = /^\s*(?:(?:ok(?:ay)?|k+|kk|thanks?|thank\s*you|thx|ty|no\s*worries|sounds\s*good|perfect|great|cool|got\s*it|will\s*do|alright|yes\s*thank\s*you|you\s*too|np|👍|🙏|❤️|😊|🙂|💕|💜|😍|🥰)[\s.!,❤️💕💜😊🙂🙏👍]*)+$|^(?:Liked|Loved|Laughed at|Emphasized|Reacted)\b/i;

/* GHL's own missed-call text-back ("Hi this is {{location.name}}, I saw that we
   just missed your call how can I help?") — sent by the phone system, not a person. */
export const MISSED_CALL_AUTO = /^\s*hi,? this is .{1,100}?,? i saw that we just missed your call,? how can i help\??\s*$/i;
export const MISSED_WINDOW_MS = 48 * 3600_000; // only fresh ones: no backlog on go-live day
const isMissedAuto = (m: Msg) => m.dir === "outbound" && !isCall(m) && MISSED_CALL_AUTO.test(m.body);

export function answerText(first: string): string {
  return AI_BACK_ON_ANSWER_TEXT.replace("{first}", first || "there");
}

export function checkInText(first: string, service: string): string {
  const t = service ? AI_BACK_ON_TEXT : AI_BACK_ON_TEXT_NO_SERVICE;
  return t.replace("{first}", first || "there").replace("{service}", service);
}

/** "Eyebrows" / ["Eyebrows","Lips"] → "Eyebrows and Lips". Junk or too long → "". */
export function areaWords(v: unknown): string {
  // A brow style saved by older code ("Microshading") is said as "Eyebrows" (lib/treated-area).
  const parts = areasOf((Array.isArray(v) ? v : String(v ?? "").split(/\s*,\s*/))
    .map((s) => String(s ?? "").replace(/[^\p{L}\p{N} &'’/-]/gu, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean));
  if (!parts.length) return "";
  const s = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return s.length <= 40 ? s : "";
}

// ─── Switch ─────────────────────────────────────────────────────────────────
/* answerEnabled: the second path (owner 12/18/2026, Task 131 — "Let's go with
   the 4 hours"): she wrote AFTER the artist's hand text and nobody answered her
   for 4 hours → one "sorry for the wait" text, AI back on. Its own switch, OFF
   by default; it only runs while the job itself (enabled) is on too. */
/* silentEnabled: the fourth path (owner 12/20/2026 in Front Desk, "About 2 - ok
   sounds good" = "the same 4 hours, for every quiet chat"): she wrote LAST, the
   AI is on ("ai on", no "ai off") and nobody — not the AI, not the artist —
   answered her for 4 hours (Rachel, Archery 12/17: her photo question never
   reached the AI). Same text, same guards and the same once-per-lead rule as
   the 4-hour path. Own switch, OFF by default; runs only while the job is on. */
/* missedEnabled: the third path (owner via Max 12/18/2026): a studio's phone
   setting "Missed Call Text Back" sends "Hi this is <studio>, I saw that we
   just missed your call how can I help?" on its own. CloseBot takes it for the
   artist typing and switches the AI off ("The AI was turned off after a manual
   message" — Shana, Beauty By Size, 12/16). When the AI was the one talking
   with her and no real artist text or call came after, the AI goes back on
   right away — no text sent. Own switch, OFF by default; runs only while the
   job (enabled) is on. */
export type AiBackOnSettings = { enabled: boolean; startAt: string | null; updatedBy?: string | null; answerEnabled?: boolean; answerStartAt?: string | null; missedEnabled?: boolean; missedStartAt?: string | null; silentEnabled?: boolean; silentStartAt?: string | null; answerWideSince?: string | null; catchEnabled?: boolean; catchSince?: string | null; miniAiOn?: boolean; catchGoodbye?: boolean | string[] };
const DEFAULTS: AiBackOnSettings = { enabled: false, startAt: null, answerEnabled: false, answerStartAt: null, missedEnabled: false, missedStartAt: null, silentEnabled: false, silentStartAt: null };

export async function getAiBackOnSettings(svc: Svc): Promise<AiBackOnSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", AI_BACK_ON_KEY).maybeSingle();
  return { ...DEFAULTS, ...((data?.value as Partial<AiBackOnSettings> | null) ?? {}) };
}

const isMissingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(String(e.message ?? "")));

export async function setAiBackOnEnabled(svc: Svc, enabled: boolean, by: string): Promise<AiBackOnSettings> {
  const prev = await getAiBackOnSettings(svc);
  const next: AiBackOnSettings = { ...prev, enabled, updatedBy: by };
  if (enabled) {
    const probe = await svc.from(TABLE).select("id").limit(1);
    if (isMissingTable(probe.error)) throw new Error(`The ${TABLE} table isn't created yet (supabase/ai-back-on.sql) — it stays off.`);
    if (probe.error) throw new Error(probe.error.message);
    if (!prev.enabled) next.startAt = new Date().toISOString();
  }
  const { error } = await svc.from("app_settings").upsert({ key: AI_BACK_ON_KEY, value: next, updated_by: by, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return next;
}

// ─── Reading one lead ───────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** fetch that waits and retries when GHL says "too many requests" (429) or hiccups (5xx). Null = no answer. */
async function ghlGet(url: string, headers: Record<string, string>): Promise<Response | null> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r && r.status !== 429 && r.status < 500) return r;
    if (i < 3) await sleep(2_000 * (i + 1) + Math.floor(Math.random() * 1_000));
    else return r;
  }
  return null;
}
export type Msg = { id: string; at: number; dir: "inbound" | "outbound" | ""; type: string; source: string; app: string; body: string; callSecs: number; callStatus: string };

const NOT_A_MESSAGE = /ACTIVITY|COMMENT/i;
const isCall = (m: Msg) => /CALL/i.test(m.type);
const isEmail = (m: Msg) => /EMAIL/i.test(m.type);
/** A text message (SMS/MMS; a missing type is read as text). Calls, Facebook, Instagram etc. are not. */
const isText = (m: Msg) => !m.type || /SMS|MMS/i.test(m.type);
const byCloseBot = (m: Msg) => m.dir === "outbound" && /closebot/i.test(m.app);
/** A person typed it (or called): outbound, no app name, not an automation. Emails never count. */
export const byPerson = (m: Msg) =>
  m.dir === "outbound" && !isEmail(m) && (isCall(m) || (!m.app && !AUTOMATED_SOURCES.includes(m.source)));

/** Her whole message history across channels, newest first (export, up to 5 pages). Null = can't read. */
export async function history(tok: string, locationId: string, contactId: string, stopBeforeMs: number): Promise<{ msgs: Msg[]; complete: boolean } | null> {
  const H = { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" };
  const out: Msg[] = [];
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const url = `${GHL}/conversations/messages/export?locationId=${encodeURIComponent(locationId)}&contactId=${encodeURIComponent(contactId)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const r = await ghlGet(url, H);
    if (!r || !r.ok) return null;
    const j = (await r.json().catch(() => null)) as { messages?: Record<string, unknown>[]; nextCursor?: string | null } | null;
    if (!j) return null;
    const raw = j.messages ?? [];
    for (const m of raw) {
      const type = String(m.messageType ?? "");
      if (NOT_A_MESSAGE.test(type)) continue;
      const at = Date.parse(String(m.dateAdded ?? ""));
      if (!Number.isFinite(at)) continue;
      const dir = String(m.direction ?? "").toLowerCase();
      const meta = (m.meta ?? {}) as { marketplace?: { appName?: string }; call?: { duration?: number; status?: string } };
      out.push({
        id: String(m.id ?? ""), at, dir: dir === "inbound" || dir === "outbound" ? dir : "", type,
        source: String(m.source ?? "").toLowerCase(),
        app: String(meta.marketplace?.appName ?? ""),
        body: String(m.body ?? "").trim(),
        callSecs: Number(meta.call?.duration ?? 0) || 0,
        callStatus: String(meta.call?.status ?? m.status ?? "").toLowerCase(),
      });
    }
    const oldest = Math.min(...raw.map((m) => Date.parse(String(m.dateAdded ?? ""))).filter(Number.isFinite));
    if (!raw.length || !j.nextCursor || oldest < stopBeforeMs) return { msgs: out.sort((a, b) => b.at - a.at), complete: true };
    cursor = String(j.nextCursor);
  }
  return { msgs: out.sort((a, b) => b.at - a.at), complete: false };
}

/* Stages where the artist stopped, finished, or another flow has her (names seen
   across all studios' pipelines 11/26/2026): Call Later / contact later,
   Declining, DND, Deposit Reminder + Deposit Collected, Session Done,
   5 Stars, booked / appointment / consultation / no-show, Reactivation (its
   own texts handle her), touch-ups and past clients, cancelled, contract,
   paid. Normal ones pass: Very Hot Lead, Text, 2nd/3rd Attempt, Warm/Hot. */
/* Owner 12/16/2026 (#95, "Yes, come back"): leads the artist moved to "Call
   Later" or "2nd Attempt" DO get the check-in after 2 quiet days. Checked
   before STOP_STAGE ("later" would stop Call Later). Declining, Session
   Done, booked and paid stages stay skipped. */
export const COME_BACK_STAGE = /call\s*later|\b2nd\s*attempt|second\s*attempt/i;
const STOP_STAGE = /later|declin|dnd|do not|deposit|session|complete|closed|star|book|appointment|confirm|show|reactiv|touch|retention|annual|training|student|cancel|contract|lost|not interested|\bwon\b|paid|payment|consult|video/i;
/* AI_HANDOFF_TAG ("ai handoff"): the AI handed her to the artist after a firm
   cancel / refund ask (owner 11/30/2026) — her "ai off" must stay. */
export const STOP_TAGS = ["goodbye sent", "declining", "stop nurturing", AI_HANDOFF_TAG, "opted out", "opt out", "opt-out", "dnd", "do not contact", "wrong number", "not interested", "unsubscribed"];

type Pipes = Map<string, Map<string, string>>; // location → stage id → name
async function stageNames(tok: string, locationId: string, cache: Pipes): Promise<Map<string, string> | null> {
  if (cache.has(locationId)) return cache.get(locationId)!;
  const r = await ghlGet(`${GHL}/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`, { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" });
  if (!r || !r.ok) return null;
  const names = new Map<string, string>();
  for (const pl of (((await r.json()) as { pipelines?: { stages?: { id: string; name: string }[] }[] }).pipelines ?? [])) for (const s of pl.stages ?? []) names.set(s.id, s.name);
  cache.set(locationId, names);
  return names;
}

/** Her opportunities: "ok" when every one is open and in a normal stage. */
async function oppCheck(tok: string, locationId: string, contactId: string, pipes: Pipes): Promise<{ ok: true } | { ok: false; why: string; error?: boolean }> {
  const r = await ghlGet(`${GHL}/opportunities/search?location_id=${encodeURIComponent(locationId)}&contact_id=${encodeURIComponent(contactId)}`, { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" });
  if (!r || !r.ok) return { ok: false, why: `opportunities HTTP ${r?.status ?? 0}`, error: true };
  const opps = (((await r.json()) as { opportunities?: { pipelineStageId?: string; status?: string }[] }).opportunities ?? []);
  if (!opps.length) return { ok: true };
  const names = await stageNames(tok, locationId, pipes);
  if (!names) return { ok: false, why: "pipelines unreadable", error: true };
  for (const o of opps) {
    const status = String(o.status ?? "open").toLowerCase();
    if (status !== "open") return { ok: false, why: `opportunity ${status}` };
    const stage = names.get(String(o.pipelineStageId ?? "")) ?? "";
    if (COME_BACK_STAGE.test(stage)) continue;
    if (STOP_STAGE.test(stage)) return { ok: false, why: `stage: ${stage}` };
  }
  return { ok: true };
}

/** Any appointment that isn't cancelled or an expired AI hold ("invalid") → she booked. */
async function apptCheck(tok: string, contactId: string): Promise<{ ok: true } | { ok: false; why: string; error?: boolean }> {
  const r = await ghlGet(`${GHL}/contacts/${encodeURIComponent(contactId)}/appointments`, { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" });
  if (!r || !r.ok) return { ok: false, why: `appointments HTTP ${r?.status ?? 0}`, error: true };
  const ev = (((await r.json()) as { events?: { appointmentStatus?: string; deleted?: boolean }[] }).events ?? []);
  const real = ev.filter((e) => !e.deleted && !["cancelled", "canceled", "invalid"].includes(String(e.appointmentStatus ?? "").toLowerCase()));
  return real.length ? { ok: false, why: `appointment (${String(real[0].appointmentStatus ?? "?")})` } : { ok: true };
}

type FieldIds = Map<string, string | null>; // location → id of the "which areas" field
async function areaFieldId(tok: string, locationId: string, cache: FieldIds): Promise<string | null> {
  if (cache.has(locationId)) return cache.get(locationId)!;
  const r = await ghlGet(`${GHL}/locations/${encodeURIComponent(locationId)}/customFields`, { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" });
  const id = r && r.ok
    ? (((await r.json()) as { customFields?: { id: string; fieldKey?: string }[] }).customFields ?? []).find((f) => f.fieldKey === AREA_FIELD_KEY)?.id ?? null
    : null;
  cache.set(locationId, id);
  return id;
}

// ─── The model's look at the thread ─────────────────────────────────────────
const SYSTEM = `You read a text-message thread between a permanent-makeup (PMU) studio and a lead. The studio side has three kinds of senders, labeled: AI (the studio's AI assistant), ARTIST (the studio owner typing by hand or calling), AUTO (automated messages).
The artist took the conversation over from the AI, and then the lead went quiet for 2+ days. We are about to send her ONE gentle check-in from the studio: "Hi <name>, still thinking about your <service>? Happy to answer any questions 💜". If she answers, the AI takes the conversation back.
Decide if that check-in makes sense now. Answer send=false if there is ANY sign that:
- she booked, scheduled or agreed on a date/time (in any form, even outside the system), or paid / sent a deposit;
- she said no, not interested, stop, wrong number, too expensive and closed it, or was rude / complained / threatened;
- she asked to wait or said she will reach out later (e.g. after a trip, a date, payday) and that time may not have come;
- the artist moved the conversation elsewhere (phone call, Instagram/Facebook DM, in person) or said she will follow up herself;
- the artist's last message closed the conversation (goodbye, "no problem, take care", "I'll leave it here");
- she is an existing client (aftercare, touch-up after a session, a past appointment);
- the thread is confusing, or the check-in would sound strange or repetitive after the last messages.
Answer send=true only when she is a prospective client, the artist or AI asked or offered something, and she simply went quiet.
When unsure → send=false.
Also say whether the LEAD writes in English ("english": false when her own messages are mostly in another language, e.g. Spanish) — the check-in is English only.
Reply with JSON only: {"send": true|false, "english": true|false, "why": "<at most 12 plain words>"}`;

const SYSTEM_ANSWER = `You read a text-message thread between a permanent-makeup (PMU) studio and a lead. The studio side has three kinds of senders, labeled: AI (the studio's AI assistant), ARTIST (the studio owner typing by hand or calling), AUTO (automated messages).
The artist took the conversation over from the AI by hand. AFTER that, the lead wrote, and nobody has answered her for 4+ hours. We are about to send her ONE text from the studio: "Hi <name>, sorry for the wait! Let me help you with that 😊". Her next reply then goes to the AI, which answers from the whole thread.
Decide if that text makes sense now. Answer send=false if there is ANY sign that:
- her last message(s) need no answer (only ok, thanks, an emoji, a reaction, "talk soon", a goodbye);
- she booked, scheduled or agreed on a date/time (in any form, even outside the system), or paid / sent a deposit;
- she said no, not interested, stop, wrong number, too expensive and closed it, or was rude / complained / threatened;
- the artist promised to call her, text her back herself, or check something and come back to her, and that may still happen; or the artist gave her a price, a time or a promise she is now answering (a person should finish that);
- the artist moved the conversation elsewhere (phone call, Instagram/Facebook DM, in person);
- she is an existing client (aftercare, touch-up after a session, a past appointment);
- the thread is confusing, or the text would sound strange after the last messages.
Answer send=true only when she is a prospective client, she asked or said something that needs a reply (a question, a photo, a time, "yes"), and nobody answered her.
When unsure → send=false.
Also say whether the LEAD writes in English ("english": false when her own messages are mostly in another language, e.g. Spanish) — the text is English only.
Reply with JSON only: {"send": true|false, "english": true|false, "why": "<at most 12 plain words>"}`;

function threadText(msgs: Msg[]): string {
  return [...msgs].reverse().slice(-40).map((m) => {
    const when = new Date(m.at).toISOString().slice(5, 16).replace("T", " ");
    const who = m.dir === "inbound" ? "LEAD" : byCloseBot(m) ? "AI" : byPerson(m) ? "ARTIST" : "AUTO";
    const body = isCall(m)
      ? (m.callSecs >= TALK_SECONDS ? `(phone call, they talked ${Math.round(m.callSecs / 60)} min)` : `(phone call, no real talk${m.callStatus ? `: ${m.callStatus}` : ""})`)
      : (m.body || "(no text)").replace(/\s+/g, " ").slice(0, 400);
    return `[${when}] ${who}: ${body}`;
  }).join("\n");
}

/* After a phone talk we can't hear what they said. The phone call itself is
   then not a reason to say no (that is the point of the owner's 12/16 rule);
   every other sign in the texts still is. */
const SYSTEM_SILENT = SYSTEM_ANSWER.replace(
  "The artist took the conversation over from the AI by hand. AFTER that, the lead wrote, and nobody has answered her for 4+ hours.",
  "The AI was talking with the lead. The lead wrote LAST, and nobody (not the AI, not the artist) has answered her for 4+ hours.",
).replace(
  "- the artist promised to call her, text her back herself, or check something and come back to her, and that may still happen; or the artist gave her a price, a time or a promise she is now answering (a person should finish that);\n",
  "- the artist promised to call her, text her back herself, or check something and come back to her, and that may still happen;\n- the AI or the studio already said goodbye / ended the conversation, or she only answered a goodbye;\n",
);
const PHONE_TALK_NOTE = `NOTE: the artist's last touch was a phone call where they talked. We cannot hear the call. The call by itself is NOT a reason for send=false — ignore the rule about moving the conversation to a phone call for THIS call. Still answer send=false for any other sign above in the texts (booked, a date agreed, paid, said no, asked to wait, existing client, the artist said she will follow up herself).`;

async function modelSays(client: Anthropic, msgs: Msg[], phoneTalk = false, answer = false, silent = false): Promise<{ send: boolean; why: string; english?: boolean } | null> {
  try {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 1500,
      system: silent ? SYSTEM_SILENT : answer ? SYSTEM_ANSWER : SYSTEM,
      messages: [{ role: "user", content: `Thread (oldest first):\n${threadText(msgs)}\n\n${phoneTalk && !answer ? `${PHONE_TALK_NOTE}\n\n` : ""}Should we send the ${answer ? "\"sorry for the wait\" text" : "check-in"} now? JSON only.` }],
      betas: ["server-side-fallback-2026-07-01"],
      ...({ fallbacks: "default", output_config: { effort: "low" } } as Record<string, unknown>),
    });
    if (res.stop_reason === "refusal") return null;
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]) as { send?: unknown; why?: unknown; english?: unknown };
    if (typeof j.send !== "boolean") return null;
    // The check-in is English only (owner-approved words): a lead who writes in another language is skipped for now.
    return { send: j.send, why: String(j.why ?? "").slice(0, 120), english: j.english !== false };
  } catch {
    return null;
  }
}

// ─── Deciding one lead ──────────────────────────────────────────────────────
export type Decision =
  | { kind: "send"; mode: "checkin" | "answer" | "silent" | "catch"; text: string; first: string; service: string; touchAt: number; touchBy: "text" | "call"; tz: string; lastMessageId: string; segments: number }
  | { kind: "skip"; why: string; lastMessageId?: string; modelNo?: boolean }
  | { kind: "later"; why: string; at?: string }
  | { kind: "restore"; first: string; missedAt: number; lastMessageId: string }
  | { kind: "error"; why: string };

type Judge = (msgs: Msg[], info?: { phoneTalk: boolean; answer?: boolean; silent?: boolean }) => Promise<{ send: boolean; why: string; english?: boolean } | null>;
/* answer: the 4-hour path is on (Task 131). answerWaitMs: test runs only stand in for the 4 hours. */
type Ctx = { tok: string; locTz: string; pipes: Pipes; fields: FieldIds; client: Anthropic | null; judge?: Judge; now: number; quietMs: number; maxAgeMs: number; modelNo: Map<string, string>; guardSince?: number; anyHour?: boolean; phoneTalkSince?: number; answer?: boolean; answerWaitMs?: number; missed?: boolean; silent?: boolean; answerOldestAt?: number };

export async function decide(ctx: Ctx, locationId: string, contactId: string): Promise<Decision> {
  const { tok, now } = ctx;
  // 1. Tags + do-not-disturb (cheapest).
  let cr: Awaited<ReturnType<typeof readContact>> = { kind: "error", why: "not read" };
  for (let i = 0; i < 4; i++) {
    cr = await readContact(tok, contactId).catch((e) => ({ kind: "error" as const, why: String(e) }));
    if (cr.kind !== "error" || !/ 429| 5\d\d|fetch failed|timeout/i.test(cr.why) || i === 3) break;
    await sleep(2_000 * (i + 1) + Math.floor(Math.random() * 1_000));
  }
  if (cr.kind === "gone") return { kind: "skip", why: "contact deleted" };
  if (cr.kind === "error") return { kind: "error", why: cr.why };
  const c = cr.c;
  const tags = lowerTags(c);
  if (!tags.includes("ai off")) {
    if (!ctx.silent || !tags.includes("ai on")) return { kind: "skip", why: "AI is not off" };
    return decideSilent(ctx, locationId, contactId, c, tags);
  }
  if (!tags.includes("(v3)")) return { kind: "skip", why: "not a V3 lead" };
  if (hasPaidTag(c)) return { kind: "skip", why: "paid" };
  const stopTag = tags.find((t) => STOP_TAGS.includes(t));
  if (stopTag) return { kind: "skip", why: `tag: ${stopTag}` };
  // Same rule as repeat-restart / win-back: a STOP reply is saved as SMS status "permanent", not "active".
  const smsSt = String(((c.dndSettings as Record<string, { status?: string } | undefined> | undefined)?.SMS?.status) ?? "").toLowerCase();
  const dnd = c.dnd === true || (!!smsSt && smsSt !== "inactive");
  if (dnd) return { kind: "skip", why: "do not disturb" };
  if (!String(c.phone ?? "").trim()) return { kind: "skip", why: "no phone" };

  // 2. Her messages.
  const h = await history(tok, locationId, contactId, now - ctx.maxAgeMs - 30 * 86400_000);
  if (!h) return { kind: "error", why: "messages unreadable" };
  const msgs = h.msgs;
  if (!msgs.length) return { kind: "skip", why: "no messages" };
  // The model already said no to this exact thread → stop here, before the stage / booking / model reads.
  if (ctx.modelNo.get(contactId) === msgs[0].id) return { kind: "skip", why: "model: no (thread unchanged)", lastMessageId: msgs[0].id };
  // The phone's own missed-call text is the newest "person" text → it is what switched the AI off.
  const newestPerson = msgs.find(byPerson);
  if (ctx.missed && newestPerson && isMissedAuto(newestPerson)) {
    const realPerson = msgs.find((m) => byPerson(m) && !isMissedAuto(m));
    const lastAi = msgs.find(byCloseBot);
    if (!lastAi) return { kind: "skip", why: "missed-call text: the AI never talked to her" };
    if (realPerson && realPerson.at > lastAi.at) return { kind: "skip", why: "missed-call text: the artist took over before it" };
    if (now - newestPerson.at > MISSED_WINDOW_MS) return { kind: "skip", why: "missed-call text over 48 h ago" };
    // She wrote anything after the AI's last text (before or after the auto text): a silent AI-on would leave
    // her text unanswered (the AI never answers an old text by itself — Henreene, Beauty in the Brows, 12/18
    // asked "call when you can" between two auto texts). Skip; the other paths / a person handle her.
    if (msgs.some((m) => m.dir === "inbound" && !isCall(m) && m.at > lastAi.at)) return { kind: "skip", why: "missed-call text: she wrote after the AI (no silent AI-on)" };
    const first = firstName(String(c.firstName ?? ""), String(c.contactName ?? c.name ?? ""));
    return { kind: "restore", first, missedAt: newestPerson.at, lastMessageId: msgs[0].id };
  }
  const lastPerson = msgs.find(byPerson);
  if (!lastPerson) return { kind: "skip", why: "no artist text or call" };
  const touchAge = now - lastPerson.at;
  if (touchAge > ctx.maxAgeMs) return { kind: "skip", why: "artist touch over 7 days ago" };
  const phoneTalk = isCall(lastPerson) && lastPerson.callSecs >= TALK_SECONDS;
  // Belt and braces next to the table: our check-in (either text) anywhere in her thread → never a second one.
  if (msgs.some((m) => m.dir === "outbound" && m.at >= (ctx.guardSince ?? 0) && (CHECK_IN_SENT.test(m.body) || ANSWER_SENT.test(m.body)))) return { kind: "skip", why: "already checked in (thread)" };
  // She wrote after the artist's hand text (newest first: her latest text after the artist).
  const lastIn = msgs.find((m) => m.dir === "inbound" && m.at > lastPerson.at);
  const mode: "checkin" | "answer" = lastIn ? "answer" : "checkin";
  if (lastIn) {
    // Before 12/18/2026 she waited for the artist, maybe forever. Now (owner, Task 131): after 4 unanswered hours the AI comes back — only while that path is switched on.
    if (!ctx.answer) return { kind: "skip", why: "she replied after the artist" };
    if (isCall(lastPerson)) return { kind: "skip", why: "she replied after the artist's call (a person should answer)" };
    // Somebody (artist, AI or an automation) texted or called her after her last text → she is not waiting on nobody.
    if (msgs.some((m) => m.dir === "outbound" && !isEmail(m) && m.at > lastIn.at)) return { kind: "skip", why: "someone answered her" };
    const waited = now - lastIn.at;
    if (waited < (ctx.answerWaitMs ?? ANSWER_WAIT_MS)) return { kind: "later", why: "her text unanswered under 4 h" };
    if (ctx.answerOldestAt === undefined ? waited > ctx.quietMs : lastIn.at < ctx.answerOldestAt) return { kind: "skip", why: ctx.answerOldestAt === undefined ? "her text unanswered over 48 h (no backlog)" : "her text too old for the 7-day window (no backlog)" };
    // Every text she sent after the artist needs no answer (ok / thanks / emoji) → nothing to answer.
    const hers = msgs.filter((m) => m.dir === "inbound" && m.at > lastPerson.at && !isCall(m));
    if (hers.length && hers.every((m) => m.body.trim() && NO_ANSWER_NEEDED.test(m.body.trim()))) return { kind: "skip", why: "her text needs no answer (ok / thanks)" };
  } else {
    if (touchAge < ctx.quietMs) return { kind: "later", why: "artist touch under 48 h ago" };
    // A phone talk from before the rule went live stays skipped (no backlog — owner 12/16/2026).
    if (phoneTalk && lastPerson.at < (ctx.phoneTalkSince ?? PHONE_TALK_SINCE)) return { kind: "skip", why: "the artist talked with her by phone (before the rule went live)" };
    // Nobody texted or called her in the last 48 hours (emails don't count — nurture emails run on their own).
    const lastOut = msgs.find((m) => m.dir === "outbound" && !isEmail(m));
    if (lastOut && now - lastOut.at < ctx.quietMs) return { kind: "later", why: "texted in the last 48 h" };
  }
  // The AI was talking to her before the artist took over, and has been silent since.
  const lastCb = msgs.find(byCloseBot);
  if (!lastCb) return { kind: "skip", why: h.complete ? "the AI never talked to her" : "history too long to find the AI" };
  if (lastCb.at > lastPerson.at) return { kind: "skip", why: "the AI talked after the artist" };
  const lastMessageId = msgs[0].id;

  // 3. Stage + appointments.
  const opp = await oppCheck(tok, locationId, contactId, ctx.pipes);
  if (!opp.ok) return opp.error ? { kind: "error", why: opp.why } : { kind: "skip", why: opp.why };
  const ap = await apptCheck(tok, contactId);
  if (!ap.ok) return ap.error ? { kind: "error", why: ap.why } : { kind: "skip", why: ap.why };

  // 4. Daytime for her.
  // Her clock: her own time zone, else the studio's. Neither readable → wait (never guess New York).
  const ownTz = String(c.timezone ?? "");
  const ownOk = (() => { try { return !!ownTz && !!new Intl.DateTimeFormat("en-US", { timeZone: ownTz }); } catch { return false; } })();
  if (!ownOk && !ctx.locTz) return { kind: "later", why: "studio time zone unreadable" };
  const tz = leadTimezone(c, ctx.locTz);
  const at = nextDaytime(new Date(now), tz, SMS_DAY);
  if (at.getTime() > now && !ctx.anyHour) return { kind: "later", why: "night for her", at: at.toISOString() };

  // 5. The model reads the thread (cached "no" while the thread is unchanged).
  if (ctx.modelNo.get(contactId) === lastMessageId) return { kind: "skip", why: "model: no (thread unchanged)", lastMessageId };
  if (!ctx.judge && !ctx.client) return { kind: "error", why: "no model key" };
  const v = ctx.judge ? await ctx.judge(msgs, mode === "answer" ? { phoneTalk, answer: true } : { phoneTalk }) : await modelSays(ctx.client!, msgs, phoneTalk, mode === "answer");
  if (!v) return { kind: "error", why: "model gave no answer" };
  if (v.english === false) return { kind: "skip", why: "she writes in another language (check-in is English only)", lastMessageId, modelNo: true };
  if (!v.send) return { kind: "skip", why: `model: ${v.why || "no"}`, lastMessageId, modelNo: true };

  const fieldId = await areaFieldId(tok, locationId, ctx.fields);
  const raw = fieldId ? ((c.customFields as { id: string; value?: unknown }[] | undefined) ?? []).find((f) => f.id === fieldId)?.value : undefined;
  const service = areaWords(raw);
  const first = firstName(String(c.firstName ?? ""), String(c.contactName ?? c.name ?? ""));
  const text = mode === "answer" ? answerText(first) : checkInText(first, service);
  return { kind: "send", mode, text, first, service, touchAt: lastPerson.at, touchBy: isCall(lastPerson) ? "call" : "text", tz, lastMessageId, segments: smsSegments(text).segments };
}

/* The 4th path (owner 12/20/2026): the AI is ON, she wrote last, and nobody answered her for 4 hours.
   Same guards as the 4-hour path: V3, not paid, no stop tag, no do-not-disturb, not only ok / thanks,
   no open booking, her daytime, the model reads the thread, one text per lead ever, no backlog over 48 h. */
async function decideSilent(ctx: Ctx, locationId: string, contactId: string, c: Record<string, unknown>, tags: string[]): Promise<Decision> {
  const { tok, now } = ctx;
  if (!tags.includes("(v3)")) return { kind: "skip", why: "not a V3 lead" };
  if (hasPaidTag(c)) return { kind: "skip", why: "paid" };
  const stopTag = tags.find((t) => STOP_TAGS.includes(t));
  if (stopTag) return { kind: "skip", why: `tag: ${stopTag}` };
  const smsSt = String(((c.dndSettings as Record<string, { status?: string } | undefined> | undefined)?.SMS?.status) ?? "").toLowerCase();
  if (c.dnd === true || (!!smsSt && smsSt !== "inactive")) return { kind: "skip", why: "do not disturb" };
  if (!String(c.phone ?? "").trim()) return { kind: "skip", why: "no phone" };

  const h = await history(tok, locationId, contactId, now - ctx.maxAgeMs - 30 * 86400_000);
  if (!h) return { kind: "error", why: "messages unreadable" };
  const msgs = h.msgs;
  if (!msgs.length) return { kind: "skip", why: "no messages" };
  if (ctx.modelNo.get(contactId) === msgs[0].id) return { kind: "skip", why: "model: no (thread unchanged)", lastMessageId: msgs[0].id };
  if (msgs.some((m) => m.dir === "outbound" && m.at >= (ctx.guardSince ?? 0) && (CHECK_IN_SENT.test(m.body) || ANSWER_SENT.test(m.body)))) return { kind: "skip", why: "already checked in (thread)" };
  // Her newest text, and nobody texted or called her after it.
  const lastIn = msgs.find((m) => m.dir === "inbound" && !isCall(m) && !isEmail(m));
  if (!lastIn) return { kind: "skip", why: "silent AI: she never wrote" };
  if (msgs.some((m) => m.dir === "outbound" && !isEmail(m) && m.at > lastIn.at)) return { kind: "skip", why: "someone answered her" };
  // The AI's texts, or — when the AI never answered at all (Kelly, Archery 12/20) — the studio's own welcome texts.
  const lastCb = msgs.find(byCloseBot) ?? msgs.find((m) => m.dir === "outbound" && !isEmail(m) && !isCall(m) && !byPerson(m));
  if (!lastCb) return { kind: "skip", why: h.complete ? "silent AI: the studio never texted her" : "history too long to find the AI" };
  const lastPerson = msgs.find(byPerson);
  // The artist's hand text or call after the AI belongs to the other paths ("ai off"); here the AI side was the last to talk.
  if (lastPerson && lastPerson.at > lastCb.at) return { kind: "skip", why: "silent AI: the artist talked after the AI" };
  const waited = now - lastIn.at;
  if (waited < (ctx.answerWaitMs ?? ANSWER_WAIT_MS)) return { kind: "later", why: "her text unanswered under 4 h" };
  if (ctx.answerOldestAt === undefined ? waited > ctx.quietMs : lastIn.at < ctx.answerOldestAt) return { kind: "skip", why: ctx.answerOldestAt === undefined ? "her text unanswered over 48 h (no backlog)" : "her text too old for the 7-day window (no backlog)" };
  const lastOut = msgs.find((m) => m.dir === "outbound" && !isEmail(m));
  const hers = msgs.filter((m) => m.dir === "inbound" && !isCall(m) && !isEmail(m) && m.at > (lastOut?.at ?? 0));
  if (hers.length && hers.every((m) => m.body.trim() && NO_ANSWER_NEEDED.test(m.body.trim()))) return { kind: "skip", why: "her text needs no answer (ok / thanks)" };
  const lastMessageId = msgs[0].id;

  const opp = await oppCheck(tok, locationId, contactId, ctx.pipes);
  if (!opp.ok) return opp.error ? { kind: "error", why: opp.why } : { kind: "skip", why: opp.why };
  const ap = await apptCheck(tok, contactId);
  if (!ap.ok) return ap.error ? { kind: "error", why: ap.why } : { kind: "skip", why: ap.why };

  const ownTz = String(c.timezone ?? "");
  const ownOk = (() => { try { return !!ownTz && !!new Intl.DateTimeFormat("en-US", { timeZone: ownTz }); } catch { return false; } })();
  if (!ownOk && !ctx.locTz) return { kind: "later", why: "studio time zone unreadable" };
  const tz = leadTimezone(c, ctx.locTz);
  const at = nextDaytime(new Date(now), tz, SMS_DAY);
  if (at.getTime() > now && !ctx.anyHour) return { kind: "later", why: "night for her", at: at.toISOString() };

  if (!ctx.judge && !ctx.client) return { kind: "error", why: "no model key" };
  const v = ctx.judge ? await ctx.judge(msgs, { phoneTalk: false, answer: true, silent: true }) : await modelSays(ctx.client!, msgs, false, true, true);
  if (!v) return { kind: "error", why: "model gave no answer" };
  if (v.english === false) return { kind: "skip", why: "she writes in another language (check-in is English only)", lastMessageId, modelNo: true };
  if (!v.send) return { kind: "skip", why: `model: ${v.why || "no"}`, lastMessageId, modelNo: true };

  const first = firstName(String(c.firstName ?? ""), String(c.contactName ?? c.name ?? ""));
  const text = answerText(first);
  return { kind: "send", mode: "silent", text, first, service: "", touchAt: lastCb.at, touchBy: "text", tz, lastMessageId, segments: smsSegments(text).segments };
}

/* ─── 5th path: the catch (owner 12/28/2026, INBOX 315: "our system will catch those clients
   ... and it will automatically follow up with them") ─────────────────────────────────────────
   Every Live V3 studio (Alluring, Yeni and V1 never): she wrote LAST, nobody answered for 4 hours
   (up to 14 days), whatever the reason the other paths skipped her (AI off, no "(v3)" mark,
   old artist touch, no artist text, studio without AI…). Not for ok / thanks /
   stop / no. The model reads the thread: does she wait for an answer, and can the AI give it?
   OUR side answers, never the artist (owner 12/28/2026, INBOX 316: "I don't want to give tasks to
   the permanent makeup artist ... we take the responsibility"): the approved "sorry for the wait"
   text + the AI back on, same as the 4-hour path. Leads only: booked clients are the studio's
   (owner 12/28, INBOX 319).
   The AI already said goodbye ("goodbye sent"): skipped (owner 12/29, INBOX 336) UNLESS her new text
   is a real buying question (price, times, specials, wants to book) — then the AI comes back once,
   like any other catch; CloseBot's own "came back after our goodbye" step answers once it is on
   (Demo 12/29). Thanks / ok → quiet; stop / don't text / wrong person / angry anywhere → out for
   good (owner 12/29, INBOX 360/362).
   Not answered (counted in the run, nothing sent): another language (no approved words yet), a
   refund / cancel / complaint / healing question (the AI hands those over, owner 11/30), our sorry
   text already went once for her, studio without AI, no phone.
   Cheap first: free checks and her daytime before the model reads anything; each text of hers is
   read once (remembered until she writes again).
   Own switch, shipped OFF: catchEnabled (+ catchSince). No Alerts boxes (owner 12/22).
   No backlog: on switch-on day it looks back 48 hours, then grows to 14 days. */
export const CATCH_MAX_MS = 14 * 86400_000;
const DEMO_LOCATION = "asaIf2fxizaCNJ71iywk";
const DEMO_SOURCE = "src_KT15I8RYQZC3BEF3"; // "Demo (V3)" — tests only
export const CATCH_BOOKED_STAGE = /book|appointment|confirm|deposit|session|complete|star|show|touch|retention|annual|paid|payment|consult|\bwon\b/i;
/* The other paths' skip reasons that are final for the catch too. */
export const CATCH_HARD = /^(contact deleted|do not disturb|no phone|someone answered her|her text needs no answer|tag: (opted out|opt out|opt-out|dnd|do not contact|wrong number|unsubscribed|not interested))/;
export const CATCH_GOODBYE_TAG = "goodbye sent";
/** The goodbye come-back switch: true = every catch studio; a list = only those studios (a Demo-only
    live check first); anything else = off (goodbye women stay skipped, #1856). */
export const goodbyeBackFor = (v: unknown, locationId: string) => v === true || (Array.isArray(v) && v.includes(locationId));
const CATCH_STOP_TAGS = ["opted out", "opt out", "opt-out", "dnd", "do not contact", "wrong number", "unsubscribed"];
/* Her text is a stop / a plain no → leave her alone. */
export const CATCH_NO_WORDS = /^\s*(?:stop+|unsubscribe|cancel|end|quit|no+|nope|nah|no,? thanks?(?: you)?|not interested|wrong number|remove me|please stop|i'?m good|i'?ll pass|pass)[\s.!]*$/i;
export type CatchVerdict = { needs: boolean; who: "ai" | "artist"; english: boolean; why: string; buying?: boolean; stop?: boolean };
/* She asked to be left alone, said wrong person, or was angry about the texts — a goodbye woman with
   any of these in her texts is never switched back on (owner 12/29/2026, INBOX 360/362). */
export const GOODBYE_STOP_WORDS = /^\s*stop\b|\bstop (texting|messaging|contacting|calling|sending)|\bplease stop\b|unsubscribe|\b(don'?t|do not|dont) (text|contact|message|call|reach out)|remove (me|my (name|number))|take me off|leave me alone|lose my number|wrong number|wrong person|who is this|harass|\bspam\b|\breport(ed|ing)? (you|this)|\bblock(ed|ing)? (you|this)/i;
export type CatchJudge = (msgs: Msg[]) => Promise<CatchVerdict | null>;
type CatchCtx = Ctx & { studioAi: boolean; catchOldestAt: number; catchNo: Map<string, string>; catchJudge?: CatchJudge; catchBackOn?: Map<string, number>; goodbyeBack?: boolean; testLeadsOnly?: boolean };

const SYSTEM_CATCH = `You read a text thread between a permanent makeup (PMU) studio and a woman (a lead or a client). Her text is the LAST one and nobody from the studio answered it for hours.
Decide three things:
- needs: does she wait for an answer from the studio? TRUE for a question, a price ask, a time or day she picks or asks for, wanting to book or pay, a photo she sent, a worry. FALSE for ok / thanks / an emoji / a goodbye / "I'll let you know" / "not now" / "maybe later" / no / stop / a plain update that asks nothing.
- who: "ai" if a booking assistant can answer it (price, open times, booking or moving a time, the $50 reservation fee, a touch-up, general questions about the treatment, where the studio is). "artist" only for: a refund, cancelling, a complaint, or a healing / medical question after a treatment.
- english: false if she writes in another language.
- buying: TRUE only if her newest text(s) show she may still buy: she asks the price, the cost, a deposit, open times or days, specials or a promotion, how to book, or says she wants to book / is ready / is paying. FALSE for thanks, small talk, "maybe later", "I'll let you know", a plain update, a no.
- stop: TRUE if anywhere in the thread she asked not to be texted or contacted, said it is the wrong person or number, or was angry about the texts.
JSON only: {"needs": true|false, "who": "ai"|"artist", "english": true|false, "buying": true|false, "stop": true|false, "why": "<at most 12 plain words>"}`;

export async function catchModel(client: Anthropic, msgs: Msg[]): Promise<CatchVerdict | null> {
  try {
    const res = await client.beta.messages.create({
      model: MODEL, max_tokens: 1500, system: SYSTEM_CATCH,
      messages: [{ role: "user", content: `Thread (oldest first):\n${threadText(msgs)}\n\nJSON only.` }],
      betas: ["server-side-fallback-2026-07-01"],
      ...({ fallbacks: "default", output_config: { effort: "low" } } as Record<string, unknown>),
    });
    if (res.stop_reason === "refusal") return null;
    const m = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]) as { needs?: unknown; who?: unknown; english?: unknown; why?: unknown; buying?: unknown; stop?: unknown };
    if (typeof j.needs !== "boolean") return null;
    return { needs: j.needs, who: j.who === "artist" ? "artist" : "ai", english: j.english !== false, why: String(j.why ?? "").slice(0, 120), buying: j.buying === true, stop: j.stop === true };
  } catch {
    return null;
  }
}

export async function decideCatch(ctx: CatchCtx, locationId: string, contactId: string): Promise<Decision> {
  const { tok, now } = ctx;
  const cr = await readContact(tok, contactId).catch((e) => ({ kind: "error" as const, why: String(e) }));
  if (cr.kind === "gone") return { kind: "skip", why: "contact deleted" };
  if (cr.kind === "error") return { kind: "error", why: cr.why };
  const c = cr.c;
  if (ctx.testLeadsOnly && !/test ignore/i.test(`${String(c.firstName ?? "")} ${String(c.lastName ?? "")} ${String(c.contactName ?? c.name ?? "")}`)) return { kind: "skip", why: "catch: Demo — only Test Ignore leads" };
  const tags = lowerTags(c);
  const stopTag = tags.find((t) => CATCH_STOP_TAGS.includes(t));
  if (stopTag) return { kind: "skip", why: `tag: ${stopTag}` };
  /* The AI already said goodbye: skipped (owner 12/29/2026, INBOX 336) unless her new text is a real
     buying question (INBOX 360/362) — checked below: stop words first (free), then the model's
     "buying" / "stop" read. CloseBot answers such a question by itself after a goodbye when its AI is
     on; it stays silent when "ai off" (Demo 12/29), which is what the catch's switch fixes. */
  const goodbye = tags.includes(CATCH_GOODBYE_TAG);
  // Own switch, shipped OFF (catchGoodbye): until the owner's yes, goodbye women stay skipped (#1856).
  if (goodbye && !ctx.goodbyeBack) return { kind: "skip", why: "catch: the AI already said goodbye" };
  const smsSt = String(((c.dndSettings as Record<string, { status?: string } | undefined> | undefined)?.SMS?.status) ?? "").toLowerCase();
  const dnd = c.dnd === true || (!!smsSt && smsSt !== "inactive");
  if (dnd) return { kind: "skip", why: "do not disturb" };

  const h = await history(tok, locationId, contactId, now - CATCH_MAX_MS - 30 * 86400_000);
  if (!h) return { kind: "error", why: "messages unreadable" };
  const msgs = h.msgs;
  const lastIn = msgs.find((m) => m.dir === "inbound" && !isCall(m) && !isEmail(m));
  if (!lastIn) return { kind: "skip", why: "catch: she never wrote" };
  if (msgs.some((m) => m.dir === "outbound" && !isEmail(m) && m.at > lastIn.at)) return { kind: "skip", why: "someone answered her" };
  /* CloseBot answers only her LAST message, and only on text: a newer call / Facebook / Instagram
     message gets "No AI agent replied: the message's channel is not enabled" even after the switch
     (CloseBot log 12/29, 2 of 21 switched women). So she is left for the artist (Max 12/30, #360). */
  const newestIn = msgs.find((m) => m.dir === "inbound" && !isEmail(m));
  if (newestIn && !isText(newestIn)) return { kind: "skip", why: "catch: her last message is not a text (call / Facebook / Instagram) — left for the artist" };
  const waited = now - lastIn.at;
  if (waited < (ctx.answerWaitMs ?? ANSWER_WAIT_MS)) return { kind: "later", why: "her text unanswered under 4 h" };
  if (lastIn.at < ctx.catchOldestAt) return { kind: "skip", why: "catch: older than the window (no backlog)" };
  const lastOut = msgs.find((m) => m.dir === "outbound" && !isEmail(m));
  const hers = msgs.filter((m) => m.dir === "inbound" && !isCall(m) && !isEmail(m) && m.at > (lastOut?.at ?? 0));
  if (hers.length && hers.every((m) => m.body.trim() && (NO_ANSWER_NEEDED.test(m.body.trim()) || CATCH_NO_WORDS.test(m.body.trim())))) return { kind: "skip", why: "her text needs no answer (ok / thanks)" };
  /* Goodbye women stay out for good once she ever said stop / don't text / wrong person / angry
     (owner 12/29/2026, INBOX 360/362). */
  if (goodbye && msgs.some((m) => m.dir === "inbound" && !isCall(m) && GOODBYE_STOP_WORDS.test(m.body))) return { kind: "skip", why: "catch: the AI said goodbye and she asked to be left alone — out for good" };
  const lastMessageId = msgs[0].id;
  if (ctx.catchNo.get(contactId) === lastMessageId) return { kind: "skip", why: "catch: already handled (thread unchanged)" };

  // Free checks first; the model reads only what is left.
  if (!ctx.studioAi) return { kind: "skip", why: "catch: the studio has no AI" };
  if (tags.includes(AI_HANDOFF_TAG)) return { kind: "skip", why: "catch: the AI handed her over (refund / cancel rule)" };
  if (!String(c.phone ?? "").trim()) return { kind: "skip", why: "no phone" };
  if (msgs.some((m) => m.dir === "outbound" && m.at >= (ctx.guardSince ?? 0) && m.at < lastIn.at && ANSWER_SENT.test(m.body) && msgs.some((x) => x.dir === "inbound" && x.at > m.at)))
    return { kind: "skip", why: "catch: our sorry text already went once" };
  const backOnAt = ctx.catchBackOn?.get(contactId);
  if (backOnAt !== undefined && backOnAt >= (ctx.guardSince ?? 0) && lastIn.at > backOnAt) return { kind: "skip", why: "catch: the AI was already switched back on once" };
  /* Booked clients are the studio's (owner 12/28/2026, INBOX 319: "As soon as we book the appointment
     for the clients, it's their responsibility"): paid / deposit, an appointment on the calendar (not
     cancelled, not an expired AI hold), or a booked / deposit / visit stage → never ours. */
  if (hasPaidTag(c)) return { kind: "skip", why: "catch: booked client (paid) — the studio's" };
  const ap = await apptCheck(tok, contactId);
  if (!ap.ok) return ap.error ? { kind: "error", why: ap.why } : { kind: "skip", why: "catch: booked client (appointment) — the studio's" };
  const op = await oppCheck(tok, locationId, contactId, ctx.pipes);
  if (!op.ok && op.error) return { kind: "error", why: op.why };
  if (!op.ok && CATCH_BOOKED_STAGE.test(op.why)) return { kind: "skip", why: `catch: booked client (${op.why}) — the studio's`.slice(0, 120) };
  // Her daytime before the model (a night read would be repeated every hour).
  const ownTz = String(c.timezone ?? "");
  const ownOk = (() => { try { return !!ownTz && !!new Intl.DateTimeFormat("en-US", { timeZone: ownTz }); } catch { return false; } })();
  if (!ownOk && !ctx.locTz) return { kind: "later", why: "studio time zone unreadable" };
  const tz = leadTimezone(c, ctx.locTz);
  const at = nextDaytime(new Date(now), tz, SMS_DAY);
  if (at.getTime() > now && !ctx.anyHour) return { kind: "later", why: "night for her", at: at.toISOString() };

  if (!ctx.catchJudge && !ctx.client) return { kind: "error", why: "no model key" };
  const v = ctx.catchJudge ? await ctx.catchJudge(msgs) : await catchModel(ctx.client!, msgs);
  if (!v) return { kind: "error", why: "model gave no answer" };
  if (!v.needs) return { kind: "skip", why: `catch model: ${v.why || "no answer needed"}`, lastMessageId, modelNo: true };
  if (!v.english) return { kind: "skip", why: "catch: other language (no approved words yet)", lastMessageId, modelNo: true };
  if (v.who === "artist") return { kind: "skip", why: `catch: refund / cancel / complaint / healing — ${v.why}`.slice(0, 120), lastMessageId, modelNo: true };
  if (goodbye && v.stop) return { kind: "skip", why: `catch: the AI said goodbye and she asked to be left alone — ${v.why}`.slice(0, 120), lastMessageId, modelNo: true };
  if (goodbye && !v.buying) return { kind: "skip", why: `catch: the AI said goodbye, no real buying question — ${v.why}`.slice(0, 120), lastMessageId, modelNo: true };
  const first = firstName(String(c.firstName ?? ""), String(c.contactName ?? c.name ?? ""));
  const text = answerText(first);
  return { kind: "send", mode: "catch", text, first, service: "", touchAt: lastIn.at, touchBy: "text", tz, lastMessageId, segments: smsSegments(text).segments };
}

/* The catch's chat list: chats where SHE wrote last, 4 h – window, newest first (up to 3 pages). */
async function herLastAll(tok: string, locationId: string, now: number, oldestAt: number): Promise<{ id: string; activity: number }[] | null> {
  const out: { id: string; activity: number }[] = [];
  let after = "";
  for (let page = 0; page < 3; page++) {
    const url = `${GHL}/conversations/search?locationId=${encodeURIComponent(locationId)}&limit=100&sortBy=last_message_date&sort=desc${after ? `&startAfterDate=${after}` : ""}`;
    const r = await ghlGet(url, { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" });
    if (!r || !r.ok) return page ? out : null;
    const cs = (((await r.json().catch(() => ({}))) as { conversations?: { contactId?: string; lastMessageDate?: number | string; lastMessageDirection?: string; sort?: unknown[] }[] }).conversations ?? []);
    let oldestSeen = Infinity;
    for (const c of cs) {
      const at = typeof c.lastMessageDate === "number" ? c.lastMessageDate : Date.parse(String(c.lastMessageDate ?? ""));
      if (!at) continue;
      oldestSeen = Math.min(oldestSeen, at);
      if (c.lastMessageDirection !== "inbound" || !c.contactId) continue;
      if (now - at < ANSWER_WAIT_MS || at < oldestAt) continue;
      out.push({ id: String(c.contactId), activity: at });
    }
    if (cs.length < 100 || oldestSeen < oldestAt) break;
    const last = cs[cs.length - 1];
    after = String(Array.isArray(last.sort) && last.sort.length ? last.sort[0] : oldestSeen);
  }
  return out;
}

// ─── Sending ────────────────────────────────────────────────────────────────
type SendResult = { ok: boolean; status: number; messageId: string | null; error: string | null; unknown: boolean };
/** One SMS from the sub-account. Never throws; a timeout or network error = "unknown" (it may have gone out). */
async function sendSms(tok: string, contactId: string, message: string): Promise<SendResult> {
  try {
    const r = await fetch(`${GHL}/conversations/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ type: "SMS", contactId, message }),
      signal: AbortSignal.timeout(25_000),
    });
    if (r.ok) {
      const j = (await r.json().catch(() => ({}))) as { messageId?: string; id?: string };
      return { ok: true, status: r.status, messageId: String(j.messageId ?? j.id ?? "") || null, error: null, unknown: false };
    }
    return { ok: false, status: r.status, messageId: null, error: `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 180)}`, unknown: false };
  } catch (e) {
    return { ok: false, status: 0, messageId: null, error: e instanceof Error ? e.message : String(e), unknown: true };
  }
}

/* Live list of "ai off" leads in one studio, updated since `sinceIso` (newest first, up to 500), with her
   last activity (a text she sent moves it). Null = unreadable. */
async function aiOffLeads(tok: string, locationId: string, sinceIso: string): Promise<{ id: string; activity: number }[] | null> {
  const ids: { id: string; activity: number }[] = [];
  for (let page = 1; page <= 5; page++) {
    let r: Response | null = null;
    for (let i = 0; i < 4; i++) {
      r = await fetch(`${GHL}/contacts/search`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          locationId, page, pageLimit: 100,
          filters: [{ field: "tags", operator: "eq", value: "ai off" }, { field: "dateUpdated", operator: "range", value: { gte: sinceIso } }],
          sort: [{ field: "dateUpdated", direction: "desc" }],
        }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      if (r && r.status !== 429 && r.status < 500) break;
      await sleep(2_000 * (i + 1) + Math.floor(Math.random() * 1_000));
    }
    if (!r || !r.ok) return null;
    const cs = (((await r.json().catch(() => ({}))) as { contacts?: { id?: string; lastActivity?: string; dateUpdated?: string }[] }).contacts ?? []);
    for (const c of cs) if (c.id) ids.push({ id: String(c.id), activity: Date.parse(String(c.lastActivity ?? c.dateUpdated ?? "")) || 0 });
    if (cs.length < 100) break;
  }
  return ids;
}

/* 4th path: chats where SHE wrote last, 4–48 h ago (newest first, up to 100). Null = unreadable. */
async function herLastLeads(tok: string, locationId: string, now: number): Promise<{ id: string; activity: number }[] | null> {
  const url = `${GHL}/conversations/search?locationId=${encodeURIComponent(locationId)}&limit=100&sortBy=last_message_date&sort=desc&lastMessageDirection=inbound`;
  let r: Response | null = null;
  for (let i = 0; i < 4; i++) {
    r = await fetch(url, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r && r.status !== 429 && r.status < 500) break;
    await sleep(2_000 * (i + 1) + Math.floor(Math.random() * 1_000));
  }
  if (!r || !r.ok) return null;
  const cs = (((await r.json().catch(() => ({}))) as { conversations?: { contactId?: string; lastMessageDate?: number | string; lastMessageDirection?: string; lastMessageType?: string; tags?: string[] }[] }).conversations ?? []);
  const out: { id: string; activity: number }[] = [];
  for (const c of cs) {
    const at = typeof c.lastMessageDate === "number" ? c.lastMessageDate : Date.parse(String(c.lastMessageDate ?? ""));
    if (!c.contactId || !at || c.lastMessageDirection !== "inbound") continue;
    if (now - at > QUIET_MS) break; // sorted newest first
    if (now - at < ANSWER_WAIT_MS) continue;
    const tg = (c.tags ?? []).map((t) => String(t).toLowerCase());
    if (tg.length && (!tg.includes("ai on") || tg.includes("ai off"))) continue; // tags on the chat = a cheap first pass; decide() reads them live
    out.push({ id: String(c.contactId), activity: at });
  }
  return out;
}

/* Each real run's short summary (12/18/2026, Max): how many leads it reached and skipped, so a run that
   runs out of time is visible. app_settings "ai_back_on_runs": { last, history (newest first, 192 = 48 h at 4 runs an hour) }. */
export const RUNS_KEY = "ai_back_on_runs";
export function runSummary(res: AiBackOnRun, at: string) {
  return {
    at, ms: res.ms ?? null, studios: res.studios, candidates: res.candidates, checked: res.checked, unchecked: res.unchecked,
    partial: res.partial, recentFirst: res.recentFirst ?? 0, carriedFirst: res.carriedFirst ?? 0, miniTasks: res.miniTasks ?? 0, sent: res.sent, restored: res.restored, alerts: res.alerts,
    skipped: res.skipped, later: res.later, errors: res.errors.length, firstErrors: res.errors.slice(0, 3), locked: !!res.locked,
  };
}
async function saveRunSummary(svc: Svc, res: AiBackOnRun) {
  const at = new Date().toISOString();
  const { data } = await svc.from("app_settings").select("value").eq("key", RUNS_KEY).maybeSingle();
  const prev = ((data?.value ?? {}) as { history?: unknown[] }).history ?? [];
  const last = runSummary(res, at);
  await svc.from("app_settings").upsert({ key: RUNS_KEY, value: { last, history: [last, ...prev].slice(0, 192) }, updated_at: at }, { onConflict: "key" });
}

/* One run at a time: a lease row in app_settings, taken with a conditional
   update (only when the last lease has run out). Null = another run holds it. */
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

// ─── The run ────────────────────────────────────────────────────────────────
export type AiBackOnPreview = { locationId: string; studio: string; contactId: string; name: string; touchAt: string; touchBy: string; text: string; mode: "checkin" | "answer" | "silent" | "catch" };
export type AiBackOnRestore = { locationId: string; studio: string; contactId: string; name: string; missedAt: string };
export type AiBackOnRun = {
  enabled: boolean; dryRun: boolean; tableMissing?: boolean; locked?: boolean;
  studios: number; studiosNoCloseBot: number; candidates: number; checked: number; unchecked: number;
  sent: number; aiRestored: Record<string, number>; alerts: number;
  restored: number; // missed-call path: AI switched back on, no text
  recentFirst?: number; // leads active in the last 48 h, checked first
  carriedFirst?: number; // leads the last cut-off run did not reach, checked next
  miniTasks?: number; miniQueued?: number; // Mac Mini "AI back on" cards made / women handed over
  ms?: number;
  wouldRestore?: AiBackOnRestore[]; restoredList?: AiBackOnRestore[];
  skipped: Record<string, number>; later: Record<string, number>;
  errors: string[]; partial: boolean;
  wouldSend?: AiBackOnPreview[];
  sentList?: (AiBackOnPreview & { ai: AiRestore["result"] | "not run" })[];
  skippedList?: { contactId: string; studio: string; why: string }[];
};

const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
const reasonKey = (why: string) => (why.startsWith("model:") ? "model: no" : why.startsWith("stage:") ? "stage" : why.startsWith("tag:") ? why : why.replace(/\(.*\)/, "").trim());
const shuffle = <T,>(a: T[]): T[] => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* dryRun: nothing is sent or written — returns who WOULD get the text now.
   Test runs only (scripts, never the cron): `only` limits the run to the
   named contacts, `quietMs` stands in for the 48 hours, `extraStudios` adds
   internal accounts such as the Demo, `judge` stands in for the model (no
   model key on a laptop). */
export async function runAiBackOn(svc: Svc, opts: {
  dryRun?: boolean; now?: Date; budgetMs?: number; limit?: number; listSkips?: boolean;
  only?: { locationId: string; contactId: string }[]; quietMs?: number; extraStudios?: { locationId: string; name: string }[];
  answer?: boolean;        // test runs and dry runs only: force the 4-hour path on/off (the cron follows the switch)
  missed?: boolean;        // test runs and dry runs only: force the missed-call path on/off
  silent?: boolean;        // test runs and dry runs only: force the 4th path (silent AI) on/off
  answerWaitMs?: number;   // test runs only: stands in for the 4 hours
  judge?: Judge;
  testGuardSince?: number; // test runs only: the Demo thread keeps earlier test check-ins; ignore those older than this
  testAnyHour?: boolean;    // test runs only: skip the daytime gate (tested on real leads in the fleet dry run)
  testPhoneTalkSince?: number; // test/dry runs only: count phone talks from this moment (default PHONE_TALK_SINCE)
  testAnswerWideSince?: number; // test/dry runs only: stands in for the answerWideSince setting
  catch?: boolean;         // test runs and dry runs only: force the catch (5th path) on/off
  catchJudge?: CatchJudge; // test runs only: stands in for the catch model
  testGoodbyeBack?: boolean; // test runs only (with `only`): the goodbye come-back rule on, whatever the switch
  testCatchSince?: number; // test/dry runs only: stands in for the catchSince setting
  miniAiOn?: boolean;      // test/dry runs only: force the Mac Mini "AI back on" way for the live paths
  flushMini?: boolean;     // test runs only: hand the Mac Mini list over at the end (a real run always does)
} = {}): Promise<AiBackOnRun> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const now = (opts.now ?? new Date()).getTime();
  const dryRun = !!opts.dryRun;
  // A real run must leave time for the last AI step before Vercel's 300 s cut.
  const budget = dryRun ? (opts.budgetMs ?? 230_000) : Math.min(opts.budgetMs ?? SEND_DEADLINE_MS, SEND_DEADLINE_MS);
  const limit = opts.limit ?? MAX_PER_RUN;
  const quietMs = opts.only ? (opts.quietMs ?? QUIET_MS) : QUIET_MS;
  let settings = await getAiBackOnSettings(svc);
  // The 4-hour path (Task 131): its own switch; a dry run shows it only while it is on. Test runs may force it.
  // A dry run may preview it while it is still off (?dry=1&answer=1) — nothing is sent in a dry run.
  const answerOn = (opts.only || dryRun) && opts.answer !== undefined ? opts.answer : settings.answerEnabled === true;
  const missedOn = (opts.only || dryRun) && opts.missed !== undefined ? opts.missed : settings.missedEnabled === true;
  const silentOn = (opts.only || dryRun) && opts.silent !== undefined ? opts.silent : settings.silentEnabled === true;
  let settingsAt = Date.now();
  // The 7-day window for the 4-hour paths (off unless answerWideSince is set; test/dry runs may stand in for it).
  const wideSinceRaw = (opts.only || dryRun) && opts.testAnswerWideSince !== undefined ? opts.testAnswerWideSince : Date.parse(String(settings.answerWideSince ?? ""));
  const answerOldestAt = Number.isFinite(wideSinceRaw) ? Math.max(now - ANSWER_WIDE_MS, wideSinceRaw - QUIET_MS) : undefined;
  // The catch (5th path): its own switches, both OFF until set. No backlog: 48 h before switch-on, growing to 14 days.
  const catchOn = (opts.only || dryRun) && opts.catch !== undefined ? opts.catch : settings.catchEnabled === true;
  const catchSinceRaw = (opts.only || dryRun) && opts.testCatchSince !== undefined ? opts.testCatchSince : Date.parse(String(settings.catchSince ?? ""));
  /* The Mac Mini way (12/28/2026, #319): CloseBot keeps its own per-lead AI switch, which any text it did
     not write flips off; our label change never flips it back. miniAiOn (OFF until the owner's yes):
     she wrote last → NO text, the Mac Mini switches her AI back on and the AI answers her by itself;
     48-hour check-in → the text, then the Mac Mini switches her AI back on. The catch always goes this way. */
  const miniOn = (opts.only || dryRun) && opts.miniAiOn !== undefined ? opts.miniAiOn : settings.miniAiOn === true;
  const catchOldestAt = Math.max(now - CATCH_MAX_MS, (Number.isFinite(catchSinceRaw) ? catchSinceRaw : now) - QUIET_MS);
  const res: AiBackOnRun = {
    enabled: settings.enabled, dryRun, studios: 0, studiosNoCloseBot: 0, candidates: 0, checked: 0, unchecked: 0, sent: 0, aiRestored: {}, alerts: 0, restored: 0,
    ...(dryRun ? { wouldRestore: [] } : { restoredList: [] }),
    skipped: {}, later: {}, errors: [], partial: false,
    ...(dryRun ? { wouldSend: [] } : { sentList: [] }), ...(opts.listSkips ? { skippedList: [] } : {}),
  };
  // Off → nothing is sent. (Test scripts that name their contacts in `only` may send to those — never the cron.)
  if (!dryRun && !settings.enabled && !opts.only) return res;

  let lock: string | null = null;
  if (!dryRun) {
    lock = await takeLock(svc);
    if (!lock) { res.locked = true; return res; }
  }
  try {
    await runInner();
  } finally {
    res.ms = Date.now() - started;
    if (lock) await dropLock(svc, lock).catch(() => undefined);
    if (!dryRun && !opts.only) await saveRunSummary(svc, res).catch(() => undefined);
  }
  return res;

  async function runInner() {
    // Studios: Live V3 on Clients Master whose CloseBot is on, minus the owner's no-change studios.
    const dir = await loadDirectory(svc);
    const { data: cbRow } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
    const cb = (cbRow?.value ?? null) as CbClients | null;
    const cbFresh = !!cb?.at && now - Date.parse(cb.at) < CB_FRESH_MS;
    if (!cbFresh) {
      res.errors.push(`the daily CloseBot check is missing or older than 3 days (${cb?.at ?? "none"})`);
      if (!dryRun && !opts.only) return; // can't tell whose AI would answer — send nothing
    }
    const cbOn = new Set((cb?.clients ?? []).filter((r) => r.loc && r.s === "on").map((r) => r.loc as string));
    const studios = new Map<string, string>();
    const aiStudios = new Set<string>(); // CloseBot on: the AI paths; the rest only for the catch
    for (const s of dir.v3) {
      if (!s.locationId || s.status.toLowerCase() !== "live" || SKIP_LOCATIONS.has(s.locationId)) continue;
      if (!cbOn.has(s.locationId)) { res.studiosNoCloseBot++; if (catchOn) studios.set(s.locationId, s.business); continue; }
      studios.set(s.locationId, s.business);
      aiStudios.add(s.locationId);
    }
    for (const s of opts.extraStudios ?? []) if (!SKIP_LOCATIONS.has(s.locationId)) { studios.set(s.locationId, s.name); aiStudios.add(s.locationId); }
    /* Demo-only live check of the goodbye come-back (owner 12/29/2026, INBOX 362): when the switch is a
       list that names the Demo, the live round reads the Demo too — the catch only (not in aiStudios, so
       no other path and no text), and only "Test Ignore" leads. */
    const demoLive = !!catchOn && !opts.only && Array.isArray(settings.catchGoodbye) && goodbyeBackFor(settings.catchGoodbye, DEMO_LOCATION);
    if (demoLive && !studios.has(DEMO_LOCATION)) studios.set(DEMO_LOCATION, "Demo (test)");
    res.studios = studios.size;
    // Each studio's CloseBot source (the daily CloseBot check): the Mac Mini switches the AI on only on a lead of THIS source.
    const sourceOf = new Map<string, string>();
    if (catchOn || miniOn) {
      const { data: snapRow } = await svc.from("app_settings").select("value").eq("key", "closebot_sources").maybeSingle();
      for (const s of ((snapRow?.value as { sources?: { id: string; k: string; f: { on: boolean }[] }[] } | null)?.sources ?? [])) if (s.f?.some((f) => f.on)) sourceOf.set(s.k, s.id);
      for (const s of opts.extraStudios ?? []) if (!sourceOf.has(s.locationId) && s.locationId === DEMO_LOCATION) sourceOf.set(s.locationId, DEMO_SOURCE);
      if (demoLive && !sourceOf.has(DEMO_LOCATION)) sourceOf.set(DEMO_LOCATION, DEMO_SOURCE);
    }
    const miniList: Parameters<typeof enqueueAiOn>[1] = [];

    const toks = new Map<string, { tok: string | null; tz: string }>();
    const studioFor = async (loc: string) => {
      const hit = toks.get(loc);
      if (hit && (hit.tz || !hit.tok)) return hit;
      const t = hit?.tok ?? (await getAppLocationToken(loc)).token ?? null;
      let tz = "";
      for (let i = 0; t && !tz && i < 3; i++) { tz = await locationTimezone(loc, t); if (!tz) await sleep(1_500 * (i + 1)); }
      const v = { tok: t, tz };
      toks.set(loc, v); // an unreadable time zone is tried again on the next lead
      return v;
    };

    // Candidates, live from GHL.
    let cands: { locationId: string; contactId: string; activity?: number }[] = [];
    if (opts.only) {
      cands = opts.only.filter((c) => studios.has(c.locationId));
    } else {
      const since = new Date(now - MAX_AGE_MS - 86400_000).toISOString();
      const locs = [...studios.keys()];
      let li = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (li < locs.length) {
          const loc = locs[li++];
          try {
            const st = await studioFor(loc);
            if (!st.tok) { res.errors.push(`${studios.get(loc)}: no token`); continue; }
            if (catchOn) {
              const hers = await herLastAll(st.tok, loc, now, catchOldestAt);
              if (!hers) res.errors.push(`${studios.get(loc)}: catch chat search failed`);
              else for (const x of hers) cands.push({ locationId: loc, contactId: x.id, activity: x.activity });
            }
            if (!aiStudios.has(loc)) continue; // no AI here: only the catch looks
            const ids = await aiOffLeads(st.tok, loc, since);
            if (!ids) { res.errors.push(`${studios.get(loc)}: lead search failed`); continue; }
            for (const x of ids) cands.push({ locationId: loc, contactId: x.id, activity: x.activity });
            if (silentOn) {
              const quiet = await herLastLeads(st.tok, loc, now);
              if (!quiet) res.errors.push(`${studios.get(loc)}: quiet-chat search failed`);
              else for (const x of quiet) cands.push({ locationId: loc, contactId: x.id, activity: x.activity });
            }
          } catch (e) {
            res.errors.push(`${studios.get(loc)}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }));
    }
    // A real run has ~2.5 min to check leads (the rest is kept for switching AIs back on), so it may not
    // reach everyone (Kaliyah, Sally Nails, 12/18: 3 daytime runs, never checked). The leads the last run
    // never reached go first (orderCandidates), and the round runs 4 times an hour (vercel.json, #378).
    const uniq = [...new Map(cands.map((c) => [c.contactId, c])).values()];
    const recentCut = now - QUIET_MS;
    const recent = uniq.filter((c) => (c.activity ?? 0) >= recentCut).sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0));
    // Leads the last cut-off run did not reach go next, then the rest shuffled.
    const carry = opts.only ? new Set<string>() : await loadCarry(svc);
    const ordered = orderCandidates(uniq, recentCut, carry);
    cands = ordered.list;
    res.recentFirst = recent.length;
    res.carriedFirst = ordered.carried;

    // Memory: everyone ever checked in; the model's "no" while the thread is unchanged; failed sends.
    const done = new Set<string>();
    const modelNo = new Map<string, string>();
    const catchNo = new Map<string, string>(); // the catch's own "read already" memory, per thread
    const catchBackOn = new Map<string, number>(); // when the catch last had her AI switched back on
    const failedTimes = new Map<string, number>();
    const sentToday = new Map<string, number>();
    const dayStart = new Date(now - 24 * 3600_000).toISOString();
    const memSince = new Date(now - MEMORY_MS).toISOString();
    for (let p = 0; ; p += 1000) {
      const { data, error } = await svc.from(TABLE).select("contact_id, location_id, status, last_message_id, created_at, reason").order("id").range(p, p + 999);
      if (isMissingTable(error)) { res.tableMissing = true; if (!dryRun) { res.errors.push(`${TABLE} table missing`); return; } break; }
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as { contact_id: string; location_id: string; status: string; last_message_id: string | null; created_at: string; reason?: string | null }[]) {
        if (r.status === "sent" && String(r.reason ?? "").startsWith("catch")) {
          // The catch's own "AI back on" (no text): not a check-in — remembered per woman and per thread.
          catchBackOn.set(r.contact_id, Math.max(catchBackOn.get(r.contact_id) ?? 0, Date.parse(r.created_at)));
          if (r.last_message_id) catchNo.set(r.contact_id, r.last_message_id);
          if (r.created_at >= dayStart) sentToday.set(r.location_id, (sentToday.get(r.location_id) ?? 0) + 1);
        } else if (r.status === "sent") {
          done.add(r.contact_id);
          if (r.created_at >= dayStart) sentToday.set(r.location_id, (sentToday.get(r.location_id) ?? 0) + 1);
        } else if (r.created_at >= memSince) {
          if (r.status === "model_no" && r.last_message_id) (String(r.reason ?? "").startsWith("catch") ? catchNo : modelNo).set(r.contact_id, r.last_message_id);
          else if (r.status === "failed") failedTimes.set(r.contact_id, (failedTimes.get(r.contact_id) ?? 0) + 1);
        }
      }
      if (!data || data.length < 1000) break;
    }
    cands = cands.filter((c) => {
      // The catch still looks at women who got a text from us once (she may have written again, unanswered).
      if (done.has(c.contactId) && !catchOn) { bump(res.skipped, "already checked in"); return false; }
      if ((failedTimes.get(c.contactId) ?? 0) >= 2) { bump(res.skipped, "failed twice"); return false; }
      return true;
    });
    res.candidates = cands.length;

    const client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 }) : null;
    const pipes: Pipes = new Map();
    const fields: FieldIds = new Map();
    let next = 0, sending = 0, stopped = false;
    const record = async (row: Record<string, unknown>): Promise<number | null> => {
      const { data, error } = await svc.from(TABLE).insert(row).select("id").maybeSingle();
      if (error) { res.errors.push(`record: ${error.message}`); return null; }
      return (data as { id: number } | null)?.id ?? null;
    };
    const stillOn = async () => {
      if (dryRun || opts.only) return true;
      if (Date.now() - settingsAt > 20_000) { settings = await getAiBackOnSettings(svc); settingsAt = Date.now(); }
      return settings.enabled;
    };
    const answerStillOn = async () => {
      if (dryRun || opts.only) return true;
      return (await stillOn()) && settings.answerEnabled === true;
    };

    async function one(c: { locationId: string; contactId: string }) {
      const studio = studios.get(c.locationId) ?? c.locationId;
      const st = await studioFor(c.locationId);
      if (!st.tok) { bump(res.skipped, "no studio token"); return; }
      let d: Decision;
      try {
        d = !aiStudios.has(c.locationId) ? { kind: "skip", why: "the studio has no AI" }
          : done.has(c.contactId) ? { kind: "skip", why: "already checked in" }
          : await decide({ tok: st.tok, locTz: st.tz, pipes, fields, client, judge: opts.only ? opts.judge : undefined, guardSince: opts.only ? opts.testGuardSince : undefined, anyHour: !!(opts.only && opts.testAnyHour), phoneTalkSince: (opts.only || dryRun) ? opts.testPhoneTalkSince : undefined, now, quietMs, maxAgeMs: MAX_AGE_MS, modelNo, answer: answerOn, answerWaitMs: opts.only ? opts.answerWaitMs : undefined, missed: missedOn, silent: silentOn, answerOldestAt }, c.locationId, c.contactId);
        // The catch: whatever the other paths skipped her for, she wrote last and nobody answered.
        if (catchOn && d.kind === "skip" && !CATCH_HARD.test(d.why)) {
          d = await decideCatch({ tok: st.tok, locTz: st.tz, pipes, fields, client, now, quietMs, maxAgeMs: MAX_AGE_MS, modelNo, anyHour: !!(opts.only && opts.testAnyHour), answerWaitMs: opts.only ? opts.answerWaitMs : undefined, guardSince: opts.only ? opts.testGuardSince : undefined, studioAi: aiStudios.has(c.locationId) || (demoLive && c.locationId === DEMO_LOCATION), testLeadsOnly: demoLive && c.locationId === DEMO_LOCATION, catchOldestAt, catchNo, catchBackOn, catchJudge: (opts.only || dryRun) ? opts.catchJudge : undefined, goodbyeBack: goodbyeBackFor(settings.catchGoodbye, c.locationId) || (!!opts.only && opts.testGoodbyeBack === true) }, c.locationId, c.contactId);
          if (d.kind === "skip" && d.modelNo) d = { ...d, why: d.why.startsWith("catch") ? d.why : `catch: ${d.why}` };
        }
      } catch (e) {
        d = { kind: "error", why: e instanceof Error ? e.message : String(e) };
      }
      res.checked++;
      if (d.kind === "skip") {
        bump(res.skipped, reasonKey(d.why));
        res.skippedList?.push({ contactId: c.contactId, studio, why: d.why });
        if (d.modelNo && !dryRun) await record({ contact_id: c.contactId, location_id: c.locationId, status: "model_no", reason: d.why, last_message_id: d.lastMessageId ?? null });
        return;
      }
      if (d.kind === "later") { bump(res.later, d.why); return; }
      if (d.kind === "error") { bump(res.skipped, "error"); res.errors.push(`${studio}: ${d.why}`); return; }
      if (d.kind === "restore") {
        const row = { locationId: c.locationId, studio, contactId: c.contactId, name: d.first, missedAt: new Date(d.missedAt).toISOString() };
        if (dryRun) { res.wouldRestore!.push(row); return; }
        if (!(await stillOn()) || !(dryRun || opts.only || settings.missedEnabled === true)) { bump(res.later, "missed-call path switched off during the run"); return; }
        // No text goes out: just undo the switch-off the phone's auto text caused.
        const e1 = await editTags(st.tok, c.contactId, "DELETE", ["ai off"]);
        const e2 = e1 ? null : await editTags(st.tok, c.contactId, "POST", ["ai on", "(v3)"]);
        if (e1 || e2) { res.errors.push(`${studio}: missed-call AI on failed — ${e1 ?? e2}`); return; }
        res.restored++;
        res.restoredList!.push(row);
        await record({ contact_id: c.contactId, location_id: c.locationId, status: "missed_call_on", reason: "phone's missed-call text switched the AI off", artist_touch_at: row.missedAt, touch_by: "missed_call_text", last_message_id: d.lastMessageId });
        return;
      }

      const preview: AiBackOnPreview = { locationId: c.locationId, studio, contactId: c.contactId, name: d.first, touchAt: new Date(d.touchAt).toISOString(), touchBy: d.touchBy, text: d.text, mode: d.mode };
      if (dryRun) { res.wouldSend!.push(preview); return; }

      // Last gates right before the text (no await between the checks and the counters).
      if (elapsed() > SEND_DEADLINE_MS) { bump(res.later, "out of time this run"); return; }
      if (!(await stillOn())) { stopped = true; bump(res.later, "switched off during the run"); return; }
      if (d.mode === "answer" && !(await answerStillOn())) { bump(res.later, "4-hour path switched off during the run"); return; }
      if (d.mode === "silent" && !(dryRun || opts.only) && !((await stillOn()) && settings.silentEnabled === true)) { bump(res.later, "silent-AI path switched off during the run"); return; }
      if (d.mode === "catch" && !(dryRun || opts.only) && !((await stillOn()) && settings.catchEnabled === true)) { bump(res.later, "catch switched off during the run"); return; }
      if (res.sent + sending >= limit) { bump(res.later, "run limit"); return; }
      if ((sentToday.get(c.locationId) ?? 0) >= PER_STUDIO_DAY) { bump(res.later, "studio daily cap"); return; }
      sentToday.set(c.locationId, (sentToday.get(c.locationId) ?? 0) + 1);
      sending++;
      // She wrote last: NO text — the Mac Mini switches her AI back on in CloseBot and the AI answers her itself.
      const noText = d.mode === "catch" || (miniOn && (d.mode === "answer" || d.mode === "silent"));
      if (noText) {
        try {
          const src = sourceOf.get(c.locationId);
          if (!src) { sentToday.set(c.locationId, (sentToday.get(c.locationId) ?? 1) - 1); res.errors.push(`${studio}: no CloseBot source in the daily check — AI not switched on`); return; }
          // Our labels in step with CloseBot ("ai on", no "ai off"), so the next run and the artist see the same.
          await editTags(st.tok, c.contactId, "DELETE", ["ai off"]);
          await editTags(st.tok, c.contactId, "POST", ["ai on", "(v3)"]);
          miniList.push({ loc: c.locationId, studio, contactId: c.contactId, sourceId: src, why: d.mode });
          res.sent++;
          await record({
            contact_id: c.contactId, location_id: c.locationId, status: "sent", text: null,
            reason: `${d.mode === "catch" ? "catch" : d.mode}: AI back on via the Mac Mini (no text)`,
            artist_touch_at: preview.touchAt, touch_by: d.touchBy, last_message_id: d.lastMessageId, ai_result: "queued_mini",
          });
          res.sentList!.push({ ...preview, text: "(no text — AI back on via the Mac Mini)", ai: "not run" });
        } finally {
          sending--;
        }
        return;
      }
      try {
        const s = await sendSms(st.tok, c.contactId, d.text);
        if (!s.ok) {
          if (!s.unknown && (s.status === 429 || s.status >= 500)) {
            // GHL busy: nothing went out — try again next run, no strike.
            sentToday.set(c.locationId, (sentToday.get(c.locationId) ?? 1) - 1);
            bump(res.later, "GHL busy on send");
            return;
          }
          if (!s.unknown) sentToday.set(c.locationId, (sentToday.get(c.locationId) ?? 1) - 1);
          // Unknown (timeout / network): it may have gone out — the thread check stops a second one.
          res.errors.push(`${studio}: send ${s.unknown ? "unknown" : "failed"} — ${s.error ?? s.status}`);
          await record({ contact_id: c.contactId, location_id: c.locationId, status: "failed", reason: `${s.unknown ? "unknown: " : ""}${s.error ?? `HTTP ${s.status}`}`, text: d.text, artist_touch_at: preview.touchAt, touch_by: d.touchBy, last_message_id: d.lastMessageId });
          return;
        }
        res.sent++;
        // Written before the AI step, so a cut-off run still remembers the text went out.
        const rowId = await record({
          contact_id: c.contactId, location_id: c.locationId, status: "sent", text: d.text, message_id: s.messageId,
          ...(d.mode === "silent" ? { reason: "silent AI: she wrote last, no answer for 4 h" } : d.mode === "catch" ? { reason: "catch: she wrote last, nobody answered" } : {}),
          artist_touch_at: preview.touchAt, touch_by: d.touchBy, last_message_id: d.lastMessageId, ai_result: "pending",
        });
        const ai = await keepAiOn(st.tok, c.locationId, c.contactId, { messageId: s.messageId, text: d.text });
        bump(res.aiRestored, ai.result);
        // Our text flips CloseBot's own switch off: the Mac Mini switches it back on, so her reply gets an answer.
        if (miniOn && ai.result !== "artist_took_over" && sourceOf.get(c.locationId)) {
          miniList.push({ loc: c.locationId, studio, contactId: c.contactId, sourceId: sourceOf.get(c.locationId)!, why: d.mode });
          if (rowId != null) await svc.from(TABLE).update({ ai_result: "queued_mini" }).eq("id", rowId);
        }
        res.sentList!.push({ ...preview, ai: ai.result });
        if (rowId != null) await svc.from(TABLE).update({ ai_result: ai.result, ai_tags_after: ai.tagsAfter }).eq("id", rowId);
        if (ai.result === "failed" || ai.result === "replied_during_restore") {
          res.errors.push(`${studio}: AI ${ai.result}${ai.error ? ` — ${ai.error}` : ""} (contact ${c.contactId})`);
          const filed = await fileAlert(svc, {
            type: "ai_back_on", severity: "high",
            // She replied while the AI was coming back: the AI usually answers her a minute later — wait and look again (lib/reply-wait).
            ...(ai.result === "replied_during_restore" ? { status: "waiting" as const } : {}),
            title: `${studio}: ${d.first} got the AI ${d.mode !== "checkin" ? "\"sorry for the wait\" text" : "check-in"}, but ${ai.result === "failed" ? "the AI did not switch back on" : "she replied while the AI was switching back on"} — please answer her`,
            detail: `${d.mode === "catch" ? "Sent by the catch (she wrote last, nobody answered)" : d.mode === "silent" ? "Sent after 4 hours with no answer from the AI" : d.mode === "answer" ? "Sent after 4 unanswered hours" : "Check-in sent"}: "${d.text}". The artist's last text or call was ${preview.touchAt.slice(0, 10)}. ${ai.error ?? ""}`.trim(),
            source_key: `ai_back_on:${c.contactId}`,
            meta: { link: `https://app.gohighlevel.com/v2/location/${c.locationId}/contacts/detail/${c.contactId}`, contact_name: d.first, location_id: c.locationId, contact_id: c.contactId, result: ai.result },
          }).catch(() => false);
          if (filed) res.alerts++;
        }
      } finally {
        sending--;
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        if (stopped) return;
        // "partial" only when a lead was really left unread (it was also set when the list had just run out).
        if (elapsed() > budget) { if (next < cands.length) res.partial = true; return; }
        if (!dryRun && res.sent + sending >= limit) return;
        const c = cands[next++];
        if (!c) return;
        try {
          await one(c);
        } catch (e) {
          // A worker never dies: the others may be in the middle of switching an AI back on.
          bump(res.skipped, "error");
          res.errors.push(`${c.contactId}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }));
    res.unchecked = Math.max(0, cands.length - res.checked);
    // ONE Mac Mini card per run with everyone who needs CloseBot's AI switched back on.
    if (!dryRun && miniList.length) {
      try {
        await enqueueAiOn(svc, miniList);
        if (!opts.only || opts.flushMini) { const f = await flushAiOn(svc, { by: "reply helper" }); res.miniTasks = f.tasks.length; res.miniQueued = miniList.length; }
      } catch (e) { res.errors.push(`Mac Mini list: ${e instanceof Error ? e.message : String(e)}`); }
    } else if (!dryRun && !opts.only && (catchOn || miniOn)) {
      // Women left from an earlier run (the Mac Mini was busy): hand them over now.
      await flushAiOn(svc, { by: "reply helper" }).then((f) => { res.miniTasks = f.tasks.length; }).catch(() => undefined);
    }
    if (!dryRun && !opts.only) {
      const streak = await saveCarry(svc, cands.slice(next).map((c) => c.contactId)).catch(() => null);
      if (streak) await unreadAlarm(svc, streak, res.candidates).catch((e) => res.errors.push(`unread alarm: ${e instanceof Error ? e.message : String(e)}`));
    }
  }
}

/* Reading order (#378, 12/30/2026): the leads the last cut-off run never reached go FIRST, in the
   order that run had them (a queue: what was left longest is read first); then the rest active in the
   last 48 h (newest first); then everyone else shuffled.
   Before, the ~500 last-48-h leads always went first and filled the ~150 s, so a woman who had waited
   2–6 days was read about one hour in five (44 of 48 runs cut off, 12/28–12/30). Now no lead waits more
   than one extra run: what a run leaves, the next run reads first. */
export function orderCandidates<T extends { contactId: string; activity?: number }>(uniq: T[], recentCut: number, carry: Set<string>): { list: T[]; carried: number } {
  const byId = new Map(uniq.map((c) => [c.contactId, c]));
  const carried = [...carry].map((id) => byId.get(id)).filter((c): c is T => !!c);
  const rest = uniq.filter((c) => !carry.has(c.contactId));
  const recent = rest.filter((c) => (c.activity ?? 0) >= recentCut).sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0));
  const older = rest.filter((c) => (c.activity ?? 0) < recentCut);
  return { list: [...carried, ...recent, ...shuffle(older)], carried: carried.length };
}

/* The leads a cut-off run never reached (newest run only; an empty list clears it). */
async function loadCarry(svc: Svc): Promise<Set<string>> {
  const { data } = await svc.from("app_settings").select("value").eq("key", CARRY_KEY).maybeSingle();
  const v = (data?.value ?? null) as { ids?: string[] } | null;
  return new Set(Array.isArray(v?.ids) ? v!.ids : []);
}
/* Saves the left-over list and, per woman on it, how many runs IN A ROW she was left unread
   (#382: the fix must notice by itself if it breaks again). Returns that count per woman. */
async function saveCarry(svc: Svc, ids: string[]): Promise<Record<string, number>> {
  const { data } = await svc.from("app_settings").select("value").eq("key", CARRY_KEY).maybeSingle();
  const prev = ((data?.value ?? null) as { streak?: Record<string, number> } | null)?.streak ?? {};
  const kept = ids.slice(0, 2000);
  const streak = unreadStreaks(prev, kept);
  await svc.from("app_settings").upsert({ key: CARRY_KEY, value: { at: new Date().toISOString(), ids: kept, streak }, updated_by: "ai back on (hourly)", updated_at: new Date().toISOString() });
  return streak;
}

/* Runs in a row each woman on the new left-over list has been left unread: one more than last
   run if she was left then too, else 1. A woman who was read (or is no longer a candidate) drops out. */
export function unreadStreaks(prev: Record<string, number>, leftOver: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of leftOver) out[id] = (prev[id] ?? 0) + 1;
  return out;
}

/* The alarm (#382, owner via Max 12/30/2026): a woman left unread MORE than 3 runs in a row
   (4 runs = an hour at 4 runs an hour) means the helper no longer reads everyone within the hour.
   It counts runs, not minutes: with 3 runs an hour the limit was 2 (12/30 live: 46 women at 3 runs → box). */
export const UNREAD_ALARM_RUNS = 3;
export function unreadAlarmState(streak: Record<string, number>): { starved: number; worst: number } {
  let starved = 0, worst = 0;
  for (const n of Object.values(streak)) { if (n > UNREAD_ALARM_RUNS) starved++; worst = Math.max(worst, n); }
  return { starved, worst };
}
const UNREAD_ALARM_KEY = "ai_back_on:unread_list";
/* One self-closing box on the Alerts tab; no texts to anyone. Closes on the first run where
   nobody is past the limit. */
async function unreadAlarm(svc: Svc, streak: Record<string, number>, candidates: number) {
  const { starved, worst } = unreadAlarmState(streak);
  if (!starved) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (reply helper read its whole list again)", resolved_at: new Date().toISOString() })
      .eq("type", "ai_back_on").eq("source_key", UNREAD_ALARM_KEY).eq("status", "open");
    return;
  }
  await fileAlert(svc, {
    type: "ai_back_on", severity: "high", source_key: UNREAD_ALARM_KEY, resurfaceAfterDays: 1 / 24,
    title: "Reply helper did not finish its list",
    detail: `${starved} of ${candidates} women were left unread more than ${UNREAD_ALARM_RUNS} runs in a row (longest: ${worst} runs). Women who wrote last may wait without an answer. Nothing was sent to anyone. This box closes by itself when the runs catch up.`,
    meta: { starved, worst, candidates },
  });
}
