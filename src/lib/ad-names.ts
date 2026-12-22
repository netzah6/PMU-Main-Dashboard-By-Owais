import type { SupabaseClient } from "@supabase/supabase-js";
import { NAMES_KEY } from "@/lib/ad-breakdown";

/* Ad names + pictures for the Performance "Which ad brings deposits" panel.
   Owner 12/06/2026: wants the names, but "be very careful with it" (no risk
   to the Business Manager or personal account). So:
   - Facebook is read ONCE a night by this job, never when someone opens the
     panel;
   - only ads we have never read before (a name, once read, is kept forever);
   - one ad at a time, 2.5 seconds apart, at most 80 per night;
   - the picture is copied into our own storage, so it never has to be read
     again (Facebook picture links expire);
   - only AdsReader's key (META_ADS_MANAGE_TOKEN since 12/15/2026, else the
     old META_ADS_TOKEN; _2.._9 for other portfolios); never to change
     anything here, and the tracking keys are never used here;
   - the run stops at once on any "slow down" or "key not valid" answer, and
     an ad no key can read is tried again at most 3 times, a week apart. */

export const GRAPH = "https://graph.facebook.com/v25.0";
const BUCKET = "onebox-ig";
const PER_NIGHT = 80;
const GAP_MS = 2500;
/* Meta's "too many calls" / "key not valid" codes: stop the whole run. */
export const STOP_CODES = new Set([4, 17, 32, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014, 613, 190, 102, 368]);

type Entry = { n?: string; s?: string; c?: string; p?: string; a?: string; at?: string; miss?: string; tries?: number };

export function adsReadTokens(): string[] {
  const out: string[] = [];
  const add = (v: string | undefined) => { const t = (v ?? "").trim(); if (t && !out.includes(t)) out.push(t); };
  /* 12/15/2026: the owner revoked AdsReader's keys and made ONE new key
     (read + manage), saved only as META_ADS_MANAGE_TOKEN. Read with it.
     The old META_ADS_TOKEN is used only when no new key is saved: the
     revoked one answers "key not valid", which stops the whole run. */
  add((process.env.META_ADS_MANAGE_TOKEN ?? "").trim() || process.env.META_ADS_TOKEN);
  for (let i = 2; i <= 9; i++) add(process.env[`META_ADS_TOKEN_${i}`]);
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export { sleep, GAP_MS };
export type AdNameEntry = Entry;

/* Read ONE ad with every read key in turn (shared by the nightly job and the
   business-hours re-check, src/lib/ad-data-recheck.ts). Returns the new cache
   entry, or stopped when Facebook says "slow down" / "key not valid". */
export async function readOneAd(svc: SupabaseClient, id: string, tokens: string[], prev: Entry | undefined, fetcher: typeof fetch = fetch):
  Promise<{ stopped?: string; read?: boolean; entry?: Entry }> {
  let got: { name?: string; account_id?: string; adset?: { name?: string }; campaign?: { name?: string }; creative?: { thumbnail_url?: string; image_url?: string } } | null = null;
  for (const t of tokens) {
    try {
      const r = await fetcher(`${GRAPH}/${id}?fields=name,account_id,adset{name},campaign{name},creative.thumbnail_width(320).thumbnail_height(320){thumbnail_url,image_url}&access_token=${encodeURIComponent(t)}`,
        { cache: "no-store", signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({}));
      const code = Number(j?.error?.code ?? 0);
      if (STOP_CODES.has(code)) return { stopped: `Facebook said stop (code ${code})` };
      if (r.ok && j?.name) { got = j; break; }
    } catch { /* network: try the next key */ }
  }
  if (got?.name) {
    let pic: string | undefined = prev?.p;
    const src = pic ? undefined : got.creative?.image_url ?? got.creative?.thumbnail_url;
    if (src) {
      try {
        const img = await fetcher(src, { signal: AbortSignal.timeout(10000) });
        if (img.ok) {
          const path = `ads/${id}.jpg`;
          const { error } = await svc.storage.from(BUCKET).upload(path, await img.arrayBuffer(), { upsert: true, contentType: img.headers.get("content-type") ?? "image/jpeg" });
          if (!error) pic = svc.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
        }
      } catch { /* picture is a nice-to-have */ }
    }
    return { read: true, entry: { n: got.name, s: got.adset?.name, c: got.campaign?.name, p: pic, a: got.account_id ? String(got.account_id) : undefined, at: new Date().toISOString() } };
  }
  if (prev?.n) return { read: false, entry: { ...prev, a: "?" } }; // keep the name; don't try again for the account
  return { read: false, entry: { miss: new Date().toISOString(), tries: (prev?.tries ?? 0) + 1 } };
}

export async function refreshAdNames(svc: SupabaseClient): Promise<Record<string, unknown>> {
  const tokens = adsReadTokens();
  if (!tokens.length) return { skipped: "no read-ads key yet" };

  const { data: row } = await svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle();
  const cache = ((row?.value ?? {}) as Record<string, Entry>);

  /* Ad numbers on funnel leads, newest first. */
  const seen = new Map<string, string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("onebox_leads").select("click, created_at")
      .gte("created_at", "2026-11-10T00:00:00Z").order("id", { ascending: false }).range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const l of data ?? []) {
      const id = String((l.click as Record<string, string> | null)?.utm_content ?? "");
      if (/^\d{6,}$/.test(id) && !seen.has(id)) seen.set(id, l.created_at);
    }
    if (!data || data.length < 1000) break;
  }
  const weekAgo = Date.now() - 7 * 86400_000;
  const todo = [...seen.keys()].filter((id) => {
    const e = cache[id];
    if (!e) return true;
    if (e.n) return !e.a; // named before 12/06 without its ad account: read once more
    return (e.tries ?? 1) < 3 && (!e.miss || Date.parse(e.miss) < weekAgo);
  }).slice(0, PER_NIGHT);

  let read = 0, missed = 0, stopped: string | null = null;
  const save = () => svc.from("app_settings").upsert({ key: NAMES_KEY, value: cache, updated_at: new Date().toISOString() });

  for (const [i, id] of todo.entries()) {
    if (i) await sleep(GAP_MS);
    const r = await readOneAd(svc, id, tokens, cache[id]);
    if (r.stopped) { stopped = r.stopped; break; }
    cache[id] = r.entry!;
    if (r.read) read++; else missed++;
    if ((read + missed) % 20 === 0) await save();
  }
  await save();
  return { checked: todo.length, read, missed, stopped, waiting: Math.max(0, [...seen.keys()].filter((id) => !cache[id]?.n).length) };
}
