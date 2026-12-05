import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { getSurveyFieldMap, locationTimezone, parseReservedTime, wallToIso } from "@/lib/onebox";
import {
  confirmLink, eligibleFunnels, firstName, hasPaidTag, isTest, last10, lastArea, leadPaidState, leadTimezone, newestRow,
  paidOnCheckout, serviceWords, type PickFunnel, type PickLead,
} from "@/lib/pick-email";
import { keepAiOn, lowerTags, pickSmsTagStop, smsSegments, smsWhen, studioClock, type AiRestore } from "@/lib/pick-sms";
import { byPerson, history } from "@/lib/ai-back-on";
import { CLIENTS_KEY, loadDirectory, type CbClients } from "@/lib/closebot-coverage";
import { AGENCY_LOCATION } from "@/lib/ask-conversations";
import { goodbyeKind, hasGoodbyeTag } from "@/lib/goodbye-detect";
import { fileAlert } from "@/lib/alerts";
import {
  AI_HOLD, DEAD_APPT, STOP_TAGS, appointmentsOf, byCloseBot, byOurAppPerson, contactNow, dropLock, handledBy, isCall, isEmail,
  localParts, noTextDays, normVersion, paidSamePhone, plainReply, sendSms, skipLocations, stageCheck, takeLock, twinCheck, type Pipes,
} from "@/lib/rebook-sms";

type Svc = ReturnType<typeof createServiceClient>;

/* The next-day "Still want your time?" text (pay-step study 12/05/2026,
   idea 1; the owner approves the exact words before it is switched on).

   THE GAP: 2 of 3 people who pay the deposit pay later, not on the page —
   mostly in the text chat, once a time is agreed and the pay link names it.
   Someone who picked a time and went quiet hears nothing in the ~2 days
   after the pick: the 1-hour pick text and the 24-hour email are done, the
   re-book text waits for her time to pass.

   THE TEXT: ONE text, once per person ever, from the studio's own number,
   44–72 hours after her first pick of this visit, Mon–Sat 10 AM–6 PM her time (no
   holidays), only while her time is still at least 12 hours ahead. It names
   the time the pay page will show her (the reserved-time field when it is
   ahead, else her funnel pick) and links to that pay page (?via=still marks
   the click). "It isn't booked yet" is true whether or not the time is still
   free — the page re-checks it. Half the people get nothing and are only
   recorded (salted phone hash "still-sms-v1", independent of the pick text's,
   the email's, the re-book text's and the deposit-ask coins), so "Y paid
   after the text" can be compared with "Y paid anyway".

   Who (every check live, right before the decision, the same for both
   sides — see decideOne): a funnel picker still unpaid and not booked
   anywhere, who has NOT written back since the visit began (a lead who
   replied is in the AI chat, which sends its own links and check-ins — and
   may have said "after the holidays"); her contact carries "(v3)" (in the
   AI); no AI hold ahead; not in a stop stage or tag; no goodbye; no artist
   text or call since the visit began (a person's text through our own app
   counts too); no inbound call since the pick; no text from anyone in the
   last 24 h — then she waits, inside her window.

   HER PICK MOMENT: opening ANY pay link (the AI's, the email's, a text's)
   re-stamps picked_time_at on her rows (the pay page re-sends her time), so
   the newest stamp is not her pick. The moment is fixed when she is first
   seen (every 15 min) and is the earliest of that stamp and the first pick
   the deposit email and the pick text recorded for her in the last 30 days
   (both enrol every picker once, minutes after the pick). An older lead who
   only opened a link is therefore never taken for a new picker. Studios: Live on Clients Master in the versions the owner
   picked (V3 to start), CloseBot ON (someone must answer her reply), never
   the do-not-change list (app_settings address_check_skip), never this
   text's own skip list (app_settings still_sms_skip), never the agency's or
   internal funnels, never a funnel with extras.noStillSms, noPickEmail or
   noPickSms.

   AI: our text makes CloseBot switch itself off; keepAiOn (pick-sms.ts) puts
   it back on before she can reply. If she has "ai off" AND has ever
   replied, no text at all (the artist, a handoff or a stage stop).

   Ships OFF (app_settings "still_sms"); only picks after the switch-on
   count. ?dry=1 on /api/cron/still-sms writes and sends nothing and lists
   who WOULD get the text, and when. */

export const STILL_SMS_KEY = "still_sms";
export const STILL_SKIP_KEY = "still_sms_skip";       // app_settings: [locationId] — this text only, until the owner says
const TABLE = "still_sms_people";
const LOCK_KEY = "still_sms_lock";

const DAY = 86400_000;
const HOUR = 3600_000;
const AFTER_MS = 44 * HOUR;                // the window opens 44 h after her newest pick…
const LAST_MS = 72 * HOUR;                 // …and closes 72 h after it
const SLOT_LEAD_MS = 12 * HOUR;            // her time must be at least this far after the text
const SEND_HOURS = { from: 10, to: 18 };   // her clock, Mon–Sat
const VISIT_MS = 30 * DAY;                 // "the visit": from 30 days before her newest pick
const HISTORY_MS = 90 * DAY;               // how far back her messages are read ("has she ever replied?")
const QUIET_ANY_MS = 24 * HOUR;            // any text to her (CloseBot's included) in the last 24 h → wait
const MAX_ATTEMPTS = 3;
const MAX_SENDS_PER_RUN = 12;
const PER_STUDIO_DAY = 10;
const CONCURRENCY = 3;
const ROUTE_LIMIT_MS = 300_000;            // the route's maxDuration
const RESTORE_MS = 135_000;                // keepAiOn: 80 s watch + 45 s hard stop + the last read
const SEND_DEADLINE_MS = ROUTE_LIMIT_MS - RESTORE_MS - 20_000; // no text (or decision) starts after this
const CB_FRESH_MS = 3 * DAY;               // the daily CloseBot check must be this fresh
const PAID_STATUS = new Set(["booked", "paid", "paid-not-booked", "paid-followup"]);

/* THE TEXT — waiting for the owner's OK on the exact words (12/05/2026).
   {first} = her clean first name ("there" when junk/empty); {day} {time} =
   "Sat, Dec 12" "10:30 AM", the time the pay page shows her, on the studio's
   clock as the booking page showed it; {service} = the area she asked for,
   "appointment" when unknown; {link} = her confirm link with ?via=still. */
export const STILL_SMS_TEXT = "Hi {first}! Still want {day} at {time} for your {service}? It isn't booked yet. You can finish here: {link}";
// Our text already in her thread. rebook-sms.ts OUR_AUTO_TEXT carries the same pattern (so it is never taken for a person's text).
const STILL_SENT = /Still want .{1,80} for your .{1,60}\? It isn't booked yet/i;

export function stillSmsText(v: { first: string; slotIso: string | null; service: string; link: string }): string | null {
  const w = smsWhen(v.slotIso);
  if (!w) return null;
  return STILL_SMS_TEXT
    .replace("{first}", v.first || "there")
    .replace("{day}", w.day)
    .replace("{time}", w.time)
    .replace("{service}", v.service || "appointment")
    .replace("{link}", v.link);
}

type Arm = "sms" | "hold";
/** Same side for every contact of one phone; unrelated to the pick text's, the email's, the re-book text's and the deposit-ask coins. */
export function stillSmsArm(phone: string | null | undefined): Arm {
  return createHash("sha256").update(`still-sms-v1:${last10(phone)}`).digest()[0] & 1 ? "sms" : "hold";
}

// ─── Switch ─────────────────────────────────────────────────────────────────
export type StillSmsSettings = {
  enabled: boolean; startAt: string | null; updatedBy?: string | null;
  versions?: string[];   // Clients Master versions that get it, normalised ("v3", "v2.3"). Default V3.
  holidays?: string[];   // extra "YYYY-MM-DD" days with no text (US holidays are built in)
};
const DEFAULTS: StillSmsSettings = { enabled: false, startAt: null, versions: ["v3"] };

const isMissingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(String(e.message ?? "")));

export async function getStillSmsSettings(svc: Svc): Promise<StillSmsSettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", STILL_SMS_KEY).maybeSingle();
  return { ...DEFAULTS, ...((data?.value as Partial<StillSmsSettings> | null) ?? {}) };
}

/** On → only picks from now on count. Refuses while the table is missing. */
export async function setStillSmsEnabled(svc: Svc, enabled: boolean, by: string): Promise<StillSmsSettings> {
  const prev = await getStillSmsSettings(svc);
  const next: StillSmsSettings = { ...prev, enabled, updatedBy: by };
  if (enabled && !prev.enabled) {
    const probe = await svc.from(TABLE).select("contact_id").limit(1);
    if (isMissingTable(probe.error)) throw new Error(`The ${TABLE} table isn't created yet (supabase/still-sms.sql) — it stays off.`);
    if (probe.error) throw new Error(probe.error.message);
    next.startAt = new Date().toISOString();
    // Back on after a pause: whoever was still waiting is closed, never texted late.
    const { error: pe } = await svc.from(TABLE).update({ status: "paused", due_at: null, updated_at: next.startAt })
      .eq("status", "pending").lt("picked_at", next.startAt);
    if (pe) throw new Error(pe.message);
  }
  const { error } = await svc.from("app_settings").upsert({ key: STILL_SMS_KEY, value: next, updated_by: by, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return next;
}

// ─── Her clock: the window ──────────────────────────────────────────────────
/* May the text go at `ms`? 44–72 h after her pick, her local day not a
   Sunday or a holiday, her clock 10:00–17:59. */
function allowedAt(ms: number, pickMs: number, tz: string, extra: Set<string>): boolean {
  if (ms < pickMs + AFTER_MS || ms > pickMs + LAST_MS) return false;
  const p = localParts(ms, tz);
  if (p.weekday === 0 || p.weekday < 0) return false;
  if (extra.has(p.ymd) || noTextDays(Number(p.ymd.slice(0, 4))).has(p.ymd)) return false;
  return p.hour >= SEND_HOURS.from && p.hour < SEND_HOURS.to;
}
/** The first moment from `fromMs` on when the text may go (quarter-hour steps), or null when her window is over. */
export function nextStillAt(fromMs: number, pickMs: number, tz: string, extra: Set<string> = new Set()): number | null {
  const start = Math.max(fromMs, pickMs + AFTER_MS);
  if (allowedAt(start, pickMs, tz, extra)) return start;
  for (let t = Math.ceil(start / 900_000) * 900_000; t <= pickMs + LAST_MS; t += 900_000) {
    if (allowedAt(t, pickMs, tz, extra)) return t;
  }
  return null;
}

// ─── Deciding one person ────────────────────────────────────────────────────
type Person = {
  contact_id: string; location_id: string; slug: string; lead_id: number | null; phone: string | null; phone10: string | null; arm: Arm;
  picked_at: string; slot_at: string | null; status: string; due_at: string | null; attempts: number; decided_at: string | null;
};
const PERSON_COLS = "contact_id, location_id, slug, lead_id, phone, phone10, arm, picked_at, slot_at, status, due_at, attempts, decided_at";
const LEAD_COLS = "id, slug, location_id, ghl_contact_id, ghl_status, full_name, phone, picked_time_at, slot_iso, paid_at, created_at, ghl_appointment_id, answers";

type Decision =
  | { kind: "skip"; why: string; detail?: string }
  | { kind: "later"; why: string }                                  // couldn't read something: try again (max 3)
  | { kind: "defer"; at: number; why: string }                      // not now: look again at `at`
  | { kind: "go"; text: string; slotIso: string; pickedAt: string; tz: string; sendAt: number; first: string; service: string; version: string; tagsBefore: string[] };

type Studio = { version: string; live: boolean } | null;
type Ctx = {
  svc: Svc; now: number; startAtMs: number; dryRun: boolean; anyHour: boolean;
  funnels: Map<string, PickFunnel>; testSlugs: Set<string>; skipLocs: Set<string>; versions: Set<string>; holidays: Set<string>;
  studio: (loc: string) => Studio; aiOn: (loc: string) => boolean;
  token: (loc: string) => Promise<string | null>; tz: (loc: string) => Promise<string>;
  pipes: Pipes;
};

async function decideOne(ctx: Ctx, p: Person): Promise<Decision> {
  const { svc, now } = ctx;
  const skip = (why: string, detail?: string): Decision => ({ kind: "skip", why, detail });
  const gated = !ctx.dryRun && !ctx.anyHour;

  // 1. The studio and the funnel (cheap, from our own lists).
  const funnel = ctx.funnels.get(p.slug);
  if (!funnel) return skip("funnel_off");
  if (ctx.skipLocs.has(p.location_id)) return skip("skip_list");
  if (p.location_id === AGENCY_LOCATION) return skip("agency");
  const cfg = funnel.config ?? {};
  // No calendar → the pay page can't hold her time (paylead), so the link would not land on it.
  if (!String(cfg.calendarId ?? "")) return skip("no_calendar");
  const test = ctx.testSlugs.has(p.slug);
  let version = "test";
  if (!test) {
    const st = ctx.studio(p.location_id);
    if (!st) return skip("studio_not_on_clients_list");
    if (!st.live) return skip("studio_not_live");
    if (!ctx.versions.has(st.version)) return skip("version_off", st.version);
    // Her reply must reach someone: only where CloseBot answers.
    if (!ctx.aiOn(p.location_id)) return skip("no_ai");
    version = st.version;
  }

  // 2. Her funnel rows: still unpaid. Her pick moment is the one fixed at enrolment (see the top).
  const { data: rowData, error: re } = await svc.from("onebox_leads").select(LEAD_COLS).eq("ghl_contact_id", p.contact_id).eq("location_id", p.location_id);
  if (re) return { kind: "later", why: `lead rows: ${re.message}` };
  const all = (rowData ?? []) as PickLead[];
  if (!all.length) return skip("no_lead_row");
  if (all.some((r) => (r.answers ?? {}).disqualified)) return skip("disqualified");
  if (!test && all.some((r) => isTest(r))) return skip("test_lead");
  const rows = all.filter((r) => r.slug === p.slug).length ? all.filter((r) => r.slug === p.slug) : all;
  const picked = rows.filter((r) => r.picked_time_at);
  if (!picked.length) return skip("no_pick");
  const newest = newestRow(picked);
  const pickMs = Date.parse(p.picked_at);
  if (!Number.isFinite(pickMs)) return skip("no_pick");
  const pickedAt = p.picked_at;
  if (Date.parse(String(newest.created_at ?? "")) < pickMs - VISIT_MS) return skip("old_lead");
  if (pickMs < ctx.startAtMs) return skip("before_switch_on");
  const ps = await leadPaidState(svc, p.slug, p.contact_id, p.phone, pickedAt);
  if (ps.kind === "error") return { kind: "later", why: ps.why };
  if (ps.kind === "no_lead_row") return skip("no_lead_row");
  if (ps.kind !== "open") return skip(ps.kind); // paid | paid_earlier
  const phone10 = last10(p.phone ?? newest.phone);
  const sp = await paidSamePhone(svc, p.location_id, phone10, now);
  if (!sp.ok) return { kind: "later", why: sp.why };
  if (sp.paid) return skip("paid_same_phone");

  // 3. Her live contact.
  const tok = await ctx.token(p.location_id);
  if (!tok) return { kind: "later", why: "no GHL token for the sub-account" };
  const locTz = await ctx.tz(p.location_id);
  if (!locTz) return { kind: "later", why: "studio time zone unreadable" };
  const cr = await contactNow(tok, p.contact_id);
  if (cr.kind === "gone") return skip("contact_gone");
  if (cr.kind === "error") return { kind: "later", why: cr.why };
  const c = cr.c;
  if (c.locationId && String(c.locationId) !== p.location_id) return skip("other_location");
  const tags = lowerTags(c);
  if (hasPaidTag(c)) return skip("paid_tag");
  if (hasGoodbyeTag(tags)) return skip("goodbye_tag");
  const stopTag = tags.find((t) => STOP_TAGS.includes(t));
  if (stopTag) return skip("stop_tag", stopTag);
  // Only leads in the AI ("(v3)"): keepAiOn puts "ai on" + "(v3)" back after the text, which must never sign up a lead the studio left out.
  const tagStop = pickSmsTagStop(tags);
  if (tagStop) return skip(tagStop);
  if (!String(c.phone ?? "").trim()) return skip("no_phone");
  // SMS do-not-disturb ("permanent" = she texted STOP), or the contact-wide DND switch.
  const smsDnd = String(((c.dndSettings ?? {}) as Record<string, { status?: string } | undefined>).SMS?.status ?? "").toLowerCase();
  if (c.dnd === true || smsDnd === "active" || smsDnd === "permanent") return skip("sms_dnd");
  const co = await paidOnCheckout(svc, String(c.email ?? "").trim(), String(cfg.fanbasisProductId ?? "").trim(), pickedAt);
  if (!co.ok) return { kind: "later", why: co.why };
  if (co.paid) return skip("paid_checkout");

  // 4. Booked anywhere? Any real appointment (any calendar, any time) = booked. An AI hold ahead = the AI agreed a time and sent its own link.
  const ap = await appointmentsOf(tok, p.contact_id, locTz);
  if (!ap) return { kind: "later", why: "appointments unreadable" };
  const real = ap.filter((a) => !DEAD_APPT.has(a.status) && a.status !== AI_HOLD);
  if (real.length) return skip("booked", real[0].status);
  const holds = ap.filter((a) => a.status === AI_HOLD && Number.isFinite(a.startMs));
  if (holds.some((a) => a.startMs > now)) return skip("ai_hold");
  if (tags.includes("booked") && !holds.length) return skip("booked_tag"); // the AI booked her, but nothing on a calendar explains it

  // 5. The time the text names = the one her pay page shows (paylead): the reserved-time field while ahead, else her funnel pick while ahead.
  let reservedIso = "";
  const fm = await getSurveyFieldMap(p.location_id, tok);
  const rf = fm.reserved_time ? ((c.customFields as { id?: string; value?: unknown }[] | undefined) ?? []).find((x) => x.id === fm.reserved_time) : undefined;
  if (rf?.value) {
    const wall = parseReservedTime(String(rf.value));
    if (wall) reservedIso = wallToIso(wall, locTz);
  }
  const ahead = (iso: string) => (iso && Number.isFinite(Date.parse(iso)) && Date.parse(iso) > now ? iso : "");
  const slotIso = ahead(reservedIso) || ahead(String(newest.slot_iso ?? ""));
  if (!slotIso) return skip("time_passed"); // the re-book text's job
  const slotMs = Date.parse(slotIso);

  // 6. Her window: 44–72 h after the pick, Mon–Sat 10–6 her time. Not yet → look again then (both sides alike).
  const tz = leadTimezone(c, locTz);
  const first = nextStillAt(now, pickMs, tz, ctx.holidays);
  if (first === null) return skip("too_late");
  if (first > now + 60_000 && gated) return { kind: "defer", at: first, why: "not_yet" };

  // 7. A twin contact with her phone that paid or booked.
  const tw = await twinCheck(tok, p.location_id, p.contact_id, phone10, locTz);
  if (!tw.ok) return { kind: "later", why: tw.why };
  if (tw.why) return skip(tw.why);

  // 8. Stage.
  const sc = await stageCheck(tok, p.location_id, p.contact_id, ctx.pipes);
  if (!sc.ok) return { kind: "later", why: sc.why };
  if (sc.stop) return skip("stage", sc.stop);

  // 9. Her messages (every channel).
  const visitStart = pickMs - VISIT_MS;
  const h = await history(tok, p.location_id, p.contact_id, pickMs - HISTORY_MS);
  if (!h) return { kind: "later", why: "messages unreadable" };
  if (!h.complete) return skip("history_too_long");
  const msgs = h.msgs; // newest first
  const bye = msgs.find((m) => m.dir === "outbound" && m.at >= visitStart && goodbyeKind(m.body));
  if (bye) return skip("goodbye_text", goodbyeKind(bye.body) ?? "");
  if (msgs.some((m) => m.dir === "outbound" && STILL_SENT.test(m.body))) return skip("already_texted");
  const person = msgs.find((m) => m.at >= visitStart && byPerson(m));
  if (person) return skip(isCall(person) ? "artist_call" : "artist_text");
  if (msgs.some((m) => m.at >= visitStart && byOurAppPerson(m))) return skip("team_text"); // a person texted her through our app
  if (msgs.some((m) => m.dir === "inbound" && isCall(m) && m.at >= pickMs)) return skip("inbound_call");
  // She wrote back during this visit → the AI chat has her (links, check-ins, maybe "after the New Year"): this text is only for the quiet ones.
  if (msgs.some((m) => m.dir === "inbound" && !isCall(m) && m.at >= visitStart)) return skip("replied");
  const replied = msgs.some((m) => m.dir === "inbound");
  const lastIn = msgs.find((m) => m.dir === "inbound" && !isCall(m));
  if (lastIn) {
    const after = msgs.filter((m) => m.dir === "outbound" && m.at > lastIn.at);
    const answered = after.some((m) => byCloseBot(m) || handledBy(m));
    // Not answered by the AI or a person → leave it for a person: only a plain "ok / thanks / hi" or an emoji may pass.
    if (!answered && (!after.length || !plainReply(lastIn.body))) return skip("her_message_unanswered");
  }
  // "ai off" after she has written to us may be the artist, a handoff or a stage stop: never undo it, never talk over it.
  if (tags.includes("ai off") && replied) return skip("ai_off_after_reply");

  // 10. Nobody texted her in the last 24 h — else wait, inside her window.
  const lastText = msgs.find((m) => m.dir === "outbound" && !isEmail(m) && !isCall(m));
  const quietAt = lastText ? lastText.at + QUIET_ANY_MS : 0;
  const sendAt = nextStillAt(Math.max(now, quietAt), pickMs, tz, ctx.holidays);
  if (sendAt === null) return skip(quietAt > now ? "recent_texts" : "too_late");
  // Her time must still be comfortably ahead when the text goes.
  if (slotMs < sendAt + SLOT_LEAD_MS) return skip("time_too_soon");
  if (sendAt > now + 60_000 && gated) return { kind: "defer", at: sendAt, why: quietAt > now ? "recent_texts" : "not_yet" };

  // 11. The text.
  const fname = firstName(String(c.firstName ?? ""), newest.full_name);
  const service = serviceWords(lastArea(rows));
  const text = stillSmsText({ first: fname, slotIso: studioClock(slotIso, locTz), service, link: confirmLink(p.slug, p.contact_id, "still") });
  if (!text) return skip("no_time");
  return { kind: "go", text, slotIso, pickedAt, tz, sendAt, first: fname, service, version, tagsBefore: tags };
}

// ─── The run ────────────────────────────────────────────────────────────────
export type StillPreview = { contactId: string; slug: string; locationId: string; arm: Arm; version: string; pickedAt: string; slotIso: string; dueAt: string; text: string; segments: number };
export type StillSmsRun = {
  enabled: boolean; dryRun: boolean; tableMissing?: boolean; locked?: boolean;
  window: { from: string; to: string } | null;
  enrolled: { sms: number; hold: number };
  checked: number; unchecked: number; sent: number; held: number; deferred: Record<string, number>;
  aiRestored: Record<string, number>; alerts: number;
  skipped: { sms: Record<string, number>; hold: Record<string, number> };
  errors: string[]; partial: boolean;
  // Dry run only:
  page?: { offset: number; size: number; total: number; nextOffset: number | null };
  wouldSend?: StillPreview[];   // the text side: who WOULD get the text (now, or at dueAt)
  wouldHold?: StillPreview[];   // the held-back side: passed every check, would be recorded, gets nothing
  skippedList?: { contactId: string; slug: string; arm: Arm; reason: string; detail?: string }[];
};

/* Enrol new pickers the first time they are seen (both sides, "pending",
   her pick moment fixed then — see the top), then decide what's due (44 h
   after the pick, and later): every check, both sides, at the same moment —
   text side → send, held-back side → "held".
   dryRun: nothing is written or sent; everyone whose pick moment is from
   `sinceIso` (default: the last 72 h) on is checked now and listed, with the
   moment the text would go (a pick younger than 44 h shows when its window
   opens). `offset` + `limit` check one page; `page.nextOffset` says where the
   next page starts (null = all checked).
   Test runs only (scripts, never the cron): `onlyContacts` limits the run to
   those contacts; `extraSlugs` adds internal funnels such as the Demo one
   (with the switch off, ONLY those funnels — a test can never text a real
   lead); `testAnyHour` skips the clock gate. */
export async function runStillSms(svc: Svc, opts: {
  dryRun?: boolean; sinceIso?: string; now?: Date; budgetMs?: number; limit?: number; offset?: number; listSkips?: boolean;
  extraSlugs?: string[]; onlyContacts?: string[]; testAnyHour?: boolean;
  assumeSkip?: string[]; // dry run only: stands in for app_settings still_sms_skip before it exists
} = {}): Promise<StillSmsRun> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const now = (opts.now ?? new Date()).getTime();
  const dryRun = !!opts.dryRun;
  const only = opts.onlyContacts?.length ? new Set(opts.onlyContacts) : null;
  const budget = dryRun ? (opts.budgetMs ?? 240_000) : Math.min(opts.budgetMs ?? SEND_DEADLINE_MS, SEND_DEADLINE_MS);
  let settings = await getStillSmsSettings(svc);
  const res: StillSmsRun = {
    enabled: settings.enabled, dryRun, window: null, enrolled: { sms: 0, hold: 0 }, checked: 0, unchecked: 0, sent: 0, held: 0, deferred: {},
    aiRestored: {}, alerts: 0, skipped: { sms: {}, hold: {} }, errors: [], partial: false,
    ...(dryRun ? { wouldSend: [], wouldHold: [] } : {}), ...(opts.listSkips || dryRun ? { skippedList: [] } : {}),
  };
  // Off → nothing. A dry run brings its own start; a test run (named contacts) only reaches the internal test funnels.
  const testOnly = !dryRun && !settings.enabled && !!only && !!opts.extraSlugs?.length;
  const startAt = dryRun ? (opts.sinceIso ?? new Date(now - LAST_MS).toISOString()) : settings.enabled ? settings.startAt : testOnly ? new Date(now - LAST_MS).toISOString() : null;
  if (!startAt) return res;
  const startAtMs = Date.parse(startAt);

  let lock: string | null = null;
  if (!dryRun) {
    lock = await takeLock(svc, LOCK_KEY);
    if (!lock) { res.locked = true; return res; }
  }
  try {
    await inner();
  } finally {
    if (lock) await dropLock(svc, lock, LOCK_KEY).catch(() => undefined);
  }
  return res;

  async function inner() {
    // ── Studios ──
    // The off-switches REPLACE eligibleFunnels' default: a studio kept out of our deposit email or pick text gets none of this either.
    let funnels = await eligibleFunnels(svc, ["noStillSms", "noPickEmail", "noPickSms"]);
    const testSlugs = new Set<string>();
    if (opts.extraSlugs?.length) {
      const { data: extra } = await svc.from("onebox_clients").select("slug, location_id, client_name, status, config, extras").in("slug", opts.extraSlugs);
      if (testOnly) funnels = new Map();
      for (const f of (extra ?? []) as PickFunnel[]) { funnels.set(f.slug, f); testSlugs.add(f.slug); }
    }
    const skipLocs = await skipLocations(svc, dryRun, opts.assumeSkip, res.errors, STILL_SKIP_KEY, "supabase/still-sms.sql");
    const dir = await loadDirectory(svc);
    const studio = (loc: string): Studio => {
      const c = dir.byLocation.get(loc)?.client;
      return c ? { version: normVersion(c.version), live: c.status.toLowerCase() === "live" } : null;
    };
    const { data: cbRow } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
    const cb = (cbRow?.value ?? null) as CbClients | null;
    const cbFresh = !!cb?.at && now - Date.parse(cb.at) < CB_FRESH_MS;
    if (!cbFresh) {
      res.errors.push(`the daily CloseBot check is missing or older than 3 days (${cb?.at ?? "none"}) — can't tell whose AI answers`);
      if (!dryRun && !testOnly) return; // send nothing blind
    }
    const cbOn = new Set((cb?.clients ?? []).filter((r) => r.loc && r.s === "on").map((r) => r.loc as string));
    const versions = new Set((settings.versions ?? DEFAULTS.versions!).map(normVersion));
    const holidays = new Set((settings.holidays ?? []).map(String));

    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const toks = new Map<string, Promise<string | null>>();
    const tzs = new Map<string, string>();
    const token = (loc: string) => {
      if (!toks.has(loc)) toks.set(loc, getAppLocationToken(loc).then((t) => t.token ?? null).catch(() => null));
      return toks.get(loc)!;
    };
    const tz = async (loc: string) => {
      if (tzs.get(loc)) return tzs.get(loc)!;
      const t = await token(loc);
      let z = "";
      for (let i = 0; t && !z && i < 3; i++) { z = await locationTimezone(loc, t); if (!z) await sleep(1_000 * (i + 1)); }
      if (z) tzs.set(loc, z);
      return z;
    };
    const ctx: Ctx = {
      svc, now, startAtMs, dryRun, anyHour: !!(only && opts.testAnyHour), funnels, testSlugs, skipLocs, versions, holidays,
      studio, aiOn: (loc) => cbOn.has(loc), token, tz, pipes: new Map(),
    };

    // ── 1. Enrol: everyone stamped since the switch-on (and in the last 72 h), pick moment fixed now ──
    const fromMs = Math.max(startAtMs, now - LAST_MS);
    res.window = { from: new Date(fromMs).toISOString(), to: new Date(now).toISOString() };
    const found: PickLead[] = [];
    for (let from = 0; ; from += 1000) {
      let q = svc.from("onebox_leads").select(LEAD_COLS)
        .gte("picked_time_at", new Date(fromMs).toISOString()).not("ghl_contact_id", "is", null);
      if (only) q = q.in("ghl_contact_id", [...only]);
      const { data, error } = await q.order("id").range(from, from + 999);
      if (error) throw new Error(`lead rows: ${error.message}`);
      found.push(...((data ?? []) as PickLead[]));
      if (!data || data.length < 1000) break;
    }
    const byContact = new Map<string, PickLead[]>();
    for (const l of found) {
      if (!funnels.has(l.slug)) continue;
      byContact.set(l.ghl_contact_id as string, [...(byContact.get(l.ghl_contact_id as string) ?? []), l]);
    }
    // Once per person ever: known by contact OR by phone (a second contact of the same person).
    const known = new Set<string>(), knownPhones = new Set<string>();
    const ids = [...byContact.keys()];
    const phones = [...new Set([...byContact.values()].map((rs) => last10(newestRow(rs).phone)).filter((x) => x.length === 10))];
    for (let i = 0; i < Math.max(ids.length, phones.length); i += 300) {
      const a = ids.slice(i, i + 300), b = phones.slice(i, i + 300);
      for (const [col, vals] of [["contact_id", a], ["phone10", b]] as const) {
        if (!vals.length) continue;
        const { data, error } = await svc.from(TABLE).select("contact_id, phone10").in(col, vals);
        if (isMissingTable(error)) { res.tableMissing = true; if (!dryRun) throw new Error(`${TABLE} table missing (supabase/still-sms.sql)`); break; }
        if (error) throw new Error(error.message);
        for (const r of data ?? []) { known.add(r.contact_id as string); if (r.phone10) knownPhones.add(r.phone10 as string); }
      }
    }
    /* Her first pick as the deposit email and the pick text recorded it (each
       enrols every picker once, minutes after the pick): a stamp that is only
       a pay-link open is put back on that earlier moment. */
    const earlier = new Map<string, number>();
    const fresh0 = ids.filter((id) => !known.has(id));
    for (const tbl of ["pick_email_people", "pick_sms_people"]) {
      for (let i = 0; i < fresh0.length; i += 300) {
        const { data, error } = await svc.from(tbl).select("contact_id, picked_at").in("contact_id", fresh0.slice(i, i + 300));
        if (error) throw new Error(`${tbl}: ${error.message}`); // can't tell a link open from a pick → nothing this run
        for (const r of data ?? []) {
          const ms = Date.parse(String(r.picked_at ?? ""));
          if (Number.isFinite(ms)) earlier.set(r.contact_id as string, Math.min(earlier.get(r.contact_id as string) ?? Infinity, ms));
        }
      }
    }
    /* Only people who could get it are recorded: the cheap gates below (our
       own lists and her funnel rows) run again at the decision, so whoever
       is left out now is looked at again on the next run. */
    const studioGate = (loc: string, slug: string) => {
      if (skipLocs.has(loc) || loc === AGENCY_LOCATION) return false;
      if (testSlugs.has(slug)) return true;
      const st = studio(loc);
      return !!st && st.live && versions.has(st.version) && cbOn.has(loc);
    };
    const paidRow = (r: PickLead) => !!r.paid_at || PAID_STATUS.has(String(r.ghl_status ?? ""));
    const fresh: { contactId: string; latest: PickLead; pickMs: number; phone10: string }[] = [];
    const enrolledPhones = new Set<string>();
    for (const [contactId, rows] of byContact) {
      if (known.has(contactId)) continue;
      const withPick = rows.filter((r) => r.picked_time_at);
      if (!withPick.length) continue;
      const stampMs = Math.max(...withPick.map((r) => Date.parse(String(r.picked_time_at))).filter(Number.isFinite));
      if (!Number.isFinite(stampMs) || stampMs < fromMs) continue;
      // Her pick moment: the earliest record of this visit (30 days) — a later stamp may be only a pay-link open.
      const prior = earlier.get(contactId);
      const pickMs = prior !== undefined && prior >= stampMs - VISIT_MS ? Math.min(prior, stampMs) : stampMs;
      if (pickMs < startAtMs || pickMs < now - LAST_MS) continue; // her pick is older (she only opened a link) or before the switch-on
      const latest = newestRow(withPick);
      // A lead whose newest form is older than the visit only opened an old link (from before the email and pick text kept records).
      if (Date.parse(String(latest.created_at ?? "")) < pickMs - VISIT_MS) continue;
      if (!studioGate(latest.location_id, latest.slug) || rows.some(paidRow)) continue;
      if (rows.some((r) => (r.answers ?? {}).disqualified) || (!testSlugs.has(latest.slug) && rows.some((r) => isTest(r)))) continue;
      const phone10 = last10(latest.phone);
      if (phone10.length === 10 && (knownPhones.has(phone10) || enrolledPhones.has(phone10))) continue;
      if (phone10.length === 10) enrolledPhones.add(phone10);
      fresh.push({ contactId, latest, pickMs, phone10 });
    }
    // Studio clocks, read once per studio (in parallel).
    const locs = [...new Set(fresh.map((f) => f.latest.location_id))];
    let li = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { while (li < locs.length) await tz(locs[li++]); }));
    const queue: Person[] = [];
    for (const { contactId, latest, pickMs, phone10 } of fresh) {
      /* First look: when her window opens on the studio's clock. Her own clock
         may differ (and may still have open hours when the studio's has none):
         no window on the studio's clock → look now, the decision uses hers. */
      const stz = (await tz(latest.location_id)) || "America/New_York";
      const opens = nextStillAt(now, pickMs, stz, holidays);
      const arm = stillSmsArm(latest.phone);
      const slotMs = Date.parse(String(latest.slot_iso ?? ""));
      const person: Person = {
        contact_id: contactId, location_id: latest.location_id, slug: latest.slug, lead_id: latest.id ?? null, phone: latest.phone, phone10: phone10 || null, arm,
        picked_at: new Date(pickMs).toISOString(), slot_at: Number.isFinite(slotMs) ? new Date(slotMs).toISOString() : null, status: "pending", attempts: 0, decided_at: null,
        due_at: new Date(opens ?? now).toISOString(),
      };
      res.enrolled[arm]++;
      if (dryRun) { queue.push(person); continue; }
      const { error } = await svc.from(TABLE).insert(person);
      if (error && !/duplicate key/i.test(error.message)) res.errors.push(`enrol ${contactId}: ${error.message}`);
    }

    // ── 2. Who is due ──
    let due: Person[];
    const offset = dryRun ? Math.max(0, Math.floor(opts.offset ?? 0)) : 0;
    if (dryRun) {
      due = queue.slice(offset, offset + (opts.limit ?? queue.length));
    } else {
      let q = svc.from(TABLE).select(PERSON_COLS).eq("status", "pending").lte("due_at", new Date(now).toISOString()).gte("picked_at", startAt);
      if (only) q = q.in("contact_id", [...only]);
      const { data, error } = await q.order("due_at").limit(opts.limit ?? 60);
      if (error) throw new Error(error.message);
      due = (data ?? []) as Person[];
    }

    // Texts already sent per studio in the last day (the daily cap).
    const sentToday = new Map<string, number>();
    if (!dryRun) {
      const { data } = await svc.from(TABLE).select("location_id").eq("status", "sent").gte("sent_at", new Date(now - DAY).toISOString());
      for (const r of data ?? []) sentToday.set(r.location_id as string, (sentToday.get(r.location_id as string) ?? 0) + 1);
    }

    const stamp = () => new Date().toISOString();
    const bumpSkip = (p: Person, why: string, detail?: string) => {
      res.skipped[p.arm][why] = (res.skipped[p.arm][why] ?? 0) + 1;
      res.skippedList?.push({ contactId: p.contact_id, slug: p.slug, arm: p.arm, reason: why, ...(detail ? { detail } : {}) });
    };
    const applySkip = async (p: Person, why: string, detail?: string) => {
      bumpSkip(p, why, detail);
      if (dryRun) return;
      await svc.from(TABLE).update({ status: why, reason: detail?.slice(0, 200) ?? null, due_at: null, updated_at: stamp() }).eq("contact_id", p.contact_id).eq("status", "pending");
    };
    const applyLater = async (p: Person, why: string) => {
      res.errors.push(`${p.slug}: ${why}`);
      if (dryRun) { bumpSkip(p, "cant_check", why); return; }
      const attempts = p.attempts + 1;
      await svc.from(TABLE).update({
        attempts, error: why.slice(0, 300), updated_at: stamp(),
        due_at: attempts >= MAX_ATTEMPTS ? null : new Date(now + 30 * 60_000).toISOString(),
        status: attempts >= MAX_ATTEMPTS ? "check_failed" : "pending",
      }).eq("contact_id", p.contact_id).eq("status", "pending");
    };
    const applyDefer = async (p: Person, at: number, why: string) => {
      res.deferred[why] = (res.deferred[why] ?? 0) + 1;
      if (dryRun) return;
      await svc.from(TABLE).update({ due_at: new Date(at).toISOString(), reason: why, updated_at: stamp() }).eq("contact_id", p.contact_id).eq("status", "pending");
    };

    let settingsAt = Date.now();
    const stillOn = async () => {
      if (testOnly) return true;
      if (Date.now() - settingsAt > 20_000) { settings = await getStillSmsSettings(svc); settingsAt = Date.now(); }
      return settings.enabled && settings.startAt === startAt;
    };
    const restores: Promise<void>[] = [];
    const restoreAi = async (p: Person, tok: string, messageId: string | null, text: string, first: string) => {
      let r: AiRestore;
      try {
        r = await keepAiOn(tok, p.location_id, p.contact_id, { messageId, text });
      } catch (e) {
        r = { result: "failed", tagsAfter: [], error: e instanceof Error ? e.message : String(e) };
      }
      res.aiRestored[r.result] = (res.aiRestored[r.result] ?? 0) + 1;
      const warn = r.result === "failed" ? `AI not back on: ${r.error ?? ""}` : r.result === "replied_during_restore" ? r.error ?? null : null;
      await svc.from(TABLE).update({ ai_restore: r.result, ai_restore_at: stamp(), updated_at: stamp(), ...(warn ? { error: warn.slice(0, 300) } : {}) })
        .eq("contact_id", p.contact_id).then(() => undefined, () => undefined);
      if (warn) {
        res.errors.push(`${p.slug}: ${warn}`);
        const studioName = funnels.get(p.slug)?.client_name ?? p.slug;
        const filed = await fileAlert(svc, {
          type: "still_sms", severity: "high",
          // She replied while the AI was coming back: the AI usually answers her a minute later — wait and look again (lib/reply-wait).
          ...(r.result === "replied_during_restore" ? { status: "waiting" as const } : {}),
          title: `${studioName}: ${first} got the "still want your time?" text, but ${r.result === "failed" ? "the AI did not switch back on" : "she replied while the AI was switching back on"} — please answer her`,
          detail: `Text sent: "${text}". ${r.error ?? ""}`.trim(),
          source_key: `still_sms:${p.contact_id}`,
          meta: { link: `https://app.gohighlevel.com/v2/location/${p.location_id}/contacts/detail/${p.contact_id}`, contact_name: first, location_id: p.location_id, contact_id: p.contact_id, result: r.result },
        }).catch(() => false);
        if (filed) res.alerts++;
      }
    };

    let next = 0, sending = 0, stopped = false;
    async function one(p: Person) {
      let d: Decision;
      try {
        d = await decideOne(ctx, p);
      } catch (e) {
        d = { kind: "later", why: e instanceof Error ? e.message : String(e) };
      }
      res.checked++;
      if (d.kind === "skip") return applySkip(p, d.why, d.detail);
      if (d.kind === "later") return applyLater(p, d.why);
      if (d.kind === "defer") return applyDefer(p, d.at, d.why);

      const preview: StillPreview = {
        contactId: p.contact_id, slug: p.slug, locationId: p.location_id, arm: p.arm, version: d.version, pickedAt: d.pickedAt,
        slotIso: d.slotIso, dueAt: new Date(d.sendAt).toISOString(), text: d.text, segments: smsSegments(d.text).segments,
      };
      if (dryRun) { (p.arm === "sms" ? res.wouldSend! : res.wouldHold!).push(preview); return; }

      const decidedAt = p.decided_at ?? new Date(now).toISOString();
      const decidedCols = { decided_at: decidedAt, picked_at: d.pickedAt, slot_at: new Date(Date.parse(d.slotIso)).toISOString(), version: d.version, updated_at: stamp() };
      if (p.arm === "hold") {
        const { data: held } = await svc.from(TABLE).update({ status: "held", ...decidedCols }).eq("contact_id", p.contact_id).eq("status", "pending").select("contact_id");
        if (held?.length) res.held++;
        return;
      }
      // Last gates right before the text.
      if (elapsed() > SEND_DEADLINE_MS) { res.partial = true; return; } // stays pending: next run
      if (!(await stillOn())) { stopped = true; res.partial = true; return; }
      if (res.sent + sending >= MAX_SENDS_PER_RUN) { res.deferred.run_limit = (res.deferred.run_limit ?? 0) + 1; return; }
      if ((sentToday.get(p.location_id) ?? 0) >= PER_STUDIO_DAY) return applyDefer(p, now + 3 * HOUR, "studio_daily_cap");
      const tok = await ctx.token(p.location_id);
      if (!tok) return applyLater(p, "no GHL token for the sub-account");
      // Her tags once more (an artist may have taken over while we read): a new "ai off" or a stop tag → no text.
      const cr = await contactNow(tok, p.contact_id);
      if (cr.kind !== "ok") return cr.kind === "gone" ? applySkip(p, "contact_gone") : applyLater(p, cr.why);
      const tagsNow = lowerTags(cr.c);
      if (tagsNow.includes("ai off") && !d.tagsBefore.includes("ai off")) return applySkip(p, "ai_off_new");
      if (hasPaidTag(cr.c) || hasGoodbyeTag(tagsNow) || tagsNow.some((t) => STOP_TAGS.includes(t)) || pickSmsTagStop(tagsNow)) return applySkip(p, "tag_changed");
      sentToday.set(p.location_id, (sentToday.get(p.location_id) ?? 0) + 1);
      sending++;
      try {
        // Claim before sending — a crash can lose one text, never send it twice.
        const { data: claimed } = await svc.from(TABLE)
          .update({ status: "sent", sent_at: stamp(), text: d.text, ...decidedCols })
          .eq("contact_id", p.contact_id).eq("status", "pending").select("contact_id");
        if (!claimed?.length) { sentToday.set(p.location_id, (sentToday.get(p.location_id) ?? 1) - 1); return; }
        const s = await sendSms(tok, p.contact_id, d.text);
        if (s.ok) {
          res.sent++;
          await svc.from(TABLE).update({ message_id: s.messageId, attempts: 0, error: null, updated_at: stamp() }).eq("contact_id", p.contact_id);
          restores.push(restoreAi(p, tok, s.messageId, d.text, d.first));
          return;
        }
        const err = s.error ?? `HTTP ${s.status}`;
        res.errors.push(`${p.slug}: ${err}`);
        // A 5xx or a timeout may have gone out anyway — keep the claim: one possibly-missed text beats a double.
        if (s.unknown || s.status >= 500) {
          await svc.from(TABLE).update({ error: `${s.unknown ? "unknown: " : ""}${err}`.slice(0, 300), updated_at: stamp() }).eq("contact_id", p.contact_id);
          restores.push(restoreAi(p, tok, null, d.text, d.first)); // it may have gone out — then CloseBot switches off too
          return;
        }
        sentToday.set(p.location_id, (sentToday.get(p.location_id) ?? 1) - 1);
        const attempts = p.attempts + 1;
        const optOut = /\bdnd\b|do not disturb|opt(ed)?[\s-]?out|unsubscrib/i.test(err);
        await svc.from(TABLE).update({
          sent_at: null, attempts, error: err.slice(0, 300), updated_at: stamp(),
          due_at: optOut || attempts >= MAX_ATTEMPTS ? null : new Date(now + 30 * 60_000).toISOString(),
          status: optOut ? "sms_dnd" : attempts >= MAX_ATTEMPTS ? "send_failed" : "pending",
        }).eq("contact_id", p.contact_id);
      } finally {
        sending--;
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        if (stopped) return;
        if (elapsed() > budget) { res.partial = true; return; }
        if (!dryRun && res.sent + sending >= MAX_SENDS_PER_RUN) return;
        const p = due[next++];
        if (!p) return;
        try {
          await one(p);
        } catch (e) {
          res.errors.push(`${p.contact_id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }));
    res.unchecked = Math.max(0, due.length - res.checked);
    if (dryRun) {
      const done = Math.min(next, due.length);
      res.page = { offset, size: done, total: queue.length, nextOffset: offset + done < queue.length ? offset + done : null };
    }
    await Promise.allSettled(restores);
  }
}

// ─── Readout ────────────────────────────────────────────────────────────────
/* Both sides counted the same way: everyone who passed every check at the
   moment of the text ("decided": texted, or the send failed; held-back side:
   recorded). Paid = one of her funnel rows in the studio — her contact or
   her phone — paid within 7 days after that moment. Said in the owner's
   words: "X got the text, Y paid after" vs "X got no text, Y paid anyway". */
const MATURE_MS = 7 * DAY;
export const READ_MIN_PER_SIDE = 600, READ_MIN_PAID = 40;
export type StillSide = {
  enrolled: number; pending: number; decided: number; sent: number; sendFailed: number; skipped: Record<string, number>;
  paid: number; matured: { decided: number; paid: number }; clicked: number; paidAfterClick: number;
  paidPct: number | null; // null until the gate is met
};
export type StillSmsSummary = {
  settings: StillSmsSettings; tableMissing: boolean;
  sides: { sms: StillSide; hold: StillSide };
  plain: { sms: string; hold: string };
  gate: { minPerSide: number; minPaid: number; ready: boolean };
  aiRestore: Record<string, number>; errors: number; lastError: string | null;
};

export async function stillSmsSummary(svc: Svc): Promise<StillSmsSummary> {
  const settings = await getStillSmsSettings(svc);
  type Row = Person & { sent_at: string | null; clicked_at: string | null; error: string | null; updated_at: string; ai_restore: string | null };
  const people: Row[] = [];
  let tableMissing = false;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from(TABLE).select(`${PERSON_COLS}, sent_at, clicked_at, error, updated_at, ai_restore`).order("contact_id").range(from, from + 999);
    if (isMissingTable(error)) { tableMissing = true; break; }
    if (error) throw new Error(error.message);
    people.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  const decided = people.filter((p) => p.decided_at);
  // Paid rows from the first decision on (a row with no payment time counts as paid, time unknown).
  const firstMs = Math.min(...decided.map((p) => Date.parse(p.decided_at as string)).filter(Number.isFinite));
  const paidByContact = new Map<string, number | null>(), paidByPhone = new Map<string, number | null>();
  if (Number.isFinite(firstMs)) {
    const since = new Date(firstMs - DAY).toISOString();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await svc.from("onebox_leads").select("ghl_contact_id, location_id, phone, ghl_status, paid_at, created_at")
        .or(`paid_at.gte.${since},and(paid_at.is.null,ghl_status.in.(${[...PAID_STATUS].join(",")}),created_at.gte.${new Date(firstMs - 30 * DAY).toISOString()})`)
        .order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const r of data ?? []) {
        const t = r.paid_at ? Date.parse(r.paid_at as string) : null;
        const add = (m: Map<string, number | null>, k: string) => { const prev = m.get(k); m.set(k, prev === undefined ? t : prev == null || t == null ? (prev ?? t) : Math.min(prev, t)); };
        if (r.ghl_contact_id) add(paidByContact, r.ghl_contact_id as string);
        const p10 = last10(r.phone as string);
        if (p10.length === 10) add(paidByPhone, `${r.location_id}|${p10}`);
      }
      if (!data || data.length < 1000) break;
    }
  }
  const nowMs = Date.now();
  const side = (arm: Arm): StillSide => {
    const ps = people.filter((p) => p.arm === arm);
    const skipped: Record<string, number> = {};
    let paid = 0, mDecided = 0, mPaid = 0, clicked = 0, paidAfterClick = 0;
    for (const p of ps) {
      if (!p.decided_at) { if (p.status !== "pending") skipped[p.status] = (skipped[p.status] ?? 0) + 1; continue; }
      const dMs = Date.parse(p.decided_at);
      const times = [paidByContact.get(p.contact_id), p.phone10 ? paidByPhone.get(`${p.location_id}|${p.phone10}`) : undefined].filter((x) => x !== undefined) as (number | null)[];
      const known = times.filter((x): x is number => x != null && x >= dMs - HOUR);
      const at = known.length ? Math.min(...known) : times.includes(null) ? null : undefined;
      const won = at === null || (at !== undefined && at <= dMs + MATURE_MS);
      if (won) paid++;
      if (nowMs - dMs >= MATURE_MS) { mDecided++; if (won) mPaid++; }
      if (p.clicked_at) { clicked++; if (won && at != null && at >= Date.parse(p.clicked_at)) paidAfterClick++; }
    }
    return {
      enrolled: ps.length, pending: ps.filter((p) => p.status === "pending").length, decided: ps.filter((p) => p.decided_at).length,
      sent: ps.filter((p) => p.status === "sent").length, sendFailed: ps.filter((p) => p.status === "send_failed").length, skipped,
      paid, matured: { decided: mDecided, paid: mPaid }, clicked, paidAfterClick, paidPct: null,
    };
  };
  const s = side("sms"), h = side("hold");
  const ready = s.matured.decided >= READ_MIN_PER_SIDE && h.matured.decided >= READ_MIN_PER_SIDE && s.matured.paid + h.matured.paid >= READ_MIN_PAID;
  if (ready) {
    s.paidPct = Math.round((s.matured.paid / s.matured.decided) * 1000) / 10;
    h.paidPct = Math.round((h.matured.paid / h.matured.decided) * 1000) / 10;
  }
  const errs = people.filter((p) => p.error).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return {
    settings, tableMissing, sides: { sms: s, hold: h },
    plain: {
      sms: `${s.decided} picked for the text (${s.sent} sent), ${s.paid} paid after${s.clicked ? ` (${s.clicked} opened the link)` : ""}`,
      hold: `${h.decided} got no text (held back), ${h.paid} paid anyway`,
    },
    gate: { minPerSide: READ_MIN_PER_SIDE, minPaid: READ_MIN_PAID, ready },
    aiRestore: people.filter((p) => p.sent_at).reduce<Record<string, number>>((acc, p) => {
      const k = p.ai_restore ?? (Date.now() - Date.parse(p.sent_at as string) > 5 * 60_000 ? "not_run" : "running");
      acc[k] = (acc[k] ?? 0) + 1; return acc;
    }, {}),
    errors: errs.length, lastError: errs[0]?.error ?? null,
  };
}
