import type { SupabaseClient } from "@supabase/supabase-js";
import { accountHeaders, ghlJson, ghlContactUrl } from "@/lib/alerts";
import { localTimeLabel, nightTextStudios } from "@/lib/night-text-alert";

/* ── 📆 "AI named a date that already passed" (#337, 12/30/2026) ─────────────
   On 12/29 the AI check-in rules got a "never a passed date" line. A live read
   on 12/30 still found AI texts like "Your Monday, Dec 28 at 11 AM time isn't
   booked yet" sent on 12/30: the AI copies its own older check-ins, and the
   normal chat rules had no such line at all. This box tells us when it happens.
   Counted: a CloseBot text that names a day before "today" in studio time, a
   time earlier today, "Monday the 28th", or "Wednesday 9 AM" when her chat
   shows the Wednesday that was meant is over (12/31).
   One box per studio; it closes by itself after 48 h with no new one. */

const TYPE = "passed_date";
const LOOK_BACK_MS = 26 * 3600_000;
const QUIET_CLOSE_MS = 48 * 3600_000;
const MAX_PAST_DAYS = 60; // "Dec 28" with no year: only a recent past day is surely past, not next year's
const MAX_PAGES = 12;
const CHAT_BACK_MS = 30 * 86400_000; // how far back her chat is read for the full date
const DAY = 86400_000;

export type Msg = {
  id: string; contactId?: string; direction?: string; dateAdded: string; body?: string;
  meta?: { marketplace?: { appName?: string } } | null;
};
export type PassedDate = { id: string; contactId: string; at: string; localTime: string; body: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/* A clock time right after the day. Not the start of a range ("10 AM to 6 PM"): that is opening hours, not her time. */
const TIME = String.raw`(?:,?\s*(?:at\s+|@\s*)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b(?!\.?\s*(?:-|–|—|to\b|until\b|till\b)\s*(?:\d|noon|close)))?`;
/* Full or short month names only, so "may 5 people" or "marking 3" can't look like a date with a longer word. */
const DATE_RE = new RegExp(String.raw`\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:%|people|clients|spots|openings))(?:,?\s+(20\d\d))?` + TIME, "gi");
/* "Monday the 28th at 2 PM" */
const NTH_RE = new RegExp(String.raw`\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?,?\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b` + TIME, "gi");
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const NEAR_DAYS = 45;
/** The text itself says the day is over: that is the right thing to say. */
const SAYS_OVER_RE = /\b(?:has|have|is|are|already)\s+(?:already\s+)?passed\b/i;

/** Midnight UTC of "today" on the studio's calendar at the moment of the text. */
function localDay(iso: string, tz: string): number {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  return Date.parse(`${p}T00:00:00Z`);
}

/** Minutes since midnight on the studio's clock. */
function localMinutes(iso: string, tz: string): number {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso));
  const g = (k: string) => Number(p.find((x) => x.type === k)?.value ?? 0);
  return g("hour") * 60 + g("minute");
}

/** The days (midnight UTC) + clock time a text writes out in full: "Dec 28 at 11 AM", "Monday the 28th". */
function daysIn(body: string, iso: string, tz: string): { day: number; min: number | null }[] {
  const today = localDay(iso, tz);
  const year = new Date(today).getUTCFullYear();
  const clock = (h?: string, m?: string, ap?: string) => (h && ap ? ((Number(h) % 12) + (ap.toLowerCase() === "p" ? 12 : 0)) * 60 + Number(m ?? 0) : null);
  const out: { day: number; min: number | null }[] = [];
  for (const m of body.matchAll(DATE_RE)) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    const d = Number(m[2]);
    if (d < 1 || d > 31) continue;
    const min = clock(m[4], m[5], m[6]);
    if (m[3]) { out.push({ day: Date.UTC(Number(m[3]), month, d), min }); continue; }
    // No year written: past only when this day was over within the last 60 days, else the coming one.
    const past = [year, year - 1].map((y) => Date.UTC(y, month, d)).find((x) => x < today && today - x <= MAX_PAST_DAYS * DAY);
    const next = [year, year + 1].map((y) => Date.UTC(y, month, d)).find((x) => x >= today);
    if (past ?? next) out.push({ day: (past ?? next)!, min });
  }
  for (const m of body.matchAll(NTH_RE)) {
    // Weekday + day number fit one day only every few months: take the nearest one, and only if it is near.
    const wd = WEEKDAYS.indexOf(m[1].slice(0, 3).toLowerCase()), d = Number(m[2]);
    for (let i = 0; i <= NEAR_DAYS; i++) {
      const hit = [today + i * DAY, today - i * DAY].find((x) => new Date(x).getUTCDate() === d && new Date(x).getUTCDay() === wd);
      if (hit !== undefined) { out.push({ day: hit, min: clock(m[3], m[4], m[5]) }); break; }
    }
  }
  return out;
}

/** Does this text, sent at `iso`, name a day (or a time today) that was already over? (pure, tested) */
export function namesPassedDate(body: string, iso: string, tz: string): boolean {
  if (SAYS_OVER_RE.test(body)) return false;
  const today = localDay(iso, tz), now = localMinutes(iso, tz);
  return daysIn(body, iso, tz).some((x) => x.day < today || (x.day === today && x.min !== null && x.min < now));
}

/* "Wednesday 9 AM" with no date. From the text alone that is always the coming Wednesday, so it is judged by her own chat. */
const WEEKDAY_RE = new RegExp(String.raw`\b(sun|mon|tues|wednes|thurs|fri|satur)day,?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b(?!\.?\s*(?:-|–|—|to\b|until\b|till\b)\s*(?:\d|noon|close))`, "gi");
function weekdayTimes(body: string): { wd: number; min: number }[] {
  return [...body.matchAll(WEEKDAY_RE)].map((m) => ({ wd: WEEKDAYS.indexOf(m[1].slice(0, 3).toLowerCase()), min: ((Number(m[2]) % 12) + (m[4].toLowerCase() === "p" ? 12 : 0)) * 60 + Number(m[3] ?? 0) }));
}
/**
 * "Your Wednesday 9 AM time" (no date): over when the LAST earlier text to her
 * that wrote the same weekday and clock time with a date meant a day that is
 * now over. No such text in her chat = we can't know which week, so no flag.
 */
export function namesPassedWeekday(msg: Msg, chat: Msg[], tz: string): boolean {
  const body = msg.body ?? "";
  if (SAYS_OVER_RE.test(body)) return false;
  const today = localDay(msg.dateAdded, tz), now = localMinutes(msg.dateAdded, tz);
  const before = chat.filter((m) => m.direction === "outbound" && m.dateAdded < msg.dateAdded).sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
  return weekdayTimes(body).some(({ wd, min }) => {
    for (const m of before) {
      const said = daysIn(m.body ?? "", m.dateAdded, tz).find((x) => x.min === min && new Date(x.day).getUTCDay() === wd);
      if (said) return said.day < today || (said.day === today && min < now);
    }
    return false;
  });
}

const isAi = (m: Msg) => m.direction === "outbound" && m.meta?.marketplace?.appName === "CloseBot";
const row = (m: Msg, tz: string): PassedDate => ({ id: m.id, contactId: String(m.contactId ?? ""), at: m.dateAdded, localTime: localTimeLabel(m.dateAdded, tz), body: String(m.body ?? "").slice(0, 200) });

export function passedDatesIn(msgs: Msg[], tz: string, sinceMs: number): PassedDate[] {
  return msgs
    .filter((m) => isAi(m) && Date.parse(m.dateAdded) >= sinceMs)
    .filter((m) => namesPassedDate(m.body ?? "", m.dateAdded, tz))
    .map((m) => row(m, tz));
}

async function readTexts(loc: string, headers: Record<string, string>, from: number, to: number, budget: { retries: number }, contactId?: string): Promise<Msg[]> {
  const msgs: Msg[] = [];
  let cursor = "";
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw new Error("too many messages to read");
    const q = new URLSearchParams({ locationId: loc, limit: "100", startDate: new Date(from).toISOString(), endDate: new Date(to).toISOString() });
    if (contactId) q.set("contactId", contactId);
    if (cursor) q.set("cursor", cursor);
    const j = await ghlJson<{ messages?: Msg[]; nextCursor?: string | null }>(`https://services.leadconnectorhq.com/conversations/messages/export?${q}`, headers, budget);
    msgs.push(...(j.messages ?? []));
    if (!j.nextCursor || !j.messages?.length) return msgs;
    cursor = j.nextCursor;
  }
}

export async function scanPassedDates(svc: SupabaseClient, opts: { dryRun?: boolean; budgetMs?: number } = {}) {
  const now = Date.now();
  const since = now - LOOK_BACK_MS;
  const studios = await nightTextStudios(svc); // Live, not V1, not Alluring/Yeni
  const budget = { retries: 8 };
  const unread: string[] = [];
  const found = new Map<string, { name: string; items: (PassedDate & { lead: string })[] }>();
  let texts = 0;

  const checkStudio = async (s: { name: string; loc: string }) => {
    const h = await accountHeaders(s.loc);
    if ("error" in h) { unread.push(s.loc); return; }
    try {
      const l = await ghlJson<{ location?: { timezone?: string } }>(`https://services.leadconnectorhq.com/locations/${s.loc}`, h.H7, budget);
      const tz = l.location?.timezone || "America/Los_Angeles"; // western-most: a missing zone can only make a day end later, never flag early
      const msgs = await readTexts(s.loc, h.H4, since, now, budget);
      texts += msgs.length;
      const items: (PassedDate & { lead: string })[] = [];
      const passed = passedDatesIn(msgs, tz, since);
      // A weekday with no date: read her chat to see which day was meant (a handful a day over all studios).
      const chats = new Map<string, Msg[]>();
      for (const m of msgs) {
        if (!m.contactId || !isAi(m) || Date.parse(m.dateAdded) < since || !weekdayTimes(m.body ?? "").length || passed.some((x) => x.id === m.id)) continue;
        let chat = chats.get(m.contactId);
        if (!chat) {
          chat = await readTexts(s.loc, h.H4, now - CHAT_BACK_MS, now, budget, m.contactId);
          chats.set(m.contactId, chat);
        }
        if (namesPassedWeekday(m, chat, tz)) passed.push(row(m, tz));
      }
      for (const x of passed) {
        const c = await ghlJson<{ contact?: { firstName?: string; lastName?: string } }>(`https://services.leadconnectorhq.com/contacts/${x.contactId}`, h.H7, budget).catch(() => null);
        const lead = [c?.contact?.firstName, c?.contact?.lastName].filter(Boolean).join(" ");
        if (/\b(test|ignore)\b/i.test(lead)) continue;
        items.push({ ...x, lead });
      }
      if (items.length) found.set(s.loc, { name: s.name, items });
    } catch { unread.push(s.loc); }
  };
  const queue = [...studios];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      if (Date.now() - now > (opts.budgetMs ?? 200_000)) { unread.push(s.loc); continue; }
      await checkStudio(s);
    }
  }));

  const list = [...found].map(([loc, f]) => ({ loc, name: f.name, count: f.items.length, sample: f.items[0] }));
  if (opts.dryRun) return { studios: studios.length, texts, unread: unread.length, found: list };

  const { data: open, error: openErr } = await svc.from("alerts").select("id, source_key, meta").eq("type", TYPE).eq("status", "open");
  if (openErr) throw new Error(openErr.message);
  const openByKey = new Map((open ?? []).map((o) => [String(o.source_key), o]));
  let filed = 0, updated = 0, resolved = 0;
  for (const [loc, f] of found) {
    const latest = f.items.reduce((a, b) => (a.at > b.at ? a : b));
    const key = `passed-date:${loc}`;
    const title = `${f.name}: the AI named a date that already passed`;
    const lines = f.items.slice(0, 5).map((x) => `• ${x.lead || "a lead"}, sent ${x.localTime}: "${x.body}"`).join("\n");
    const detail = `The AI texted a lead about a day that was already over.\n\n${lines}\n\nFix: open the chat and offer the lead a new time. If this shows up in many studios, the AI's "never a passed date" rule needs a look. This box closes by itself after 48 hours with no new one.`;
    const meta = { location_id: loc, latest: latest.at, count: f.items.length, contact_id: latest.contactId, link: ghlContactUrl(loc, latest.contactId) };
    const cur = openByKey.get(key);
    if (cur) {
      const { error } = await svc.from("alerts").update({ title, detail, meta }).eq("id", cur.id);
      if (!error) updated++;
      continue;
    }
    const { data: twin, error: twinErr } = await svc.from("alerts").select("muted, meta").eq("type", TYPE).eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twinErr || twin?.muted) continue;
    // Closed by hand: the same old text must not open the box again.
    if (String((twin?.meta as { latest?: string } | null)?.latest ?? "") >= latest.at) continue;
    const { error } = await svc.from("alerts").insert({ type: TYPE, severity: "medium", title, detail, source_key: key, meta });
    if (!error) filed++;
  }
  const watched = new Set(studios.map((s) => s.loc));
  for (const [key, o] of openByKey) {
    const loc = key.replace(/^passed-date:/, "");
    if (found.has(loc)) continue;
    if (watched.has(loc)) {
      if (unread.includes(loc)) continue; // not read this time: unknown is not clean
      if (now - Date.parse(String((o.meta as { latest?: string } | null)?.latest ?? 0)) < QUIET_CLOSE_MS) continue;
    }
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${watched.has(loc) ? "no passed date for 48 h" : "studio no longer watched"})`, resolved_at: new Date().toISOString() }).eq("id", o.id);
    if (!error) resolved++;
  }
  return { studios: studios.length, texts, unread: unread.length, filed, updated, resolved, found: list.map((x) => ({ name: x.name, count: x.count })) };
}
