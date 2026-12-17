import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { locationTimezone } from "@/lib/onebox";
import { firstName } from "@/lib/pick-email";
import { AUTOMATED_SOURCES, lowerTags } from "@/lib/pick-sms";
import { CLIENTS_KEY, loadDirectory, normBiz, type CbClients } from "@/lib/closebot-coverage";
import { AI_HANDOFF_TAG } from "@/lib/ai-handoff";

type Svc = ReturnType<typeof createServiceClient>;

/* Older open leads → the long follow-up (owner, approved 12/05/2026).

   THE GAP: the long follow-up ("Long Follow Up to Day 100", fleet-wide since
   11/28/2026 00:24Z) only catches NEW sign-ups. Open B2C leads who signed up
   from 08/25 to 11/28 get nothing after ~day 15 (never replied) or ~day 60
   (replied, then went quiet).

   THE FIX: in each pilot studio two GHL workflow copies (built by hand in GHL,
   not by this code) send the owner-approved texts:
   - "N" = "… Older Leads - Never Answered (V3)", triggered by the tags
     "lfu older 30|45|60|80|100" → that day's text, then the rest of the
     30/45/60/80/100 chain;
   - "Q" = "… Older Leads - Went Quiet (V3)", triggered by "lfu quiet 75|100".
   Every text step in N and Q re-checks the stop tags (incl. "ai off",
   "ai talking" and "lfu stop") right before it sends, so a bulk "lfu stop"
   halts every queued text.

   THIS JOB only adds ONE tag to a lead on the day her next text is due. It
   sends no message and adds no one to a workflow itself; its ONLY write to
   GHL is POST /contacts/{id}/tags. GHL sends the text inside the studio's
   Mon–Sat 10:00–18:00 window.

   Two modes:
   - BUILD (?build=<loc>, read-only in GHL): reads the studio's contacts added
     from min_signup to the cutoff, each one's whole message history,
     opportunities and appointments, and writes one row per contact into
     lfu_backfill_rows — "planned" (track, first text, due day) or "skipped"
     (with the reason). Resumable: contacts that already have a row are not
     read again, so a studio too big for one 300 s run finishes on the next.
   - DAILY (the cron, Mon–Sat 15:00 UTC = 10:00 ET / 05:00 HST): takes the
     planned rows due today or earlier, re-checks each lead LIVE in GHL
     (synced tags lag), then tags her or marks her skipped with the reason.
     Capped per studio per day (5 on the studio's first day).

   Who gets a row "planned" (checked at build AND again live at tag time):
   - studio: in the config list, never on the hard deny list below (config
     cannot override it), never on any app_settings no-automation list
     (address_check_skip, rebook_sms_skip, cancel_by_text_skip,
     confirm_email_skip — read live every run; one unreadable list refuses
     every studio), Live V3 on Clients Master, CloseBot ON in the daily check,
     no open or recent upset-client / compliance / text-limit alert and no
     dashboard blast (blast_jobs, not cancelled) sent in the last 14 days or
     set for ANY later time (tag time; a blast's recipients are frozen when
     it is scheduled). The other way round, the blast audience
     (src/lib/blast.ts) leaves out leads this job tagged in the last 85 days;
   - tag time only: app_settings lfu_backfill.verified[loc] =
     {nId, nVersion, qId, qVersion, at} — written by us ONLY after the R3
     read-back of that studio's N / Q copies — and the live GHL workflow
     list shows that exact N (and Q, when the replied group is on): same id,
     published, same version. A copy edited after its read-back (new
     version), unpublished or missing → the studio is refused;
   - a recycled pool sub-account (pool_accounts): only contacts added on or
     after the day the studio got it (used_at);
   - a B2C lead ("(v3)" or "onebox-survey" tag), signed up in the window, not
     added by hand or imported (createdBy), a phone, no SMS do-not-disturb
     (dnd, or dndSettings.SMS active OR permanent — a STOP reply is saved as
     "permanent"), no "test" in her name or tags;
   - none of the stop tags (paid, booked — expired AI holds included —,
     goodbye, declining, stop nurturing, ai off, ai talking, reactivation
     running, win back, opt-out family, ai handoff), no tag that contains
     "reactivation", no "lfu …" tag of any kind;
   - every opportunity open and in a normal stage; a Reactivation stage only
     when the move was 75+ days ago (a Reactivation run lasts ~68 days);
   - no appointment (anything but cancelled / an expired AI hold "invalid");
   - she never said no in any message she sent (punctuation-safe phrase list
     below), and for replied leads a model read of the thread agrees;
   - no phone call with her that connected, either way (GHL TYPE_CALL with
     meta.call.status completed / answered, or 30+ seconds): a talk on the
     phone is contact we can't read → skipped as "phone_contact";
   - one contact per phone number in a studio (build keeps the newest; at
     tag time a number already tagged is skipped);
   - the last text to her did not fail or go undelivered (any reason);
   - no automated text after the cutoff once her own nurture was over (a
     re-sign-up or another flow already has her), no one-box sign-up row
     after the cutoff, and no contact added after the cutoff with her phone
     (synced ghl_contacts copy);
   - track: never replied (no inbound text / call / DM) → N; replied, last
     reply BEFORE the studio's "AI talking - mark when she texts" workflow
     was created (11/26/2026) → Q; a later reply → the live "Went Quiet" has
     her → skipped. No mark workflow, or more than one (earliest createdAt
     would be a guess) → the replied track waits for that studio. Wave 1 =
     never-replied only (config groups ["never"]).
   At tag time only: no text, call or DM to or from her in the last 14 days
   (the 11/14–11/27 sign-ups are in Nurture now — they get their row at build
   and their day-30 tag later).

   Which text first (exact edges: an age of exactly 30/45/60/80/100 gets that
   day's text): never replied → the next of D30/D45/D60/D80/D100 at or after
   her age; replied → B75 / B100 by days since her last reply; 101–107 days →
   the 100 text once (catch-up); older than 107 → skipped. A tag day is
   Mon–Sat, never a skip date, and is pushed a day or two when one of HER
   LATER texts (15/15/20/20 or 25 days apart in GHL, Sunday → Monday) would
   land on a skip date. A row more than grace_days overdue (daily cap) moves
   to her next text, or expires.

   Ships OFF (app_settings "lfu_backfill", enabled false). ?dry=1 writes
   nothing (no rows, no tags) and shows what WOULD happen. */

export const LFU_KEY = "lfu_backfill";
const TABLE = "lfu_backfill_rows";
const LOCK_KEY = "lfu_backfill_lock";
const KEEP_OUT_KEY = "address_check_skip";
/* Every app_settings "no automated texts for this studio" list (12/05/2026:
   these are all the *_skip location lists). Read live on every run. */
export const NO_AUTO_KEYS = [KEEP_OUT_KEY, "rebook_sms_skip", "cancel_by_text_skip", "confirm_email_skip"] as const;
const BLAST_BACK_DAYS = 14;                  // a dashboard blast this recent, or set for any later time → the studio waits (no double texting)
const CALL_TALK_SECS = 30;                   // a call this long counts as a talk, whatever its status
const GHL = "https://services.leadconnectorhq.com";
const DAY = 86400_000;

const HARD_CUTOFF = "2026-11-28T00:24:00Z"; // the fleet build of the live long follow-up — later sign-ups are already in it
const HARD_MIN_SIGNUP = "2026-08-25";        // owner 12/05: sign-ups from 08/25
const MAX_AGE_DAYS = 107;                    // older → skipped (owner decision pending; plan: skip)
const QUIET_DAYS = 14;                       // no text / call / DM either way in this many days (tag time only)
const REACTIVATION_DAYS = 75;                // a Reactivation move this recent → skip (a run lasts ~68 days)
const NURTURE_DAYS = 18;                     // her own survey + nurture texts end ~day 15 (+ Sunday pushes)
const TAG_BEFORE_HOUR = 16;                  // studio clock: later than this, the 10–18 window would push the text to the next day
const ROUTE_LIMIT_MS = 300_000;
const BUDGET_MS = 240_000;
const CB_FRESH_MS = 3 * DAY;
const LOCK_MS = ROUTE_LIMIT_MS + 10_000;
const MAX_TAG_ATTEMPTS = 3;
const MODEL = process.env.LFU_BACKFILL_MODEL || "claude-opus-5-5";

/* Studios this job NEVER touches, whatever the config says (12/05/2026).
   The live app_settings address_check_skip list is read on every run too. */
export const DENY = new Map<string, string>([
  ["dYwyxDQHMeVYzdEkste0", "Alluring"],
  ["bfrgIDvy4mFHwaQ2TOOq", "Yeni"],
  // address_check_skip as read 12/05/2026 (the 13 keep-out studios + Alluring + Yeni)
  ["RZdu5ClxWlbc57hINSHg", "keep-out"], ["SFopGdr4pNsTZMe1menH", "keep-out"], ["IffluIwcgfgFlS85qF1r", "keep-out"],
  ["LeJMYHktUe0ByYfmPWyx", "keep-out"], ["SUJ88dca87oS2dw4JXfr", "keep-out"], ["mU1vjOodCcTISNP1lwgw", "keep-out"],
  ["JsZvrAvAqp6TpEVtgEBc", "keep-out"], ["4W0sJ8GfobjhOQjeAxyY", "keep-out"], ["1Krihyx1GEKIMSOSYQVV", "keep-out"],
  ["udIliAWguFh5yihm45x8", "keep-out"], ["eBrwaSXxGw6w4MghCTFQ", "keep-out"], ["dlDbbBVddWDQtynIwndr", "keep-out"],
  ["MjCxQ5KcCBzbP5m43DUo", "keep-out"],
  // the 8 studios held out of the 11/28 long follow-up batch
  ["M8vTEcbolVjh7R4N1MWh", "Beauteous Brows"], ["3h7FKyJYPs5KYQI3aVXo", "Daisi"], ["xZUG5YWINqz5XwXnQ7do", "Dani.inklv"],
  ["TRi77hqF6t8ARB6blqCp", "The Brow Barn"], ["jM5i8fd0ZnnxDlTF3v2k", "Aesthetically Speaking"], ["Diyp1PZttcJC1cAx5Dzo", "Ink and Wink"],
  ["6Sx8GZuKYe7CcQLbHenq", "Brows Glow Up"], ["hOtP3U6xu3zR65717vPl", "Camileon"],
  // the Demo (tests run there by hand with "lfutest" tags, never this job)
  ["asaIf2fxizaCNJ71iywk", "Demo"],
  // owner unhappy / pausing / no automation (plan + review 12/05/2026)
  ["pYkhOKuPdDFCTUo4JcsV", "Naples Beauty"], ["snrKP5MRNQcYQJrl4lL7", "Basic Beige Brows"], ["a16SsHLzCuAeeg4sINAe", "FRAMED Brow Studio"],
  ["Aa97tQD6tQiMr26QIzpq", "Luscious Mane"], ["zSMF3qtVLCRnosjjf6UC", "Blossom Beauty"], ["ckGCT7olSu7fMmrGVNMj", "Archery Brow Bar"],
]);

// ─── Texts and tags ─────────────────────────────────────────────────────────
export type Track = "never" | "replied";
/** Days of each text, counted from sign-up (never) or from her last reply (replied). */
export const STEPS: Record<Track, number[]> = { never: [30, 45, 60, 80, 100], replied: [75, 100] };
export const tagFor = (track: Track, m: number) => (track === "never" ? `lfu older ${m}` : `lfu quiet ${m}`);
export const textName = (track: Track, m: number) => (track === "never" ? `D${m}` : `B${m}`);
/* The approved words (live A and B since 11/28/2026) — for the dry-run view
   and the proof check only; GHL sends them, never this code. */
export const TEXTS: Record<string, string> = {
  D30: "Hi {first}, when were you looking to get your {area} done? I'd be glad to help.",
  D45: "Hi {first}, want me to look for a good time for your permanent makeup? I'm happy to work around your schedule.",
  D60: "Hi {first}, I have your permanent makeup request saved here. If you came in, which days are usually easiest for you?",
  D80: "Hi {first}, my calendar's been busy, but I'd love to fit you in for permanent makeup. Is sooner or later better for you?",
  D100: "Hi {first}, I'd still love to do your {area}. When do you think you might be ready, even if it's a while from now?",
  B75: "Hi {first}, it's been busy here, but I haven't forgotten our chat about your {area}. When were you hoping to get it done?",
  B100: "Hi {first}, I kept everything you shared about your permanent makeup, so you won't have to start over. Should I see what I have open?",
};
const OUR_TEXT = /when were you looking to get your .{1,60} done\? I['’]d be glad to help|want me to look for a good time for your permanent makeup|I have your permanent makeup request saved here|my calendar['’]s been busy, but I['’]d love to fit you in|I['’]d still love to do your .{1,60}\. When do you think you might be ready|I haven['’]t forgotten our chat about|I kept everything you shared about your permanent makeup/i;

// ─── Settings ───────────────────────────────────────────────────────────────
/** One studio's N / Q copies as they were when WE read them back (R3), id + version from the GHL workflow list. */
export type Verified = { nId: string; nVersion: number; qId: string | null; qVersion: number | null; at: string };
export type LfuSettings = {
  enabled: boolean;
  studios: string[];
  cap_per_studio_day: number;
  first_day_cap: number;
  groups: Track[];
  cutoff: string;
  min_signup: string;
  grace_days: number;
  skip_dates: string[];   // "MM-DD" (every year) or "YYYY-MM-DD"
  alert_days: number;     // an upset / compliance / text-limit alert this recent (or still open) pauses the studio
  verified: Record<string, Verified>; // per studio, written only after the R3 read-back; the daily gate also matches it LIVE
  verifiedBad?: Record<string, string>; // computed, never stored: records that were dropped as malformed, with why
  startAt?: string | null;
  updatedBy?: string | null;
};
export const DEFAULTS: LfuSettings = {
  enabled: false, studios: [], cap_per_studio_day: 15, first_day_cap: 5, groups: ["never"],
  cutoff: HARD_CUTOFF, min_signup: HARD_MIN_SIGNUP, grace_days: 7,
  skip_dates: ["12-24", "12-25", "12-31", "01-01"], alert_days: 14, verified: {},
};

const LOC_RE = /^[A-Za-z0-9]{10,40}$/;
const WF_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
/** A whole number > 0; a whole-number string ("3") counts too — the live version match is still required. */
const posInt = (v: unknown) => {
  const n = typeof v === "string" && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
};
/** Why one raw verified record is unusable — null = fine. */
function verifiedProblem(loc: string, v: unknown): string | null {
  if (!LOC_RE.test(loc)) return "the key is not a location id";
  if (!v || typeof v !== "object" || Array.isArray(v)) return "the record is not an object";
  const r = v as Record<string, unknown>;
  const bad: string[] = [];
  if (!(typeof r.nId === "string" && WF_ID_RE.test(r.nId))) bad.push("nId (workflow id text)");
  if (!posInt(r.nVersion)) bad.push(`nVersion (a whole number, got ${JSON.stringify(r.nVersion ?? null)})`);
  if (!(typeof r.at === "string" && Number.isFinite(Date.parse(r.at)))) bad.push("at (an ISO time)");
  return bad.length ? `missing or bad ${bad.join(", ")}` : null;
}
/** Only well-formed records survive; a record never widens anything — the live match is still required. */
export function cleanVerified(raw: unknown): Record<string, Verified> {
  const out: Record<string, Verified> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [loc, v] of Object.entries(raw as Record<string, unknown>)) {
    if (verifiedProblem(loc, v)) continue;
    const r = v as Record<string, unknown>;
    const qId = typeof r.qId === "string" && WF_ID_RE.test(r.qId) ? r.qId : null;
    const qVersion = posInt(r.qVersion);
    out[loc] = { nId: r.nId as string, nVersion: posInt(r.nVersion)!, qId: qId && qVersion ? qId : null, qVersion: qId && qVersion ? qVersion : null, at: r.at as string };
  }
  return out;
}
/** The records cleanVerified dropped, with why (so a refusal names the real cause). */
export function verifiedProblems(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [loc, v] of Object.entries(raw as Record<string, unknown>)) {
    const p = verifiedProblem(loc, v);
    if (p && LOC_RE.test(loc)) out[loc] = p;
  }
  return out;
}

const int = (v: unknown, d: number, lo: number, hi: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
/** Safe settings: missing / junk values fall back to the defaults; the window can only get narrower. */
export function cleanSettings(raw: unknown): LfuSettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cap = int(v.cap_per_studio_day, DEFAULTS.cap_per_studio_day, 0, 50);
  const groups = (Array.isArray(v.groups) ? v.groups : DEFAULTS.groups).filter((g): g is Track => g === "never" || g === "replied");
  const cutoffMs = Date.parse(String(v.cutoff ?? ""));
  const cutoff = Number.isFinite(cutoffMs) && cutoffMs < Date.parse(HARD_CUTOFF) ? new Date(cutoffMs).toISOString() : HARD_CUTOFF;
  const minS = /^\d{4}-\d{2}-\d{2}$/.test(String(v.min_signup ?? "")) && String(v.min_signup) > HARD_MIN_SIGNUP ? String(v.min_signup) : HARD_MIN_SIGNUP;
  const skips = Array.isArray(v.skip_dates) ? v.skip_dates.map(String).filter((s) => /^(\d{4}-)?\d{2}-\d{2}$/.test(s)) : DEFAULTS.skip_dates;
  return {
    enabled: v.enabled === true,
    studios: [...new Set((Array.isArray(v.studios) ? v.studios : []).map(String).filter((s) => LOC_RE.test(s)))],
    cap_per_studio_day: cap,
    first_day_cap: Math.min(cap, int(v.first_day_cap, DEFAULTS.first_day_cap, 0, 50)),
    groups: groups.length ? [...new Set(groups)] : [],
    cutoff, min_signup: minS,
    grace_days: int(v.grace_days, DEFAULTS.grace_days, 0, 30),
    skip_dates: [...new Set([...DEFAULTS.skip_dates, ...skips])], // the holidays always stay
    alert_days: int(v.alert_days, DEFAULTS.alert_days, 0, 90),
    verified: cleanVerified(v.verified),
    verifiedBad: verifiedProblems(v.verified),
    startAt: typeof v.startAt === "string" ? v.startAt : null,
    updatedBy: typeof v.updatedBy === "string" ? v.updatedBy : null,
  };
}
export async function getLfuSettings(svc: Svc): Promise<LfuSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", LFU_KEY).maybeSingle();
  return cleanSettings(data?.value ?? null);
}

// ─── Calendar days (studio clock) ───────────────────────────────────────────
/** "YYYY-MM-DD" of `ms` on the `tz` clock. */
export function dayIn(ms: number, tz: string): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("year")}-${g("month")}-${g("day")}`;
}
const hourIn = (ms: number, tz: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(ms)));
const dayNum = (d: string) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY);
const fromNum = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => fromNum(dayNum(d) + n);
export const daysBetween = (a: string, b: string) => dayNum(b) - dayNum(a);
const weekday = (d: string) => new Date(dayNum(d) * DAY).getUTCDay(); // 0 = Sunday
const isSkipDate = (d: string, skip: readonly string[]) => skip.includes(d) || skip.includes(d.slice(5));

/** Her text days if she is tagged on `tagDay` with milestone `m`: that day, then GHL's 15/15/20/20 (or 25) day waits, Sunday → Monday. */
export function textDays(tagDay: string, track: Track, m: number): string[] {
  const steps = STEPS[track];
  const out = [tagDay];
  let d = tagDay;
  for (let k = steps.indexOf(m) + 1; k > 0 && k < steps.length; k++) {
    d = addDays(d, steps[k] - steps[k - 1]);
    if (weekday(d) === 0) d = addDays(d, 1);
    out.push(d);
  }
  return out;
}
/** A tag day: Mon–Sat, not a skip date, and none of her later texts on a skip date. */
export function tagDayOk(day: string, track: Track, m: number, skip: readonly string[]): boolean {
  return weekday(day) !== 0 && !textDays(day, track, m).some((d) => isSkipDate(d, skip));
}
export function nextTagDay(from: string, track: Track, m: number, skip: readonly string[]): string | null {
  for (let i = 0; i <= 14; i++) {
    const d = addDays(from, i);
    if (tagDayOk(d, track, m, skip)) return d;
  }
  return null;
}
export type Plan = { milestone: number; dueOn: string } | { skip: string };
/** Her next text as of `today`: the first step at or after her age; 101–107 days → the last step once, today. */
export function planNext(track: Track, anchorDay: string, today: string, skip: readonly string[]): Plan {
  const age = daysBetween(anchorDay, today);
  const steps = STEPS[track];
  let m = steps.find((s) => s >= age);
  let due: string;
  if (m == null) {
    if (age > MAX_AGE_DAYS) return { skip: `older than ${MAX_AGE_DAYS} days` };
    m = steps[steps.length - 1];
    due = today;
  } else {
    due = addDays(anchorDay, m);
  }
  const d = nextTagDay(due < today ? today : due, track, m, skip);
  if (!d) return { skip: "no tag day free of skip dates" };
  if (daysBetween(anchorDay, d) > MAX_AGE_DAYS) return { skip: `older than ${MAX_AGE_DAYS} days` };
  return { milestone: m, dueOn: d };
}

// ─── "Did she ever say no?" ─────────────────────────────────────────────────
/* Punctuation-safe: accents, apostrophes and punctuation are taken out
   first, so "No, thank you." / "No. Thank you though" / "who's this?" all
   match. Broad on purpose — a wrongly skipped lead costs one text; a texted
   "no" costs an opt-out or a complaint (review 12/05: the first list missed
   ~7% of replied leads). */
export const normText = (s: string) =>
  ` ${s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’`´]/g, "").replace(/#/g, " number ").replace(/[^a-z0-9]+/g, " ").trim()} `;
const NO_PHRASES: [RegExp, string][] = [
  [/^ stop( texting| messaging| please| it| now)? $| (please|pls|plz) stop | stop (texting|messaging|sending|contacting|calling|text|message|msg)/, "stop"],
  [/ unsubscribe | opt ?out /, "unsubscribe"],
  [/ not (really |that |very |at all )?interested | no longer (interested|need|want) | no interest /, "not interested"],
  [/ no (thanks|thank you|thank u|thx|ty|gracias) /, "no thanks"],
  [/ wrong (number|person|contact) /, "wrong number"],
  [/ who (is|s) (this|that|it) | whos (this|that) | who dis | who are you | dont know (you|who) /, "who is this"],
  [/ remove me | take me off | lose my number | leave me alone | leave me a lone | leave me be |^ remove( me)? $/, "remove me"],
  // Review 12/05 (2nd pass): cancel / never mind / all set / don't need it / I'm ok only when they END the
  // message (or stand alone) — "Cancel that, Tuesday works better", "Never mind the price, when can I come in?",
  // "Are we all set for Saturday?", "I don't need it until spring, can I book?", "Yes I'm ok" are interested.
  [/^ (please |pls |plz )?cancel( it| that| this| me| my [a-z]+)?( please| pls| plz| thanks| thank you| thx| ty)? $| (please|pls|plz) cancel( it| that| this| me| my [a-z]+)?( thanks| thank you| thx| ty)? $/, "cancel"],
  [/ never ?mind( then| thanks| thank you| thx| ty| lol| sorry)? $|^ (oh |ok |okay |no )?never ?mind (i dont|i do not|i wont|i will not|i cant|i cannot|not |no )/, "never mind"],
  [/ (im|i am) (already )?all set | all set( thanks| thank you| thx| ty| for now| now)? $/, "all set"],
  [/ (dont|do not) need (it|them|this)( done)?( anymore| any more| at all| now| right now| thanks| thank you| thx| ty)? $| (dont|do not) need (it|them|this)( done)? (anymore|any more|at all) /, "don't need it"],
  [/^ ((no|nah|nope|thanks|thank you|thx|ty|oh|but|ok|okay|actually) )*(im|i am) (ok|okay)( thanks| thank you| thx| ty| for now| now)? $/, "I'm ok"],
  [/ (dont|do not|stop|quit) (text|texting|message|messaging|contact|contacting|call|calling)( me)? /, "don't text me"],
  [/ (ill|will|going to|gonna|have to|gotta|got to|i|we|ima) pass (?!by |through |along |the )|^ pass /, "pass"],
  [/ (got|gotten|had) (them|it|my [a-z]+|mine|those|these) done (already|elsewhere|somewhere|last|recently|yesterday|this|at|by|with) | (got|gotten) (them|it|my [a-z]+|mine|those|these) done $| already (got|did|done|booked|scheduled|went|found) | did (them|it|mine|those|these) already | done already | already have (a|an|my|someone|appointment|them|it) /, "already done"],
  [/ (im|i am|were|we are|all) good( thanks| thank you| for now)? $| (im|i am|were|we are) good (thanks|thank you|for now) /, "I'm good"],
  [/ change(d)? (my|our) mind /, "changed my mind"],
  [/ (too|to|kind of|kinda|pretty|really|a bit|a little) far (?!apart)| far away | (too|to) far from /, "too far"],
  [/ by (mistake|accident) | accidentally | (was|a|my) mistake | didnt mean to /, "by mistake"],
  [/ (didnt|did not|never) (sign|signed|request|requested|ask|asked) /, "didn't sign up"],
  [/ no gracias | sera para otra | no me interesa | no estoy interesad/, "no (Spanish)"],
  [/ someone else | somewhere else | (went|going|booked|go) with (another|someone|a different) | found (another|someone) /, "went elsewhere"],
  [/ not anymore | not for me | no need /, "not for me"],
];
const BARE_NO = new Set(["no", "nope", "nah", "na", "n", "noo", "nooo", "nop", "no ty", "no thanks", "no thank you"]);

/* callStatus / callSecs: GHL TYPE_CALL messages carry meta.call = {status, duration}
   (seen live 12/05 in BeautyPros: status "completed" (duration 1–66 s) or
   "no-answer" (duration null / missing), inbound and outbound). */
export type Msg = {
  id: string; at: number; dir: "inbound" | "outbound" | ""; type: string; source: string; app: string; body: string; status: string; code: string;
  callStatus?: string; callSecs?: number | null;
};
const isEmail = (m: Msg) => /EMAIL/i.test(m.type);
const isCall = (m: Msg) => /CALL/i.test(m.type);
const isSms = (m: Msg) => /SMS/i.test(m.type);
const isReply = (m: Msg) => m.dir === "inbound" && !isEmail(m);
/** A call that connected, either way: completed / answered, or long enough to be a talk. */
export const isTalkCall = (m: Msg) =>
  isCall(m) && (["completed", "answered", "in-progress"].includes(m.callStatus || m.status) || (m.callSecs ?? 0) >= CALL_TALK_SECS);

/** The first "no" she ever wrote (any channel), or the last reply being only "no" — null = none. */
export function saidNo(msgs: Msg[]): string | null {
  const inbound = msgs.filter((m) => m.dir === "inbound" && m.body);
  for (const m of inbound) {
    const t = normText(m.body);
    for (const [re, label] of NO_PHRASES) {
      const hit = re.exec(t);
      if (hit) return `${label}: "…${t.slice(Math.max(0, hit.index - 25), hit.index + hit[0].length + 25).trim()}…"`;
    }
  }
  const last = msgs.find(isReply);
  if (last && BARE_NO.has(normText(last.body).trim())) return `last reply "${last.body.trim().slice(0, 20)}"`;
  return null;
}

// ─── Reading GHL ────────────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const H = (tok: string, version = "2021-07-28") => ({ Authorization: `Bearer ${tok}`, Version: version, Accept: "application/json", "Content-Type": "application/json" });
/** fetch that waits and retries on 429 / 5xx / network errors. Null = no answer. */
async function ghl(url: string, init: RequestInit): Promise<Response | null> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r && r.status !== 429 && r.status < 500) return r;
    if (i < 3) await sleep(2_000 * (i + 1) + Math.floor(Math.random() * 1_000));
    else return r;
  }
  return null;
}

/** Her contact (tags, DND, who made it), retried on 429 / 5xx. */
async function getContact(tok: string, contactId: string): Promise<{ kind: "ok"; c: Record<string, unknown> } | { kind: "gone" } | { kind: "error"; why: string }> {
  const r = await ghl(`${GHL}/contacts/${encodeURIComponent(contactId)}`, { headers: H(tok) });
  if (!r) return { kind: "error", why: "contact read: no answer" };
  if (r.status === 404 || r.status === 400) return { kind: "gone" };
  if (!r.ok) return { kind: "error", why: `contact read ${r.status}` };
  const j = (await r.json().catch(() => null)) as { contact?: Record<string, unknown> } | null;
  return j?.contact ? { kind: "ok", c: j.contact } : { kind: "error", why: "contact read: bad answer" };
}

const ERR_CODE = /\b(3000\d|21[0-9]{3})\b/; // the carrier / Twilio code, for the reason text only — ANY failed text skips her
/** Her whole history across channels, newest first. Null = can't read. */
async function readThread(tok: string, loc: string, contactId: string, stopBeforeMs: number): Promise<{ msgs: Msg[]; complete: boolean } | null> {
  const out: Msg[] = [];
  let cursor = "";
  for (let page = 0; page < 10; page++) {
    const r = await ghl(`${GHL}/conversations/messages/export?locationId=${encodeURIComponent(loc)}&contactId=${encodeURIComponent(contactId)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { headers: H(tok, "2021-04-15") });
    if (!r || !r.ok) return null;
    const j = (await r.json().catch(() => null)) as { messages?: Record<string, unknown>[]; nextCursor?: string | null } | null;
    if (!j) return null;
    const raw = j.messages ?? [];
    for (const m of raw) {
      const type = String(m.messageType ?? "");
      if (/ACTIVITY|COMMENT/i.test(type)) continue;
      const at = Date.parse(String(m.dateAdded ?? ""));
      if (!Number.isFinite(at)) continue;
      const dir = String(m.direction ?? "").toLowerCase();
      const meta = (m.meta ?? {}) as { marketplace?: { appName?: string }; call?: { status?: unknown; duration?: unknown } };
      const errText = `${typeof m.error === "string" ? m.error : JSON.stringify(m.error ?? "")} ${JSON.stringify(m.meta ?? "")}`;
      const secs = Number(meta.call?.duration);
      out.push({
        id: String(m.id ?? ""), at, dir: dir === "inbound" || dir === "outbound" ? dir : "", type,
        source: String(m.source ?? "").toLowerCase(), app: String(meta.marketplace?.appName ?? ""),
        body: String(m.body ?? "").trim(), status: String(m.status ?? "").toLowerCase(),
        code: errText.match(ERR_CODE)?.[1] ?? "",
        callStatus: String(meta.call?.status ?? "").toLowerCase(), callSecs: meta.call?.duration != null && Number.isFinite(secs) ? secs : null,
      });
    }
    const oldest = Math.min(...raw.map((m) => Date.parse(String(m.dateAdded ?? ""))).filter(Number.isFinite));
    if (!raw.length || !j.nextCursor || oldest < stopBeforeMs) return { msgs: out.sort((a, b) => b.at - a.at), complete: true };
    cursor = String(j.nextCursor);
  }
  return { msgs: out.sort((a, b) => b.at - a.at), complete: false };
}

/* Stages where the artist stopped, finished, or another flow has her (same
   family as ai-back-on, plus the plan's Client / Review / Manual follow-up).
   Reactivation is judged by how long ago she was moved. */
const STOP_STAGE = /later|declin|dnd|do not|deposit|session|complete|closed|star|book|appointment|confirm|show|touch|retention|annual|training|student|cancel|contract|lost|not interested|\bwon\b|paid|payment|consult|video|client|review|manual/i;
const REACTIVATION_STAGE = /reactiv/i;
type Check = { ok: true } | { ok: false; why: string; error?: boolean };

async function stageNames(tok: string, loc: string): Promise<Map<string, string> | null> {
  const r = await ghl(`${GHL}/opportunities/pipelines?locationId=${encodeURIComponent(loc)}`, { headers: H(tok) });
  if (!r || !r.ok) return null;
  const names = new Map<string, string>();
  for (const pl of (((await r.json().catch(() => ({}))) as { pipelines?: { stages?: { id: string; name: string }[] }[] }).pipelines ?? [])) for (const s of pl.stages ?? []) names.set(s.id, s.name);
  return names;
}
async function oppCheck(tok: string, loc: string, contactId: string, names: Map<string, string>, now: number): Promise<Check> {
  const r = await ghl(`${GHL}/opportunities/search?location_id=${encodeURIComponent(loc)}&contact_id=${encodeURIComponent(contactId)}`, { headers: H(tok) });
  if (!r || !r.ok) return { ok: false, why: `opportunities HTTP ${r?.status ?? 0}`, error: true };
  const opps = (((await r.json().catch(() => ({}))) as { opportunities?: { pipelineStageId?: string; status?: string; lastStageChangeAt?: string | null; updatedAt?: string }[] }).opportunities ?? []);
  for (const o of opps) {
    const status = String(o.status ?? "open").toLowerCase();
    if (status !== "open") return { ok: false, why: `opportunity ${status}` };
    const stage = names.get(String(o.pipelineStageId ?? "")) ?? "";
    if (REACTIVATION_STAGE.test(stage)) {
      const moved = Date.parse(String(o.lastStageChangeAt ?? ""));
      if (!Number.isFinite(moved)) return { ok: false, why: "stage: Reactivation (move date unknown)" };
      const ago = Math.floor((now - moved) / DAY);
      if (ago < REACTIVATION_DAYS) return { ok: false, why: `stage: Reactivation (moved ${ago} days ago)` };
      continue;
    }
    if (STOP_STAGE.test(stage)) return { ok: false, why: `stage: ${stage.replace(/[^\p{L}\p{N} ()-]/gu, "").trim()}` };
  }
  return { ok: true };
}
async function apptCheck(tok: string, contactId: string): Promise<Check> {
  const r = await ghl(`${GHL}/contacts/${encodeURIComponent(contactId)}/appointments`, { headers: H(tok) });
  if (!r || !r.ok) return { ok: false, why: `appointments HTTP ${r?.status ?? 0}`, error: true };
  const ev = (((await r.json().catch(() => ({}))) as { events?: { appointmentStatus?: string; deleted?: boolean }[] }).events ?? []);
  const real = ev.filter((e) => !e.deleted && !["cancelled", "canceled", "invalid"].includes(String(e.appointmentStatus ?? "").toLowerCase()));
  return real.length ? { ok: false, why: `appointment (${String(real[0].appointmentStatus ?? "?")})` } : { ok: true };
}

// ─── One lead: the rules ────────────────────────────────────────────────────
const STOP_TAGS = new Set([
  "fanbasis buyer", "deposit collected", "onebox-booked", "booked", "goodbye sent", "declining", "stop nurturing",
  "ai off", "ai talking", "reactivation running", "win back", "stop", "dnd", "opt-out", "opt out", "opted out",
  "do not contact", "do-not-contact", "wrong number", "not interested", "unsubscribed", AI_HANDOFF_TAG,
]);
/** Why her contact (tags, DND, phone, who made it) rules her out — null = go on. */
export function contactStop(c: Record<string, unknown>): string | null {
  const tags = lowerTags(c);
  if (!tags.includes("(v3)") && !tags.includes("onebox-survey")) return "not a B2C lead (no (v3) / onebox-survey tag)";
  const lfu = tags.find((t) => /^lfu|lfutest/.test(t));
  if (lfu) return `tag: ${lfu}`;
  const stop = tags.find((t) => STOP_TAGS.has(t));
  if (stop) return `tag: ${stop}`;
  const react = tags.find((t) => t.includes("reactivation"));
  if (react) return `tag: ${react}`;
  if (tags.some((t) => /\btest\b/.test(t))) return "test tag";
  const smsSt = String(((c.dndSettings as Record<string, { status?: string } | undefined> | undefined)?.SMS?.status) ?? "").toLowerCase();
  if (c.dnd === true || (!!smsSt && smsSt !== "inactive")) return "do not disturb";
  if (!String(c.phone ?? "").trim()) return "no phone";
  const name = `${String(c.firstName ?? "")} ${String(c.lastName ?? "")} ${String(c.contactName ?? "")}`;
  if (/\btest/i.test(name)) return "test name";
  const by = String((c.createdBy as { source?: string } | undefined)?.source ?? "").toUpperCase();
  if (by === "MOBILE_USER" || by === "WEB_USER") return "added by hand";
  if (/IMPORT|CSV|BULK/.test(by)) return "imported";
  return null;
}

export type Facts = { track: Track; lastInboundAt: number | null; lastMsgId: string };
/** What her history says. skip = a lasting reason; later = wait (tag time only). */
export function threadFacts(msgs: Msg[], o: { now: number; dateAdded: number; cutoffMs: number; markAt: number | null; markWhy?: string | null; quietCheck: boolean }):
  { kind: "ok"; facts: Facts } | { kind: "skip"; why: string; saidNo?: string; track?: Track } | { kind: "later"; why: string } {
  const no = saidNo(msgs);
  if (no) return { kind: "skip", why: "said no", saidNo: no };
  const lastSms = msgs.find((m) => m.dir === "outbound" && isSms(m));
  if (lastSms && ["failed", "undelivered"].includes(lastSms.status)) return { kind: "skip", why: `last text failed (${lastSms.code || lastSms.status})` };
  // A phone talk (either way) is contact we can't read: she is not "never replied", and a "no" said on the phone is unseen.
  const talk = msgs.find(isTalkCall);
  if (talk) {
    // Stats label only (she is skipped either way): any inbound text / DM / call of hers = "replied", as for the tracks below.
    const reached = msgs.some(isReply);
    return { kind: "skip", why: `phone_contact (${talk.dir || "?"} call ${talk.callStatus || talk.status || "?"}${talk.callSecs != null ? ` ${talk.callSecs}s` : ""} ${new Date(talk.at).toISOString().slice(0, 10)})`, track: reached ? "replied" : "never" };
  }
  const ownFlowEnds = Math.max(o.cutoffMs, o.dateAdded + NURTURE_DAYS * DAY);
  const auto = msgs.find((m) => m.dir === "outbound" && !isEmail(m) && m.at >= ownFlowEnds && AUTOMATED_SOURCES.includes(m.source));
  if (auto) return { kind: "skip", why: "automated text after her own nurture (re-sign-up or another flow has her)" };
  const lastReply = msgs.find(isReply);
  if (lastReply) {
    // No mark workflow, or more than one: the replied cutoff is unknown → she waits (no row; read again on the next build).
    if (o.markAt == null || o.markWhy) return { kind: "later", why: `replied track refused: ${o.markWhy || "the studio has no 'AI talking - mark' workflow"}` };
    if (lastReply.at >= o.markAt) return { kind: "skip", why: "replied after 11/26 — the live Went Quiet has her" };
  }
  if (o.quietCheck) {
    const recent = msgs.find((m) => !isEmail(m) && m.dir !== "" && o.now - m.at < QUIET_DAYS * DAY);
    if (recent) return { kind: "later", why: `${recent.dir === "inbound" ? "she wrote" : isCall(recent) ? "a call" : "a text"} in the last ${QUIET_DAYS} days` };
  }
  return { kind: "ok", facts: { track: lastReply ? "replied" : "never", lastInboundAt: lastReply?.at ?? null, lastMsgId: msgs[0]?.id ?? "" } };
}

// ─── The model's read (replied leads only) ──────────────────────────────────
const SYSTEM = `You read a text-message thread between a permanent-makeup (PMU) studio and a lead. Studio senders are labeled AI (the studio's AI assistant), ARTIST (a person at the studio) or AUTO (automated messages).
The lead replied at some point, then went quiet for months. We are about to send her ONE friendly follow-up from the studio, e.g. "Hi <name>, it's been busy here, but I haven't forgotten our chat about your eyebrows. When were you hoping to get it done?". If she answers, the AI takes over.
Answer send=false if there is ANY sign that:
- she said no, not interested, pass, stop, wrong number, "who is this", or that she signed up by mistake;
- she already got it done (here or elsewhere), booked or paid somewhere, or found another artist;
- it is not a fit (too far, cannot afford and closed it, wants a service the studio does not offer, under age, medical reason);
- she is an existing client (aftercare, touch-up after a session, a past appointment);
- she was rude, complained or threatened;
- the studio closed the conversation on purpose, or moved it to a call / DM / in person;
- the thread is confusing, or the follow-up would sound strange after the last messages.
Answer send=true only when she is a prospective client who showed interest or asked something, and the chat simply stopped.
When unsure → send=false.
Also say whether the LEAD writes in English ("english": false when her own messages are mostly another language) — the follow-up is English only.
Reply with JSON only: {"send": true|false, "verdict": "ok"|"declined"|"already_done"|"not_a_fit"|"existing_client"|"closed"|"unclear", "english": true|false, "why": "<at most 12 plain words>"}`;

function threadText(msgs: Msg[]): string {
  return [...msgs].reverse().filter((m) => !isEmail(m)).slice(-40).map((m) => {
    const when = new Date(m.at).toISOString().slice(0, 10);
    const who = m.dir === "inbound" ? "LEAD" : /closebot/i.test(m.app) ? "AI" : m.app || AUTOMATED_SOURCES.includes(m.source) ? "AUTO" : "ARTIST";
    const body = isCall(m) ? `(phone call, ${m.callStatus || m.status || "?"})` : (m.body || "(no text)").replace(/\s+/g, " ").slice(0, 400);
    return `[${when}] ${who}: ${body}`;
  }).join("\n");
}
export type Verdict = { send: boolean; verdict: string; english: boolean; why: string };
async function modelSays(client: Anthropic, msgs: Msg[]): Promise<Verdict | null> {
  try {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 1500,
      system: SYSTEM,
      messages: [{ role: "user", content: `Thread (oldest first):\n${threadText(msgs)}\n\nShould we send the follow-up? JSON only.` }],
      betas: ["server-side-fallback-2026-07-01"],
      ...({ fallbacks: "default", output_config: { effort: "low" } } as Record<string, unknown>),
    });
    if (res.stop_reason === "refusal") return null;
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]) as { send?: unknown; verdict?: unknown; english?: unknown; why?: unknown };
    if (typeof j.send !== "boolean") return null;
    return { send: j.send, verdict: String(j.verdict ?? (j.send ? "ok" : "unclear")).slice(0, 30), english: j.english !== false, why: String(j.why ?? "").slice(0, 120) };
  } catch {
    return null;
  }
}
const verdictText = (v: Verdict) => `${v.send && v.english ? "send" : "no"}: ${v.verdict}${v.english ? "" : " (not English)"} — ${v.why}`.slice(0, 200);
const verdictSays = (s: string | null | undefined) => (s ? s.startsWith("send:") : null);

// ─── Studios ────────────────────────────────────────────────────────────────
type Studio = {
  loc: string; name: string; tok: string; tz: string;
  markAt: number | null; markWhy: string | null; // replied cutoff; markWhy set = the replied track is refused here
  nOk: boolean; qOk: boolean; stages: Map<string, string>;
  poolSince: number | null;                      // recycled pool sub-account: only contacts added from this moment
};
type Gate = { ok: Studio[]; refused: Record<string, string>; warnings: Record<string, string> };

/** Every no-automation list, by key (which list has the studio). Null = one of them can't be read → refuse all. */
async function noAutoLists(svc: Svc): Promise<Map<string, string> | null> {
  const { data, error } = await svc.from("app_settings").select("key, value").in("key", [...NO_AUTO_KEYS]);
  if (error || !data) return null;
  const byLoc = new Map<string, string>();
  for (const key of NO_AUTO_KEYS) {
    const row = (data as { key: string; value: unknown }[]).find((r) => r.key === key);
    if (!row || !Array.isArray(row.value)) return null; // missing or not a list = unreadable
    for (const loc of row.value as unknown[]) if (!byLoc.has(String(loc))) byLoc.set(String(loc), key);
  }
  return byLoc;
}

/** Dashboard blasts (blast_jobs) at these studios, not cancelled, sent in the last 14 days or set for any later time
    (its recipients were frozen when it was scheduled — a lead tagged before it sends would get both). Null = unreadable. */
async function blastsNear(svc: Svc, locs: string[], now: number): Promise<Map<string, string> | null> {
  if (!locs.length) return new Map();
  const { data, error } = await svc.from("blast_jobs").select("location_id, status, send_at, created_at").in("location_id", locs).neq("status", "cancelled").limit(5000);
  if (error || !data) return null;
  const out = new Map<string, string>();
  for (const b of data as { location_id: string; status: string | null; send_at: string | null; created_at: string | null }[]) {
    const at = Date.parse(String(b.send_at ?? b.created_at ?? ""));
    if (!Number.isFinite(at)) { out.set(b.location_id, `blast (${b.status ?? "?"}) with no send time`); continue; }
    if (at >= now - BLAST_BACK_DAYS * DAY) out.set(b.location_id, `blast (${b.status ?? "?"}) ${new Date(at).toISOString().slice(0, 10)}`);
  }
  return out;
}

/** Recycled pool sub-accounts: loc → the moment the studio got it. Null = unreadable. A pool row without used_at → NaN (refused). */
async function poolSince(svc: Svc, locs: string[]): Promise<Map<string, number> | null> {
  if (!locs.length) return new Map();
  const { data, error } = await svc.from("pool_accounts").select("location_id, used_at").in("location_id", locs);
  if (error || !data) return null;
  return new Map((data as { location_id: string; used_at: string | null }[]).map((r) => [r.location_id, Date.parse(String(r.used_at ?? ""))]));
}

type Wf = { id?: string; name?: string; status?: string; version?: number | string; createdAt?: string };
const N_NAME = /older leads.*never answered/i;
const Q_NAME = /older leads.*went quiet/i;
/** The copy WE read back (id + version) is the one live now: same id, the right name, published, same version. Null = ok. */
export function copyMismatch(wfs: Wf[], which: "N" | "Q", id: string | null, version: number | null): string | null {
  if (!id || !version) return `no verified ${which} copy in lfu_backfill.verified`;
  const w = wfs.find((x) => x.id === id);
  if (!w) return `verified ${which} copy ${id} not in the live workflow list`;
  if (!(which === "N" ? N_NAME : Q_NAME).test(String(w.name ?? ""))) return `verified ${which} copy ${id} is not named "Older Leads … ${which === "N" ? "Never Answered" : "Went Quiet"}"`;
  if (String(w.status ?? "").toLowerCase() !== "published") return `${which} copy ${id} is ${String(w.status ?? "?")}, not published`;
  if (Number(w.version) !== version) return `${which} copy ${id} changed after the read-back (live version ${String(w.version ?? "?")}, verified ${version})`;
  return null;
}

/* Studios that may be read (build) or tagged (daily). Every refusal says why. */
async function gateStudios(svc: Svc, locs: string[], s: LfuSettings, now: number, mode: "build" | "daily", assumeCopies = false): Promise<Gate> {
  const g: Gate = { ok: [], refused: {}, warnings: {} };
  const warn = (loc: string, w: string) => { g.warnings[loc] = g.warnings[loc] ? `${g.warnings[loc]}; ${w}` : w; };
  const noAuto = await noAutoLists(svc);
  const blasts = await blastsNear(svc, locs, now);
  const pool = await poolSince(svc, locs);
  const dir = await loadDirectory(svc).catch(() => null);
  const { data: cbRow } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
  const cb = (cbRow?.value ?? null) as CbClients | null;
  const cbFresh = !!cb?.at && now - Date.parse(cb.at) < CB_FRESH_MS;
  const cbOn = new Set((cb?.clients ?? []).filter((r) => r.loc && r.s === "on").map((r) => r.loc as string));
  const since = new Date(now - s.alert_days * DAY).toISOString();
  const { data: alerts, error: alertErr } = await svc.from("alerts").select("type, status, created_at, title, meta")
    .in("type", ["upset_client", "compliance_text", "sms_limit"]).or(`status.in.(open,waiting),created_at.gte.${since}`).limit(2000);
  for (const loc of locs) {
    if (DENY.has(loc)) { g.refused[loc] = `on the hard deny list (${DENY.get(loc)})`; continue; }
    if (!noAuto) { g.refused[loc] = `a no-automation list (${NO_AUTO_KEYS.join(", ")}) can't be read`; continue; }
    if (noAuto.has(loc)) { g.refused[loc] = `on the no-automation list ${noAuto.get(loc)}`; continue; }
    if (!pool) { g.refused[loc] = "pool_accounts can't be read"; continue; }
    const poolAt = pool.get(loc);
    if (poolAt !== undefined && !Number.isFinite(poolAt)) { g.refused[loc] = "a pool sub-account with no hand-over date (pool_accounts.used_at)"; continue; }
    if (!blasts) {
      if (mode === "daily") { g.refused[loc] = "blast_jobs can't be read"; continue; }
      warn(loc, "blast_jobs can't be read");
    } else if (blasts.has(loc)) {
      if (mode === "daily") { g.refused[loc] = `dashboard ${blasts.get(loc)} — no older-lead tags while a blast is scheduled or within ${BLAST_BACK_DAYS} days after it`; continue; }
      warn(loc, `dashboard ${blasts.get(loc)}`);
    }
    if (!dir) { g.refused[loc] = "Clients Master can't be read"; continue; }
    const cm = dir.v3.find((c) => c.locationId === loc);
    if (!cm || cm.status.toLowerCase() !== "live") { g.refused[loc] = "not Live V3 on Clients Master"; continue; }
    if (!cbFresh) { g.refused[loc] = `the daily CloseBot check is missing or older than 3 days (${cb?.at ?? "none"})`; continue; }
    if (!cbOn.has(loc)) { g.refused[loc] = "CloseBot is not ON (the AI must answer replies)"; continue; }
    const name = cm.business;
    if (alertErr) {
      if (mode === "daily") { g.refused[loc] = "alerts can't be read"; continue; }
      warn(loc, "alerts can't be read");
    } else {
      const hit = (alerts ?? []).find((a) => {
        const m = (a.meta ?? {}) as Record<string, unknown>;
        const biz = String(m.business_name ?? m.business ?? "");
        return m.location_id === loc || (!!biz && normBiz(biz) === normBiz(name)) || String(a.title ?? "").includes(`(${name})`);
      });
      if (hit) {
        const why = `${hit.type} alert ${String(hit.created_at).slice(0, 10)} (${hit.status})`;
        if (mode === "daily") { g.refused[loc] = `${name}: ${why}`; continue; }
        warn(loc, why);
      }
    }
    const tok = (await getAppLocationToken(loc)).token;
    if (!tok) { g.refused[loc] = `${name}: no GHL token`; continue; }
    let tz = "";
    for (let i = 0; !tz && i < 3; i++) { tz = await locationTimezone(loc, tok); if (!tz) await sleep(1_500 * (i + 1)); }
    if (!tz) { g.refused[loc] = `${name}: time zone unreadable`; continue; }
    const wr = await ghl(`${GHL}/workflows/?locationId=${encodeURIComponent(loc)}`, { headers: H(tok) });
    if (!wr || !wr.ok) { g.refused[loc] = `${name}: workflows unreadable (HTTP ${wr?.status ?? 0})`; continue; }
    const wfs = (((await wr.json().catch(() => ({}))) as { workflows?: Wf[] }).workflows ?? []);
    // The replied cutoff: the "AI talking - mark" workflow's createdAt. None, or more than one → the replied track is refused here.
    const marks = wfs.filter((w) => /ai talking - mark when she texts/i.test(String(w.name ?? "")));
    const markTimes = marks.map((w) => Date.parse(String(w.createdAt ?? "")));
    const markAt = markTimes.length && markTimes.every(Number.isFinite) ? Math.min(...markTimes) : null;
    const markWhy = !marks.length ? "the studio has no 'AI talking - mark' workflow"
      : marks.length > 1 ? `${marks.length} 'AI talking - mark' workflows (cutoff unclear)`
      : markAt == null ? "the 'AI talking - mark' workflow has no createdAt" : null;
    if (markWhy) warn(loc, `replied track refused: ${markWhy}`);
    // Daily: the N (and Q, when the replied group is on) copy WE read back must be the one live now.
    let nOk = false, qOk = false;
    if (assumeCopies) { nOk = true; qOk = !markWhy; } // dry test scripts only
    else if (mode === "daily") {
      const v = s.verified[loc];
      if (!v) {
        const bad = s.verifiedBad?.[loc];
        g.refused[loc] = bad ? `${name}: the verified-copy record (lfu_backfill.verified) is malformed — ${bad}` : `${name}: no verified-copy record (lfu_backfill.verified) — written only after the R3 read-back`;
        continue;
      }
      const nBad = copyMismatch(wfs, "N", v.nId, v.nVersion);
      if (nBad) { g.refused[loc] = `${name}: ${nBad}`; continue; }
      nOk = true;
      if (s.groups.includes("replied")) {
        const qBad = copyMismatch(wfs, "Q", v.qId, v.qVersion);
        if (qBad) { g.refused[loc] = `${name}: ${qBad}`; continue; }
        qOk = !markWhy;
      }
    }
    const stages = await stageNames(tok, loc);
    if (!stages) { g.refused[loc] = `${name}: pipelines unreadable`; continue; }
    g.ok.push({ loc, name, tok, tz, markAt, markWhy, nOk, qOk, stages, poolSince: poolAt ?? null });
  }
  return g;
}

const last10 = (p: unknown) => String(p ?? "").replace(/\D/g, "").slice(-10);
/** Contact ids / phones of sign-ups at this studio after the cutoff (they are already in the live long follow-up):
    one-box rows, plus every contact added after the cutoff in the synced ghl_contacts copy (any other path —
    review 12/05, 2nd pass; the copy syncs daily, and the one-box rows cover the newest). Null = unreadable. */
async function signedUpAgain(svc: Svc, loc: string, cutoff: string): Promise<{ ids: Set<string>; phones: Set<string> } | null> {
  const ids = new Set<string>(), phones = new Set<string>();
  const addPhone = (v: unknown) => { const d = last10(v); if (d.length === 10) phones.add(d); };
  for (let p = 0; ; p += 1000) {
    const { data, error } = await svc.from("onebox_leads").select("ghl_contact_id, phone").eq("location_id", loc).gt("created_at", cutoff).order("id").range(p, p + 999);
    if (error) return null;
    for (const r of (data ?? []) as { ghl_contact_id: string | null; phone: string | null }[]) {
      if (r.ghl_contact_id) ids.add(r.ghl_contact_id);
      addPhone(r.phone);
    }
    if (!data || data.length < 1000) break;
  }
  for (let p = 0; ; p += 1000) {
    const { data, error } = await svc.from("ghl_contacts").select("id, phone").eq("location_id", loc).gt("date_added", cutoff).order("id").range(p, p + 999);
    if (error) return null;
    for (const r of (data ?? []) as { id: string; phone: string | null }[]) addPhone(r.phone);
    if (!data || data.length < 1000) break;
  }
  return { ids, phones };
}

/* The full read of one lead — the same rules at build and at tag time. */
export type Decide =
  | { kind: "plan"; track: Track; milestone: number; dueOn: string; anchorOn: string; dateAdded: number; lastInboundAt: number | null; first: string; age: number; verdict: string | null; verdictMsg: string | null }
  | { kind: "skip"; why: string; track?: Track; saidNo?: string; verdict?: string; verdictMsg?: string; dateAdded?: number; lastInboundAt?: number | null }
  | { kind: "later"; why: string }
  | { kind: "error"; why: string };
type Ctx = { st: Studio; s: LfuSettings; now: number; today: string; again: { ids: Set<string>; phones: Set<string> }; client: Anthropic | null; judge: boolean; quietCheck: boolean };

async function decideLead(ctx: Ctx, c0: Record<string, unknown>, cached?: { verdict: string | null; verdictMsg: string | null }): Promise<Decide> {
  const { st, s, now, today } = ctx;
  let c = c0;
  const contactId = String(c.id ?? "");
  const dateAdded = Date.parse(String(c.dateAdded ?? ""));
  if (!Number.isFinite(dateAdded)) return { kind: "skip", why: "no sign-up date" };
  if (dateAdded < Date.parse(`${s.min_signup}T00:00:00Z`) || dateAdded > Date.parse(s.cutoff)) return { kind: "skip", why: "signed up outside the window" };
  if (st.poolSince != null && dateAdded < st.poolSince) return { kind: "skip", why: "added before the studio got this pool sub-account", dateAdded };
  let stop = contactStop(c);
  if (stop) return { kind: "skip", why: stop, dateAdded };
  // The contact search leaves out who made the contact — read her full contact once (build), the cron already has it.
  if (!("createdBy" in c)) {
    const cr = await getContact(st.tok, contactId);
    if (cr.kind === "gone") return { kind: "skip", why: "contact deleted", dateAdded };
    if (cr.kind === "error") return { kind: "error", why: cr.why };
    c = { ...c, ...cr.c };
    stop = contactStop(c);
    if (stop) return { kind: "skip", why: stop, dateAdded };
  }
  if (ctx.again.ids.has(contactId)) return { kind: "skip", why: "signed up again after the cutoff", dateAdded };
  if (ctx.again.phones.has(last10(c.phone))) return { kind: "skip", why: "signed up again after the cutoff (same phone, newer contact)", dateAdded };

  const h = await readThread(st.tok, st.loc, contactId, dateAdded - DAY);
  if (!h) return { kind: "error", why: "messages unreadable" };
  if (!h.complete) return { kind: "skip", why: "history too long to read", dateAdded };
  const tf = threadFacts(h.msgs, { now, dateAdded, cutoffMs: Date.parse(s.cutoff), markAt: st.markAt, markWhy: st.markWhy, quietCheck: ctx.quietCheck });
  if (tf.kind === "later") return tf;
  if (tf.kind === "skip") return { ...tf, dateAdded };
  const f = tf.facts;

  const opp = await oppCheck(st.tok, st.loc, contactId, st.stages, now);
  if (!opp.ok) return opp.error ? { kind: "error", why: opp.why } : { kind: "skip", why: opp.why, track: f.track, dateAdded, lastInboundAt: f.lastInboundAt };
  const ap = await apptCheck(st.tok, contactId);
  if (!ap.ok) return ap.error ? { kind: "error", why: ap.why } : { kind: "skip", why: ap.why, track: f.track, dateAdded, lastInboundAt: f.lastInboundAt };

  const anchorOn = dayIn(f.track === "never" ? dateAdded : f.lastInboundAt!, st.tz);
  const plan = planNext(f.track, anchorOn, today, s.skip_dates);
  if ("skip" in plan) return { kind: "skip", why: plan.skip, track: f.track, dateAdded, lastInboundAt: f.lastInboundAt };

  // Replied leads: a model reads the thread (cached while the thread is unchanged). No verdict → no tag.
  let verdict = cached?.verdictMsg === f.lastMsgId ? cached?.verdict ?? null : null;
  let verdictMsg = verdict ? f.lastMsgId : null;
  if (f.track === "replied" && !verdict && ctx.judge && ctx.client) {
    const v = await modelSays(ctx.client, h.msgs);
    if (!v) return { kind: "error", why: "model gave no answer" };
    verdict = verdictText(v);
    verdictMsg = f.lastMsgId;
  }
  if (f.track === "replied" && verdictSays(verdict) === false) {
    return { kind: "skip", why: "model: no", track: f.track, verdict: verdict!, verdictMsg: verdictMsg!, dateAdded, lastInboundAt: f.lastInboundAt };
  }
  return {
    kind: "plan", track: f.track, milestone: plan.milestone, dueOn: plan.dueOn, anchorOn, dateAdded, lastInboundAt: f.lastInboundAt,
    first: firstName(String(c.firstName ?? ""), String(c.contactName ?? "")), age: daysBetween(anchorOn, today), verdict, verdictMsg,
  };
}

// ─── Rows ───────────────────────────────────────────────────────────────────
type Row = {
  id?: number; loc: string; contact_id: string; track: Track | null; date_added: string | null; last_inbound_at: string | null;
  anchor_on: string | null; milestone: number | null; tag: string | null; due_on: string | null; status: "planned" | "tagged" | "skipped" | "expired";
  reason: string | null; said_no_reason: string | null; model_verdict: string | null; model_msg_id: string | null; attempts: number;
  tagged_at: string | null; text_at: string | null; replied_at: string | null; ai_answered_at: string | null;
  phone10: string | null; // last 10 digits of her phone: one tag per number per studio
  tag_try_at: string | null; // last tag POST with an unknown outcome (5xx / timeout): it may have gone through — counts toward that day's cap
};
const iso = (ms: number | null | undefined) => (ms != null && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const isMissingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(String(e.message ?? "")));

function rowFrom(loc: string, contactId: string, d: Decide, phone10: string | null): Row | null {
  const base: Row = {
    loc, contact_id: contactId, track: null, date_added: null, last_inbound_at: null, anchor_on: null, milestone: null, tag: null, due_on: null,
    status: "skipped", reason: null, said_no_reason: null, model_verdict: null, model_msg_id: null, attempts: 0,
    tagged_at: null, text_at: null, replied_at: null, ai_answered_at: null, phone10, tag_try_at: null,
  };
  if (d.kind === "plan") {
    return { ...base, track: d.track, date_added: iso(d.dateAdded), last_inbound_at: iso(d.lastInboundAt), anchor_on: d.anchorOn, milestone: d.milestone,
      tag: tagFor(d.track, d.milestone), due_on: d.dueOn, status: "planned", model_verdict: d.verdict, model_msg_id: d.verdictMsg };
  }
  if (d.kind === "skip") {
    return { ...base, track: d.track ?? null, date_added: iso(d.dateAdded), last_inbound_at: iso(d.lastInboundAt ?? null), reason: d.why.slice(0, 200),
      said_no_reason: d.saidNo ?? null, model_verdict: d.verdict ?? null, model_msg_id: d.verdictMsg ?? null };
  }
  return null; // later / error: no row, read again next time
}

const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
const reasonKey = (why: string) => why.replace(/\s*\(.*\)$/, "").replace(/^stage: .*/, "stage").replace(/^last text failed.*/, "last text failed").slice(0, 60);

async function searchContacts(tok: string, loc: string, s: LfuSettings, page: number): Promise<{ contacts: Record<string, unknown>[]; total: number } | null> {
  const r = await ghl(`${GHL}/contacts/search`, {
    method: "POST", headers: H(tok),
    body: JSON.stringify({
      locationId: loc, page, pageLimit: 100,
      filters: [{ field: "dateAdded", operator: "range", value: { gte: `${s.min_signup}T00:00:00.000Z`, lte: s.cutoff } }],
      sort: [{ field: "dateAdded", direction: "asc" }],
    }),
  });
  if (!r || !r.ok) return null;
  const j = (await r.json().catch(() => null)) as { contacts?: Record<string, unknown>[]; total?: number } | null;
  return j ? { contacts: j.contacts ?? [], total: Number(j.total ?? 0) } : null;
}

async function pool<T>(items: T[], n: number, stop: () => boolean, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length && !stop()) {
      const x = items[i++];
      await fn(x);
    }
  }));
}

// ─── BUILD ──────────────────────────────────────────────────────────────────
export type BuildSample = { first: string; track: Track; age: number; firstText: string; dueOn: string };
export type BuildResult = {
  dryRun: boolean; studio: string; locationId: string; refused?: string; warning?: string; tableMissing?: boolean;
  contacts: number; alreadyBuilt: number; read: number; written: number; complete: boolean; remaining: number;
  planned: Record<Track, Record<string, number>>; skipped: Record<string, number>; errors: string[];
  notJudged: number; samples: BuildSample[];
  waiting: number; note?: string; // leads with no row yet ("later"): read again on every build until the reason clears
};

/* One studio, read-only in GHL. dryRun → nothing written anywhere. */
export async function runLfuBuild(svc: Svc, o: {
  locationId: string; dryRun?: boolean; judge?: boolean; now?: Date; budgetMs?: number;
  onDecision?: (contactId: string, d: Decide, phone10: string | null) => void; // test scripts only: see every decision
}): Promise<BuildResult> {
  const started = Date.now();
  const now = (o.now ?? new Date()).getTime();
  const dryRun = !!o.dryRun;
  const s = await getLfuSettings(svc);
  const res: BuildResult = {
    dryRun, studio: o.locationId, locationId: o.locationId, contacts: 0, alreadyBuilt: 0, read: 0, written: 0, complete: false, remaining: 0,
    planned: { never: {}, replied: {} }, skipped: {}, errors: [], notJudged: 0, samples: [], waiting: 0,
  };
  const gate = await gateStudios(svc, [o.locationId], s, now, "build");
  const st = gate.ok[0];
  if (!st) { res.refused = gate.refused[o.locationId] ?? "refused"; return res; }
  res.studio = st.name;
  if (gate.warnings[o.locationId]) res.warning = gate.warnings[o.locationId];
  const again = await signedUpAgain(svc, st.loc, s.cutoff);
  if (!again) { res.errors.push("sign-ups after the cutoff unreadable (onebox_leads / ghl_contacts)"); return res; }

  const done = new Set<string>();
  for (let p = 0; ; p += 1000) {
    const { data, error } = await svc.from(TABLE).select("contact_id").eq("loc", st.loc).range(p, p + 999);
    if (isMissingTable(error)) { res.tableMissing = true; if (!dryRun) { res.errors.push(`${TABLE} table missing (supabase/lfu-backfill.sql)`); return res; } break; }
    if (error) { res.errors.push(error.message); return res; }
    for (const r of (data ?? []) as { contact_id: string }[]) done.add(r.contact_id);
    if (!data || data.length < 1000) break;
  }

  const all: Record<string, unknown>[] = [];
  for (let page = 1; page <= 100; page++) {
    const r = await searchContacts(st.tok, st.loc, s, page);
    if (!r) { res.errors.push(`contact search failed (page ${page})`); return res; }
    all.push(...r.contacts);
    if (r.contacts.length < 100) break;
  }
  res.contacts = all.length;
  const todo = all.filter((c) => !done.has(String(c.id ?? "")));
  res.alreadyBuilt = all.length - todo.length;
  // One contact per phone number in this studio: the newest sign-up keeps it, the others are skipped.
  const newestByPhone = new Map<string, { id: string; at: number }>();
  for (const c of all) {
    const p = last10(c.phone), id = String(c.id ?? ""), at = Date.parse(String(c.dateAdded ?? ""));
    if (p.length !== 10) continue;
    const cur = newestByPhone.get(p);
    if (!cur || at > cur.at || (at === cur.at && id > cur.id)) newestByPhone.set(p, { id, at: Number.isFinite(at) ? at : 0 });
  }

  const client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 }) : null;
  const judge = !!client && (!!o.judge || s.groups.includes("replied"));
  const ctx: Ctx = { st, s, now, today: dayIn(now, st.tz), again, client, judge, quietCheck: false };
  const budget = o.budgetMs ?? BUDGET_MS;
  const rows: Row[] = [];
  const flush = async () => {
    if (dryRun || !rows.length) return;
    const batch = rows.splice(0, rows.length);
    const { error } = await svc.from(TABLE).upsert(batch, { onConflict: "loc,contact_id", ignoreDuplicates: true });
    if (error) res.errors.push(`write: ${error.message}`); else res.written += batch.length;
  };
  let processed = 0;
  const pool10: BuildSample[] = [];
  await pool(todo, 3, () => Date.now() - started > budget, async (c) => { // ~5 GHL reads per lead; GHL allows ~100 per 10 s per sub-account
    const id = String(c.id ?? "");
    const p10 = last10(c.phone);
    const newer = p10.length === 10 ? newestByPhone.get(p10) : undefined;
    let d: Decide;
    if (newer && newer.id !== id) {
      d = { kind: "skip", why: "dedupe (same phone as a newer contact in this studio)", dateAdded: Date.parse(String(c.dateAdded ?? "")) };
    } else {
      try { d = await decideLead(ctx, c); } catch (e) { d = { kind: "error", why: e instanceof Error ? e.message : String(e) }; }
    }
    processed++;
    res.read++;
    o.onDecision?.(id, d, p10.length === 10 ? p10 : null);
    if (d.kind === "plan") {
      const name = textName(d.track, d.milestone);
      bump(res.planned[d.track], name);
      if (d.track === "replied" && !d.verdict) res.notJudged++;
      if (s.groups.includes(d.track) && pool10.length < 5000) pool10.push({ first: d.first, track: d.track, age: d.age, firstText: name, dueOn: d.dueOn });
    } else if (d.kind === "skip") bump(res.skipped, reasonKey(d.why));
    else if (d.kind === "later") { res.waiting++; bump(res.skipped, `later: ${d.why}`); } // replied leads where the replied track is refused (no / 2+ mark workflows)
    else { bump(res.skipped, "error"); if (res.errors.length < 20) res.errors.push(`${id}: ${d.why}`); }
    const row = rowFrom(st.loc, id, d, p10.length === 10 ? p10 : null);
    if (row) rows.push(row);
    if (rows.length >= 100) await flush();
  });
  await flush();
  // 10 samples spread over the first texts (round robin), so every group shows.
  const byText = new Map<string, BuildSample[]>();
  for (const x of pool10) byText.set(x.firstText, [...(byText.get(x.firstText) ?? []), x]);
  for (let i = 0; res.samples.length < 10 && i < 10; i++) for (const list of byText.values()) if (list[i] && res.samples.length < 10) res.samples.push(list[i]);
  res.remaining = todo.length - processed;
  res.complete = res.remaining === 0 && !Object.keys(res.skipped).some((k) => k === "error");
  // complete = nothing left to read THIS time; the waiting leads have no row, so every later build reads them again (GHL reads only).
  if (res.waiting) res.note = `${res.waiting} leads wait with no row (see the "later: …" reasons) — every build reads them again until that clears`;
  return res;
}

// ─── DAILY ──────────────────────────────────────────────────────────────────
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

/** POST one tag — the job's ONLY write to GHL. Never throws.
    unknown = it may have gone through (timeout, network error, HTTP 5xx): the cap slot stays taken
    and the next run finds the tag on her contact. 429 = refused, nothing happened (the caller retries once). */
export type TagTry = { ok: boolean; status: number; unknown: boolean; error: string | null };
async function addTag(tok: string, contactId: string, tag: string): Promise<TagTry> {
  try {
    const r = await fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}/tags`, {
      method: "POST", headers: H(tok), body: JSON.stringify({ tags: [tag] }), signal: AbortSignal.timeout(20_000),
    });
    if (r.ok) return { ok: true, status: r.status, unknown: false, error: null };
    return { ok: false, status: r.status, unknown: r.status >= 500, error: `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}` };
  } catch (e) {
    return { ok: false, status: 0, unknown: true, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The tag with the 429 rule: a 429 means nothing happened → wait 4–6 s and try once more (only if the job is still on).
    "off" = switched off before the retry; "rate_limited" = 429 twice (not a failed try); "unknown" = may have gone through. */
export async function tryTag(post: () => Promise<TagTry>, stillOn: () => Promise<boolean>, wait: (ms: number) => Promise<void> = sleep):
  Promise<{ outcome: "tagged" | "off" | "rate_limited" | "unknown" | "failed"; t: TagTry }> {
  let t = await post();
  if (t.status === 429) {
    await wait(4_000 + Math.floor(Math.random() * 2_000));
    if (!(await stillOn())) return { outcome: "off", t };
    t = await post();
  }
  if (t.ok) return { outcome: "tagged", t };
  if (t.status === 429) return { outcome: "rate_limited", t };
  return { outcome: t.unknown ? "unknown" : "failed", t };
}

export type DailyStudio = {
  studio: string; locationId: string; today: string; planned: number; due: number; cap: number; firstDay: boolean;
  tagged: Record<string, number>; skipped: Record<string, number>; later: Record<string, number>; moved: number; expired: number; note?: string;
};
export type DailySample = { studio: string; first: string; track: Track; age: number; firstText: string };
export type DailyResult = {
  enabled: boolean; dryRun: boolean; locked?: boolean; tableMissing?: boolean; studios: DailyStudio[]; refused: Record<string, string>;
  warnings: Record<string, string>; tagged: number; samples: DailySample[]; proof: { checked: number; texted: number; replied: number; aiAnswered: number }; errors: string[]; partial: boolean;
};

const ROW_COLS = "id, loc, contact_id, track, date_added, last_inbound_at, anchor_on, milestone, tag, due_on, status, reason, said_no_reason, model_verdict, model_msg_id, attempts, tagged_at, text_at, replied_at, ai_answered_at, phone10, tag_try_at";

/** One studio's cap for today. Today's tags count against it, and so do today's tries with an unknown
    outcome (5xx / timeout — they may have gone through): a same-day re-run never hands those slots out
    again (review 12/05, 2nd pass). First day = no tag on an earlier day (unknown tries don't end it: the
    smaller first-day cap is the safe side). */
export function dailyCap(rows: { status: string; tagged_at: string | null; tag_try_at?: string | null }[], today: string, tz: string, s: Pick<LfuSettings, "cap_per_studio_day" | "first_day_cap">) {
  const day = (t: string | null | undefined) => (t ? dayIn(Date.parse(t), tz) : null);
  const usedToday = rows.filter((r) => (r.status === "tagged" && day(r.tagged_at) === today) || (r.status === "planned" && day(r.tag_try_at) === today)).length;
  const firstDay = !rows.some((r) => r.status === "tagged" && !!r.tagged_at && day(r.tagged_at)! < today);
  return { cap: Math.max(0, (firstDay ? s.first_day_cap : s.cap_per_studio_day) - usedToday), firstDay, usedToday };
}

export async function runLfuDaily(svc: Svc, o: {
  dryRun?: boolean; now?: Date; budgetMs?: number;
  // Dry runs only (test scripts, never the cron): other settings / pretend the N and Q copies exist.
  testSettings?: Partial<LfuSettings>; testAssumeCopies?: boolean;
} = {}): Promise<DailyResult> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const now = (o.now ?? new Date()).getTime();
  const dryRun = !!o.dryRun;
  const budget = Math.min(o.budgetMs ?? BUDGET_MS, BUDGET_MS);
  let s = await getLfuSettings(svc);
  if (dryRun && o.testSettings) s = cleanSettings({ ...s, ...o.testSettings });
  let settingsAt = Date.now();
  const res: DailyResult = { enabled: s.enabled, dryRun, studios: [], refused: {}, warnings: {}, tagged: 0, samples: [], proof: { checked: 0, texted: 0, replied: 0, aiAnswered: 0 }, errors: [], partial: false };
  if (!dryRun && !s.enabled) return res;
  const probe = await svc.from(TABLE).select("id").limit(1);
  if (isMissingTable(probe.error)) { res.tableMissing = true; res.errors.push(`${TABLE} table missing (supabase/lfu-backfill.sql)`); return res; }

  let lock: string | null = null;
  if (!dryRun) { lock = await takeLock(svc); if (!lock) { res.locked = true; return res; } }
  try {
    await inner();
  } finally {
    if (lock) await dropLock(svc, lock).catch(() => undefined);
  }
  return res;

  async function inner() {
    /** Right before each tag: the switch is still on, the studio is still in the list and still has its verified record (re-read every 20 s). */
    const stillOn = async (loc: string) => {
      if (dryRun) return true;
      if (Date.now() - settingsAt > 20_000) { s = await getLfuSettings(svc); settingsAt = Date.now(); }
      return s.enabled && s.studios.includes(loc) && !!s.verified[loc];
    };
    const gate = await gateStudios(svc, s.studios, s, now, "daily", dryRun && !!o.testAssumeCopies);
    res.refused = gate.refused;
    res.warnings = gate.warnings;
    const client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 }) : null;
    const update = async (id: number | undefined, patch: Partial<Row>) => {
      if (dryRun || id == null) return;
      const { error } = await svc.from(TABLE).update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) res.errors.push(`row ${id}: ${error.message}`);
    };

    for (const st of gate.ok) {
      if (elapsed() > budget) { res.partial = true; break; }
      const today = dayIn(now, st.tz);
      const out: DailyStudio = { studio: st.name, locationId: st.loc, today, planned: 0, due: 0, cap: 0, firstDay: false, tagged: {}, skipped: {}, later: {}, moved: 0, expired: 0 };
      res.studios.push(out);
      if (weekday(today) === 0 || isSkipDate(today, s.skip_dates)) { out.note = "no tags today (Sunday or a skip date)"; continue; }
      if (!dryRun && hourIn(now, st.tz) >= TAG_BEFORE_HOUR) { out.note = `too late in the day (${TAG_BEFORE_HOUR}:00 studio time) — next run`; continue; }

      const rows: Row[] = [];
      let readFailed = false;
      for (let p = 0; ; p += 1000) {
        const { data, error } = await svc.from(TABLE).select(ROW_COLS).eq("loc", st.loc).in("status", ["planned", "tagged"]).order("id").range(p, p + 999);
        if (error) { res.errors.push(`${st.name}: ${error.message}`); readFailed = true; break; }
        rows.push(...((data ?? []) as Row[]));
        if (!data || data.length < 1000) break;
      }
      // Partial rows would give a wrong cap / first-day count: no processing at all for this studio this run.
      if (readFailed) { out.note = "rows could not be read — studio skipped this run"; continue; }
      const tagged = rows.filter((r) => r.status === "tagged");
      // One tag per phone number in this studio (two contacts, one person = two texts otherwise).
      const phoneTaken = new Map<string, string>();
      for (const r of tagged) if (r.phone10) phoneTaken.set(r.phone10, r.contact_id);
      const otherHasPhone = (p10: string, contactId: string) => p10.length === 10 && phoneTaken.has(p10) && phoneTaken.get(p10) !== contactId;
      const isToday = (t: string | null) => !!t && dayIn(Date.parse(t), st.tz) === today;
      ({ cap: out.cap, firstDay: out.firstDay } = dailyCap(rows, today, st.tz, s));
      const planned = rows.filter((r) => r.status === "planned");
      out.planned = planned.length;
      if (!planned.length) { out.note = rows.length ? "every row is done" : "not built yet (run ?build=<loc>)"; continue; }

      // Overdue past the grace days → her next text, or expired.
      const due: Row[] = [];
      for (const r of planned) {
        if (!r.track || !r.anchor_on || !r.due_on || r.milestone == null) continue;
        if (daysBetween(r.due_on, today) > s.grace_days) {
          const p = planNext(r.track, r.anchor_on, today, s.skip_dates);
          if ("skip" in p || p.milestone <= r.milestone) {
            out.expired++;
            await update(r.id, { status: "expired", reason: "skip" in p ? p.skip : "overdue — no later text left" });
            continue;
          }
          out.moved++;
          r.milestone = p.milestone; r.due_on = p.dueOn; r.tag = tagFor(r.track, p.milestone);
          await update(r.id, { milestone: r.milestone, due_on: r.due_on, tag: r.tag, reason: "overdue — moved to her next text" });
        }
        if (r.due_on <= today && s.groups.includes(r.track)) due.push(r);
      }
      due.sort((a, b) => (a.due_on! < b.due_on! ? -1 : a.due_on! > b.due_on! ? 1 : String(a.date_added) < String(b.date_added) ? -1 : 1));
      out.due = due.length;
      // A tag only does something when that studio's copy is published: N for never-replied, Q for replied.
      const ready = due.filter((r) => (r.track === "never" ? st.nOk : st.qOk));
      if (ready.length < due.length) out.note = `${!st.nOk ? "N (Never Answered)" : "Q (Went Quiet) copy not verified, or the replied track is refused"} — ${due.length - ready.length} leads wait`;
      if (!out.cap || !ready.length) continue;

      const again = await signedUpAgain(svc, st.loc, s.cutoff);
      if (!again) { res.errors.push(`${st.name}: sign-ups after the cutoff unreadable (onebox_leads / ghl_contacts)`); continue; }
      const ctx: Ctx = { st, s, now, today, again, client, judge: true, quietCheck: true };
      // The checks run 3 at a time (read-only); a cap slot is taken right before the tag, with no await in between.
      let used = 0;
      const take = () => { if (used >= out.cap) return false; used++; return true; };
      await pool(ready, 3, () => elapsed() > budget || used >= out.cap, async (r) => {
        const cr = await getContact(st.tok, r.contact_id);
        if (cr.kind === "gone") { bump(out.skipped, "contact deleted"); await update(r.id, { status: "skipped", reason: "contact deleted" }); return; }
        if (cr.kind === "error") { bump(out.later, "contact unreadable"); return; }
        const p10 = last10(cr.c.phone);
        const onContact = lowerTags(cr.c).find((t) => /^lfu (older|quiet) \d+$/.test(t));
        if (onContact) {
          // An earlier try went through after all (a timed-out POST / 5xx), or someone tagged her by hand: she is in N / Q already.
          // Cap: a try from today is already counted in taggedToday; anything else takes a free slot if there is one,
          // and never pushes the day over the cap (no new tag is added here either way).
          if (onContact === r.tag) { if (!isToday(r.tag_try_at)) take(); bump(out.tagged, textName(r.track!, r.milestone!)); }
          else bump(out.skipped, "another lfu tag already on her");
          if (p10.length === 10 && !phoneTaken.has(p10)) phoneTaken.set(p10, r.contact_id);
          await update(r.id, { status: "tagged", tag: onContact, tagged_at: r.tag_try_at ?? new Date().toISOString(), phone10: p10 || r.phone10, reason: onContact === r.tag ? "tag found on her contact" : `"${onContact}" already on her contact` });
          return;
        }
        const dupWhy = "dedupe (same phone as a contact already tagged in this studio)";
        if (otherHasPhone(p10, r.contact_id)) { bump(out.skipped, "dedupe"); await update(r.id, { status: "skipped", reason: dupWhy, phone10: p10 }); return; }
        const d = await decideLead(ctx, cr.c, { verdict: r.model_verdict, verdictMsg: r.model_msg_id });
        if (d.kind === "later") { bump(out.later, d.why); await update(r.id, { reason: `waiting: ${d.why}` }); return; }
        if (d.kind === "error") { bump(out.later, "error"); res.errors.push(`${st.name} ${r.contact_id}: ${d.why}`); return; }
        if (d.kind === "skip") {
          bump(out.skipped, reasonKey(d.why));
          await update(r.id, { status: "skipped", reason: d.why.slice(0, 200), said_no_reason: d.saidNo ?? r.said_no_reason, model_verdict: d.verdict ?? r.model_verdict, model_msg_id: d.verdictMsg ?? r.model_msg_id });
          return;
        }
        if (d.track !== r.track) { bump(out.skipped, "she replied since the build"); await update(r.id, { status: "skipped", reason: "she replied since the build — the live Went Quiet has her" }); return; }
        if (d.track === "replied" && verdictSays(d.verdict) !== true) { bump(out.later, "no model verdict"); return; }
        // Her planned text (sent up to grace_days late); today's tag must keep all her later texts off the skip dates.
        const m = Math.min(d.milestone, r.milestone!);
        if (!tagDayOk(today, d.track, m, s.skip_dates)) {
          const nd = nextTagDay(addDays(today, 1), d.track, m, s.skip_dates);
          bump(out.later, "moved off a skip date");
          await update(r.id, nd ? { due_on: nd, reason: "moved off a skip date" } : { status: "expired", reason: "no tag day free of skip dates" });
          return;
        }
        if (daysBetween(r.anchor_on!, today) > MAX_AGE_DAYS) { out.expired++; await update(r.id, { status: "expired", reason: `older than ${MAX_AGE_DAYS} days` }); return; }
        const tag = tagFor(d.track, m);
        const sample: DailySample = { studio: st.name, first: d.first, track: d.track, age: daysBetween(r.anchor_on!, today), firstText: textName(d.track, m) };
        if (!take()) { bump(out.later, "studio daily cap"); return; }
        // Cap slot and phone are taken together, with no await in between (3 leads are checked at a time).
        if (otherHasPhone(p10, r.contact_id)) { used--; bump(out.skipped, "dedupe"); await update(r.id, { status: "skipped", reason: dupWhy, phone10: p10 }); return; }
        if (p10.length === 10) phoneTaken.set(p10, r.contact_id);
        const release = () => { used--; if (p10.length === 10 && phoneTaken.get(p10) === r.contact_id) phoneTaken.delete(p10); };
        if (dryRun) { bump(out.tagged, sample.firstText); if (res.samples.length < 10) res.samples.push(sample); return; }
        if (!(await stillOn(st.loc))) { release(); bump(out.later, "switched off during the run"); return; }
        const { outcome, t } = await tryTag(() => addTag(st.tok, r.contact_id, tag), () => stillOn(st.loc));
        if (outcome === "off") { release(); bump(out.later, "switched off during the run"); return; }
        if (outcome === "tagged") {
          res.tagged++; bump(out.tagged, sample.firstText);
          if (res.samples.length < 10) res.samples.push(sample);
          await update(r.id, { status: "tagged", tag, milestone: m, tagged_at: new Date().toISOString(), phone10: p10 || r.phone10, reason: null, model_verdict: d.verdict ?? r.model_verdict, model_msg_id: d.verdictMsg ?? r.model_msg_id });
          return;
        }
        if (outcome === "rate_limited") { // 429 twice: nothing happened — free slot, NOT counted as a failed try
          release();
          res.errors.push(`${st.name} ${r.contact_id}: tag rate limited (429) twice — next run`);
          bump(out.later, "rate limited (429)");
          await update(r.id, { reason: "tag rate limited (429) — next run" });
          return;
        }
        if (outcome === "failed") release(); // a clear refusal (4xx): nothing happened — the slot is free again. Unknown (5xx / timeout) keeps it.
        const attempts = (r.attempts ?? 0) + 1;
        res.errors.push(`${st.name} ${r.contact_id}: tag ${t.unknown ? "unknown" : "failed"} — ${t.error}`);
        bump(out.later, t.unknown ? "tag unknown" : "tag failed");
        await update(r.id, attempts >= MAX_TAG_ATTEMPTS && !t.unknown ? { attempts, status: "skipped", reason: `tag failed ${attempts} times: ${t.error ?? ""}`.slice(0, 200) }
          : { attempts, reason: `tag try ${attempts}: ${t.error ?? ""}`.slice(0, 200), ...(t.unknown ? { tag_try_at: new Date().toISOString() } : {}) });
      });
    }
    if (elapsed() < budget) await proof(gate.ok);
  }

  /* Day-by-day proof for the readout (read-only in GHL): did our text go out
     after the tag, did she reply, did the AI answer? Recent tags only. */
  async function proof(studios: Studio[]) {
    const byLoc = new Map(studios.map((x) => [x.loc, x]));
    // Tags of the last 7 days still waiting for an AI answer, least recently checked first (each check bumps updated_at).
    const since = new Date(now - 7 * DAY).toISOString();
    const { data, error } = await svc.from(TABLE).select(ROW_COLS).eq("status", "tagged").gte("tagged_at", since).is("ai_answered_at", null).order("updated_at").limit(60);
    if (error) { res.errors.push(`proof: ${error.message}`); return; }
    await pool((data ?? []) as Row[], 3, () => elapsed() > budget, async (r) => {
      const st = byLoc.get(r.loc);
      if (!st || !r.tagged_at) return;
      const t0 = Date.parse(r.tagged_at);
      const h = await readThread(st.tok, st.loc, r.contact_id, t0 - DAY);
      if (!h) return;
      res.proof.checked++;
      const asc = [...h.msgs].reverse();
      const text = asc.find((m) => m.dir === "outbound" && m.at >= t0 - 60_000 && isSms(m) && OUR_TEXT.test(m.body));
      const reply = text ? asc.find((m) => isReply(m) && m.at > text.at) : undefined;
      const ai = reply ? asc.find((m) => m.dir === "outbound" && /closebot/i.test(m.app) && m.at > reply.at) : undefined;
      if (text) res.proof.texted++;
      if (reply) res.proof.replied++;
      if (ai) res.proof.aiAnswered++;
      const patch: Partial<Row> = {};
      if (text && !r.text_at) patch.text_at = iso(text.at);
      if (reply && !r.replied_at) patch.replied_at = iso(reply.at);
      if (ai) patch.ai_answered_at = iso(ai.at);
      if (!dryRun && r.id != null) await svc.from(TABLE).update({ ...patch, updated_at: new Date().toISOString() }).eq("id", r.id);
    });
  }
}
