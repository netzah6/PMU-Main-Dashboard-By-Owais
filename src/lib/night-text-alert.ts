import type { SupabaseClient } from "@supabase/supabase-js";
import { accountHeaders, ghlJson, ghlContactUrl } from "@/lib/alerts";
import { normalizeOwnerKey } from "@/lib/normalizers";
import { ALLURING_LOCATION, YENI_LOCATION } from "@/lib/knowledge-box";

/* ── 🌙 "Automatic text at night" (owner, 12/30/2026, INBOX 382 / #398) ──────
   Automatic follow-up texts must go out in daytime only (8 AM – 9 PM, studio
   time). On 12/30 every follow-up automation got a "Wait for daytime 8 AM -
   9 PM" step before each follow-up text. This box tells us if a studio still
   sends an automatic text between 9 PM and 8 AM her time.
   NOT a night text (normal on purpose):
     - a reply: any text within 20 min after the lead wrote (she is awake and
       talking; replies stay as they are by owner rule)
     - the first texts right after sign-up (within 20 min of the thread start)
     - texts typed by a person (phone app / web app)
     - booking confirmations and appointment reminders (about her booking)
     - test leads ("Test", "Ignore")
   One box per studio; it closes by itself after 48 h with no new night text.
   Studios: Live clients, not V1, not Alluring, not Yeni. */

const TYPE = "night_text";
const STATE_KEY = "night_texts_state";
const NIGHT_START = 21; // 9 PM
const DAY_START = 8; // 8 AM
const REPLY_MIN = 20;
const QUIET_CLOSE_MS = 48 * 3600_000;
const LOOK_BACK_MS = 26 * 3600_000;
/** The daytime step went live in every studio at this time: older texts are not counted. */
export const FIX_AT = Date.parse("2026-12-30T23:00:00Z");

export type Msg = { id: string; direction?: string; source?: string; messageType?: string; dateAdded: string; body?: string };
export type NightText = { id: string; at: string; localTime: string; body: string };

const AUTO_SOURCES = new Set(["workflow", "api", "campaign", "bulk_actions"]);
/** Alerts to the artist herself (new lead, call now…), not texts to a lead. */
/** The first texts of a (new or repeat) sign-up. */
const SIGNUP_RE = /^\s*(hi,? this is|i just received a request)/i;
const TO_ARTIST_RE = /new opportunity|contact asap|new lead|call x2|internal notification/i;
const ABOUT_BOOKING_RE = /\b(appointment|confirm(ed|ation)?|reminder|booked|see you|reschedul|cancel+ed)\b/i;

export function localHour(iso: string, tz: string): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(iso));
  return Number(h) % 24;
}
export function localTimeLabel(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}
export const isNight = (iso: string, tz: string) => { const h = localHour(iso, tz); return h >= NIGHT_START || h < DAY_START; };

/** Automatic night texts in one thread (pure, tested). */
export function nightTextsIn(msgs: Msg[], tz: string, sinceMs: number): NightText[] {
  const sorted = [...msgs].filter((m) => m.dateAdded).sort((a, b) => Date.parse(a.dateAdded) - Date.parse(b.dateAdded));
  const texts = sorted.filter((m) => /SMS/i.test(m.messageType ?? ""));
  const firstAt = sorted.length ? Date.parse(sorted[0].dateAdded) : 0;
  const out: NightText[] = [];
  for (const m of texts) {
    const t = Date.parse(m.dateAdded);
    if (t < sinceMs || m.direction !== "outbound") continue;
    if (!AUTO_SOURCES.has(String(m.source ?? ""))) continue; // typed by a person
    if (!isNight(m.dateAdded, tz)) continue;
    if (t - firstAt < REPLY_MIN * 60_000 || SIGNUP_RE.test(m.body ?? "")) continue; // first texts right after sign-up
    const repliedJustBefore = texts.some((x) => x.direction === "inbound" && Date.parse(x.dateAdded) <= t && t - Date.parse(x.dateAdded) < REPLY_MIN * 60_000);
    if (repliedJustBefore) continue;
    if (ABOUT_BOOKING_RE.test(m.body ?? "") || TO_ARTIST_RE.test(m.body ?? "")) continue;
    out.push({ id: m.id, at: m.dateAdded, localTime: localTimeLabel(m.dateAdded, tz), body: String(m.body ?? "").slice(0, 160) });
  }
  return out;
}

type State = { seen: Record<string, string>; lastNight: Record<string, string> };

/** The studios this box watches: Live, not V1, not Alluring/Yeni, with a GHL account. */
export async function nightTextStudios(svc: SupabaseClient): Promise<{ name: string; loc: string }[]> {
  const { data: cm, error } = await svc.from("clients_master").select("data").eq("data->>col_1", "Live");
  if (error) throw new Error(`clients_master: ${error.message}`);
  const { data: ss, error: e2 } = await svc.from("ghl_sync_status").select("owner_key, location_id");
  if (e2) throw new Error(`ghl_sync_status: ${e2.message}`);
  const byOwner = new Map((ss ?? []).filter((s) => s.location_id).map((s) => [String(s.owner_key), String(s.location_id)]));
  const out = new Map<string, string>();
  for (const row of cm ?? []) {
    const c = (row as { data: Record<string, unknown> }).data;
    const name = String(c["Business Name"] ?? "");
    if (/alluring|yeni|demo/i.test(name)) continue;
    if (/\bv1\b/i.test(String(c.Version ?? ""))) continue;
    const owner = String(c["Owner Full Name"] ?? "");
    const loc = byOwner.get(owner.toLowerCase().trim()) ?? byOwner.get(normalizeOwnerKey(owner));
    if (!loc || loc === ALLURING_LOCATION || loc === YENI_LOCATION) continue;
    if (!out.has(loc)) out.set(loc, name);
  }
  return [...out].map(([loc, name]) => ({ loc, name }));
}

async function accountTz(loc: string, H7: Record<string, string>): Promise<string> {
  try {
    const j = (await (await fetch(`https://services.leadconnectorhq.com/locations/${loc}`, { headers: H7 })).json()) as { location?: { timezone?: string } };
    if (j.location?.timezone) { new Intl.DateTimeFormat("en-US", { timeZone: j.location.timezone }); return j.location.timezone; }
  } catch { /* fallback */ }
  return "America/New_York"; // eastern-most: a missing zone can only make 8 AM come early, never hide a 9 PM text
}

export async function scanNightTexts(svc: SupabaseClient, opts: { dryRun?: boolean; sinceMs?: number; budgetMs?: number } = {}) {
  const now = Date.now();
  const since = opts.dryRun && opts.sinceMs ? opts.sinceMs : Math.max(now - LOOK_BACK_MS, FIX_AT);
  const studios = await nightTextStudios(svc);
  const { data: st, error: stErr } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  if (stErr) throw new Error(`app_settings: ${stErr.message}`);
  const prev = (st?.value ?? { seen: {}, lastNight: {} }) as State;
  const seen: Record<string, string> = {};
  for (const [id, d] of Object.entries(prev.seen ?? {})) if (Date.parse(d) >= since) seen[id] = d;
  const lastNight: Record<string, string> = { ...(prev.lastNight ?? {}) };
  const budget = { retries: 8 };
  const unread: string[] = [];
  const found = new Map<string, { name: string; tz: string; items: (NightText & { contactId: string; lead: string })[] }>();
  let threads = 0;

  const checkStudio = async (s: { name: string; loc: string }) => {
    const h = await accountHeaders(s.loc);
    if ("error" in h) { unread.push(s.loc); return; }
    try {
      const tz = await accountTz(s.loc, h.H7);
      const j = await ghlJson<{ conversations?: { id: string; contactId: string; lastMessageDate?: number | string; fullName?: string; contactName?: string }[] }>(
        `https://services.leadconnectorhq.com/conversations/search?locationId=${s.loc}&limit=100&sortBy=last_message_date&sort=desc`, h.H4, budget);
      for (const c of j.conversations ?? []) {
        const last = typeof c.lastMessageDate === "number" ? c.lastMessageDate : Date.parse(String(c.lastMessageDate ?? ""));
        if (!last || last < since) continue;
        const lead = String(c.fullName || c.contactName || "");
        if (/test|ignore/i.test(lead)) continue;
        const stamp = new Date(last).toISOString();
        if (seen[c.id] === stamp) continue; // nothing new in this thread since the last sweep
        threads++;
        const m = await ghlJson<{ messages?: { messages?: Msg[] } }>(`https://services.leadconnectorhq.com/conversations/${c.id}/messages?limit=40`, h.H7, budget);
        const hits = nightTextsIn(m.messages?.messages ?? [], tz, since);
        seen[c.id] = stamp;
        if (!hits.length) continue;
        const f = found.get(s.loc) ?? { name: s.name, tz, items: [] };
        for (const x of hits) f.items.push({ ...x, contactId: c.contactId, lead });
        found.set(s.loc, f);
      }
    } catch { unread.push(s.loc); }
  };
  const queue = [...studios];
  /* Stop starting studios after the time budget (default 230 s of the cron's 300 s); the rest count as unread and wait for the next hour. */
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) { if (Date.now() - now > (opts.budgetMs ?? 230_000)) { unread.push(s.loc); continue; } await checkStudio(s); }
  }));

  const list = [...found].map(([loc, f]) => ({ loc, name: f.name, count: f.items.length, sample: f.items[0] }));
  if (opts.dryRun) return { studios: studios.length, threads, unread: unread.length, found: list };

  const { data: open, error: openErr } = await svc.from("alerts").select("id, source_key, meta").eq("type", TYPE).eq("status", "open");
  if (openErr) throw new Error(openErr.message);
  const openByKey = new Map((open ?? []).map((o) => [String(o.source_key), o]));
  let filed = 0, updated = 0, resolved = 0;
  for (const [loc, f] of found) {
    const latest = f.items.reduce((a, b) => (a.at > b.at ? a : b));
    lastNight[loc] = latest.at;
    const key = `night:${loc}`;
    const title = `${f.name}: automatic text sent at night (${latest.localTime} her time)`;
    const lines = f.items.slice(0, 5).map((x) => `• ${x.lead || "a lead"}, ${x.localTime}: "${x.body}"`).join("\n");
    const detail = `An automatic follow-up text went out between 9 PM and 8 AM in her time zone (${f.tz}).\n\n${lines}\n\nFix: open her follow-up automations and put the "Wait for daytime 8 AM - 9 PM" step right before this text. This box closes by itself after 48 hours with no new night text.`;
    const meta = { location_id: loc, latest: latest.at, count: f.items.length, contact_id: latest.contactId, link: ghlContactUrl(loc, latest.contactId) };
    const cur = openByKey.get(key);
    if (cur) {
      const { error } = await svc.from("alerts").update({ title, detail, meta }).eq("id", cur.id);
      if (!error) updated++;
      continue;
    }
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twin?.muted) continue;
    const { error } = await svc.from("alerts").insert({ type: TYPE, severity: "medium", title, detail, source_key: key, meta });
    if (!error) filed++;
  }
  const watched = new Set(studios.map((s) => s.loc));
  for (const [key, o] of openByKey) {
    const loc = key.replace(/^night:/, "");
    if (found.has(loc)) continue;
    const quiet = now - Date.parse(lastNight[loc] ?? String((o.meta as { latest?: string } | null)?.latest ?? 0)) >= QUIET_CLOSE_MS;
    if (watched.has(loc) && !quiet) continue;
    if (watched.has(loc) && unread.includes(loc)) continue; // not read this sweep: unknown is not clean
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${watched.has(loc) ? "no night text for 48 h" : "studio no longer watched"})`, resolved_at: new Date().toISOString() }).eq("id", o.id);
    if (!error) resolved++;
  }
  for (const [loc, at] of Object.entries(lastNight)) if (now - Date.parse(at) > 7 * 86400_000) delete lastNight[loc];
  await svc.from("app_settings").upsert({ key: STATE_KEY, value: { seen, lastNight } });
  return { studios: studios.length, threads, unread: unread.length, filed, updated, resolved, found: list.map((x) => ({ name: x.name, count: x.count })) };
}
