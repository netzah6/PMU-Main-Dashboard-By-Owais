import type { SupabaseClient } from "@supabase/supabase-js";
import { NAMES_KEY } from "@/lib/ad-breakdown";
import { adsReadTokens, readOneAd, sleep, GAP_MS, type AdNameEntry } from "@/lib/ad-names";
import { adDataState, adsBySlugLast30, type AdDataState } from "@/lib/ad-data-status";
import { cardProblemAccounts } from "@/lib/card-recheck";

/* Ad account approval re-check (owner 12/21/2026: "make it update every hour,
   but only during business hours. Of the US."). Coaches ask clients each
   morning to give us their ad account; the Performance "Ad data" dot must
   turn green at the next check, not a week later.
   - Only red (no_access) and orange (waiting) funnels; green ones are left to
     the nightly read (src/lib/ad-names.ts, unchanged).
   - Hourly, Mon–Fri, 9 AM Eastern to 6 PM Pacific; outside those hours the
     timer does nothing. The "Check now" button on a dot checks one funnel.
   - Up to 3 of her unread ads are tried; once one reads, the rest of her
     unread ads are read too (so names and pictures show), 2.5 s apart, with
     the same read-only key and "stop at once" rule as the nightly read. */
export const RECHECK_KEY = "ad_data_recheck";
const TRIES_PER_CLIENT = 3;

export function inUsBusinessHours(now: Date = new Date()): boolean {
  const at = (timeZone: string) => {
    const p = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(now);
    return { day: p.find((x) => x.type === "weekday")?.value ?? "", hour: Number(p.find((x) => x.type === "hour")?.value ?? -1) };
  };
  const ny = at("America/New_York"), la = at("America/Los_Angeles");
  return ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(ny.day) && ny.hour >= 9 && la.day === ny.day && la.hour < 18;
}

/* The next hourly run that will really check (timer fires at :05; runs
   outside US business hours only stamp "skipped"). */
export function nextRecheckAt(now: Date = new Date()): Date {
  const t = new Date(now);
  t.setUTCMinutes(5, 0, 0);
  if (t.getTime() <= now.getTime()) t.setUTCHours(t.getUTCHours() + 1);
  for (let i = 0; i < 24 * 8; i++, t.setUTCHours(t.getUTCHours() + 1)) if (inUsBusinessHours(t)) return t;
  return t;
}

export type RecheckResult = { slug: string; before: AdDataState; after: AdDataState; read: number; refused: number };
type Opts = { slugs?: string[]; maxAds?: number; tokens?: string[]; fetcher?: typeof fetch; now?: number; pause?: (ms: number) => Promise<void> };

export async function recheckAdData(svc: SupabaseClient, opts: Opts = {}): Promise<{ results: RecheckResult[]; stopped: string | null; skipped?: string }> {
  const tokens = opts.tokens ?? adsReadTokens();
  if (!tokens.length) return { results: [], stopped: null, skipped: "no read-ads key" };
  const pause = opts.pause ?? sleep;
  const now = opts.now ?? Date.now();
  const fresh = now - 3 * 86400_000;
  const loadNames = async () => {
    const { data } = await svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle();
    return (data?.value ?? {}) as Record<string, AdNameEntry>;
  };
  const [adsBySlug, names, { data: accts }, { data: clients }] = await Promise.all([
    adsBySlugLast30(svc), loadNames(),
    svc.from("meta_ad_accounts").select("account_id, name, checked_at"),
    svc.from("onebox_clients").select("slug, status").neq("status", "draft"),
  ]);
  const acct = new Map((accts ?? []).map((a) => [String(a.account_id), { name: a.name as string | null, fresh: !!a.checked_at && Date.parse(a.checked_at) > fresh }]));
  const offboarded = new Set((clients ?? []).filter((c) => c.status === "offboarded").map((c) => String(c.slug)));
  const stateOf = (slug: string) => adDataState(slug, [...(adsBySlug.get(slug) ?? [])], names, acct, fresh, offboarded.has(slug)).state;
  const pool = (opts.slugs ?? (clients ?? []).map((c) => String(c.slug)));
  const todo = pool.filter((s) => ["no_access", "waiting"].includes(stateOf(s)));

  const changed: Record<string, AdNameEntry> = {};
  const results: RecheckResult[] = [];
  let calls = 0, stopped: string | null = null;
  const budget = opts.maxAds ?? 30;
  for (const slug of todo) {
    if (stopped || calls >= budget) break;
    const before = stateOf(slug);
    /* Never-tried ads first, then the one refused longest ago (so each check tries different ones). */
    const unread = [...(adsBySlug.get(slug) ?? [])].filter((id) => !names[id]?.n)
      .sort((a, b) => (names[a] ? 1 : 0) - (names[b] ? 1 : 0) || (names[a]?.miss ?? "").localeCompare(names[b]?.miss ?? ""));
    let read = 0, refused = 0;
    for (const id of unread) {
      if (calls >= budget || (!read && refused >= TRIES_PER_CLIENT)) break;
      if (calls) await pause(GAP_MS);
      calls++;
      const r = await readOneAd(svc, id, tokens, names[id], opts.fetcher);
      if (r.stopped) { stopped = r.stopped; break; }
      names[id] = changed[id] = r.entry!;
      if (r.read) read++; else refused++;
    }
    results.push({ slug, before, after: stateOf(slug), read, refused });
  }
  if (Object.keys(changed).length) {
    /* Save only what changed, on top of the latest copy (the nightly job may
       have saved in the meantime). */
    const latest = await loadNames();
    await svc.from("app_settings").upsert({ key: NAMES_KEY, value: { ...latest, ...changed }, updated_at: new Date().toISOString() });
  }
  return { results, stopped };
}

/* "Last run" stamp: proof the timer runs (and skips at night), and the last
   check per funnel for the button. */
export async function stampRecheck(svc: SupabaseClient, run: { by: string; kind: "timer" | "button" | "all"; skipped?: string; results?: RecheckResult[]; stopped?: string | null }) {
  const { data } = await svc.from("app_settings").select("value").eq("key", RECHECK_KEY).maybeSingle();
  const prev = (data?.value ?? {}) as { slugAt?: Record<string, string>; lastCheckAt?: string };
  const at = new Date().toISOString();
  const slugAt = { ...(prev.slugAt ?? {}) };
  for (const r of run.results ?? []) slugAt[r.slug] = at;
  await svc.from("app_settings").upsert({ key: RECHECK_KEY, updated_by: "ad-data re-check", updated_at: at,
    value: { ...prev, slugAt, ...(run.kind !== "button" && !run.skipped ? { lastCheckAt: at } : {}),
      [run.kind === "timer" ? "lastTimer" : run.kind === "all" ? "lastAll" : "lastButton"]: { at, ...run } } }, { onConflict: "key" });
}

/* "Ad accounts last checked … next check …" line on Performance (owner 12/21/2026). */
export async function recheckTimes(svc: SupabaseClient, now: Date = new Date()): Promise<{ last: string | null; next: string; lastAllAt: string | null; cardCount: number | null }> {
  const { data } = await svc.from("app_settings").select("value").eq("key", RECHECK_KEY).maybeSingle();
  const v = (data?.value ?? {}) as { lastCheckAt?: string; lastAll?: { at?: string }; lastTimer?: { at?: string; skipped?: string } };
  const timerCheck = v.lastTimer && !v.lastTimer.skipped ? v.lastTimer.at : undefined; // runs from before lastCheckAt existed
  const cardCount = await cardProblemAccounts(svc, now.getTime()).then((a) => a.length).catch(() => null);
  return { last: v.lastCheckAt ?? timerCheck ?? null, next: nextRecheckAt(now).toISOString(), lastAllAt: v.lastAll?.at ?? null, cardCount };
}
