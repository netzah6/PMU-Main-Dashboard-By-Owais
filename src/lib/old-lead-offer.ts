import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { getSurveyFieldMap, locationTimezone } from "@/lib/onebox";
import { firstName, hasPaidTag, last10 } from "@/lib/pick-email";
import { keepAiOn, lowerTags, smsSegments, type AiRestore } from "@/lib/pick-sms";
import { AI_HOLD, DEAD_APPT, STOP_TAGS, appointmentsOf, contactNow, dropLock, localParts, addDays, noTextDays, paidSamePhone, sendSms, takeLock, type Pipes } from "@/lib/rebook-sms";
import { AI_HANDOFF_TAG } from "@/lib/ai-handoff";
import { ALLURING_LOCATION, DEMO_LOCATION, YENI_LOCATION } from "@/lib/knowledge-box";

type Svc = ReturnType<typeof createServiceClient>;

/* Old-lead offer texts — task #93, "Database Reactivation" (coach Cameron).
   Owner approved the words + the 5 studios in Front Desk 12/16/2026 02:04
   (plan: team/reports/reactivation-blast-plan-12-15.md).

   TEXT 1 (studio clock, Mon–Sat 10 AM–6 PM, no holidays):
     "Hi {first}, it's {name} from {studio}! I have a few openings in the next
      2 weeks, and I can still give you our {offer} on your {area}. Reply YES
      in the next 48 hours and I'll save one for you."
   TEXT 2 (the next studio day only, same hours, only if she has not replied):
     "Hi {first}, just a reminder: I can still save you a spot with our
      {offer} until tomorrow. Want it? Just reply YES."
   Then nothing more from here. {offer} = the studio's live "CC - Offer",
   small letters; it must still equal the approved offer, else the studio is
   paused. {area} empty → "permanent makeup".

   WHO (every check LIVE in GHL right before each text; the synced contact
   copy only lists who to look at): signed up 30–365 days ago; a phone; not
   DND; no message in either direction for 30+ days; never booked (no
   appointment that was not cancelled; no future AI hold); no paid / booked /
   goodbye / declining / win-back / opt-out / handoff label; not in a booked,
   deposit, declining or other stop stage; never paid on the funnel with her
   phone; a real first name. Newest-old leads first.

   AI: our text makes CloseBot switch itself off. After each text TWO labels
   are added (12/16 Chloe): "win back offer" (app_settings label = turns on
   the AI's offer rules) and "win back" (app_settings wakeLabel = the old-lead
   wake check Chloe set up on 11/24, wakes leads the AI stopped answering) and keepAiOn puts the AI back on — also for a lead whose
   "ai off" is 30+ days old (proved on Demo before any real send).

   LIMITS: per studio per day ≤ dayCap text 1s (50 first, then 75); text 2s
   come on top. A studio is only texted when its GHL daily text limit is
   filled in, and only while today's texts so far (read live) + headroom stay
   under that limit. A "limit reached" error pauses the studio for the day.

   SWITCH: app_settings "old_lead_offer" — missing = OFF; each studio has its
   own "on". Only the 5 approved studios can ever be on; Alluring and Yeni
   never (hard-coded). ?dry=1 reads everything live, sends and writes nothing. */

export const SETTINGS_KEY = "old_lead_offer";
const LOCK_KEY = "old_lead_offer_lock";
const TABLE = "old_lead_offer_people";
const GHL = "https://services.leadconnectorhq.com";
const DAY = 86400_000;

/* The approved studios (owner 12/16) and the name / studio words in the text. */
/* Owner 12/16 02:17: Sidney le beauty OUT, Naples Beauty IN. Naples has no
   sender name here yet (her owner field says "Tara Edge"): it sends nothing
   until app_settings gives studios[loc].sender (Max confirms the name). */
export const STUDIOS: Record<string, { studio: string; sender: string | null; offer: string }> = {
  UOW0RIgGqQplNTIHEg1x: { studio: "Be Browed ATL", sender: "Naytika", offer: "$200 OFF" },
  Q9diiTEnD9OtsAuJbTbv: { studio: "Permanent Perfection PMU", sender: "Dez", offer: "$150 OFF" },
  eZfjBjy2fzdgXruhq68d: { studio: "Sabby Beauty Brows", sender: "Casandra", offer: "$200 OFF" },
  LIaSUwibPM7KKuPNluS2: { studio: "Belisima Brows Orlando", sender: "Sima", offer: "$200 OFF" },
  pYkhOKuPdDFCTUo4JcsV: { studio: "Naples Beauty", sender: null, offer: "$200 OFF" },
};
const NEVER = new Set([ALLURING_LOCATION, YENI_LOCATION, "IA1ZnIL1ednAz0Q9BII3" /* Sidney le beauty, owner 12/16 */]);

const SEND_FROM = 10, SEND_TO = 18;     // studio clock, Mon–Sat
const MIN_AGE = 30 * DAY, MAX_AGE = 365 * DAY;
const QUIET_MS = 30 * DAY;
const DEFAULT_HEADROOM = 150;           // parts kept free for her normal texts + AI replies the rest of the day
const LIMIT_SHARE = 0.85;                // never plan past 85% of the GHL limit (Bella 12/16)
const MAX_DAY_CAP = 75;
const CONCURRENCY = 4;                  // GHL allows ~100 reads / 10 s per studio; keepAiOn watches ~90 s per text
const RUN_BUDGET_MS = 170_000;          // start no new text after this (the last watch ends < 300 s)
const CANDIDATE_PAGE = 150;

/* allowDecliningStage: in some studios a GHL automation parks quiet leads in
   the "Declining" stage although they never said no (Permanent Perfection,
   12/16: 18 of 25 sampled had friendly replies). Off = that stage blocks the
   text (safe default); the "declining" LABEL always blocks. */
export type StudioSetting = { on?: boolean; dayCap?: number; limit?: number | null; headroom?: number; allowDecliningStage?: boolean; sender?: string; /** default true: skip leads the studio texted by hand or called 1+ min */ skipHandledByHand?: boolean; /** default false: with the hand rule on, block only a REAL exchange (rule B, needs its own hand-read first) */ handExchangeOnly?: boolean };
export type Settings = { studios: Record<string, StudioSetting>; label: string; wakeLabel: string; testContacts: string[] };
/** Both labels we add after each text (offer rules + wake check). */
export const ourLabels = (s: Pick<Settings, "label" | "wakeLabel">): string[] => [...new Set([s.label, s.wakeLabel].filter(Boolean))];
export async function getSettings(svc: Svc): Promise<Settings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle();
  const v = ((data as { value?: Partial<Settings> } | null)?.value ?? {}) as Partial<Settings>;
  return { studios: v.studios ?? {}, label: (v.label ?? "win back offer").trim() || "win back offer", wakeLabel: (v.wakeLabel ?? "win back").trim() || "win back", testContacts: v.testContacts ?? [] };
}

// ─── Words (pure) ────────────────────────────────────────────────────────────
/** "Eyebrows, Lips" → "eyebrows and lips"; nothing known → "permanent makeup". */
/* Pure: her survey area is a service the offer is not for (12/16 Bella:
   Gildete's area = "Tattoo Removal"; the text would offer "$200 off on your
   permanent makeup"). Removal anywhere = skip. Touch-up / correction ONLY
   (no brows / lips / liner named) = skip too (unsure = skip). */
export function wrongService(area: string | null | undefined): string | null {
  const a = String(area ?? "").toLowerCase();
  if (/remov/.test(a)) return "removal";
  if (/touch.?up|correct|cover.?up|fix/.test(a) && areaWords(a) === "permanent makeup") return "touch-up / correction only";
  return null;
}
export function areaWords(area: string | null | undefined): string {
  const a = String(area ?? "").toLowerCase();
  const parts: string[] = [];
  if (/brow|microblad|microshad|nano|ombre|powder/.test(a)) parts.push("eyebrows");
  if (/lip/.test(a)) parts.push("lips");
  if (/liner|eye ?line/.test(a)) parts.push("eyeliner");
  if (!parts.length) return "permanent makeup";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
export const offerWords = (offer: string) => offer.trim().toLowerCase();
export function text1(v: { first: string; sender: string; studio: string; offer: string; area: string }): string {
  return `Hi ${v.first}, it's ${v.sender} from ${v.studio}! I have a few openings in the next 2 weeks, and I can still give you our ${offerWords(v.offer)} on your ${v.area}. Reply YES in the next 48 hours and I'll save one for you.`;
}
export function text2(v: { first: string; offer: string }): string {
  return `Hi ${v.first}, just a reminder: I can still save you a spot with our ${offerWords(v.offer)} until tomorrow. Want it? Just reply YES.`;
}

/** Pure: may we text now (studio clock)? Mon–Sat 10–18, no US holiday. */
export function sendWindowOpen(now: number, tz: string): boolean {
  const p = localParts(now, tz);
  if (p.weekday <= 0) return false;
  if (noTextDays(Number(p.ymd.slice(0, 4))).has(p.ymd)) return false;
  return p.hour >= SEND_FROM && p.hour < SEND_TO;
}
/** Pure: text 2 only on the studio day right after text 1, inside the hours; "missed" = that day passed or is a Sunday / holiday. */
export function text2Due(text1At: number, now: number, tz: string): "wait" | "now" | "missed" {
  const d1 = localParts(text1At, tz).ymd, today = localParts(now, tz).ymd;
  const next = addDays(d1, 1);
  if (today < next) return "wait";
  if (today > next) return "missed";
  const p = localParts(now, tz);
  if (p.weekday <= 0 || noTextDays(Number(today.slice(0, 4))).has(today)) return "missed";
  if (p.hour < SEND_FROM) return "wait";
  return p.hour < SEND_TO ? "now" : "missed";
}

// ─── GHL readers ─────────────────────────────────────────────────────────────
export type Msg = { at: number; dir: string; type: string; body?: string; source?: string; app?: string; callSec?: number | null; user?: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** GET with retries on 429 / 5xx / network errors. */
async function ghlGet(url: string, tok: string, version: string): Promise<Response | null> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${tok}`, Version: version, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r && r.status !== 429 && r.status < 500) return r;
    if (i < 3) await sleep(2_000 * (i + 1) + Math.floor(Math.random() * 1_000));
  }
  return null;
}
/* Her WHOLE history, every page. GHL returns newest first (checked live 12/16
   on a 276-message Demo chat: 3 pages, 100/100/76, newest → oldest), but the
   checks below never rely on the order. Too long to read = null ("can't
   tell"), never "quiet". */
const MAX_MSG_PAGES = 10;
async function messagesOf(tok: string, loc: string, contactId: string): Promise<Msg[] | null> {
  const out: Msg[] = [];
  let cursor = "";
  for (let page = 0; page < MAX_MSG_PAGES; page++) {
    const r = await ghlGet(`${GHL}/conversations/messages/export?locationId=${encodeURIComponent(loc)}&contactId=${encodeURIComponent(contactId)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, tok, "2021-04-15");
    if (!r || !r.ok) return null;
    const j = (await r.json().catch(() => ({}))) as { messages?: Record<string, unknown>[]; nextCursor?: string | null };
    const ms = j.messages ?? [];
    for (const m of ms) {
      if (/ACTIVITY/i.test(String(m.messageType ?? ""))) continue;
      const meta = (m.meta ?? {}) as { marketplace?: { appName?: string }; call?: { duration?: number | null } };
      out.push({ at: Date.parse(String(m.dateAdded ?? "")), dir: String(m.direction ?? "").toLowerCase(), type: String(m.messageType ?? ""), body: String(m.body ?? ""),
        source: String(m.source ?? ""), app: String(meta.marketplace?.appName ?? ""), callSec: meta.call ? Number(meta.call.duration ?? 0) : null, user: String(m.userId ?? "") });
    }
    if (!j.nextCursor || !ms.length) return out;
    cursor = j.nextCursor;
  }
  return null;
}
/** Pure: any message (either way) in the last 30 days? Order of `msgs` does not matter; an unreadable date counts as recent. */
export function recentContact(msgs: Msg[], now: number): boolean {
  return msgs.some((m) => !Number.isFinite(m.at) || now - m.at < QUIET_MS);
}
/** Pure: did she write after `sinceMs`? Order does not matter. */
export function repliedSince(msgs: Msg[], sinceMs: number): boolean {
  return msgs.some((m) => m.dir === "inbound" && Number.isFinite(m.at) && m.at > sinceMs);
}

/* Opt-out words (Max 12/16, from Bella's live read of Permanent Perfection:
   10 leads wrote "Stop" but had NO do-not-disturb mark). ANY past message
   from her that says stop / unsubscribe / remove me / wrong number / not
   interested (or "no thank you", "changed my mind", someone else) = she is
   skipped for good. Unsure ("No", "Nope", "Who is this?") = skip too.
   Price complaints ("too expensive", "out of my range") are NOT a skip: the
   offer is made for them. Bella's 45 "real no" leads are the test cases. */
/** Pure: does one message from her say "leave me alone"? Returns the reason, or null. */
export function optOutReason(raw: string): string | null {
  const t = String(raw ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (/\b[Tt]his (is not|isn'?t) [A-Z][a-z]+\b/.test(String(raw))) return "wrong number";
  const bare = t.replace(/[^a-z0-9 ']/g, " ").replace(/\s+/g, " ").trim();
  // Carrier keywords / "stop" as the whole message or a request.
  if (/^(stop|stop all|stopall|end|quit|cancel|unsubscribe|unsub|opt out|optout|remove|remove me|stop please|please stop|stop texting|stop it)$/.test(bare)) return "stop";
  if (/\bstop (texting|messaging|contacting|sending|calling|txting|bothering)\b|\bplease stop\b|^stop\b/.test(t)) return "stop";
  if (/unsubscribe|opt(ed)? ?out\b/.test(t)) return "stop";
  if (/\bremove (me|my (number|name|info))\b|\b(take|delete) (me|my number) (off|from|out)\b|\bremoved from\b/.test(t)) return "remove me";
  if (/\b(don'?t|do not|dont|no more) (texts?|txts?|messages?|messaging|contact(ing)?|call(ing|s)?|bother(ing)?|send(ing)?)\b|\bleave me alone\b|\blose (my|this) number\b/.test(t)) return "stop";
  if (/\bwrong (number|num|person|phone)\b|\bwrong #|\bnot (me|her)\b.*\bnumber\b|\bnot [a-z]+'?s? (number|phone)\b|\bno one (here )?(by|named)\b|\bwho (is this|are you|are you trying to reach)\b|\bscam\b/.test(t)) return "wrong number";
  // 12/16 Bella round 3 (Naples): "Not interest at this time", "no estoy interesada", "To far . I am in north Naples".
  if (/\bnot interest|\bno,? not now\b|\bnot now,? thank|\bnot at this time\b/.test(t)) return "not interested";
  // Spanish (Max 12/16: every studio; Belisima has many Spanish speakers). Accents are stripped above.
  if (/\bno (estoy|estamos) interesad[ao]s?\b|\bno me interesa\b|\bno,? gracias\b|\bya no\b/.test(t)) return "not interested";
  if (/\bnumero equivocado\b|\bse equivoc/.test(t)) return "wrong number";
  if (/\bdeja(n)? de (escribir|mandar|enviar|textear)|\bno me (escriba|escriban|escribas|manden|mande|envien|envie)\b/.test(t)) return "stop";
  if (/\bmuy lejos\b|\b(me|nos) (mude|mudamos|mudo)\b/.test(t)) return "moved / not in the area";
  if (!/\b(manana|semana|mes|luego|despues|pronto|hoy|todavia|aun|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/.test(t) && /\bno puedo\b/.test(t)) return "not interested";
  if (!t.includes("?") && /(?<!\bnot )(?<!\bisn'?t )\b(too|to) far\b|\b(is|it'?s|that'?s|you'?re|you are) so far\b|(?<!\bnot )\bfar away\b|(?<!\bnot )\bfar from (me|us|my|where i)\b|\b(live|lives|living) (too |so )?far\b/.test(t)) return "moved / not in the area";
  if (/\bnot interested\b|\bno longer interested\b|\bnot (really )?interested anymore\b|\bchanged my mind\b|\bno thank(s| you)\b|\bno,? thanks?\b|\bnot for me\b|\bnevermind\b|\bnever mind\b|\bpass\b$/.test(t)) return "not interested";
  if (/\btoo pushy\b|\bharass/.test(t)) return "stop";
  if (/\b(someone|somebody|another (artist|place|person)) else\b(?!')|\balready (have|had|got) (an appointment|it done|them done|my brows done)\b.*\b(else|elsewhere|someone)\b|\bwent (with|to) (someone|somebody|another)\b|\bi refuse\b|\bnot (gonna|going to|gonna be|going to be) able to (do it|make it|afford)\b/.test(t)) return "not interested";
  // 12/16 Bella's hand read: "no longer in the area", "for now I will not be able to do the service".
  const later = /\b(next|later|until|month|week|weekend|yet|soon|after|holidays?|tomorrow|today|tonight|this (time|day)|that (time|day)|january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(t);
  if (/\bno longer (in|live|living|need|want|interested|looking|around|here)\b/.test(t)) return "not interested";
  if (!later && /\b(will not|won'?t|wont|not) be able\b|\b(can'?t|cannot|can not) do (it|this|that)\b/.test(t)) return "not interested";
  // 12/16 Bella round 2: Millybell (spine treatment) "I'll be in touch when I'm able". "Can't afford" is NOT a skip (Max 12/16: the $ off offer is made for it).
  if (/\b(be|get) in touch\b|\bi'?ll (let you know|reach out|contact you|call you|text you) when\b|\bwhen i'?m (ready|able)\b/.test(t)) return "she will reach out";
  if (/\bsurgery\b|\bmedical (procedure|treatment|issue|condition)\b|\b(spine|back) (procedure|surgery|treatment)s?\b|\bchemo|\bcancer\b|\bhospital/.test(t)) return "health";
  if (/\bnot (in|near|around) (the|this|your) area\b|\b(out of|outside) (the|your) area\b|\b(moved|moving|relocated) (away|out|to|back)\b|\b(i|we|i'?ve|i have|we have|just) (moved|relocated)\b(?! (here|from|to (the|this|your) area))|\b(live|lives|living) (too )?far\b|\btoo far\b|\bout of state\b/.test(t)) return "moved / not in the area";
  if (/^(no|nope|nah|no sorry|sorry no|no sorry\.?)$/.test(bare)) return "just no (unsure)";
  return null;
}
/** Pure: a first name that is not a real name (12/16 Bella: "Givbf" = keyboard mash, no chat). Returns why, or null. */
export function junkName(first: string): string | null {
  const n = first.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘`]/g, "'").toLowerCase().trim();
  if (!/^[a-z][a-z' -]*[a-z]$/.test(n)) return "not letters";
  const w = n.replace(/[' -]/g, "");
  if (w.length < 2) return "under 2 letters";
  if (!/[aeiouy]/.test(w)) return "no vowel";
  if (/(.)\1\1/.test(w)) return "same letter 3 times";
  if (/[bcdfghjklmnpqrstvwxz]{3}$/.test(w) && !/(rst|nds|rds|lds|nth|rth|tch)$/.test(w)) return "keyboard mash";
  if (/asdf|qwer|wert|sdfg|dfgh|fghj|ghjk|hjkl|zxcv|xcvb|cvbn|vbnm|uiop|yuio|tyui/.test(w)) return "keyboard mash";
  return null;
}
/* Pure: was she ever booked? Our own texts say so even when the appointment
   was later DELETED in GHL (12/16 Madeline: booked 07/26, studio cancelled,
   GHL shows no appointment at all, but her chat has "reminder of your
   appointment"). Any direction. */
const BOOKED_TRACE = /\b(remind(er)? (of|for|about) your (\w+ )?(appointment|appt|session)|(confirm|reschedule) your (\w+ )?(appointment|appt|session)|your (\w+ )?(appointment|appt|session) (is|was|on|for|at|tomorrow|today|has been)|are you here for your|you'?re (all )?(set|booked|scheduled) for|(appointment|appt|session) (is |has been )?(confirmed|booked|scheduled|cancel+ed)|see you (on|tomorrow|at|this|next) |(have|need|had|going) to cancel|cancel+ (my|your|the) (appointment|appt|session)|reschedule (my|your|the) (appointment|appt|session))/i;
/* 12/16 Bella round 2: some artists book OUTSIDE GHL (Connie: a Squarespace
   pay link + "12 pm on Wednesday 23rd the address is …"), and Jewell came in
   ("heading your way", "At door"). Our own deposit / booking-page links are
   NOT here: the AI sends them to leads who never paid. */
const OUTSIDE_BOOKING = /squarespacescheduling|acuityscheduling|as\.me\/|square\.site|squareup\.com|checkout\.square|vagaro|glossgenius|booksy|styleseat|fresha|setmore|calendly|schedulicity|\/invoice\/|\bthe address is\b.*\b\d{1,2}(:\d\d)? ?(am|pm)\b|\b\d{1,2}(:\d\d)? ?(am|pm)\b.*\bthe address is\b/i;
const CAME_IN = /\b(heading (your|over|that) way|heading over|on my way)\b|\bat (the|your) door\b|^at door\b|\bi'?m here\b|\bhere parking\b|\bi'?m (outside|parked|in the parking)\b|\brunning (a few minutes |\d+ min\w* )?late\b/i;
export function bookedTrace(msgs: Msg[]): string | null {
  const m = msgs.find((x) => BOOKED_TRACE.test(x.body ?? "") || (x.dir === "outbound" && OUTSIDE_BOOKING.test(x.body ?? "")) || (x.dir === "inbound" && CAME_IN.test((x.body ?? "").trim())));
  return m ? (m.body ?? "").replace(/\s+/g, " ").slice(0, 80) : null;
}
/* Pure: did the ARTIST handle her by hand? (Max 12/16 after Bella's round 2:
   Jewell came in, Connie was booked outside GHL; word lists can't close that.)
   Checked live on Sabby / Belisima / Permanent Perfection chats: GHL marks
   each outbound message with a source — "workflow" (automations),
   "app"/"mobile" typed by a person in GHL, "api" (our dashboard) — and
   CloseBot / our dashboard texts carry meta.marketplace.appName. So: a
   text from "app" or "mobile" with NO marketplace app = a person typed it.
   Plus any call of 60+ seconds, either way. */
export function handledByHand(msgs: Msg[]): string | null {
  for (const m of msgs) {
    if (m.callSec != null || /CALL/i.test(m.type)) { if ((m.callSec ?? 0) >= 60) return "a call of 1+ minute"; continue; }
    if (m.dir === "outbound" && /^(app|mobile)$/i.test(m.source ?? "") && !m.app) return "the studio texted her by hand";
  }
  return null;
}

/* Rule B (Max 12/16, OFF by default, per studio): the studio handled her by
   hand only if there was a REAL exchange. One unanswered "still interested?"
   ping or a missed-call note does not block. A real exchange =
   - a call of 60+ seconds, either way; or
   - she wrote back within 3 days after a hand-typed text; or
   - a hand-typed text with a time, an address, a link, or a booking word
     (appointment, confirm, consult form, aftercare, deposit, come in, see you).
   Facebook's own auto-reply (no user on it) is not "by hand". */
const HAND_BOOKING = /\b\d{1,2}(:\d\d)? ?(am|pm)\b|https?:\/\/|www\.|\baddress\b|\b\d+ [a-z]+ (st|street|ave|avenue|blvd|rd|road|dr|drive|ln|lane|way|pkwy|hwy)\b|\bsuite\b|\bappointment|\bappt\b|\bconfirm|\bconsent\b|\bafter ?care\b|\bdeposit\b|\bcome in\b|\bsee you\b|\bbooked\b|\bschedule(d)? (you|for)\b/i;
const EXCHANGE_WINDOW_MS = 3 * DAY;
export function handledExchange(msgs: Msg[]): string | null {
  const byHand = (m: Msg) => m.dir === "outbound" && /^(app|mobile)$/i.test(m.source ?? "") && !m.app && !!m.user && !(m.callSec != null || /CALL/i.test(m.type));
  for (const m of msgs) if ((m.callSec ?? 0) >= 60) return "a call of 1+ minute";
  const hand = msgs.filter(byHand);
  for (const h of hand) if (HAND_BOOKING.test(h.body ?? "")) return "a hand text with a time / address / link / booking word";
  for (const h of hand) {
    if (!Number.isFinite(h.at)) return "she answered a hand text"; // can't tell → block
    if (msgs.some((m) => m.dir === "inbound" && !(m.callSec != null || /CALL/i.test(m.type)) && Number.isFinite(m.at) && m.at > h.at && m.at - h.at <= EXCHANGE_WINDOW_MS)) return "she answered a hand text";
  }
  return null;
}

/** Pure: came from our survey funnel or our booking page (not added by hand). */
export function fromOurFunnel(source: string): boolean {
  return /pmu survey|one-?box/i.test(source);
}

/** Pure: the first opt-out found in anything SHE ever wrote (any channel), or null. */
export function optedOut(msgs: Msg[]): { reason: string; text: string } | null {
  for (const m of msgs) {
    if (m.dir !== "inbound") continue;
    const reason = optOutReason(m.body ?? "");
    if (reason) return { reason, text: (m.body ?? "").replace(/\s+/g, " ").slice(0, 80) };
  }
  return null;
}

/** Message PARTS the studio sent so far today (studio clock), read live — GHL's daily limit counts parts, not texts. */
async function textsToday(tok: string, loc: string, tz: string, now: number): Promise<number | null> {
  const ymd = localParts(now, tz).ymd;
  let start = now - 26 * 3600_000; // find the studio's midnight
  while (localParts(start, tz).ymd !== ymd) start += 15 * 60_000;
  let cursor = "", out = 0;
  for (let i = 0; i < 30; i++) {
    const u = `${GHL}/conversations/messages/export?locationId=${loc}&channel=SMS&startDate=${encodeURIComponent(new Date(start).toISOString())}&endDate=${encodeURIComponent(new Date(now).toISOString())}&limit=100${cursor ? `&cursor=${cursor}` : ""}`;
    const r = await fetch(u, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" } }).catch(() => null);
    if (!r || !r.ok) return null;
    const j = (await r.json()) as { messages?: { direction?: string; status?: string; body?: string }[]; nextCursor?: string };
    for (const m of j.messages ?? []) if (m.direction === "outbound" && m.status !== "failed") out += smsSegments(String(m.body ?? "")).segments;
    if (!j.nextCursor || !(j.messages ?? []).length) return out;
    cursor = j.nextCursor;
  }
  return null; // too many to count → don't send
}

async function liveOffer(tok: string, loc: string): Promise<string | null> {
  const r = await fetch(`${GHL}/locations/${loc}/customValues`, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" } }).catch(() => null);
  if (!r || !r.ok) return null;
  const cv = (((await r.json()) as { customValues?: { name?: string; value?: string }[] }).customValues ?? []);
  return String(cv.find((x) => String(x.name ?? "").trim().toLowerCase() === "cc - offer")?.value ?? "").trim() || null;
}

async function addTags(tok: string, contactId: string, tags: string[]): Promise<string | null> {
  const r = await fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}/tags`, {
    method: "POST", headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ tags }),
  }).catch(() => null);
  return r && r.ok ? null : `label HTTP ${r?.status ?? 0}`;
}

/* Stages where she is handled, booked, paid, declined or paused (rebook-sms's
   list), EXCEPT "Reactivation": that stage is where quiet old leads sit, and
   they are exactly who this text is for (she still must be 30+ days quiet). */
const STOP_STAGE = /later|declin|dnd|do not|deposit|session|complete|closed|star|book|appointment|confirm|show|touch|retention|annual|training|student|course|cancel|contract|lost|not interested|\bwon\b|won.?t contact|paid|payment|consult|video|hold|pause|calendar|candidate|removal|returning|\bcall\b|tried|service done|disqualif|interview|registration/i;
async function stageStop(tok: string, loc: string, contactId: string, pipes: Pipes, allowDeclining = false): Promise<{ ok: true; stop: string | null } | { ok: false; why: string }> {
  const r = await ghlGet(`${GHL}/opportunities/search?location_id=${encodeURIComponent(loc)}&contact_id=${encodeURIComponent(contactId)}`, tok, "2021-07-28");
  if (!r || !r.ok) return { ok: false, why: `opportunities HTTP ${r?.status ?? 0}` };
  const opps = (((await r.json().catch(() => ({}))) as { opportunities?: { pipelineStageId?: string; status?: string }[] }).opportunities ?? []);
  if (!opps.length) return { ok: true, stop: null };
  let names = pipes.get(loc);
  if (!names) {
    const pr = await ghlGet(`${GHL}/opportunities/pipelines?locationId=${encodeURIComponent(loc)}`, tok, "2021-07-28");
    if (!pr || !pr.ok) return { ok: false, why: `pipelines HTTP ${pr?.status ?? 0}` };
    names = new Map();
    for (const pl of (((await pr.json().catch(() => ({}))) as { pipelines?: { stages?: { id: string; name: string }[] }[] }).pipelines ?? [])) for (const st of pl.stages ?? []) names.set(st.id, st.name);
    pipes.set(loc, names);
  }
  for (const o of opps) {
    const status = String(o.status ?? "open").toLowerCase();
    if (status === "won" || status === "lost") return { ok: true, stop: `opportunity ${status}` };
    const stage = names.get(String(o.pipelineStageId ?? "")) ?? "";
    if (STOP_STAGE.test(stage) && !(allowDeclining && /declin/i.test(stage) && !STOP_STAGE.test(stage.replace(/declin\w*/gi, "")))) return { ok: true, stop: stage };
  }
  return { ok: true, stop: null };
}

// ─── One lead ────────────────────────────────────────────────────────────────
const NO_TAGS = ["booked", "deposit collected", "fanbasis buyer", "goodbye sent", "declining", AI_HANDOFF_TAG];
export type Check = { ok: true; first: string; area: string; phone10: string } | { ok: false; why: string; final: boolean };

/** Every live check for text 1 (step 1) or text 2 (step 2). Never throws. */
export async function checkLead(svc: Svc, tok: string, loc: string, contactId: string, o: {
  step: 1 | 2; now: number; tz: string; labels: string[]; pipes: Pipes; text1At?: number; test?: boolean; allowDeclining?: boolean; skipHandled?: boolean; exchangeOnly?: boolean;
}): Promise<Check> {
  const no = (why: string, final = true): Check => ({ ok: false, why, final });
  try {
    const cr = await contactNow(tok, contactId);
    if (cr.kind === "gone") return no("contact deleted");
    if (cr.kind === "error") return no(cr.why, false);
    const c = cr.c;
    const tags = lowerTags(c);
    const name = `${c.firstName ?? ""} ${c.lastName ?? ""} ${c.contactName ?? ""}`;
    if (!o.test && /\btest\b/i.test(name)) return no("test contact");
    if (!c.phone) return no("no phone");
    const dnd = (c.dndSettings ?? {}) as Record<string, { status?: string } | undefined>;
    if (c.dnd === true || String(dnd.SMS?.status ?? "").toLowerCase() === "active") return no("do not disturb");
    if (hasPaidTag(c)) return no("paid");
    // Text 1: any of these labels (our own labels too = she was in a win-back before). Text 2: our own labels are expected.
    const own = o.labels.map((l) => l.toLowerCase());
    const stop = [...NO_TAGS, ...STOP_TAGS, ...own].find((t) => tags.includes(t) && !(o.step === 2 && own.includes(t)));
    if (stop) return no(`label "${stop}"`);
    if (o.step === 1 && !o.test) {
      const added = Date.parse(String(c.dateAdded ?? ""));
      if (!Number.isFinite(added) || o.now - added < MIN_AGE || o.now - added > MAX_AGE) return no("signed up less than 30 or more than 365 days ago");
    }
    const first = firstName(String(c.firstName ?? ""), String(c.contactName ?? ""));
    if (first === "there") return no("no usable first name");
    const junk = junkName(first);
    if (junk) return no(`junk first name (${junk})`);
    if (!o.test && !fromOurFunnel(String(c.source ?? ""))) return no("no lead source (not from our survey or booking page)");

    const msgs = await messagesOf(tok, loc, contactId);
    if (!msgs) return no("messages unreadable", false);
    const oo = optedOut(msgs);
    if (oo) return no(`she wrote: ${oo.reason}`);
    if (!msgs.length) return no("no message at all in her chat");
    if (bookedTrace(msgs)) return no("booked before (seen in her chat)");
    if (!o.test && o.skipHandled !== false && o.step === 1) { const h = o.exchangeOnly ? handledExchange(msgs) : handledByHand(msgs); if (h) return no(`handled by hand: ${h}`); }
    if (o.step === 1 && recentContact(msgs, o.now)) return no("a text or call in the last 30 days");
    if (o.step === 2 && repliedSince(msgs, o.text1At ?? 0)) return no("she replied");

    const ap = await appointmentsOf(tok, contactId, o.tz);
    if (!ap) return no("appointments unreadable", false);
    if (ap.some((a) => !DEAD_APPT.has(a.status) && a.status !== AI_HOLD)) return no("booked (now or before)");
    if (ap.some((a) => DEAD_APPT.has(a.status))) return no("booked before (cancelled)");
    const ours = await everBookedOurs(svc, loc, contactId, String(c.email ?? ""));
    if (!ours.ok) return no(ours.why, false);
    if (ours.why) return no(ours.why);
    if (ap.some((a) => a.status === AI_HOLD && a.startMs > o.now)) return no("AI is holding a time for her");

    const st = await stageStop(tok, loc, contactId, o.pipes, !!o.allowDeclining);
    if (!st.ok) return no(st.why, false);
    if (st.stop) return no(`stage "${st.stop}"`);

    const phone10 = last10(String(c.phone));
    const paid = await paidSamePhone(svc, loc, phone10, o.now);
    if (!paid.ok) return no(paid.why, false);
    if (paid.paid) return no("paid on the booking page");

    let area = "";
    const fm = await getSurveyFieldMap(loc, tok);
    if (fm.area) area = String(((c.customFields as { id?: string; value?: unknown }[] | undefined) ?? []).find((f) => f.id === fm.area)?.value ?? "");
    const ws = wrongService(area);
    if (ws) return no(`area is ${ws} (wrong service for this offer)`);
    return { ok: true, first, area: areaWords(area), phone10 };
  } catch (e) {
    return no(e instanceof Error ? e.message : String(e), false);
  }
}

/* Our own records of any booking or deposit, ANY time and any status (the
   synced appointment copy keeps cancelled ones; booking-page rows; deposit
   sheet by email). */
async function everBookedOurs(svc: Svc, loc: string, contactId: string, email: string): Promise<{ ok: true; why: string | null } | { ok: false; why: string }> {
  const a = await svc.from("ghl_appointments").select("status").eq("location_id", loc).eq("contact_id", contactId).limit(5);
  if (a.error) return { ok: false, why: `appointment copy: ${a.error.message}` };
  if ((a.data ?? []).length) return { ok: true, why: `booked before (our copy: ${String(a.data![0].status ?? "?")})` };
  const b = await svc.from("onebox_leads").select("ghl_appointment_id, paid_at, ghl_status").eq("location_id", loc).eq("ghl_contact_id", contactId).limit(20);
  if (b.error) return { ok: false, why: `booking-page rows: ${b.error.message}` };
  if ((b.data ?? []).some((r) => r.ghl_appointment_id || r.paid_at || /booked|paid/i.test(String(r.ghl_status ?? "")))) return { ok: true, why: "booked or paid on our booking page" };
  const e = email.trim().toLowerCase();
  if (e.includes("@")) {
    const d = await svc.from("deposits").select("id").ilike("data->>Email", e).limit(1);
    if (d.error) return { ok: false, why: `deposits: ${d.error.message}` };
    if ((d.data ?? []).length) return { ok: true, why: "paid a deposit before (same email)" };
  }
  return { ok: true, why: null };
}

/** Send one text, add both AI labels, put the AI back on. */
async function sendOne(tok: string, loc: string, contactId: string, text: string, labels: string[]): Promise<{ ok: boolean; messageId: string | null; error: string | null; limitHit: boolean; ai: AiRestore | null }> {
  const s = await sendSms(tok, contactId, text);
  if (!s.ok && !s.unknown) return { ok: false, messageId: null, error: s.error, limitHit: /limit/i.test(s.error ?? ""), ai: null };
  const tagErr = await addTags(tok, contactId, labels);
  const ai = await keepAiOn(tok, loc, contactId, { messageId: s.messageId, text });
  return { ok: true, messageId: s.messageId, error: [s.unknown ? s.error : null, tagErr].filter(Boolean).join("; ") || null, limitHit: false, ai };
}

// ─── The run ─────────────────────────────────────────────────────────────────
type Row = { location_id: string; contact_id: string; status: string; text1_at: string | null };
export type StudioReport = {
  loc: string; studio: string; on: boolean; why?: string; tz?: string; offer?: string | null; textsToday?: number | null /* parts */; limit?: number | null;
  text1Today: number; dayCap: number; sent1: number; sent2: number; skipped: Record<string, number>;
  samples: { contactId: string; step: 1 | 2; text: string; ai?: string | null; error?: string | null }[];
};
export type RunReport = { dry: boolean; at: string; studios: StudioReport[]; note?: string };

export async function runOldLeadOffer(svc: Svc, opts: { dry?: boolean; now?: number; only?: string } = {}): Promise<RunReport> {
  const dry = !!opts.dry;
  const t0 = Date.now();
  const now = opts.now ?? t0;
  const settings = await getSettings(svc);
  const report: RunReport = { dry, at: new Date(now).toISOString(), studios: [] };
  const anyOn = Object.entries(settings.studios).some(([loc, s]) => s.on && STUDIOS[loc]);
  if (!anyOn && !dry) return { ...report, note: "switched off" };
  const lock = dry ? null : await takeLock(svc, LOCK_KEY);
  if (!dry && !lock) return { ...report, note: "another run is busy" };
  try {
    const one = async (loc: string) => {
      const cfg = STUDIOS[loc];
      const set = settings.studios[loc] ?? {};
      const dayCap = Math.max(0, Math.min(MAX_DAY_CAP, Number(set.dayCap ?? 0))); // no cap set = no text 1s
      const sender = (set.sender ?? cfg.sender ?? "").trim() || (dry ? "{name}" : "");
      const rep: StudioReport = { loc, studio: cfg.studio, on: !!set.on, text1Today: 0, dayCap, sent1: 0, sent2: 0, skipped: {}, samples: [] };
      report.studios.push(rep);
      const stopWhy = (w: string) => { rep.why = rep.why ? `${rep.why}; ${w}` : w; };
      if (NEVER.has(loc)) { stopWhy("never this studio"); return; }
      if (!set.on && !dry) { stopWhy("switched off"); return; }
      if (!(set.sender ?? cfg.sender ?? "").trim()) { stopWhy("sender name not set (app_settings studios[loc].sender)"); if (!dry) return; }
      if (!dayCap) { stopWhy("daily cap not set — no text 1s"); if (!dry) return; }
      const { token: tok } = await getAppLocationToken(loc);
      if (!tok) { stopWhy("no GHL token"); return; }
      const tz = await locationTimezone(loc, tok);
      rep.tz = tz;
      rep.offer = await liveOffer(tok, loc);
      if (!rep.offer || rep.offer.trim().toUpperCase() !== cfg.offer.toUpperCase()) { stopWhy(`live offer "${rep.offer}" is not the approved "${cfg.offer}" — paused`); return; }
      rep.limit = set.limit ?? null;
      if (!rep.limit) { stopWhy("daily text limit not filled in — no texts"); if (!dry) return; }
      if (!sendWindowOpen(now, tz)) { stopWhy("outside Mon–Sat 10 AM–6 PM studio time"); if (!dry) return; }
      rep.textsToday = await textsToday(tok, loc, tz, now);
      if (rep.textsToday === null) { stopWhy("today's texts unreadable — no texts"); return; }
      // room = parts we may still add today: 85% of the limit, minus parts already sent, minus headroom for the rest of her day.
      let room = rep.limit ? Math.floor(rep.limit * LIMIT_SHARE) - (set.headroom ?? DEFAULT_HEADROOM) - rep.textsToday : 0;
      if (rep.limit && room <= 0) { stopWhy(`near the daily limit (${rep.textsToday} parts sent today of ${rep.limit})`); if (!dry) return; }

      const today = localParts(now, tz).ymd;
      const { data: rows, error } = await svc.from(TABLE).select("location_id, contact_id, status, text1_at").eq("location_id", loc).limit(5000);
      if (error && !dry) { stopWhy(`table unreadable: ${error.message}`); return; }
      if (error) stopWhy("dry run: table not created yet — treated as empty");
      const seen = new Map(((rows ?? []) as Row[]).map((r) => [r.contact_id, r]));
      rep.text1Today = ((rows ?? []) as Row[]).filter((r) => r.text1_at && localParts(Date.parse(r.text1_at), tz).ymd === today).length;
      const pipes: Pipes = new Map();
      const skip = (why: string) => { rep.skipped[why] = (rep.skipped[why] ?? 0) + 1; };
      const write = async (contactId: string, patch: Record<string, unknown>) => {
        if (dry) return;
        await svc.from(TABLE).upsert({ location_id: loc, contact_id: contactId, ...patch, updated_at: new Date().toISOString() });
      };
      const outOfTime = () => Date.now() - t0 > RUN_BUDGET_MS;
      let limitHit = false;

      // 1) Text 2 for yesterday's text 1s.
      const open = ((rows ?? []) as Row[]).filter((r) => r.status === "text1" && r.text1_at);
      /* Parts are TAKEN from `room` before any await (4 jobs run at once, so a
         check-then-await would let them all pass and overshoot) and given
         back on every way out that sends nothing. */
      const take = (n: number) => { if (dry) return true; if (room < n) return false; room -= n; return true; };
      const giveBack = (n: number) => { if (!dry) room += n; };
      const P1 = 2, P2 = 1; // text 1 / text 2 parts (tested)
      const jobs2: (() => Promise<void>)[] = open.map((r) => async () => {
        if (limitHit || outOfTime()) return;
        const t1 = Date.parse(r.text1_at!);
        const due = text2Due(t1, now, tz);
        if (due === "wait") return;
        if (due === "missed") { skip("text 2: next day passed"); await write(r.contact_id, { status: "done", reason: "no text 2 (next day passed or Sunday/holiday)" }); return; }
        if (!take(P2)) return;
        const ck = await checkLead(svc, tok, loc, r.contact_id, { step: 2, now, tz, labels: ourLabels(settings), pipes, text1At: t1, allowDeclining: !!set.allowDecliningStage });
        if (!ck.ok) { giveBack(P2); skip(`text 2: ${ck.why}`); if (ck.final) await write(r.contact_id, { status: "done", reason: ck.why }); return; }
        const body = text2({ first: ck.first, offer: cfg.offer });
        if (dry) { rep.sent2++; if (rep.samples.length < 6) rep.samples.push({ contactId: r.contact_id, step: 2, text: body }); return; }
        room -= smsSegments(body).segments - P2; // 0 unless a name made it longer
        await write(r.contact_id, { status: "done", reason: "text 2 sent", text2_at: new Date().toISOString(), text2_body: body });
        const s = await sendOne(tok, loc, r.contact_id, body, ourLabels(settings));
        if (!s.ok) { giveBack(smsSegments(body).segments); if (s.limitHit) limitHit = true; await write(r.contact_id, { status: "done", reason: "text 2 failed", error: s.error, text2_at: null }); return; }
        rep.sent2++;
        await write(r.contact_id, { text2_msg_id: s.messageId, ai_restore: s.ai?.result ?? null, error: s.error });
        if (rep.samples.length < 6) rep.samples.push({ contactId: r.contact_id, step: 2, text: body, ai: s.ai?.result, error: s.error });
      });
      await pool(jobs2, CONCURRENCY);

      // 2) Text 1 for new old leads, newest-old first, up to today's cap.
      const minDate = new Date(now - MAX_AGE).toISOString(), maxDate = new Date(now - MIN_AGE).toISOString();
      let want = (dayCap || (dry ? 10 : 0)) - rep.text1Today; // a dry run with no cap previews 10
      for (let page = 0; want > 0 && !limitHit && !outOfTime() && page < 20; page++) {
        const { data: cands, error: ce } = await svc.from("ghl_contacts").select("id, date_added").eq("location_id", loc)
          .gte("date_added", minDate).lte("date_added", maxDate).not("phone", "is", null)
          .order("date_added", { ascending: false }).range(page * CANDIDATE_PAGE, page * CANDIDATE_PAGE + CANDIDATE_PAGE - 1);
        if (ce) { stopWhy(`contact copy unreadable: ${ce.message}`); break; }
        if (!cands?.length) break;
        const fresh = (cands as { id: string }[]).filter((c) => !seen.has(c.id));
        const jobs1 = fresh.map((c) => async () => {
          if (want <= 0 || limitHit || outOfTime()) return;
          if (!take(P1)) return;
          const ck = await checkLead(svc, tok, loc, c.id, { step: 1, now, tz, labels: ourLabels(settings), pipes, allowDeclining: !!set.allowDecliningStage, skipHandled: set.skipHandledByHand !== false, exchangeOnly: set.handExchangeOnly === true });
          if (!ck.ok) { giveBack(P1); skip(ck.why); if (ck.final) { seen.set(c.id, { location_id: loc, contact_id: c.id, status: "skipped", text1_at: null }); await write(c.id, { status: "skipped", reason: ck.why }); } return; }
          if (want <= 0) { giveBack(P1); return; }
          want--;
          const body = text1({ first: ck.first, sender, studio: cfg.studio, offer: cfg.offer, area: ck.area });
          seen.set(c.id, { location_id: loc, contact_id: c.id, status: "text1", text1_at: new Date().toISOString() });
          if (dry) { rep.sent1++; if (rep.samples.length < 6) rep.samples.push({ contactId: c.id, step: 1, text: body }); return; }
          room -= smsSegments(body).segments - P1; // a long name can make it 3 parts
          // Row first: a crash after the send must never text her twice.
          await write(c.id, { status: "text1", text1_at: new Date().toISOString(), text1_body: body });
          const s = await sendOne(tok, loc, c.id, body, ourLabels(settings));
          if (!s.ok) { giveBack(smsSegments(body).segments); if (s.limitHit) limitHit = true; await write(c.id, { status: "send_failed", error: s.error }); return; }
          rep.sent1++;
          await write(c.id, { text1_msg_id: s.messageId, ai_restore: s.ai?.result ?? null, error: s.error });
          if (rep.samples.length < 6) rep.samples.push({ contactId: c.id, step: 1, text: body, ai: s.ai?.result, error: s.error });
        });
        await pool(jobs1, CONCURRENCY);
      }
      if (limitHit) stopWhy("GHL said the daily text limit is reached — paused for today");
    };
    // Studios run side by side (GHL limits are per studio), each in the same time budget.
    await Promise.all(Object.keys(STUDIOS).filter((loc) => !opts.only || opts.only === loc).map(one));
    return report;
  } finally {
    if (lock) await dropLock(svc, lock, LOCK_KEY);
  }
}

async function pool(jobs: (() => Promise<void>)[], n: number) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) await jobs[i++](); }));
}

/** Demo / test path: ONE text to a contact in testContacts, while switched OFF.
 *  Uses that account's own live offer + owner name. Real checks run, except age/quiet/test-name when force=true. */
export async function sendTest(svc: Svc, loc: string, contactId: string, step: 1 | 2, opts: { force?: boolean; dry?: boolean } = {}) {
  const settings = await getSettings(svc);
  if (!settings.testContacts.includes(contactId)) throw new Error("not an allowed test contact (app_settings old_lead_offer.testContacts)");
  if (loc !== DEMO_LOCATION) throw new Error("test sends only on the Demo account");
  const { token: tok } = await getAppLocationToken(loc);
  if (!tok) throw new Error("no GHL token");
  const tz = await locationTimezone(loc, tok);
  const now = Date.now();
  const offer = (await liveOffer(tok, loc)) ?? "$200 OFF";
  const ck = await checkLead(svc, tok, loc, contactId, { step, now, tz, labels: ourLabels(settings), pipes: new Map(), text1At: now - DAY, test: !!opts.force });
  if (!ck.ok) return { sent: false, why: ck.why };
  const body = step === 1 ? text1({ first: ck.first, sender: "Nicolas", studio: "Demo Studio", offer, area: ck.area }) : text2({ first: ck.first, offer });
  if (opts.dry) return { sent: false, why: "dry", text: body };
  const s = await sendOne(tok, loc, contactId, body, ourLabels(settings));
  return { sent: s.ok, text: body, messageId: s.messageId, error: s.error, ai: s.ai };
}
