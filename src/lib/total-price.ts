import type { SupabaseClient } from "@supabase/supabase-js";

/* A/B test "Total price on the pay page" (owner, 12/19/2026, idea 1 of Cory's
   pay-step study: 31% of the women who answered stopped over price, and the
   pay step never says what her visit costs or that the deposit is part of it).
   Owner's words: "let's run A/B testing on it ... After we finish the price
   test and on January 5th." So this ships OFF and starts only after the
   booking-page price test (lib/price-head) has ended.
     a = today's deposit step,
     t = the same step plus one short line right above the card box:
         "Your total for eyebrows: $299 — your $50 deposit comes off it.
          You pay $249 at your appointment."
   The price is the one the page and the AI already use for her area (the
   studio's discounted price; brows of a returning client use the "had PMU"
   price when set). No known price for her area = she is not in the test.
   No refund words anywhere (owner rule). Same keep-out rules as the trust
   box: (V1) and form-only pages, free booking, video consultations, frozen
   pages, the keep-out list (extras.noSoon: Alluring, Yeni …).
   The side is per LEAD (her phone), like the trust box, but with its own
   salt so the two tests split independently. Saved as answers.total
   ("a" | "t"); pay links reuse it. Judged on real payments.
   Switch: app_settings "total_price_test" { on, demoOn, since, endedAt }.
   Team preview, read only, no lead made: ?preview=deposit&total=t. */

export const TOTAL_PRICE_KEY = "total_price_test";
export type TotalPriceSetting = { on: boolean; demoOn?: boolean; since?: string | null; endedAt?: string | null };

export async function getTotalPrice(svc: SupabaseClient): Promise<TotalPriceSetting> {
  const { data } = await svc.from("app_settings").select("value").eq("key", TOTAL_PRICE_KEY).maybeSingle();
  const v = (data?.value ?? {}) as Partial<TotalPriceSetting>;
  return { on: v.on === true, demoOn: v.demoOn === true, since: v.since ?? null, endedAt: v.endedAt ?? null };
}

/** Real studios only with the switch on; Demo only with demoOn. */
export function totalTestOn(s: TotalPriceSetting, slug: string): boolean {
  return /demo/i.test(slug) ? s.demoOn === true : s.on === true;
}

/** Her side from the last 10 digits of her phone. public/onebox.js
    (totalArm) runs the very same sum. "" = no phone. */
export function totalArm(phone: unknown): "a" | "t" | "" {
  const d = String(phone ?? "").replace(/\D/g, "").slice(-10);
  if (d.length < 10) return "";
  const s = "total-v1:" + d;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  /* Final mix: FNV's lowest bit is only the parity of the characters, so
     without it this split would copy the trust box split exactly. */
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0; h ^= h >>> 15;
  return h & 1 ? "t" : "a";
}

const PAID = ["booked", "paid", "paid-not-booked", "paid-followup"];
export type TotalSide = { leads: number; picked: number; paid: number };
export type TotalSummary = { on: boolean; since: string | null; endedAt: string | null; a: TotalSide; t: TotalSide };

/** Readout per side — leads, picked a time, paid (Demo left out). */
export async function totalPriceSummary(svc: SupabaseClient): Promise<TotalSummary> {
  const s = await getTotalPrice(svc);
  const empty = (): TotalSide => ({ leads: 0, picked: 0, paid: 0 });
  if (!s.since) return { on: s.on, since: null, endedAt: s.endedAt ?? null, a: empty(), t: empty() };
  const count = async (v: "a" | "t", kind: "leads" | "picked" | "paid") => {
    let q = svc.from("onebox_leads").select("id", { count: "exact", head: true })
      .gte("created_at", s.since as string).eq("answers->>total", v).not("slug", "ilike", "%demo%");
    if (s.endedAt) q = q.lt("created_at", s.endedAt);
    if (kind === "picked") q = q.or(`picked_time_at.not.is.null,ghl_status.in.(${PAID.join(",")})`);
    if (kind === "paid") q = q.in("ghl_status", PAID);
    const { count: n, error } = await q;
    if (error) throw new Error(error.message);
    return n ?? 0;
  };
  const side = async (v: "a" | "t"): Promise<TotalSide> => {
    const [leads, picked, paid] = await Promise.all([count(v, "leads"), count(v, "picked"), count(v, "paid")]);
    return { leads, picked, paid };
  };
  const [a, t] = await Promise.all([side("a"), side("t")]);
  return { on: s.on, since: s.since, endedAt: s.endedAt ?? null, a, t };
}
