import type { SupabaseClient } from "@supabase/supabase-js";
import type { GReviews } from "@/lib/g-reviews";

/* A/B test "Trust box on the pay page" (owner, 12/19/2026, idea 2 of Cory's
   pay-step study: 172 women opened the pay link and only 9 paid; 12% of the
   women who answered said they fear putting a card online).
     a = today's deposit step,
     b = the same step plus a small box right above the card box: the studio
         photo, its name, its real Google rating, its address, and a refund
         line ONLY when the studio's own refund rule is on file; the top
         bar's ticking clock becomes a calm "held for you · N min".
   The price is never shown here (the booking-page price test runs to ~01/05).
   Out: (V1) and form-only pages, free booking, video consultations, frozen
   pages and the keep-out list (extras.noSoon: Alluring, Yeni …).
   The side is per LEAD (her phone), like the text tests: the deposit step
   right after her pick and every later pay link show her the same side.
   Saved on the lead as answers.trust ("a" | "b"). Judged on real payments.
   Ships OFF: the page flips sides only while app_settings
   "trust_box_test".on is true. Team preview, read only, no lead made:
   ?preview=deposit&trust=b. */

export const TRUST_BOX_KEY = "trust_box_test";
/* demoOn: the Demo pages only run the coin (team end-to-end test, real
   leads untouched). It never counts: Demo leads are left out of every readout. */
export type TrustBoxSetting = { on: boolean; demoOn?: boolean; since?: string | null; endedAt?: string | null };

export async function getTrustBox(svc: SupabaseClient): Promise<TrustBoxSetting> {
  const { data } = await svc.from("app_settings").select("value").eq("key", TRUST_BOX_KEY).maybeSingle();
  const v = (data?.value ?? {}) as Partial<TrustBoxSetting>;
  return { on: v.on === true, demoOn: v.demoOn === true, since: v.since ?? null, endedAt: v.endedAt ?? null };
}

/** Does this page run the coin? Real studios only with the switch on; Demo only with demoOn. */
export function trustTestOn(s: TrustBoxSetting, slug: string): boolean {
  return /demo/i.test(slug) ? s.demoOn === true : s.on === true;
}

/** Her side, from the last 10 digits of her phone. The page (public/onebox.js,
    trustArm) runs the very same sum, so both always agree. "" = no phone. */
export function trustArm(phone: unknown): "a" | "b" | "" {
  const d = String(phone ?? "").replace(/\D/g, "").slice(-10);
  if (d.length < 10) return "";
  const s = "trust-v1:" + d;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h & 1 ? "b" : "a";
}

/* "Modern Artistry Spa & Wellness" → ["modern","artistry","spa","wellness"]. */
const words = (s: string) => String(s || "").toLowerCase().replace(/&/g, " ").split(/[^a-z0-9]+/)
  .filter((w) => w.length >= 4 && !/^(beauty|studio|salon|permanent|makeup|brows?|llc|spa|the|and|aesthetics?|artistry|lashes|by|business|name|small|department|services?|center|company|group|clinic|medical|skin|care|hair|nails?)$/.test(w));

/** The Google listing is the studio's own: it came from the studio's own
    Google link, or its name shares a real word with the studio's name.
    (Some stored listings belong to another business, e.g. Demo's.) */
export function ownListing(g: GReviews | undefined, studioNames: string[], wrongPlace?: unknown): boolean {
  if (!g || wrongPlace) return false;
  if (g.fromLink) return true;
  const gw = new Set(words(g.name));
  return studioNames.some((n) => words(n).some((w) => gw.has(w)));
}

export type TrustFacts = { pic: string; logo: string; name: string; rating: number | null; count: number | null; addr: string; refund: string };

/** What side b shows for one studio. Every field may be empty; the page
    leaves out what is empty. The refund line comes ONLY from the studio's own
    rule written by the team (extras.refundRule) — none is on file today, so
    no studio shows a refund line until someone writes her real rule. */
export function trustFacts(row: {
  client_name?: string | null;
  config: Record<string, string>;
  extras: {
    address?: string; gReviews?: GReviews; gWrongPlace?: unknown; gWidgetOff?: unknown;
    igFeed?: { profile?: { pic?: string } }; tyArtist?: { artist?: { img?: string } }; refundRule?: string;
  };
}): TrustFacts {
  const ex = row.extras || {};
  const name = String(row.config.biz || row.client_name || "").trim();
  const g = ex.gWidgetOff ? undefined : ex.gReviews;
  const real = ownListing(g, [name, String(row.client_name || "")], ex.gWrongPlace);
  const https = (u: unknown) => (/^https:\/\//i.test(String(u || "")) ? String(u) : "");
  return {
    pic: https(ex.tyArtist?.artist?.img) || https(ex.igFeed?.profile?.pic),
    logo: https(row.config.logo),
    name,
    /* Shown only together: 4.5+ stars from 20+ reviews (the booking
       page's bar), so a 5.0 from 3 reviews never reads as proof. */
    rating: real && g?.rating != null && g.rating >= 4.5 && g.count != null && g.count >= 20 ? Math.round(g.rating * 10) / 10 : null,
    count: real && g?.rating != null && g.rating >= 4.5 && g.count != null && g.count >= 20 ? g.count : null,
    addr: String(ex.address || row.config.address || "").trim(),
    refund: String(ex.refundRule || "").trim().slice(0, 160),
  };
}

const PAID = ["booked", "paid", "paid-not-booked", "paid-followup"];
export type TrustSide = { leads: number; picked: number; paid: number };
/* One studio's page: both sides, counted exactly like the card total
   (owner 12/28/2026, Task 330: "a breakdown … all the clients … track it on each one"). */
export type TrustStudio = { slug: string; name: string; a: { leads: number; paid: number }; b: { leads: number; paid: number } };
export type TrustSummary = { on: boolean; since: string | null; endedAt: string | null; a: TrustSide; b: TrustSide; studios?: TrustStudio[] };

/** Funnels tab readout: per side — leads, picked a time, paid — and the
    same per studio (owner 12/28/2026, Task 330). Counted per PERSON: a woman
    who fills the form twice on one page is one lead (her phone, else her GHL
    contact), and she counts as picked / paid if any of her rows did. Before
    12/28 every form row counted, so repeat fills showed as extra deposits
    (live GHL check, Leila Beauty: 11 rows "paid" = 8 real deposits). */
export async function trustBoxSummary(svc: SupabaseClient): Promise<TrustSummary> {
  const s = await getTrustBox(svc);
  const empty = (): TrustSide => ({ leads: 0, picked: 0, paid: 0 });
  if (!s.since) return { on: s.on, since: null, endedAt: s.endedAt ?? null, a: empty(), b: empty(), studios: [] };
  type Row = { id: number | string; slug: string; trust: string; phone: string | null; ghl_contact_id: string | null; ghl_status: string | null; picked_time_at: string | null };
  const people = new Map<string, { slug: string; v: "a" | "b"; picked: boolean; paid: boolean }>();
  for (let from = 0; ; from += 1000) {
    let q = svc.from("onebox_leads").select("id, slug, trust:answers->>trust, phone, ghl_contact_id, ghl_status, picked_time_at")
      .gte("created_at", s.since).in("answers->>trust", ["a", "b"]).not("slug", "ilike", "%demo%")
      .order("id", { ascending: true }).range(from, from + 999);
    if (s.endedAt) q = q.lt("created_at", s.endedAt);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Row[]) {
      const v = r.trust === "b" ? "b" : r.trust === "a" ? "a" : null;
      if (!v) continue;
      const ph = String(r.phone ?? "").replace(/\D/g, "").slice(-10);
      const key = `${r.slug}|${ph.length === 10 ? ph : r.ghl_contact_id || `row${r.id}`}|${v}`;
      const paid = PAID.includes(String(r.ghl_status));
      const p = people.get(key) ?? { slug: r.slug, v, picked: false, paid: false };
      p.paid ||= paid;
      p.picked ||= paid || r.picked_time_at != null;
      people.set(key, p);
    }
    if ((data ?? []).length < 1000) break;
  }
  const a = empty(), b = empty();
  const by = new Map<string, TrustStudio>();
  for (const p of people.values()) {
    const tot = p.v === "a" ? a : b;
    tot.leads++; if (p.picked) tot.picked++; if (p.paid) tot.paid++;
    const row = by.get(p.slug) ?? { slug: p.slug, name: p.slug, a: { leads: 0, paid: 0 }, b: { leads: 0, paid: 0 } };
    row[p.v].leads++; if (p.paid) row[p.v].paid++;
    by.set(p.slug, row);
  }
  const slugs = [...by.keys()];
  for (let i = 0; i < slugs.length; i += 200) {
    const { data } = await svc.from("onebox_clients").select("slug, client_name, config").in("slug", slugs.slice(i, i + 200));
    for (const c of (data ?? []) as { slug: string; client_name: string | null; config: Record<string, string> | null }[]) {
      const row = by.get(c.slug);
      if (row) row.name = String(c.config?.biz || c.client_name || c.slug).trim();
    }
  }
  const studios = [...by.values()].sort((x, y) => (y.a.leads + y.b.leads) - (x.a.leads + x.b.leads) || x.name.localeCompare(y.name));
  return { on: s.on, since: s.since, endedAt: s.endedAt ?? null, a, b, studios };
}
