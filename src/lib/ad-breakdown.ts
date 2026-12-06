import type { SupabaseClient } from "@supabase/supabase-js";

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
export const NAMES_KEY = "meta_ad_names";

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

/* Names and pictures come only from the saved list that the nightly job
   fills (src/lib/ad-names.ts). Opening the panel never calls Facebook
   (owner 12/06/2026: "be very careful with it"). */
type NameEntry = { n?: string; s?: string; c?: string; p?: string };
async function fillAdNames(svc: SupabaseClient, ads: AdLine[]): Promise<boolean> {
  if (!ads.some((a) => a.adId)) return false;
  const { data } = await svc.from("app_settings").select("value").eq("key", NAMES_KEY).maybeSingle();
  const cache = ((data?.value ?? {}) as Record<string, NameEntry>);
  let any = false;
  for (const a of ads) {
    const e = a.adId ? cache[a.adId] : undefined;
    if (e?.n) { a.name = e.n; a.adsetName = e.s ?? null; a.campaignName = e.c ?? null; a.picture = e.p ?? null; any = true; }
  }
  return any;
}
