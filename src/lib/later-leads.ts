import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { locationTimezone } from "@/lib/onebox";
import { firstName, leadTimezone } from "@/lib/pick-email";
import { areaWords, history, byPerson, type Msg } from "@/lib/ai-back-on";
import { CLIENTS_KEY, loadDirectory, type CbClients } from "@/lib/closebot-coverage";
import { byCloseBot, isCall, localParts, addDays, noTextDays } from "@/lib/rebook-sms";
import { lfuChainContacts } from "@/lib/blast";

type Svc = ReturnType<typeof createServiceClient>;

/* "Later" leads check-back (Task 42, owner yes on the words 12/10/2026).

   THE LEAK: a lead tells the AI "later" — after the holidays, saving money,
   need to think, I'll get back to you. The AI often says "I'll check back in
   January", then a goodbye; nothing is planned in CloseBot, so nobody ever
   writes again. Live check 12/10: 34 of 35 such leads had no check-back
   planned in CloseBot; the AI's own promise is wiped when she answers
   "thanks" (CloseBot clears its planned follow-up on every new text).

   THE FIX: once a night this job finds those leads, picks the day she named
   (or a short default), and plans ONE exact, owner-approved text for that
   day, 11 AM her time, Mon–Fri, never a holiday. If she does not answer, ONE
   last nudge 3 weeks later. Then nothing. When she answers, the studio's AI
   answers her as usual (a booking still needs the reservation fee).

   Half of the picked leads get the text, half are only recorded (salted
   phone hash "later-leads-v1"), so "paid after the text" can be compared
   with "paid anyway".

   THIS FILE PICKS AND PLANS. Delivery (owner yes 12/11/2026): the Mac Mini
   books the text as a CloseBot "scheduled text" (cancel on reply), after
   checking in CloseBot that nothing is planned yet: src/lib/later-leads-book.ts.
   Ships OFF (app_settings "later_leads" {on}). Never Alluring or Yeni. */

export const LATER_LEADS_KEY = "later_leads";
const GHL = "https://services.leadconnectorhq.com";
const MODEL = process.env.LATER_LEADS_MODEL || "claude-opus-5-5";
const LOOKBACK_MS = 3 * 86400_000;  // leads whose chat moved in the last 3 days
const SEND_HOUR = 11;               // her clock
const LAST_NUDGE_DAYS = 21;
const DEFAULT_DAYS = { think: 3, money: 14 } as const;
const MAX_AHEAD_DAYS = 120;         // a named date further out than this is not planned
const AREA_FIELD_KEY = "contact.which_areas_would_you_like_treated";

/* Studios the owner keeps out of every change: Yeni + Alluring PMU (Alluring protected again 12/07/2026). */
export const LATER_SKIP_LOCATIONS = new Set(["dYwyxDQHMeVYzdEkste0", "bfrgIDvy4mFHwaQ2TOOq"]);

// ─── The words (owner yes 12/10/2026, word for word) ────────────────────────
export type LaterKind = "time" | "think" | "money";
export const LATER_TEXTS = {
  time: "Hi {first}, it's {name}! You mentioned {when} would be a better time for your {area} 😊 Would you like me to find you a time that works?",
  // owner yes 12/17/2026 ("Yes, both"): the old "any questions?" got "No" answers that set off the promo.
  think: "Hi {first}, it's {name}! Just checking in 😊 Are you still thinking about your {area}, or should I close your request for now?",
  money: "Hi {first}, it's {name}! No pressure at all. Whenever you're ready for your {area}, I'm happy to find a time that fits you. Would sometime next month work?",
  last: "Hi {first}, it's {name}. I'll keep your request for your {area} saved here. Just text me whenever you're ready 💕",
} as const;

/** Fills one approved text. No area on file → "permanent makeup". No AI name → null (never guess a name). */
export function laterText(which: keyof typeof LATER_TEXTS, v: { first: string; name: string; area: string; when?: string }): string | null {
  const name = v.name.trim();
  if (!name) return null;
  if (which === "time" && !v.when) return null;
  return LATER_TEXTS[which]
    .replace("{first}", v.first || "there")
    .replace("{name}", name)
    .replace("{area}", v.area || "permanent makeup")
    .replace("{when}", v.when ?? "");
}

/** Same side for every visit of one person; unrelated to every other test's split. */
export function laterArm(phone: string | null | undefined): "text" | "hold" {
  const last10 = String(phone ?? "").replace(/\D/g, "").slice(-10);
  return createHash("sha256").update(`later-leads-v1:${last10}`).digest()[0] & 1 ? "text" : "hold";
}

// ─── The day ────────────────────────────────────────────────────────────────
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** First Mon–Fri on/after `ymd` that is not a no-text day. */
export function firstWorkday(ymd: string): string {
  let d = ymd;
  for (let i = 0; i < 14; i++) {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd >= 1 && wd <= 5 && !noTextDays(Number(d.slice(0, 4))).has(d)) return d;
    d = addDays(d, 1);
  }
  return d;
}

/* The check-back day. `named` = the day the model read from her words
   (YYYY-MM-DD; a month alone = its 5th, so "January" → after New Year's week).
   No day named → think: +3 days, money: +14 days. */
/* Her own words for the time text ("You mentioned {when} would be…"): only a short known phrase, else the month's name. */
const WHEN_OK = /^(january|february|march|april|may|june|july|august|september|october|november|december|after (the holidays|christmas|the new year)|next (week|month)|the \d{1,2}(st|nd|rd|th))$/i;
export function whenWords(her: string | null | undefined, ymd: string): string {
  const w = String(her ?? "").trim();
  if (WHEN_OK.test(w)) return /^[a-z]/.test(w) && /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w;
  return MONTHS[Number(ymd.slice(5, 7)) - 1];
}

export function checkBackDay(kind: LaterKind, named: string | null, todayYmd: string, her?: string | null): { ymd: string; when: string | null } | null {
  if (kind === "time") {
    if (!named || !/^\d{4}-\d{2}-\d{2}$/.test(named)) return null;
    if (named <= todayYmd || named > addDays(todayYmd, MAX_AHEAD_DAYS)) return null;
    const ymd = firstWorkday(named);
    return { ymd, when: whenWords(her, named) };
  }
  return { ymd: firstWorkday(addDays(todayYmd, DEFAULT_DAYS[kind])), when: null };
}

/** 11:00 on `ymd` in `tz`, as a UTC ISO string (DST-safe: tries both offsets). */
export function elevenAm(ymd: string, tz: string): string {
  for (let off = -12; off <= 14; off++) {
    const ms = Date.parse(`${ymd}T${String(SEND_HOUR).padStart(2, "0")}:00:00Z`) - off * 3600_000;
    const p = localParts(ms, tz);
    if (p.ymd === ymd && p.hour === SEND_HOUR) return new Date(ms).toISOString();
  }
  return new Date(Date.parse(`${ymd}T16:00:00Z`)).toISOString(); // 11 AM Eastern-ish fallback
}

// ─── Reading her words ──────────────────────────────────────────────────────
/* Cheap first pass so the model only reads likely threads. Bella's 12/09 read
   showed keywords alone lie, so the model decides; this only narrows. */
export const LATER_HINT = /later|after (the )?(holidays?|christmas|new year)|holidays?|january|february|march|new year|next (week|month|year)|sav(e|ing)|money|budget|pay ?day|paycheck|afford|think (about|it)|get back|reach (back )?out|let you know|when i'?m ready|not (right )?now|in touch|busy|out of town|tax/i;

const SYSTEM = `You read a text thread between a permanent-makeup studio (AI assistant or artist) and a lead who has NOT booked or paid.
Decide whether she put it off for later, and why. Today is {today}.
Answer kind:
- "time": she named a time to come back: a month, a date, "after the holidays" (= January), "next week", "after my trip on the 20th"…; give that day as named (YYYY-MM-DD; a month alone = the 5th of that month; "after the holidays"/"after New Year" = the 5th of January; "next week" = next Monday).
- "money": she must save, wait for money, payday, taxes, or said it costs too much right now but still wants it later.
- "think": she needs to think, will get back / reach out / let us know, is busy now, without a time.
- "none": anything else: a clear no or stop, not interested, wrong number, already booked or paid (any form), the artist took it over or moved to a call/DM, she is an existing client, medical reasons, angry, or the thread is unclear.
When unsure → "none".
Also say if she writes in English ("english": false when her own texts are mostly another language).
For "time" also give "when": the words she used, picked from this list only: a month name ("January"), "after the holidays", "after Christmas", "after the new year", "next week", "next month", "the 22nd"-style day. Else null.
Reply with JSON only: {"kind":"time"|"money"|"think"|"none","date":"YYYY-MM-DD"|null,"when":string|null,"english":true|false,"why":"<at most 12 plain words>"}`;

function threadText(msgs: Msg[]): string {
  return [...msgs].sort((a, b) => a.at - b.at).slice(-30).map((m) => {
    const when = new Date(m.at).toISOString().slice(0, 16).replace("T", " ");
    const who = m.dir === "inbound" ? "LEAD" : byCloseBot(m) ? "AI" : byPerson(m) ? "ARTIST" : "AUTO";
    const body = isCall(m) ? "(phone call)" : (m.body || "(no text)").replace(/\s+/g, " ").slice(0, 400);
    return `[${when}] ${who}: ${body}`;
  }).join("\n");
}

export type LaterRead = { kind: LaterKind | "none"; date: string | null; when?: string | null; english: boolean; why: string };
export type Judge = (thread: string, todayYmd: string) => Promise<LaterRead | null>;

export const modelJudge: Judge = async (thread, todayYmd) => {
  try {
    const client = new Anthropic();
    const res = await client.messages.create({
      model: MODEL, max_tokens: 800,
      system: SYSTEM.replace("{today}", todayYmd),
      messages: [{ role: "user", content: `Thread (oldest first):\n${thread}\n\nJSON only.` }],
    });
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]) as Partial<LaterRead>;
    const kind = ["time", "money", "think", "none"].includes(String(j.kind)) ? (j.kind as LaterRead["kind"]) : null;
    if (!kind) return null;
    return { kind, date: typeof j.date === "string" ? j.date : null, when: typeof j.when === "string" ? j.when : null, english: j.english !== false, why: String(j.why ?? "").slice(0, 120) };
  } catch {
    return null;
  }
};

// ─── Who is out before the model reads ──────────────────────────────────────
const STOP_TAGS = ["fanbasis buyer", "deposit collected", "booked", "onebox-booked", "declining", "stop nurturing", "opted out", "opt out", "dnd", "do not contact", "wrong number", "not interested", "ai handoff", "later-leads", "later-leads hold"];
export function tagStop(tags: string[]): string | null {
  const hit = STOP_TAGS.find((t) => tags.includes(t));
  if (hit) return hit;
  // Gina's older-leads follow-up (lfu-backfill) already writes to her.
  const lfu = tags.find((t) => /^lfu/.test(t));
  return lfu ? "older-leads follow-up" : null;
}

/** Her texts are switched off (DND on, all or SMS). */
export function dndOn(c: Record<string, unknown>): boolean {
  const sms = String(((c.dndSettings as Record<string, { status?: string } | undefined> | undefined)?.SMS?.status) ?? "").toLowerCase();
  return c.dnd === true || (!!sms && sms !== "inactive");
}

// ─── The run (dry only) ─────────────────────────────────────────────────────
export type LaterPlan = {
  locationId: string; studio: string; contactId: string; lead: string; arm: "text" | "hold"; kind: LaterKind;
  sourceId: string;   // the studio's CloseBot source: the Mac Mini only books on a lead of THIS source
  fill: { first: string; name: string; area: string }; // what went into the text (the last nudge reuses it)
  herWords: string; why: string; sendAt: string; text: string; lastNudgeAt: string;
};
export type LaterRun = { studios: number; candidates: number; read: number; plans: LaterPlan[]; skipped: Record<string, number>; errors: string[]; locations?: string[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function search(tok: string, locationId: string, sinceIso: string, maxPages = 5): Promise<{ id: string; tags: string[] }[] | null> {
  const out: { id: string; tags: string[] }[] = [];
  for (let page = 1; page <= maxPages; page++) {
    let r: Response | null = null;
    for (let i = 0; i < 4; i++) {
      r = await fetch(`${GHL}/contacts/search`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ locationId, page, pageLimit: 100, filters: [{ field: "dateUpdated", operator: "range", value: { gte: sinceIso } }, { field: "tags", operator: "eq", value: "(v3)" }], sort: [{ field: "dateUpdated", direction: "desc" }] }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      if (r && r.status !== 429 && r.status < 500) break;
      await sleep(2_000 * (i + 1));
    }
    if (!r || !r.ok) return null;
    const cs = (((await r.json().catch(() => ({}))) as { contacts?: { id?: string; tags?: string[] }[] }).contacts ?? []);
    for (const c of cs) if (c.id) out.push({ id: String(c.id), tags: (c.tags ?? []).map((t) => String(t).toLowerCase()) });
    if (cs.length < 100) break;
  }
  return out;
}

/* ONE-TIME catch-up (owner 12/11/2026: "just one time, scan all the chats and
   put the next check-in"): the same picker over a longer window
   (opts.lookbackDays, max ONCE_MAX_DAYS). A "time" lead whose named day has
   already passed is not picked (her words no longer fit); "think"/"money"
   leads get their check-in counted from today. Started by the owner only:
   /api/cron/later-leads?once=1 (dry=1 first). */
export const ONCE_MAX_DAYS = 120;

export async function planLaterLeads(svc: Svc, opts: { now?: Date; judge?: Judge; onlyLocations?: string[]; maxReads?: number; lookbackDays?: number; listOnly?: boolean } = {}): Promise<LaterRun> {
  const now = (opts.now ?? new Date()).getTime();
  const LOOKBACK = opts.lookbackDays ? Math.min(ONCE_MAX_DAYS, Math.max(1, opts.lookbackDays)) * 86400_000 : LOOKBACK_MS;
  const maxPages = opts.lookbackDays ? 40 : 5;
  const judge = opts.judge ?? modelJudge;
  const res: LaterRun = { studios: 0, candidates: 0, read: 0, plans: [], skipped: {}, errors: [] };
  const skip = (why: string) => { res.skipped[why] = (res.skipped[why] ?? 0) + 1; };

  // Studios: Live V3 whose CloseBot AI is on (daily CloseBot check), minus Yeni + Alluring.
  const dir = await loadDirectory(svc);
  const { data: cbRow } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
  const cb = (cbRow?.value ?? null) as CbClients | null;
  const aiOn = new Map((cb?.clients ?? []).filter((r) => r.loc && r.s === "on").map((r) => [r.loc as string, r] as const));
  const { data: snapRow } = await svc.from("app_settings").select("value").eq("key", "closebot_sources").maybeSingle();
  const aiName = new Map<string, string>(); // location → the name the AI calls itself in that studio
  const sourceOf = new Map<string, string>(); // location → its CloseBot source id (the one with an agent ON)
  for (const s of ((snapRow?.value as { sources?: { id: string; k: string; f: { a: string; on: boolean; p?: string }[] }[] } | null)?.sources ?? [])) {
    const p = s.f.find((f) => f.on && f.p)?.p;
    if (p) aiName.set(s.k, p);
    if (s.f.some((f) => f.on)) sourceOf.set(s.k, s.id);
  }
  const studios = dir.v3.filter((s) => s.locationId && s.status.toLowerCase() === "live" && !LATER_SKIP_LOCATIONS.has(s.locationId) && aiOn.has(s.locationId)
    && (!opts.onlyLocations || opts.onlyLocations.includes(s.locationId)));
  res.studios = studios.length;
  // listOnly: just the studios a run would read (the nightly run goes one studio per call, a whole-fleet read does not fit in one call).
  if (opts.listOnly) return { ...res, locations: studios.map((x) => x.locationId as string) };
  const sinceIso = new Date(now - LOOKBACK).toISOString();
  let reads = 0;

  for (const s of studios) {
    const loc = s.locationId as string;
    const tok = (await getAppLocationToken(loc)).token;
    if (!tok) { res.errors.push(`${s.business}: no token`); continue; }
    const locTz = await locationTimezone(loc, tok).catch(() => "");
    const list = await search(tok, loc, sinceIso, maxPages);
    if (!list) { res.errors.push(`${s.business}: search failed`); continue; }
    const sourceId = sourceOf.get(loc);
    if (!sourceId) { res.errors.push(`${s.business}: no CloseBot source in the last daily check`); continue; }
    const inLfu = await lfuChainContacts(loc);
    for (const c of list) {
      res.candidates++;
      if (inLfu.has(c.id)) { skip("older-leads follow-up"); continue; }
      const stop = tagStop(c.tags);
      if (stop) { skip(`tag ${stop}`); continue; }
      // Demo test 12/11: a CloseBot scheduled text still goes out with "ai off", but then nobody answers her reply. So never.
      if (c.tags.includes("ai off")) { skip("ai off (artist has her)"); continue; }
      const h = await history(tok, loc, c.id, now + 1);
      if (!h) { skip("thread unreadable"); continue; }
      const msgs = h.msgs;
      const lastIn = msgs.filter((m) => m.dir === "inbound" && !isCall(m)).sort((a, b) => b.at - a.at)[0];
      if (!lastIn || now - lastIn.at > LOOKBACK) { skip("she did not write lately"); continue; }
      const herRecent = msgs.filter((m) => m.dir === "inbound" && now - m.at < LOOKBACK).map((m) => m.body).join(" ");
      if (!LATER_HINT.test(herRecent)) { skip("no later words"); continue; }
      const lastPerson = msgs.filter((m) => byPerson(m)).sort((a, b) => b.at - a.at)[0];
      if (lastPerson && now - lastPerson.at < 7 * 86400_000) { skip("artist texted or called by hand this week"); continue; }
      if (opts.maxReads && reads >= opts.maxReads) { skip("read limit"); continue; }
      reads++; res.read++;
      const today = localParts(now, locTz || "America/New_York").ymd;
      const r = await judge(threadText(msgs), today);
      if (!r) { skip("model gave no answer"); continue; }
      if (r.kind === "none") { skip(`not later: ${r.why}`); continue; }
      if (!r.english) { skip("not English"); continue; }
      const day = checkBackDay(r.kind, r.date, today, r.when);
      if (!day) { skip("named day unusable"); continue; }
      const cr = await fetch(`${GHL}/contacts/${c.id}`, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" } }).catch(() => null);
      const contact = cr?.ok ? (((await cr.json()) as { contact?: Record<string, unknown> }).contact ?? null) : null;
      if (!contact) { skip("contact unreadable"); continue; }
      if (dndOn(contact)) { skip("texts switched off (DND)"); continue; }
      const tz = leadTimezone(contact, locTz);
      const fieldsR = await fetch(`${GHL}/locations/${loc}/customFields`, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" } }).catch(() => null);
      const fieldId = fieldsR?.ok ? ((((await fieldsR.json()) as { customFields?: { id: string; fieldKey?: string }[] }).customFields ?? []).find((f) => f.fieldKey === AREA_FIELD_KEY)?.id ?? null) : null;
      const area = areaWords(fieldId ? ((contact.customFields as { id: string; value?: unknown }[] | undefined) ?? []).find((f) => f.id === fieldId)?.value : "");
      const first = firstName(String(contact.firstName ?? ""), String(contact.contactName ?? ""));
      const text = laterText(r.kind, { first, name: aiName.get(loc) ?? "", area, when: day.when ?? undefined });
      if (!text) { skip("no AI name for this studio"); continue; }
      res.plans.push({
        locationId: loc, studio: s.business, contactId: c.id, sourceId, fill: { first, name: aiName.get(loc) ?? "", area }, lead: `${first} ${String(contact.lastName ?? "").slice(0, 1)}`.trim(),
        arm: laterArm(String(contact.phone ?? "")), kind: r.kind, herWords: lastIn.body.replace(/\s+/g, " ").slice(0, 160), why: r.why,
        sendAt: elevenAm(day.ymd, tz), text, lastNudgeAt: elevenAm(firstWorkday(addDays(day.ymd, LAST_NUDGE_DAYS)), tz),
      });
    }
  }
  return res;
}
