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
export type TrustSummary = { on: boolean; since: string | null; endedAt: string | null; a: TrustSide; b: TrustSide };

/** Funnels tab readout: per side — leads, picked a time, paid. */
export async function trustBoxSummary(svc: SupabaseClient): Promise<TrustSummary> {
  const s = await getTrustBox(svc);
  const empty = (): TrustSide => ({ leads: 0, picked: 0, paid: 0 });
  if (!s.since) return { on: s.on, since: null, endedAt: s.endedAt ?? null, a: empty(), b: empty() };
  const count = async (v: "a" | "b", kind: "leads" | "picked" | "paid") => {
    let q = svc.from("onebox_leads").select("id", { count: "exact", head: true })
      .gte("created_at", s.since as string).eq("answers->>trust", v).not("slug", "ilike", "%demo%");
    if (s.endedAt) q = q.lt("created_at", s.endedAt);
    if (kind === "picked") q = q.or(`picked_time_at.not.is.null,ghl_status.in.(${PAID.join(",")})`);
    if (kind === "paid") q = q.in("ghl_status", PAID);
    const { count: n, error } = await q;
    if (error) throw new Error(error.message);
    return n ?? 0;
  };
  const side = async (v: "a" | "b"): Promise<TrustSide> => {
    const [leads, picked, paid] = await Promise.all([count(v, "leads"), count(v, "picked"), count(v, "paid")]);
    return { leads, picked, paid };
  };
  const [a, b] = await Promise.all([side("a"), side("b")]);
  return { on: s.on, since: s.since, endedAt: s.endedAt ?? null, a, b };
}
