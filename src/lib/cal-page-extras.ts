import { waitUntil } from "@vercel/functions";
import { createServiceClient } from "@/lib/supabase/server";
import { funnelLogo } from "@/lib/onebox-page";

/* Extras for the public "add to my calendar" page (/cal/<studio>/<customer>),
   owner request 11/28/2026: the studio's own logo on top and a small map
   PICTURE of where the studio is. The owner wants nothing on the page to be
   tappable except the two calendar buttons, so the map is plain images with
   no link out (no "open in Maps").

   Logo: the studio's funnel logo (onebox_clients.config.logo, 146 of 154 live
   funnels have one), through the funnel's own resizing/caching logo proxy.
   Two funnels on one account (Ink by Britt's Mesquite twin) → the main one,
   the row without extras.twinOf.

   Map: OpenStreetMap tiles (free; the attribution line is required). The
   point comes from OpenStreetMap's geocoder (Nominatim) on the SAME address
   the page prints, cached in geocode_cache under "cal|<address>" so each
   address is looked up once (the Client Map only reads its own sheet-address
   keys, so the "cal|" rows never mix with it). Strict on purpose: the hit must
   be a house/building (place_rank ≥ 28) inside the address's own ZIP code,
   or the page shows no map. A street- or city-level pin, or one in another
   town with the same street name, would send her to the wrong place. */

export type MapPin = { lat: number; lng: number };

const CACHE_PREFIX = "cal|";
const RETRY_NOT_FOUND_MS = 14 * 24 * 3600 * 1000;
const UA = "PMU-Bookings-Calendar-Page/1.0 (admin@pmu-bookings.com)";

export async function loadStudioLogo(locationId: string): Promise<string | null> {
  try {
    const svc = createServiceClient();
    const { data } = await svc
      .from("onebox_clients")
      .select("config, extras")
      .eq("location_id", locationId)
      .eq("status", "live");
    const rows = (data ?? []) as { config: Record<string, unknown> | null; extras: Record<string, unknown> | null }[];
    const main = rows.find((r) => !r.extras?.twinOf) ?? rows[0];
    const raw = String(main?.config?.logo ?? "").trim();
    if (!/^https:\/\/\S+$/.test(raw)) return null;
    const url = funnelLogo(raw);
    return url.startsWith("/api/onebox/logo?") || /^https:\/\/\S+$/.test(url) ? url : null;
  } catch {
    return null;
  }
}

/** ZIP code at the very end of the address, or null ("4448 Corrales Rd"). */
export function zipOf(address: string): string | null {
  return address.trim().match(/\b(\d{5})(?:-\d{4})?$/)?.[1] ?? null;
}

/* Drops only suite/unit words (and a letter after the house number), so the
   city, state and ZIP stay ("…Ste 210-30, Montgomery TX 77356" → "…,
   Montgomery TX 77356"). geocode.ts's cleaner is
   not used here: it also strips "FL" (as "floor") and the ZIP after it. */
function withoutSuite(address: string): string {
  return address
    .replace(/^(\d+)-?[A-Za-z]\b/, "$1") // "1405-F Kiln Creek Pkwy" → "1405 Kiln Creek Pkwy"
    .replace(/(?:\b(?:suite|ste|unit|apt|room|rm|studio|bldg|building)\b\.?|#)\s*[#.,]?\s*[A-Za-z0-9-]*/gi, " ")
    .replace(/\s*,\s*(?=,)/g, "")
    .replace(/\s+,/g, ",")
    .replace(/\s+/g, " ")
    .trim();
}

type Lookup = { pin: MapPin } | "none" | "error";

async function nominatim(q: string, zip: string): Promise<Lookup> {
  const url =
    "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&countrycodes=us&q=" + encodeURIComponent(q);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "en" }, cache: "no-store", signal: ctl.signal });
    if (!r.ok) return "error"; // 429 / 403 / 5xx: try again later, don't remember "not found"
    const j = (await r.json()) as { lat?: string; lon?: string; place_rank?: number; address?: { postcode?: string } }[];
    const hit = Array.isArray(j) ? j[0] : null;
    if (!hit) return "none";
    if (Number(hit.place_rank ?? 0) < 28) return "none"; // street (26–27) or wider
    if (String(hit.address?.postcode ?? "").trim().slice(0, 5) !== zip) return "none";
    const lat = parseFloat(String(hit.lat)), lng = parseFloat(String(hit.lon));
    return Number.isFinite(lat) && Number.isFinite(lng) ? { pin: { lat, lng } } : "none";
  } catch {
    return "error";
  } finally {
    clearTimeout(timer);
  }
}

/** Look the address up and remember the answer. Used by the page in the
    background (and by the one-off warm-up of all studios). */
export async function geocodeStudioAddress(address: string): Promise<MapPin | null> {
  const addr = address.replace(/\s+/g, " ").trim();
  const zip = zipOf(addr);
  if (!zip) return null;
  let res = await nominatim(addr, zip);
  const bare = withoutSuite(addr);
  if (res === "none" && bare && bare !== addr && zipOf(bare) === zip) {
    await new Promise((ok) => setTimeout(ok, 1100)); // Nominatim: max 1 request a second
    res = await nominatim(bare, zip);
  }
  if (res === "error") return null; // nothing saved: the next view tries again
  const pin = res === "none" ? null : res.pin;
  const svc = createServiceClient();
  await svc.from("geocode_cache").upsert(
    { address: CACHE_PREFIX + addr, lat: pin?.lat ?? null, lng: pin?.lng ?? null, status: pin ? "ok" : "notfound", updated_at: new Date().toISOString() },
    { onConflict: "address" },
  );
  return pin;
}

/** Where the studio is, for the map picture. Null = show no map. Never makes
    her wait: an address we have not looked up yet is looked up in the
    background, and the map shows from the next time the page opens. */
export async function loadStudioPin(address: string): Promise<MapPin | null> {
  const addr = address.replace(/\s+/g, " ").trim();
  if (!zipOf(addr)) return null;
  try {
    const svc = createServiceClient();
    const { data: row } = await svc
      .from("geocode_cache")
      .select("lat, lng, status, updated_at")
      .eq("address", CACHE_PREFIX + addr)
      .maybeSingle();
    if (row?.status === "ok" && Number.isFinite(row.lat) && Number.isFinite(row.lng)) return { lat: row.lat, lng: row.lng };
    if (row?.status === "notfound" && Date.now() - Date.parse(String(row.updated_at)) < RETRY_NOT_FOUND_MS) return null;
    waitUntil(geocodeStudioAddress(addr).catch(() => null));
    return null;
  } catch {
    return null;
  }
}

/* Map picture maths: Web-Mercator tile numbers at one zoom. The page lays the
   tiles inside a fixed box (at most MAP_BOX_W × MAP_BOX_H CSS px) with the
   studio in the middle, where the pin is drawn. Only tiles that can show in
   that box are loaded (the OpenStreetMap tile rules ask for no extra tiles). */
export const MAP_ZOOM = 16;
export const MAP_BOX_W = 342; // max-w-sm card (384) minus its padding and border
export const MAP_BOX_H = 150;
export type MapTiles = { tiles: { left: number; top: number; src: string }[]; offsetX: number; offsetY: number };

export function mapTilesFor(pin: MapPin, z = MAP_ZOOM): MapTiles {
  const n = 2 ** z;
  const worldX = Math.round(((pin.lng + 180) / 360) * n * 256);
  const latRad = (pin.lat * Math.PI) / 180;
  const worldY = Math.round(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n * 256);
  const x0 = Math.floor((worldX - MAP_BOX_W / 2) / 256), x1 = Math.floor((worldX + MAP_BOX_W / 2) / 256);
  const y0 = Math.max(0, Math.floor((worldY - MAP_BOX_H / 2) / 256)), y1 = Math.min(n - 1, Math.floor((worldY + MAP_BOX_H / 2) / 256));
  const tiles: MapTiles["tiles"] = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const wx = ((tx % n) + n) % n;
      tiles.push({ left: (tx - x0) * 256, top: (ty - y0) * 256, src: `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png` });
    }
  }
  /* Where the studio falls inside the tile block (whole pixels: no seams). */
  return { tiles, offsetX: worldX - x0 * 256, offsetY: worldY - y0 * 256 };
}
