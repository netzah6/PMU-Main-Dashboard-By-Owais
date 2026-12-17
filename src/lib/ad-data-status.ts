import type { SupabaseClient } from "@supabase/supabase-js";
import { NAMES_KEY } from "@/lib/ad-breakdown";

/* Performance "Ad data" dot (owner 12/07/2026: "a little dot … so we will
   know exactly who is having the data from the campaign and who doesn't,
   so we will know to fix it"). Per one-box funnel, from what the nightly
   Facebook reads saved (no Facebook call here):
   - ok:        her ad account was read in the last 3 days (names, spend,
                budget, on/off show in the ads panel);
   - no_access: her ads were tried and Facebook refused every one: the ad
                account is not given to AdsReader (or sits in a business
                we don't own);
   - waiting:   her ads were not tried yet (the nightly read does at most
                80 new ads a night);
   - none:      no lead from an ad link in the last 30 days;
   - by_choice: the owner decided not to connect her ad account (owner
                12/17/2026, Nu U Beauty Studio: "no connection"). Shown
                grey, not red: a known choice, not a problem to fix. */
export type AdDataState = "ok" | "no_access" | "waiting" | "none" | "by_choice";

/* Funnels whose ad account the owner chose NOT to connect (Nu U 12/17;
   Framed Brow Studio + Faces By Design 12/17, owner closed task 92). Remove a slug
   here if her account is connected later. */
export const AD_DATA_NOT_CONNECTED = new Set<string>(["nu-u-beauty-studio", "framed-brow-studio", "faces-by-design"]);
export type AdDataInfo = { state: AdDataState; account?: string | null; ads: number };

type Entry = { n?: string; a?: string; miss?: string };

export async function adDataBySlug(svc: SupabaseClient): Promise<Record<string, AdDataInfo>> {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const adsBySlug = new Map<string, Set<string>>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("onebox_leads").select("slug, click").gte("created_at", since).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const l of data ?? []) {
      const id = String((l.click as Record<string, string> | null)?.utm_content ?? "");
      if (!/^\d{6,}$/.test(id)) continue;
      if (!adsBySlug.has(l.slug)) adsBySlug.set(l.slug, new Set());
      adsBySlug.get(l.slug)!.add(id);
    }
    if (!data || data.length < 1000) break;
  }
  const [{ data: namesRow }, { data: accts }, { data: clients }] = await Promise.all([
    svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle(),
    svc.from("meta_ad_accounts").select("account_id, name, checked_at"),
    svc.from("onebox_clients").select("slug").neq("status", "draft"),
  ]);
  const names = (namesRow?.value ?? {}) as Record<string, Entry>;
  const fresh = Date.now() - 3 * 86400_000;
  const acct = new Map((accts ?? []).map((a) => [String(a.account_id), { name: a.name as string | null, fresh: !!a.checked_at && Date.parse(a.checked_at) > fresh }]));

  const out: Record<string, AdDataInfo> = {};
  for (const { slug } of clients ?? []) {
    const ads = [...(adsBySlug.get(slug) ?? [])];
    if (AD_DATA_NOT_CONNECTED.has(slug)) { out[slug] = { state: "by_choice", ads: ads.length }; continue; }
    if (!ads.length) { out[slug] = { state: "none", ads: 0 }; continue; }
    const read = ads.map((id) => names[id]?.a).find((a) => a && a !== "?" && acct.get(a)?.fresh);
    if (read) { out[slug] = { state: "ok", account: acct.get(read)?.name ?? null, ads: ads.length }; continue; }
    const tried = ads.filter((id) => names[id]);
    const allRefused = tried.length === ads.length && ads.every((id) => !names[id]?.n);
    out[slug] = { state: allRefused ? "no_access" : "waiting", ads: ads.length };
  }
  return out;
}
