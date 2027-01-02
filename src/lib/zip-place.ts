/* Zip code → city, for the artist page (owner 01/02/2027, INBOX 486).
   US zip codes (5 digits, or ZIP+4) and Canadian postal codes only. */

export type ZipCode = { country: "us" | "ca" | "pr"; code: string; lookup: string };
export type ZipPlace = { city: string; state: string };

/** What she typed → a clean code, or null when it is not a US / Canada code. */
export function parseZip(raw: string | null | undefined): ZipCode | null {
  const t = String(raw ?? "").trim().toUpperCase();
  const us = /^(\d{5})(?:[-\s]?\d{4})?$/.exec(t);
  // Puerto Rico and the Virgin Islands live in their own list at the lookup service.
  if (us) return { country: /^00[679]/.test(us[1]) ? "pr" : "us", code: us[1], lookup: us[1] };
  const ca = /^([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])[-\s]?(\d[ABCEGHJ-NPRSTV-Z]\d)$/.exec(t);
  return ca ? { country: "ca", code: `${ca[1]} ${ca[2]}`, lookup: ca[1] } : null;
}

/** "Downtown Toronto (CN Tower / …)" → "Toronto". Canada's list names neighborhoods. Empty = no usable name. */
export function cleanCity(name: string | null | undefined): string {
  const s = String(name ?? "").replace(/\(.*$/, "").replace(/\s+/g, " ").trim().replace(/^(Downtown|Central) (?=\S)/, "");
  return s.length > 30 || /government|[\d/]/i.test(s) ? "" : s;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** place = found; null = this code does not exist; throws = the service did not answer. */
export async function lookupZip(z: ZipCode, f: Fetcher = fetch): Promise<ZipPlace | null> {
  const r = await f(`https://api.zippopotam.us/${z.country}/${z.lookup}`, { signal: AbortSignal.timeout(2500) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`zip lookup ${r.status}`);
  const j = (await r.json()) as { places?: Array<Record<string, string>> };
  const p = j.places?.[0];
  if (!p) return null;
  return { city: cleanCity(p["place name"]), state: z.country === "pr" ? "PR" : String(p["state abbreviation"] ?? "") };
}
