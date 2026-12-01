import type { SupabaseClient } from "@supabase/supabase-js";
import { capiTokens } from "@/lib/meta-capi";

/* Per-ad leads and deposits for one client (owner 12/01/2026: "which ad
   brings the most purchases" — Facebook only credits a deposit made within
   7 days of the click, so its per-ad numbers fill in very slowly).

   How a deposit reaches an ad, with no day limit:
   - the ad's link carries campaign / ad set / ad numbers (utm_campaign,
     utm_term, utm_content); the one-box saves them with the lead (`click`,
     since 11/10/2026);
   - the lead counts as paid when the one-box stamped `paid_at`, or a
     deposit at the same business carries her email or full name, dated
     from the day before the lead on.
   Leads without ad numbers (organic, Instagram bio, old links) are one
   "no ad info" line. Spend per ad is not known here (the spend sheet is per
   campaign), so this ranks ads by deposits, not cost. */

export const AD_TRACKING_SINCE = "2026-11-10T00:00:00Z";
const GRAPH = "https://graph.facebook.com/v25.0";
const NAMES_KEY = "meta_ad_names";

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const email = (s: unknown) => String(s ?? "").trim().toLowerCase();

export type AdLine = {
  adId: string | null; adsetId: string | null; campaignId: string | null;
  name: string | null; adsetName: string | null; campaignName: string | null; picture?: string | null;
  leads: number; deposits: number;
};
export type AdBreakdown = { since: string; trackedSince: string; leads: number; deposits: number; ads: AdLine[]; namesFound: boolean };

type Lead = { id: number; slug: string; phone: string | null; created_at: string; full_name: string | null; answers: Record<string, unknown> | null; paid_at: string | null; click: Record<string, string> | null };

async function allRows<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

/* "DD/MM/YYYY" (the deposits sheet) → epoch ms at midnight UTC. */
function depDay(s: unknown): number | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? "").trim());
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : null;
}

export async function adBreakdown(svc: SupabaseClient, slug: string, days: number, extraBiz: string[] = []): Promise<AdBreakdown> {
  const since = new Date(Math.max(Date.now() - days * 86400_000, Date.parse(AD_TRACKING_SINCE))).toISOString();

  const { data: client } = await svc.from("onebox_clients").select("client_name, config").eq("slug", slug).maybeSingle();
  const bizKeys = new Set([client?.client_name, (client?.config as Record<string, unknown> | null)?.biz, ...extraBiz].map(norm).filter(Boolean));

  const leads = await allRows<Lead>((a, b) => svc.from("onebox_leads")
    .select("id, slug, phone, created_at, full_name, answers, paid_at, click")
    .eq("slug", slug).gte("created_at", since).order("id").range(a, b));

  /* Deposits at this business, paid from the day before the window on. */
  const depSince = new Date(Date.parse(since) - 86400_000);
  const deps = (await allRows<{ data: Record<string, unknown> }>((a, b) => svc.from("deposits")
    .select("data").gte("synced_at", depSince.toISOString()).order("id").range(a, b)))
    .map((r) => r.data ?? {})
    .filter((d) => bizKeys.has(norm(d["Business Name"])))
    .map((d) => ({ email: email(d["Email"]), name: norm(d["Full Name"]), day: depDay(d["Date"]) }));

  /* One person = one lead (12/01/2026): a woman who fills the form twice
     has two rows, and the page's paid stamp lands on every row with her
     phone, so counting rows counted her deposit twice (395 paid rows vs
     347 people since 11/10). Keep one row per phone: the last form she
     filled before paying, or her last form if she never paid. */
  const person = new Map<string, Lead>();
  for (const l of leads) {
    const ph = String(l.phone ?? "").replace(/\D/g, "").slice(-10);
    const k = ph || `id:${l.id}`;
    const cur = person.get(k);
    const paidAt = l.paid_at ?? cur?.paid_at ?? null;
    const before = (x: Lead) => !paidAt || Date.parse(x.created_at) <= Date.parse(paidAt) + 60_000;
    if (!cur || (before(l) && (!before(cur) || l.created_at > cur.created_at))) person.set(k, { ...l, paid_at: paidAt });
    else if (paidAt && !cur.paid_at) cur.paid_at = paidAt;
  }
  const people = [...person.values()];

  const byAd = new Map<string, AdLine>();
  let paidTotal = 0;
  for (const l of people) {
    const c = l.click ?? {};
    const adId = /^\d{6,}$/.test(c.utm_content ?? "") ? c.utm_content : null;
    const key = adId ?? "none";
    let line = byAd.get(key);
    if (!line) {
      line = {
        adId, adsetId: adId && /^\d{6,}$/.test(c.utm_term ?? "") ? c.utm_term : null,
        campaignId: adId && /^\d{6,}$/.test(c.utm_campaign ?? "") ? c.utm_campaign : null,
        name: null, adsetName: null, campaignName: null, leads: 0, deposits: 0,
      };
      byAd.set(key, line);
    }
    line.leads++;
    const leadDay = Date.parse(l.created_at.slice(0, 10) + "T00:00:00Z") - 86400_000;
    const em = email(l.answers?.email);
    const nm = norm(l.full_name);
    const paid = !!l.paid_at || deps.some((d) => (d.day == null || d.day >= leadDay) && ((em && d.email === em) || (nm && d.name === nm)));
    if (paid) { line.deposits++; paidTotal++; }
  }

  const ads = [...byAd.values()];
  const namesFound = await fillAdNames(svc, ads);
  ads.sort((a, b) => (a.adId ? 0 : 1) - (b.adId ? 0 : 1) || b.deposits - a.deposits || b.leads - a.leads);
  return { since, trackedSince: AD_TRACKING_SINCE, leads: people.length, deposits: paidTotal, ads, namesFound };
}

/* Ad / ad set / campaign names and the ad's picture from Meta, kept in
   app_settings (a miss is retried after a day, or at once when a token is
   added). The tracking tokens (META_CAPI_TOKEN…) only send events and can't
   read ads (12/01/2026: 10 of 10 misses), so names need a token with
   "read ads" access: META_ADS_TOKEN (…_2.._9), one per portfolio. Picture
   links from Meta expire, so they are re-read after 2 days. */
type NameEntry = { n?: string; s?: string; c?: string; p?: string; at?: string; miss?: string; k?: number };
export function adsReadTokens(): string[] {
  const out: string[] = [];
  const add = (v: string | undefined) => { const t = (v ?? "").trim(); if (t && !out.includes(t)) out.push(t); };
  add(process.env.META_ADS_TOKEN);
  for (let i = 2; i <= 9; i++) add(process.env[`META_ADS_TOKEN_${i}`]);
  for (const t of capiTokens(null)) add(t);
  return out;
}
async function fillAdNames(svc: SupabaseClient, ads: AdLine[]): Promise<boolean> {
  const ids = ads.map((a) => a.adId).filter((x): x is string => !!x);
  if (!ids.length) return false;
  const { data } = await svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle();
  const cache = ((data?.value ?? {}) as Record<string, NameEntry>);
  const tokens = adsReadTokens();
  const now = Date.now();
  const stale = (e: NameEntry | undefined) =>
    !e ? true
    : e.miss ? (e.k ?? 0) !== tokens.length || Date.parse(e.miss) < now - 86400_000
    : !e.at || Date.parse(e.at) < now - 2 * 86400_000;
  const want = ids.filter((id) => stale(cache[id]));
  let changed = false;
  if (want.length && tokens.length) {
    /* One ad per call: Meta fails a whole multi-id call when any one id is
       unreadable for that token, and each portfolio's token sees only its
       own ad accounts. Capped so a big client can't stall the panel. */
    await Promise.all(want.slice(0, 40).map(async (id) => {
      for (const t of tokens) {
        try {
          const r = await fetch(`${GRAPH}/${id}?fields=name,adset{name},campaign{name},creative{thumbnail_url,image_url}&thumbnail_width=160&thumbnail_height=160&access_token=${encodeURIComponent(t)}`,
            { cache: "no-store", signal: AbortSignal.timeout(6000) });
          if (!r.ok) continue;
          const v = (await r.json().catch(() => ({}))) as { name?: string; adset?: { name?: string }; campaign?: { name?: string }; creative?: { thumbnail_url?: string; image_url?: string } };
          if (v.name) {
            cache[id] = { n: v.name, s: v.adset?.name, c: v.campaign?.name, p: v.creative?.thumbnail_url ?? v.creative?.image_url, at: new Date().toISOString() };
            changed = true; return;
          }
        } catch { /* timeout / network: try the next token */ }
      }
      /* Keep a name we already had when only the refresh failed. */
      if (cache[id]?.n) return;
      cache[id] = { miss: new Date().toISOString(), k: tokens.length }; changed = true;
    }));
  }
  if (changed) await svc.from("app_settings").upsert({ key: NAMES_KEY, value: cache, updated_at: new Date().toISOString() });
  let any = false;
  for (const a of ads) {
    const e = a.adId ? cache[a.adId] : undefined;
    if (e?.n) { a.name = e.n; a.adsetName = e.s ?? null; a.campaignName = e.c ?? null; a.picture = e.p ?? null; any = true; }
  }
  return any;
}
