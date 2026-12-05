/* Owner's hand changes to the client worth numbers (Performance tab, owner
   12/05/2026): leave a client out of the averages (checkbox in the 💰 cell),
   or give a client who paid upfront / by PayPal her real plan rate
   (paid ÷ months). Stored in app_settings "worth_overrides", keyed by the
   owner name in any word order (sortedKey). Safe to import in the browser. */
export type WorthOverride = { off?: boolean; paid?: number; months?: number; note?: string };
export type WorthOverrides = Record<string, WorthOverride>;
export const WORTH_OVERRIDES_KEY = "worth_overrides";

export const planRate = (o?: WorthOverride) => (o?.paid && o.months ? o.paid / o.months : null);

/** First override found under any of the client's name keys. */
export function overrideFor(map: WorthOverrides | undefined, keys: (string | null | undefined)[]): { key: string; o: WorthOverride } | null {
  if (!map) return null;
  for (const k of keys) if (k && map[k]) return { key: k, o: map[k] };
  return null;
}
