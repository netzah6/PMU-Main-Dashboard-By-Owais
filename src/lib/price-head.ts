import type { SupabaseClient } from "@supabase/supabase-js";

/* A/B test "Price on the booking page" (owner, 12/12/2026, idea 1 of the
   12/12 new-deposit-ideas study: 44% of V3 leads never pick a time, and 30
   of 51 who answered our texts asked the price first; the page never
   showed it).
     a = today's booking step ("Book Your Appointment NOW / to Claim …"),
     p = one short header instead: "Book now, save $150 · Your price for
         eyebrows · $449 struck, $299" (the look the owner approved on the
         12/12 phone picture). Everything else on the page is the same.
   Three groups, each its own 50/50, by the studio's brows discounted rate
   (CC - Discounted Price):  A under $300 · B $300–349 · C $350–399.
   Studios at $400+ or with no discounted rate are not in the test.
   Out too: (V1) and form-only studios, free booking, frozen pages and the
   keep-out list (extras.noSoon: Alluring, Yeni …).
   The coin is per visitor (localStorage ob_price), saved on the lead as
   answers.price ("a" | "p") + answers.priceGrp ("A" | "B" | "C").
   Ships OFF: the page shows side p only when app_settings
   "price_head_test".on is true. Team preview: ?preview=booking&price=p. */

export const PRICE_HEAD_KEY = "price_head_test";
/* Keep-out studios (extras.noSoon) the owner put back into THIS test only
   (12/12/2026: "Actually include Yeni as well"). They stay protected for
   every other test and change. */
export const PRICE_TEST_INCLUDE = ["permanent-make-up-by-yeni"];
/* kept "p" = the test ended and the price header stays for everyone in the
   3 groups (owner 01/01/2027: "end the price test and keep the price shown"). */
export type PriceHeadSetting = { on: boolean; since?: string | null; endedAt?: string | null; kept?: "p" | null };
export type PriceGroup = "A" | "B" | "C";
export const PRICE_GROUPS: { g: PriceGroup; label: string }[] = [
  { g: "A", label: "Discounted rate under $300" },
  { g: "B", label: "Discounted rate $300–$349" },
  { g: "C", label: "Discounted rate $350–$399" },
];

/** "$299" / "299.00" / "$ 299" → 299; anything else → 0. */
export function priceNumber(raw: unknown): number {
  const n = parseFloat(String(raw ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The studio's group from its brows discounted rate, or "" (not in the test). */
export function priceGroup(discounted: unknown): PriceGroup | "" {
  const n = priceNumber(discounted);
  if (!n) return "";
  if (n < 300) return "A";
  if (n < 350) return "B";
  if (n < 400) return "C";
  return "";
}

export async function getPriceHead(svc: SupabaseClient): Promise<PriceHeadSetting> {
  const { data } = await svc.from("app_settings").select("value").eq("key", PRICE_HEAD_KEY).maybeSingle();
  const v = (data?.value ?? {}) as Partial<PriceHeadSetting>;
  return { on: v.on === true, since: v.since ?? null, endedAt: v.endedAt ?? null, kept: v.kept === "p" ? "p" : null };
}

const PAID = ["booked", "paid", "paid-not-booked", "paid-followup"];
export type PriceSide = { leads: number; picked: number; paid: number };
export type PriceSummary = {
  on: boolean; since: string | null; endedAt: string | null; kept?: "p" | null;
  groups: { g: PriceGroup; label: string; a: PriceSide; p: PriceSide }[];
};

/** Funnels tab readout: per group, per side — leads, picked a time, paid. */
export async function priceHeadSummary(svc: SupabaseClient): Promise<PriceSummary> {
  const s = await getPriceHead(svc);
  const empty = (): PriceSide => ({ leads: 0, picked: 0, paid: 0 });
  if (!s.since) return { on: s.on, since: null, endedAt: s.endedAt ?? null, groups: PRICE_GROUPS.map(({ g, label }) => ({ g, label, a: empty(), p: empty() })) };
  const count = async (g: PriceGroup, v: "a" | "p", kind: "leads" | "picked" | "paid") => {
    let q = svc.from("onebox_leads").select("id", { count: "exact", head: true })
      .gte("created_at", s.since as string)
      .eq("answers->>price", v).eq("answers->>priceGrp", g);
    if (s.endedAt) q = q.lt("created_at", s.endedAt);
    if (kind === "picked") q = q.or(`picked_time_at.not.is.null,ghl_status.in.(${PAID.join(",")})`);
    if (kind === "paid") q = q.in("ghl_status", PAID);
    const { count: n, error } = await q;
    if (error) throw new Error(error.message);
    return n ?? 0;
  };
  const side = async (g: PriceGroup, v: "a" | "p"): Promise<PriceSide> => {
    const [leads, picked, paid] = await Promise.all([count(g, v, "leads"), count(g, v, "picked"), count(g, v, "paid")]);
    return { leads, picked, paid };
  };
  const groups = await Promise.all(PRICE_GROUPS.map(async ({ g, label }) => {
    const [a, p] = await Promise.all([side(g, "a"), side(g, "p")]);
    return { g, label, a, p };
  }));
  return { on: s.on, since: s.since, endedAt: s.endedAt ?? null, kept: s.kept ?? null, groups };
}
