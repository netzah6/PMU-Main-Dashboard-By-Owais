import type { SupabaseClient } from "@supabase/supabase-js";
import { accountHeaders, ghlJson, ghlContactUrl } from "@/lib/alerts";
import { localTimeLabel, nightTextStudios } from "@/lib/night-text-alert";

/* ── 📆 "AI named a date that already passed" (#337, 12/30/2026) ─────────────
   On 12/29 the AI check-in rules got a "never a passed date" line. A live read
   on 12/30 still found AI texts like "Your Monday, Dec 28 at 11 AM time isn't
   booked yet" sent on 12/30: the AI copies its own older check-ins, and the
   normal chat rules had no such line at all. This box tells us when it happens.
   Counted: a CloseBot text that names a day before "today" in studio time.
   One box per studio; it closes by itself after 48 h with no new one. */

const TYPE = "passed_date";
const LOOK_BACK_MS = 26 * 3600_000;
const QUIET_CLOSE_MS = 48 * 3600_000;
const MAX_PAST_DAYS = 60; // "Dec 28" with no year: only a recent past day is surely past, not next year's
const MAX_PAGES = 12;
const DAY = 86400_000;

export type Msg = {
  id: string; contactId?: string; direction?: string; dateAdded: string; body?: string;
  meta?: { marketplace?: { appName?: string } } | null;
};
export type PassedDate = { id: string; contactId: string; at: string; localTime: string; body: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/* Full or short month names only, so "may 5 people" or "marking 3" can't look like a date with a longer word. */
const DATE_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:%|people|clients|spots|openings))(?:,?\s+(20\d\d))?/gi;
/** The text itself says the day is over: that is the right thing to say. */
const SAYS_OVER_RE = /\b(?:has|have|already)\s+(?:already\s+)?passed\b/i;

/** Midnight UTC of "today" on the studio's calendar at the moment of the text. */
function localDay(iso: string, tz: string): number {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  return Date.parse(`${p}T00:00:00Z`);
}

/** Does this text, sent at `iso`, name a day that was already over? (pure, tested) */
export function namesPassedDate(body: string, iso: string, tz: string): boolean {
  if (SAYS_OVER_RE.test(body)) return false;
  const today = localDay(iso, tz);
  const year = new Date(today).getUTCFullYear();
  for (const m of body.matchAll(DATE_RE)) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    const day = Number(m[2]);
    if (day < 1 || day > 31) continue;
    if (m[3]) {
      if (Date.UTC(Number(m[3]), month, day) < today) return true;
      continue;
    }
    // No year written: past only when this day was over within the last 60 days.
    for (const y of [year, year - 1]) {
      const ago = (today - Date.UTC(y, month, day)) / DAY;
      if (ago > 0 && ago <= MAX_PAST_DAYS) return true;
    }
  }
  return false;
}

export function passedDatesIn(msgs: Msg[], tz: string, sinceMs: number): PassedDate[] {
  return msgs
    .filter((m) => m.direction === "outbound" && m.meta?.marketplace?.appName === "CloseBot" && Date.parse(m.dateAdded) >= sinceMs)
    .filter((m) => namesPassedDate(m.body ?? "", m.dateAdded, tz))
    .map((m) => ({ id: m.id, contactId: String(m.contactId ?? ""), at: m.dateAdded, localTime: localTimeLabel(m.dateAdded, tz), body: String(m.body ?? "").slice(0, 200) }));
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
      const msgs: Msg[] = [];
      let cursor = "";
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES) throw new Error("too many messages to read");
        const q = new URLSearchParams({ locationId: s.loc, limit: "100", startDate: new Date(since).toISOString(), endDate: new Date(now).toISOString() });
        if (cursor) q.set("cursor", cursor);
        const j = await ghlJson<{ messages?: Msg[]; nextCursor?: string | null }>(`https://services.leadconnectorhq.com/conversations/messages/export?${q}`, h.H4, budget);
        msgs.push(...(j.messages ?? []));
        if (!j.nextCursor || !j.messages?.length) break;
        cursor = j.nextCursor;
      }
      texts += msgs.length;
      const items: (PassedDate & { lead: string })[] = [];
      for (const x of passedDatesIn(msgs, tz, since)) {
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
