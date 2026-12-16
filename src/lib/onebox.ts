import { areasOf } from "@/lib/treated-area";
import { getAppLocationToken } from "@/lib/ghl-app";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

// One-Box funnel content, synced from the client's GHL custom values.
// Base values are the ones every sub-account already has; "OB - *" values
// are optional per-client overrides the team can create in GHL to change
// funnel copy, pictures or the results widget without touching code.
// The funnel page auto-resyncs when its copy is older than SYNC_TTL_MS,
// so a GHL edit shows up on the live funnel within minutes.

export const SYNC_TTL_MS = 5 * 60 * 1000;

const pickers: [key: string, ...names: string[]][] = [
  ["biz", "Business Name", "CC - Business Name"],
  ["phone", "CC - Business Phone Number"],
  ["address", "CC - Full Business Address"],
  ["offer", "CC - Offer"],
  ["deposit", "CC - Deposit Amount 🔵", "CC - Deposit Amount"],
  ["logo", "CC - Funnel Logo"],
  ["igLink", "CC - IG Business Page Link"],
  ["calendarId", "CC - Permanent Makeup Transformation Calendar ID🔵"],
  /* The rest of the "CC - 🎀 Funnel Form (V2 + V3)" — filled from Start
     Setup's full form for a NEW client (the GHL form + its workflow are no
     longer needed), prefilled here so an existing client's data shows. */
  ["ownerName", "CC - Owner's Name (V3)🔵", "CC - Owner's Name"],
  ["fbLink", "CC - FB Business Page Link"],
  ["gmbLink", "CC - Google My Business Link"],
  ["yearsInBusiness", "CC - Years in Business (V3)🔵"],
  ["businessHours", "CC - Business Hours (V3)🔵"],
  ["services", "CC - Permanent Makeup Services (V3 ONLY)🔵"],
  ["firstTouchup", "CC - When is the first touch-up? (V3)🔵"],
  /* How long results last (owner, 2026-11-16): the slay AI used to say a
     fixed "2-3 years" for every client; Alluring wanted "up to 5 years".
     The AI's global prompt + price reply now read this value (empty =
     2-3 years), so one field per account changes what the AI says. */
  ["resultsLast", "CC - How Long Results Last (V3)🔵"],
  /* Payment plans (owner, 12/02/2026): what the studio accepts for the
     rest of the price (Afterpay, Klarna, Cherry…). The AI's knowledge box
     says yes only when this is filled; empty = "never promise one". */
  ["paymentPlans", "CC - Payment Plans (V3)🔵"],
  ["otherLocations", "CC - Other Locations (V3)🔵"],
  /* Per-service prices (owner, 2026-10-08). The two brows values were
     renamed "… New Brows …" in every sub-account (GHL kept their keys, so
     funnels + CloseBot still read them); the old names stay as fallbacks
     for any account the rename missed. */
  ["discountedPrice", "CC - Discounted Price New Brows - (V3)🔵", "CC - Discounted Price for Brows - (V3)🔵"],
  ["originalPrice", "CC - Original Price New Brows - (V3)🔵", "CC - Original Price for Brows - (V3)🔵"],
  ["originalPriceBrowsHadPmu", "CC - Original Price Brows (Had PMU) - (V3)🔵"],
  ["discountedPriceBrowsHadPmu", "CC - Discounted Price Brows (Had PMU) - (V3)🔵"],
  ["originalPriceLips", "CC - Original Price Lips - (V3)🔵"],
  ["discountedPriceLips", "CC - Discounted Price Lips - (V3)🔵"],
  ["originalPriceEyeliner", "CC - Original Price Eyeliner - (V3)🔵"],
  ["discountedPriceEyeliner", "CC - Discounted Price Eyeliner - (V3)🔵"],
  ["touchupPrice", "CC - Touch-up price? (V3)🔵"],
  ["extraNotes", "CC - Extra Notes (V3)🔵"],
  ["depositFunnelUrl", "CC - Deposit Funnel URL (V3)🔵", "CC - Deposit Funnel URL"],
  ["studio1", "CC - Picture of Studio 1"], ["studio2", "CC - Picture of Studio 2"], ["studio3", "CC - Picture of Studio 3"],
  ["brows1", "CC - Eyebrows Before & After 1"], ["brows2", "CC - Eyebrows Before & After 2"], ["brows3", "CC - Eyebrows Before & After 3"],
  ["lips1", "CC - Lip blush Before & After 1"], ["lips2", "CC - Lip blush Before & After 2"], ["lips3", "CC - Lip blush Before & After 3"],
  ["liner1", "CC - Eyeliner Before & After 1"], ["liner2", "CC - Eyeliner Before & After 2"], ["liner3", "CC - Eyeliner Before & After 3"],
  // Optional team-editable overrides (create the custom value in GHL to use):
  ["headline", "OB - Headline"],
  ["sub", "OB - Subheadline"],
  ["congrats", "OB - Congrats Line"],
  ["bookingHead", "OB - Booking Headline"],
  ["depositHead", "OB - Deposit Headline"],
  // Instagram widget: the team's own CV name, then OB fallbacks.
  ["igWidget", "CC - IG Widget LINK", "OB - IG Widget", "OB - Elfsight ID"],
  // Google reviews widget.
  ["googleWidget", "CC - Google Widget LINK", "OB - Google Widget"],
  ["resultImgs", "CC - Result Images", "OB - Result Images"],
  // Studio photos shown with the location section (comma-separated URLs).
  ["studioImgs", "CC - Studio Images", "OB - Studio Images"],
  // Fanbasis checkout — the simple way: just the product ID.
  ["fanbasisProductId", "CC - Fanbasis Product ID", "OB - Fanbasis Product ID"],
  /* Dashboard payment routing: the account's own "FanBasis to GHL workflow"
     inbound-webhook URL (unique secret per account — GHL invents it when the
     snapshot lands, unreadable by API, so the team pastes it at Start Setup;
     required for V2.3/V3). A valid value here turns routing on for the
     client (payment-router.ts) unless extras.paymentRouter says "no". */
  ["fanbasisHookUrl", "CC - Fanbasis Webhook URL"],
  ["thankYouPath", "CC - Thank You Page Path", "OB - Thank You Path"],
  // Or paste the whole deposit-page block (fallback for edge cases).
  ["fanbasisCode", "CC - Fanbasis Checkout Code", "CC - Fanbasis Code", "OB - Fanbasis Code"],
  ["faqsRaw", "OB - FAQs"],
  // Per-client survey questions (dashboard-edited; empty = standard six).
  ["surveyRaw", "OB - Survey Questions"],
  ["metaPixelId", "OB - Meta Pixel ID"],
];

export function buildConfig(byName: Record<string, string>): Record<string, string> {
  const pick = (...names: string[]) => {
    for (const n of names) if (byName[n]?.trim()) return byName[n].trim();
    return "";
  };
  const config: Record<string, string> = {};
  for (const [key, ...names] of pickers) config[key] = pick(...names);
  if (!config.deposit) config.deposit = "$50";
  /* The template's per-service photo slots — the exact custom values the
     original GHL funnels render (9 before/after + 3 studio). Aggregated
     into one list each, template order: eyebrows, lip blush, eyeliner. */
  const ba: string[] = [];
  for (const base of ["CC - Eyebrows Before & After", "CC - Lip blush Before & After", "CC - Eyeliner Before & After"]) {
    for (const n of [1, 2, 3]) {
      const v = byName[`${base} ${n}`]?.trim();
      if (v) ba.push(v);
    }
  }
  if (ba.length) config.resultCvImgs = ba.join(",");
  const studio: string[] = [];
  for (const n of [1, 2, 3]) {
    const v = byName[`CC - Picture of Studio ${n}`]?.trim();
    if (v) studio.push(v);
  }
  if (studio.length) config.studioCvImgs = studio.join(",");
  return config;
}

// Elfsight widget id, from whatever the team pastes: the dashed id, the
// dash-less id, the https://<id>.elf.site share link, or the whole embed
// snippet. UUID dash positions are fixed, so all forms normalize.
export function normalizeElfsight(raw: string): string {
  const s = String(raw ?? "");
  const dashed = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (dashed) return dashed[0].toLowerCase();
  const bare = s.match(/[0-9a-f]{32}/i);
  if (bare) {
    const b = bare[0].toLowerCase();
    return `${b.slice(0, 8)}-${b.slice(8, 12)}-${b.slice(12, 16)}-${b.slice(16, 20)}-${b.slice(20)}`;
  }
  return "";
}

/* Meta pixel id out of a GHL funnel page's HTML. GHL ships the funnel's
   tracking code inside its __NUXT_DATA__ JSON payload, so the same
   fbq('init','<id>') arrives escaped differently page to page — \' or \"
   quotes, ' / ", and the noscript beacon as
   facebook.com/tr?id=… (the old regexes only knew the raw form).
   Escapes are undone first; the fbq init wins because that is the pixel
   the page actually fires, then the lead-pixel.js config, then the
   beacon, then GHL's own funnel-settings pixel field (a __NUXT_DATA__
   index, usually empty). "" when nothing is found. */
export function extractPixelId(html: string): string {
  const s = html
    .replace(/\\u0027|&#0?39;|&apos;/gi, "'")
    .replace(/\\u0022|&quot;/gi, '"')
    .replace(/\\u002f/gi, "/")
    .replace(/\\+(['"/])/g, "$1");
  const m =
    s.match(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{8,20})['"]/) ??
    s.match(/pixel[_-]?id['"]?\s*[:=]\s*['"](\d{8,20})['"]/i) ??
    s.match(/facebook\.com\/tr\/?\?id=(\d{8,20})/);
  if (m) return m[1];
  const nuxt = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (nuxt) {
    try {
      const arr = JSON.parse(nuxt[1]) as unknown[];
      for (const x of arr) {
        if (!x || typeof x !== "object" || Array.isArray(x)) continue;
        const ref = (x as Record<string, unknown>).fbPixelId ?? (x as Record<string, unknown>).facebookPixelId;
        const v = typeof ref === "number" ? arr[ref] : ref;
        if (typeof v === "string" && /^\d{8,20}$/.test(v.trim())) return v.trim();
      }
    } catch { /* payload not JSON — no settings pixel */ }
  }
  return "";
}

// Meta pixel id, harvested from the client's existing live GHL funnel page
// (the pixel sits in the funnel's tracking code, so it's in the public HTML).
export async function harvestPixelId(funnelUrl: string): Promise<string> {
  try {
    const r = await fetch(funnelUrl, { headers: { "User-Agent": "Mozilla/5.0 (pixel-harvest)" }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return "";
    return extractPixelId(await r.text());
  } catch {
    return "";
  }
}

/* Where a client's original pixel can still be found, most likely first —
   ONE list for Add client, Sync and the Step-5 redirect verify (Add used
   to skip the -old page, and nothing re-harvested once Step 5 learned the
   real URL, so every client whose GHL path differs from the one-box slug
   stayed pixel-less: glamoureyes-and-more vs glamoureyes-more, custom
   domains, …; 2026-09-29). After the cutover the ad link 301s to us and
   carries no pixel, so the renamed -old page comes first; GHL injects the
   pixel on the BOOKING page, not always the survey page; slug-guessed
   pmu-care.com pages are the last resort when no URL is known. */
export function pixelCandidates(slug: string, oldFunnelUrl?: string): string[] {
  const out = new Set<string>();
  const old = (oldFunnelUrl ?? "").trim().replace(/\/+$/, "");
  if (old) {
    out.add(old + "-old");
    out.add(old);
    out.add(old.replace(/-survey[a-z0-9-]*$/i, "-booking"));
  }
  out.add(`https://pmu-care.com/${slug}-booking`);
  out.add(`https://pmu-care.com/${slug}-survey`);
  return [...out];
}

/* First pixel across pixelCandidates, one page at a time — the common
   case costs a single request. id "" = none of the pages carries one. */
export async function harvestFirstPixel(slug: string, oldFunnelUrl?: string): Promise<{ id: string; from: string }> {
  for (const u of pixelCandidates(slug, oldFunnelUrl)) {
    const id = await harvestPixelId(u);
    if (id) return { id, from: u };
  }
  return { id: "", from: "" };
}

/* Photos, harvested from the client's original booking page: its layout
   is fixed — "See Real Client Results" heading, then the before/after
   photos, then the map, then the studio photos — so images from the
   client's own media library classify by position. Returns full-res
   URLs in page order. */
export async function harvestFunnelPhotos(bookingUrl: string, locationId: string): Promise<{ ba: string[]; studio: string[] }> {
  const empty = { ba: [] as string[], studio: [] as string[] };
  try {
    const r = await fetch(bookingUrl, { headers: { "User-Agent": "Mozilla/5.0 (photo-harvest)" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return empty;
    const html = await r.text();
    const resultsAt = html.indexOf("See Real Client Results");
    const mapAt = html.indexOf("firebasestorage");
    if (resultsAt < 0 || mapAt < 0 || mapAt < resultsAt) return empty;
    const re = new RegExp(
      `https://(?:assets\\.cdn\\.filesafe\\.space|storage\\.googleapis\\.com/msgsndr)/${locationId}/media/[a-zA-Z0-9.-]+\\.(?:png|jpe?g|webp)`,
      "g"
    );
    const seen = new Set<string>();
    const ba: { url: string; at: number }[] = [];
    const studio: { url: string; at: number }[] = [];
    for (const m of html.matchAll(re)) {
      const url = m[0];
      const id = url.slice(url.lastIndexOf("/") + 1);
      if (seen.has(id)) continue;
      seen.add(id);
      const at = m.index ?? 0;
      if (at > resultsAt && at < mapAt) ba.push({ url, at });
      else if (at > mapAt) studio.push({ url, at });
    }
    ba.sort((a, b) => a.at - b.at);
    studio.sort((a, b) => a.at - b.at);
    return { ba: ba.slice(0, 9).map((x) => x.url), studio: studio.slice(0, 3).map((x) => x.url) };
  } catch {
    return empty;
  }
}

/* The snapshot every sub-account is built from ships the photo custom
   values pre-filled with 6 stock before/afters (two brows, two lips, one
   eyeliner, one with BEFORE/AFTER text) and 2 stock studio rooms. GHL
   re-uploads them per account, so the URLs differ everywhere — only the
   bytes match. These are their md5s (fleet scan 2026-09-19: 27 of 44
   funnels showed them under "See Real Client Results"). A URL's host says
   nothing: real client photos are often "documents" links too. */
export const STOCK_PHOTO_MD5 = new Set([
  "7d439e24487dac010738de2eea9ba489", "cc8ea6a6618455ca9314f26685776a92", "3123b1e7d65d4097d788b0592c384c58",
  "cf7e32ff4183f5840678413ffeb7946a", "e5156bf2cdbff7c2988b9f86694c7821", "385e014044f9e6f549bb58af0daf00aa",
  "23e84e0a13f734ae5200b6b3d3c8ce75", "efc084844915edf971ddf1a317cd29c7",
]);

export type PhotoKind = "own" | "stock" | "broken";

/* Fetch each photo and say what it is. Small lists (≤ 9 + 3), fetched in
   parallel; a photo that doesn't load is "broken" (dead link / deleted). */
export async function classifyPhotos(list: string | undefined): Promise<{ url: string; kind: PhotoKind }[]> {
  const urls = String(list ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  return Promise.all(urls.map(async (url) => {
    try {
      /* A before/after VIDEO ("<mp4>#poster=<jpg>") is always the client's
         own upload — just check it's reachable, never download the clip. */
      if (/\.(mp4|mov|m4v|webm)(\?|#|$)/i.test(url)) {
        const h = await fetch(url.split("#")[0], { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(15000) });
        return { url, kind: h.ok ? "own" as const : "broken" as const };
      }
      const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (photo-check)" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!r.ok) return { url, kind: "broken" as const };
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 500) return { url, kind: "broken" as const };
      const md5 = createHash("md5").update(buf).digest("hex");
      return { url, kind: STOCK_PHOTO_MD5.has(md5) ? "stock" as const : "own" as const };
    } catch { return { url, kind: "broken" as const }; }
  }));
}

/* A photo group is the client's own only when it has photos and none of
   them is stock or broken. Empty counts as not-own so callers harvest. */
export function photosAreOwn(kinds: { kind: PhotoKind }[]): boolean {
  return kinds.length > 0 && kinds.every((p) => p.kind === "own");
}

export const STUDIO_CV_SLOTS = ["CC - Picture of Studio 1", "CC - Picture of Studio 2", "CC - Picture of Studio 3"];

/* Fill whichever photo group (before/after, studio) is not the client's
   own from the original funnel's booking page. Every slot of a replaced
   group is rewritten, so no stock photo survives next to the real ones.
   Returns a short note for the dashboard toast, or "" when nothing was
   needed. Shared by Add-client and Sync so both self-heal the same way. */
export async function healFunnelPhotos(
  svc: SupabaseClient, slug: string, locationId: string, bookingUrl: string, config: Record<string, string> | null,
): Promise<{ note: string; config: Record<string, string> | null }> {
  const [baKinds, stKinds] = await Promise.all([classifyPhotos(config?.resultCvImgs), classifyPhotos(config?.studioCvImgs)]);
  const needBa = !photosAreOwn(baKinds);
  const needStudio = !photosAreOwn(stKinds);
  if (!needBa && !needStudio) return { note: "", config };
  const photos = await harvestFunnelPhotos(bookingUrl, locationId);
  const entries: { name: string; value: string }[] = [];
  if (needBa && photos.ba.length) BA_CV_SLOTS.forEach((n, i) => entries.push({ name: n, value: photos.ba[i] ?? "" }));
  if (needStudio && photos.studio.length) STUDIO_CV_SLOTS.forEach((n, i) => entries.push({ name: n, value: photos.studio[i] ?? "" }));
  if (!entries.length) {
    const what = [needBa ? "before/after" : "", needStudio ? "studio" : ""].filter(Boolean).join(" + ");
    return { note: `${what} photos are still the template's stock pictures (or empty) and ${bookingUrl} has none of the client's own — upload theirs into the photo custom values in GHL`, config };
  }
  const res = await setOneboxCustomValues(locationId, entries);
  const written = new Set(res.written);
  const fresh = await refreshOneboxConfig(svc, slug, locationId,
    Object.fromEntries(entries.filter((e) => written.has(e.name)).map((e) => [e.name, e.value])));
  const parts: string[] = [];
  if (needBa && photos.ba.length) parts.push(`${photos.ba.length} before/after`);
  if (needStudio && photos.studio.length) parts.push(`${photos.studio.length} studio`);
  return { note: `${parts.join(" + ")} photos pulled from ${bookingUrl}`, config: fresh };
}

// The 9 before/after CV slots, in the order harvested photos fill them.
export const BA_CV_SLOTS = [
  "CC - Eyebrows Before & After 1", "CC - Eyebrows Before & After 2", "CC - Eyebrows Before & After 3",
  "CC - Lip blush Before & After 1", "CC - Lip blush Before & After 2", "CC - Lip blush Before & After 3",
  "CC - Eyeliner Before & After 1", "CC - Eyeliner Before & After 2", "CC - Eyeliner Before & After 3",
];

// "OB - FAQs" custom value: one FAQ per line, "Question | Answer".
export function parseFaqs(raw: string): { q: string; a: string }[] {
  return raw
    .split("\n")
    .map((l) => l.split("|"))
    .filter((p) => p.length >= 2 && p[0].trim() && p.slice(1).join("|").trim())
    .map((p) => ({ q: p[0].trim(), a: p.slice(1).join("|").trim() }));
}

// The custom values the one-box introduced. Older sub-accounts don't
// have them; Add-client creates any that are missing (empty, for the
// team to fill in GHL) so nobody has to add them by hand.
export const ONEBOX_NEW_CVS = [
  "CC - IG Widget LINK",
  "CC - Google Widget LINK",
  "CC - Fanbasis Product ID",
  "CC - Thank You Page Path",
  "CC - Eyebrows Before & After 1",
  "CC - Eyebrows Before & After 2",
  "CC - Eyebrows Before & After 3",
  "CC - Lip blush Before & After 1",
  "CC - Lip blush Before & After 2",
  "CC - Lip blush Before & After 3",
  "CC - Eyeliner Before & After 1",
  "CC - Eyeliner Before & After 2",
  "CC - Eyeliner Before & After 3",
  "CC - Picture of Studio 1",
  "CC - Picture of Studio 2",
  "CC - Picture of Studio 3",
  // Per-service prices (2026-10-08). The two New Brows values are NOT here:
  // they're the renamed legacy brows values, and a freshly created one
  // would carry a key CloseBot doesn't read.
  "CC - Original Price Brows (Had PMU) - (V3)🔵",
  "CC - Discounted Price Brows (Had PMU) - (V3)🔵",
  "CC - Original Price Lips - (V3)🔵",
  "CC - Discounted Price Lips - (V3)🔵",
  "CC - Original Price Eyeliner - (V3)🔵",
  "CC - Discounted Price Eyeliner - (V3)🔵",
  // Created under this exact name, so GHL gives it the key the AI reads (cc__how_long_results_last_v3).
  "CC - How Long Results Last (V3)🔵",
  // Same: key cc__payment_plans_v3, read by the AI knowledge box.
  "CC - Payment Plans (V3)🔵",
];

export async function ensureOneboxCustomValues(locationId: string): Promise<{ created: string[]; error?: string }> {
  try {
    const tok = await getAppLocationToken(locationId);
    if (!tok.token) return { created: [], error: "no token" };
    const H = {
      Authorization: `Bearer ${tok.token}`,
      Version: "2021-07-28",
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    const r = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customValues`, { headers: H });
    if (!r.ok) return { created: [], error: `list ${r.status}` };
    const { customValues } = (await r.json()) as { customValues?: { name?: string }[] };
    const have = new Set((customValues ?? []).map((v) => String(v.name ?? "")));
    const created: string[] = [];
    // New Brows prices missing entirely (e.g. an account wiped into the pool):
    // create them under their legacy keys, renamed — never as a fresh key.
    for (const name of Object.keys(CV_CREATE_AS)) {
      if (have.has(name) || (CV_RENAMED_FROM[name] ?? []).some((old) => have.has(old))) continue;
      if (await createCustomValue(locationId, H, name, "")) created.push(name);
    }
    for (const name of ONEBOX_NEW_CVS) {
      if (have.has(name)) continue;
      const c = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customValues`, {
        method: "POST",
        headers: H,
        body: JSON.stringify({ name, value: "" }),
      });
      if (c.ok) created.push(name);
    }
    return { created };
  } catch {
    return { created: [], error: "network" };
  }
}

// Current custom-value name → the names it carried before a fleet rename.
const CV_RENAMED_FROM: Record<string, string[]> = {
  "CC - Original Price New Brows - (V3)🔵": ["CC - Original Price for Brows - (V3)🔵"],
  "CC - Discounted Price New Brows - (V3)🔵": ["CC - Discounted Price for Brows - (V3)🔵"],
};
/* GHL derives a custom value's key from the name it is CREATED with and
   keeps it on rename. CloseBot and the funnels read the brows prices by
   the legacy keys, so a missing New Brows value is created under the name
   that yields that key, then renamed (the same recipe as the 2026-10-08
   fleet migration). */
const CV_CREATE_AS: Record<string, string> = {
  "CC - Original Price New Brows - (V3)🔵": "CC - Original Price for Brows - (V3)🔵", // → cc__original_price_for_brows__v3
  "CC - Discounted Price New Brows - (V3)🔵": "CC - Price for Brows - (V3)🔵",       // → cc__price_for_brows__v3
};
async function createCustomValue(locationId: string, H: Record<string, string>, name: string, value: string): Promise<boolean> {
  const url = `https://services.leadconnectorhq.com/locations/${locationId}/customValues`;
  const createAs = CV_CREATE_AS[name];
  const res = await fetch(url, { method: "POST", headers: H, body: JSON.stringify({ name: createAs ?? name, value }) });
  if (!res.ok) return false;
  if (!createAs) return true;
  const id = ((await res.json().catch(() => ({}))) as { customValue?: { id?: string } }).customValue?.id;
  if (!id) return false;
  const put = await fetch(`${url}/${id}`, { method: "PUT", headers: H, body: JSON.stringify({ name, value }) });
  return put.ok;
}

// The values the dashboard's editor may write, keyed by config field.
export const ONEBOX_EDITABLE_CVS: Record<string, string> = {
  biz: "Business Name",
  phone: "CC - Business Phone Number",
  address: "CC - Full Business Address",
  offer: "CC - Offer",
  deposit: "CC - Deposit Amount 🔵",
  calendarId: "CC - Permanent Makeup Transformation Calendar ID🔵",
  fanbasisProductId: "CC - Fanbasis Product ID",
  fanbasisHookUrl: "CC - Fanbasis Webhook URL",
  thankYouPath: "CC - Thank You Page Path",
  igWidget: "CC - IG Widget LINK",
  googleWidget: "CC - Google Widget LINK",
  surveyRaw: "OB - Survey Questions",
  /* Full setup form (new client) — the same values the GHL form
     "CC - 🎀 Funnel Form (V2 + V3)" + its workflow used to write. Photos
     included since 2026-09-20: the snapshot ships stock pictures in these
     slots, so the team needs a place to put the client's own. */
  logo: "CC - Funnel Logo",
  igLink: "CC - IG Business Page Link",
  ownerName: "CC - Owner's Name (V3)🔵",
  fbLink: "CC - FB Business Page Link",
  gmbLink: "CC - Google My Business Link",
  yearsInBusiness: "CC - Years in Business (V3)🔵",
  businessHours: "CC - Business Hours (V3)🔵",
  services: "CC - Permanent Makeup Services (V3 ONLY)🔵",
  firstTouchup: "CC - When is the first touch-up? (V3)🔵",
  resultsLast: "CC - How Long Results Last (V3)🔵",
  paymentPlans: "CC - Payment Plans (V3)🔵",
  otherLocations: "CC - Other Locations (V3)🔵",
  discountedPrice: "CC - Discounted Price New Brows - (V3)🔵",
  originalPrice: "CC - Original Price New Brows - (V3)🔵",
  originalPriceBrowsHadPmu: "CC - Original Price Brows (Had PMU) - (V3)🔵",
  discountedPriceBrowsHadPmu: "CC - Discounted Price Brows (Had PMU) - (V3)🔵",
  originalPriceLips: "CC - Original Price Lips - (V3)🔵",
  discountedPriceLips: "CC - Discounted Price Lips - (V3)🔵",
  originalPriceEyeliner: "CC - Original Price Eyeliner - (V3)🔵",
  discountedPriceEyeliner: "CC - Discounted Price Eyeliner - (V3)🔵",
  touchupPrice: "CC - Touch-up price? (V3)🔵",
  extraNotes: "CC - Extra Notes (V3)🔵",
  depositFunnelUrl: "CC - Deposit Funnel URL (V3)🔵",
  studio1: "CC - Picture of Studio 1", studio2: "CC - Picture of Studio 2", studio3: "CC - Picture of Studio 3",
  brows1: "CC - Eyebrows Before & After 1", brows2: "CC - Eyebrows Before & After 2", brows3: "CC - Eyebrows Before & After 3",
  lips1: "CC - Lip blush Before & After 1", lips2: "CC - Lip blush Before & After 2", lips3: "CC - Lip blush Before & After 3",
  liner1: "CC - Eyeliner Before & After 1", liner2: "CC - Eyeliner Before & After 2", liner3: "CC - Eyeliner Before & After 3",
};

// Write custom values straight to the sub-account — update when the
// value exists, create when it doesn't — so the team never has to hunt
// for them inside GHL.
/* New-client survey seeding: many sub-accounts already carry the client's
   real service list as the OPTIONS of the "CC - Which Area(s) Would You
   Like Treated?" contact field. Read them so Add-client can build the
   funnel's first survey question from the account's own data. */
export async function getAreaFieldOptions(locationId: string): Promise<string[]> {
  try {
    const tok = await getAppLocationToken(locationId);
    if (!tok.token) return [];
    const r = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customFields`, {
      headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json" },
    });
    if (!r.ok) return [];
    const { customFields } = (await r.json()) as { customFields?: Array<Record<string, unknown>> };
    const f = (customFields ?? []).find((x) => /which area/i.test(String(x.name ?? "")));
    if (!f) return [];
    const raw = (f.picklistOptions ?? f.options ?? f.textBoxListOptions ?? []) as unknown[];
    const opts = raw
      .map((o) => typeof o === "string" ? o : String((o as { label?: unknown }).label ?? (o as { name?: unknown }).name ?? (o as { value?: unknown }).value ?? ""))
      .map((x) => x.trim()).filter(Boolean);
    /* Areas, not brow styles: a field listing "Ombre Powder Brows; Combo
       Brows" seeds one "Eyebrows" answer (lib/treated-area). */
    return areasOf(opts);
  } catch { return []; }
}

/* On Go Live (B2C), the sub-account's deposit-funnel-URL custom value must
   point at THIS client's one-box (book.pmu-care.com/<slug>) — it's what the
   AI's payment link and the template workflows send leads to (owner rule,
   2026-09-23). Accounts carry the CV under two historical names; update
   every variant that exists so no workflow reads a stale copy, and only
   create the canonical 🔵 name when none exists at all. */
export const DEPOSIT_URL_CV_NAMES = ["CC - Deposit Funnel URL (V3)🔵", "CC - Deposit Funnel URL"];
export async function setDepositFunnelUrl(locationId: string, url: string): Promise<{ ok: boolean; updated: string[]; error?: string }> {
  try {
    const tok = await getAppLocationToken(locationId);
    if (!tok.token) return { ok: false, updated: [], error: "no token" };
    const H = { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json", "Content-Type": "application/json" };
    const r = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customValues`, { headers: H });
    if (!r.ok) return { ok: false, updated: [], error: `list ${r.status}` };
    const { customValues } = (await r.json()) as { customValues?: { id?: string; name?: string }[] };
    const matches = (customValues ?? []).filter((v) => DEPOSIT_URL_CV_NAMES.includes(String(v.name ?? "")));
    const updated: string[] = [];
    if (matches.length === 0) {
      const c = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customValues`, {
        method: "POST", headers: H, body: JSON.stringify({ name: DEPOSIT_URL_CV_NAMES[0], value: url }),
      });
      if (!c.ok) return { ok: false, updated: [], error: `create ${c.status}` };
      updated.push(DEPOSIT_URL_CV_NAMES[0]);
    } else {
      for (const m of matches) {
        const u = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customValues/${m.id}`, {
          method: "PUT", headers: H, body: JSON.stringify({ name: m.name, value: url }),
        });
        if (u.ok) updated.push(String(m.name));
      }
      if (!updated.length) return { ok: false, updated, error: "all updates failed" };
    }
    return { ok: true, updated };
  } catch (e) {
    return { ok: false, updated: [], error: e instanceof Error ? e.message : "failed" };
  }
}

export async function setOneboxCustomValues(
  locationId: string,
  entries: { name: string; value: string; noCreate?: boolean; onlyIfEmpty?: boolean }[]
): Promise<{ written: string[]; error?: string }> {
  try {
    const tok = await getAppLocationToken(locationId);
    if (!tok.token) return { written: [], error: "no token" };
    const H = {
      Authorization: `Bearer ${tok.token}`,
      Version: "2021-07-28",
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    const r = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customValues`, { headers: H });
    if (!r.ok) return { written: [], error: `list ${r.status}` };
    const { customValues } = (await r.json()) as { customValues?: { id?: string; name?: string; value?: string }[] };
    const valueById = new Map((customValues ?? []).map((v) => [String(v.id ?? ""), String(v.value ?? "")]));
    /* Same duplicate problem on the way OUT: two custom values can share a
       name, and keeping one id per name wrote to whichever the API listed
       last — which may not be the one the funnel template actually renders,
       so a saved value silently did nothing on the page. Write to EVERY twin
       with that name: the funnel gets its value whichever key it reads, and
       the pair stops drifting apart. */
    const idsByName = new Map<string, string[]>();
    /* Some snapshots rename a value with a team prefix ("CC - Business
       Name" for "Business Name"). GHL derives the SAME fieldKey either
       way, so creating the unprefixed twin is refused as a duplicate and
       the save reports it rejected (Beauty Marked PMU, 2026-10-04) —
       match names with prefixes stripped before falling back to create. */
    const norm = (n: string) => n.replace(/^(?:CC|OB)\s*-\s*/i, "").trim().toLowerCase();
    const idsByNorm = new Map<string, string[]>();
    for (const v of customValues ?? []) {
      const name = String(v.name ?? "");
      const id = String(v.id ?? "");
      if (!id) continue;
      idsByName.set(name, [...(idsByName.get(name) ?? []), id]);
      idsByNorm.set(norm(name), [...(idsByNorm.get(norm(name)) ?? []), id]);
    }
    const written: string[] = [];
    for (const { name, value, noCreate, onlyIfEmpty } of entries) {
      /* A renamed value (2026-10-08 "… New Brows …") must be written onto
         the account's existing old-name value — the PUT renames it — never
         created fresh: a fresh one gets a NEW key that CloseBot and the
         funnels don't read. */
      const aliasIds = (CV_RENAMED_FROM[name] ?? []).flatMap((old) => idsByName.get(old) ?? []);
      const ids = idsByName.get(name) ?? (aliasIds.length ? aliasIds : undefined) ?? idsByNorm.get(norm(name)) ?? [];
      if (!ids.length) {
        if (noCreate) continue;
        if (await createCustomValue(locationId, H, name, value)) written.push(name);
        continue;
      }
      /* A default nobody typed never replaces what GHL already holds. The
         dashboard's copy can lag GHL, so a save from a stale form would
         otherwise put "2-3 years" over a client's own answer (Alluring's
         "up to 5 years", 2026-11-16). */
      if (onlyIfEmpty && ids.some((id) => (valueById.get(id) ?? "").trim())) continue;
      // Save now sends every filled value; skip the ones GHL already holds.
      if (ids.every((id) => valueById.get(id) === value)) { written.push(name); continue; }
      let anyOk = false;
      for (const id of ids) {
        if (valueById.get(id) === value) { anyOk = true; continue; }
        const res = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customValues/${id}`, {
          method: "PUT", headers: H, body: JSON.stringify({ name, value }),
        });
        if (res.ok) anyOk = true;
      }
      if (anyOk) written.push(name);
    }
    return { written };
  } catch {
    return { written: [], error: "network" };
  }
}

// Re-pull the location's custom values and persist the fresh config.
// Returns the fresh config, or null on any failure (caller keeps stale).
/* `justWritten` = custom values (by GHL name) this same request has just
   saved. GHL's list endpoint lags its own writes, so a read straight after
   a write can come back with the OLD value and clobber the config (the
   survey seed for Browzandbeauties landed in GHL but the row stayed empty,
   2026-09-19). What GHL accepted IS the truth — merge it over the read;
   the regular resync reconciles once their list catches up. */
export async function refreshOneboxConfig(
  svc: SupabaseClient,
  slug: string,
  locationId: string,
  justWritten: Record<string, string> = {},
): Promise<Record<string, string> | null> {
  try {
    const tok = await getAppLocationToken(locationId);
    if (!tok.token) return null;
    const r = await fetch(
      `https://services.leadconnectorhq.com/locations/${locationId}/customValues`,
      {
        headers: {
          Authorization: `Bearer ${tok.token}`,
          Version: "2021-07-28",
          Accept: "application/json",
        },
      }
    );
    if (!r.ok) return null;
    const { customValues } = (await r.json()) as {
      customValues?: { name?: string; value?: string }[];
    };
    /* Sub-accounts carry DUPLICATE custom values — the same display name on
       two different keys, one holding the client's answer and one left empty
       by an older snapshot. Beauty By Size has four such pairs, e.g.
         "CC - Owner's Name (V3)🔵"  cc__owners_name_v3 = "Denise Size"
         "CC - Owner's Name (V3)🔵"  cc__owners_name    = ""
       Keying by name alone let the LAST one the API returned win, so the
       empty twin erased the real answer — and because a resync REPLACES the
       stored config, the dashboard then showed blanks for data the artist had
       filled in and saved (owner, 2026-09-26). Prefer the twin that has a
       value; only fall back to an empty one when every twin is empty. */
    const byName: Record<string, string> = {};
    for (const v of customValues ?? []) {
      const name = String(v.name ?? "");
      const value = String(v.value ?? "");
      if (value.trim() || !(byName[name] ?? "").trim()) byName[name] = value;
    }
    for (const [name, value] of Object.entries(justWritten)) byName[name] = value;
    const config = buildConfig(byName);
    await svc
      .from("onebox_clients")
      .update({ config, cv_synced_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("slug", slug);
    return config;
  } catch (e) {
    console.error("[onebox] cv resync failed:", e);
    return null;
  }
}


// Agency-shared Fanbasis credentials (publishable embed key + creator);
// only the product id and thank-you page differ per client.
/* The checkout-embed key ships in the public HTML of every funnel page —
   it is not a secret. Exported so fanbasis.ts can use it as the read-path
   fallback since the Fanbasis→Commas migration broke the env key. */
/* One person = one count. Payments/submissions repeat by accident (Gina
   Vecchio paid twice 7 minutes apart, second time under a different
   email), so counting dedupes by PERSON — phone first, then email, then
   normalized name — inside a 21-day window. The same client counts again
   after 3+ weeks (a genuine new booking). */
export const PERSON_DEDUPE_MS = 21 * 24 * 3600 * 1000;
export function personKeys(name?: string, email?: string, phone?: string): string[] {
  const keys: string[] = [];
  const ph = String(phone ?? "").replace(/\D/g, "").slice(-10);
  if (ph.length === 10) keys.push("p:" + ph);
  const em = String(email ?? "").trim().toLowerCase();
  if (em) keys.push("e:" + em);
  const nm = String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (nm) keys.push("n:" + nm);
  return keys;
}

export const FANBASIS_PUBLIC_EMBED_KEY = "lKI2gJ56jiZtjQA08FKyzW8HmgLCvC5n";
const FANBASIS_CREATOR = "pmubookingsondemand";

// Build the full Fanbasis checkout block from just a product id — the
// simple path so a team member pastes only "CC - Fanbasis Product ID".
// redirectUrl (absolute) is optional; empty => in-box success message.
// Prefill reads window.OB_LEAD (set by the funnel engine) or URL params.
export function buildFanbasisBlock(productId: string, redirectUrl: string): string {
  const pid = String(productId ?? "").replace(/[^A-Za-z0-9_-]/g, "");
  if (!pid) return "";
  const K = JSON.stringify(FANBASIS_PUBLIC_EMBED_KEY);
  const C = JSON.stringify(FANBASIS_CREATOR);
  const P = JSON.stringify(pid);
  const R = redirectUrl ? JSON.stringify(redirectUrl) : "null";
  return [
    '<style>#fanbasis-checkout-wrapper{width:100%}#fanbasis-checkout-wrapper iframe{width:100%!important;height:800px!important;border:none!important;overflow:hidden!important}@media(max-width:768px){#fanbasis-checkout-wrapper iframe{height:900px!important}}</style>',
    '<div id="fanbasis-checkout-wrapper"></div>',
    // Trust lines under the pay button (2026-08-22, from the V3 audit's
    // scam-fear findings) — several leads balked at paying online.
    '<div style="margin:10px auto 0;max-width:520px;text-align:center;font-family:-apple-system,Segoe UI,Roboto,sans-serif">',
    '<div style="font-size:13px;color:#34568a;line-height:1.5">\uD83D\uDD12 <b>Secure, encrypted checkout.</b></div>',
    '<div style="font-size:13px;color:#34568a;margin-top:4px"><span style="color:#f5a623;letter-spacing:1px">\u2605\u2605\u2605\u2605\u2605</span> <b>Rated 5.0 by real clients.</b></div>',
    '</div>',
    '<script src="https://cdn.embedded.fanbasis.io/embed/index.js"></scr' + 'ipt>',
    '<script>(function(){',
    'var API_KEY=' + K + ',CREATOR_ID=' + C + ',PRODUCT_ID=' + P + ',REDIRECT_URL=' + R + ';',
    'var lead=window.OB_LEAD||{},params=new URLSearchParams(window.location.search);',
    "var fullName=(lead.name||params.get('name')||'').trim(),email=(lead.email||params.get('email')||'').trim();",
    'var parts=fullName.split(/\\s+/),prefillObj={};',
    'if(parts[0])prefillObj.first_name=parts[0];',
    "if(parts.slice(1).join(' '))prefillObj.last_name=parts.slice(1).join(' ');",
    'if(email)prefillObj.email=email;var hasPrefill=Object.keys(prefillObj).length>0;',
    "fetch('https://www.fanbasis.com/public-api/checkout-sessions/embedded',{method:'POST',headers:{'x-api-key':API_KEY}})",
    '.then(function(res){return res.json();}).then(function(data){',
    'var secret=data&&data.data&&data.data.checkout_session_secret;if(!secret){console.error("FanBasis: no session secret",data);return;}',
    // fields.address.hide: skip the Billing Address field entirely — wallets
    // (Apple Pay / G Pay / Cash App) never needed it and Fanbasis accepts
    // card payments without it (verified against their live embed,
    // 2026-10-01; owner call: less friction on the deposit page). Watch
    // card declines after rollout — AVS data is no longer collected.
    "var checkout=PaymentCheckout.create({creatorId:CREATOR_ID,productId:PRODUCT_ID,checkoutSessionSecret:secret,environment:'production',theme:{theme:'light',accent_color:'#239dde',show_product_info:false,show_powered_by:false,fields:{address:{hide:true}}},containerOptions:{width:'100%',height:'100%'}});",
    "checkout.attachToElement(document.getElementById('fanbasis-checkout-wrapper'));checkout.init();",
    // Fanbasis' embed sandboxes its iframe WITHOUT allow-payment-request,
    // so the Apple Pay / Google Pay buttons their 2026-08-24 checkout
    // release added just hang when tapped inside the funnel (payments
    // stopped across every one-box client). Grant the token, then reload
    // the iframe once (same session URL) so it takes effect; the prefill
    // param rides along in the same single reload.
    "var pp=hasPrefill?encodeURIComponent(JSON.stringify(prefillObj)):'',a=0,iv=setInterval(function(){a++;var f=document.querySelector('#fanbasis-checkout-wrapper iframe');if(f&&f.src){try{f.sandbox.add('allow-payment-request');}catch(e){}var src=f.src;if(pp&&src.indexOf('prefill=')===-1)src=src+'&prefill='+pp;f.src=src===f.src?src+'&obr=1':src;clearInterval(iv);}if(a>20)clearInterval(iv);},200);",
    "checkout.on('checkout:success',function(ev){try{if(window.OB_ONPAID)window.OB_ONPAID();}catch(e){}if(REDIRECT_URL){setTimeout(function(){window.top.location.href=REDIRECT_URL;},700);}else if(window.OB_DONE){setTimeout(function(){try{window.OB_DONE();}catch(e){}},600);}else{var w=document.getElementById('fanbasis-checkout-wrapper');if(w)w.innerHTML='<div style=\\'text-align:center;padding:34px 18px;font-family:sans-serif\\'><div style=\\'font-size:38px\\'>\\uD83C\\uDF89</div><h3 style=\\'margin:8px 0\\'>You\\u2019re all set!</h3><p style=\\'color:#667\\'>Your reservation is confirmed \\u2014 we\\u2019ll be in touch shortly.</p></div>';}});",
    "checkout.on('checkout:error',function(err){console.error('Checkout error:',err);});",
    '}).catch(function(e){console.error("FanBasis session error:",e);});',
    '})();</scr' + 'ipt>',
  ].join("\n");
}

/* ── Contact custom fields ─────────────────────────────────────────────
   The template's GHL workflows (internal notifications, AI scripts) read
   the survey answers and the reserved slot from CONTACT custom fields.
   Field ids differ per sub-account, so we match the template's standard
   field names and cache the map per location. */
const SURVEY_FIELD_MATCHERS: [string, RegExp][] = [
  ["area", /which area/i],
  ["had_pmu", /ever had permanent makeup/i],
  ["age", /age group/i],
  ["commutable", /commutable/i],
  ["seriousness", /how serious/i],
  ["aftercare_kit", /aftercare kit/i],
  ["reserved_time", /reserved appointment time/i],
  /* Older GHL survey questions a studio can ask again on its booking page
     (public/onebox.js CANON when_ready / best_time, 12/16/2026). */
  ["when_ready", /how soon do you want to schedule/i],
  ["best_time", /best day and time to call/i],
];
const surveyFieldCache = new Map<string, { at: number; map: Record<string, string> }>();
export async function getSurveyFieldMap(locationId: string, token: string): Promise<Record<string, string>> {
  const hit = surveyFieldCache.get(locationId);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.map;
  const map: Record<string, string> = {};
  try {
    const r = await fetch(`https://services.leadconnectorhq.com/locations/${locationId}/customFields`, {
      headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" },
    });
    if (r.ok) {
      const { customFields } = (await r.json()) as { customFields?: { id?: string; name?: string }[] };
      for (const [key, re] of SURVEY_FIELD_MATCHERS) {
        const f = (customFields ?? []).find((x) => re.test(String(x.name ?? "")));
        if (f?.id) map[key] = f.id;
      }
    }
  } catch { /* degrade gracefully — the caller just skips the fields */ }
  surveyFieldCache.set(locationId, { at: Date.now(), map });
  return map;
}

// "2026-08-21T14:30:00-04:00" → "Friday, August 21, 2026 2:30 PM" (the
// slot's wall-clock time, matching what the template funnels store).
export function fmtReservedTime(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return iso;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return d.toLocaleString("en-US", {
    timeZone: "UTC", weekday: "long", month: "long", day: "numeric",
    year: "numeric", hour: "numeric", minute: "2-digit",
  }).replace(" at ", " ");
}

/* "Friday, September 20, 2026 5:00 PM" (the exact shape fmtReservedTime
   writes, and what the team/AI types into the reserved-time field) back to
   a wall-clock ISO the engine's calendar understands. Returns "" when the
   text doesn't parse — the lead just sees the calendar instead. */
const RESERVED_MONTHS: Record<string, number> = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
export function parseReservedTime(text: string): string {
  const m = String(text).match(/([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return "";
  const month = RESERVED_MONTHS[m[1].toLowerCase()];
  if (!month) return "";
  let hour = Number(m[4]) % 12;
  if (/pm/i.test(m[6])) hour += 12;
  const p2 = (n: number) => (n < 10 ? "0" : "") + n;
  return `${m[3]}-${p2(month)}-${p2(Number(m[2]))}T${p2(hour)}:${m[5]}:00`;
}

/* GHL's per-contact appointment endpoint gives startTime and dateAdded as
   the LOCATION's wall clock ("2026-10-26 16:30:00", no offset — verified
   against the offset-bearing times we send), so real comparisons need the
   location's timezone. Cached per location; "" when unreadable. */
const tzCache = new Map<string, { tz: string; at: number }>();
export async function locationTimezone(locationId: string, token: string): Promise<string> {
  const hit = tzCache.get(locationId);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.tz;
  try {
    const r = await fetch(`https://services.leadconnectorhq.com/locations/${encodeURIComponent(locationId)}`, {
      headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" },
    });
    const tz = r.ok ? String(((await r.json()) as { location?: { timezone?: string } }).location?.timezone ?? "") : "";
    if (tz) tzCache.set(locationId, { tz, at: Date.now() });
    return tz;
  } catch {
    return "";
  }
}

/** "2026-10-26T16:30:00" in `tz` → "2026-10-26T16:30:00-05:00". */
export function wallToIso(local: string, tz: string): string {
  const m = local.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/);
  if (!m) return local;
  const date = m[1], time = `${m[2]}:${m[3] ?? "00"}`;
  const guess = new Date(`${date}T${time}Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(guess);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
  const off = Math.round((asUtc - guess.getTime()) / 60000);
  const abs = Math.abs(off);
  return `${date}T${time}${off >= 0 ? "+" : "-"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/* A contact's live (or AI-held), future appointments on one calendar,
   newest-booked first. The AI books leads on the same calendar the one-box uses, so this
   is how the deposit flow finds "she already has an appointment" instead of
   booking another one (Alma Tejeda / Mood Studios, 2026-09-30: funnel slot
   + two AI bookings = three confirmations). Fails closed: no timezone or no
   response → no appointments, and callers keep their old behaviour. */
export type ContactAppointment = { id: string; startIso: string; startMs: number; addedMs: number; updatedMs: number; status: string };
/* Every V3 account turns a booking on the PMU calendar into an "invalid"
   appointment — a hold — 10 minutes after it's booked (workflow "Customer
   Booked Appointment - PMU Transformation Calendar", V3 branch), unless the
   deposit tag lands first. "Appointment Status Invalid -> Confirm if
   Fanbasis tag in 3 days" flips the hold to confirmed when the tag lands.
   So the AI's chat booking sits here as a hold until she pays. The
   lookup used to skip "invalid", so the deposit flow never saw the hold,
   booked a second appointment, and the workflow then confirmed the hold too:
   two confirmed appointments, every confirmation and reminder twice (Noemi
   Beltran, Narica Hamilton, Jennifer Souleret, Jawey Saye — Oct 2026; the
   Oct 19 batch had the same cause). */
export const AI_HOLD_STATUS = "invalid";
/* The workflow only waits 3 days for the deposit; a hold older than that
   never confirms on its own. */
export const AI_HOLD_LIVE_MS = 4 * 86400_000;
/* `ok` = the read actually happened (timezone known, GHL answered). A
   caller that books on an empty list must know the difference between "no
   appointments" and "could not look" — a failed read (fail-closed = empty)
   would book over the AI's appointment at the very same time. Three
   attempts with a short back-off cover a 429 or a blip. */
export async function liveAppointmentsOnCalendar(
  contactId: string, calendarId: string, locationId: string, token: string,
): Promise<{ tz: string; appts: ContactAppointment[]; ok: boolean; error?: string }> {
  let last: { tz: string; appts: ContactAppointment[]; ok: boolean; error?: string } = { tz: "", appts: [], ok: false, error: "no attempt" };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, attempt === 1 ? 400 : 1200));
    last = await readLiveAppointments(contactId, calendarId, locationId, token);
    if (last.ok) return last;
  }
  return last;
}
async function readLiveAppointments(
  contactId: string, calendarId: string, locationId: string, token: string,
): Promise<{ tz: string; appts: ContactAppointment[]; ok: boolean; error?: string }> {
  try {
    const [tz, r] = await Promise.all([
      locationTimezone(locationId, token),
      fetch(`https://services.leadconnectorhq.com/contacts/${encodeURIComponent(contactId)}/appointments`, {
        headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" },
      }),
    ]);
    if (!tz || !r.ok) return { tz, appts: [], ok: false, error: !tz ? "location timezone unknown" : `appointments HTTP ${r.status}` };
    const j = (await r.json()) as { events?: Array<Record<string, unknown>> };
    const now = Date.now();
    const appts = (j.events ?? [])
      .filter((e) => e.id && e.deleted !== true && String(e.calendarId ?? "") === calendarId
        // GHL ships both spellings. "showed" = it already happened.
        // "invalid" stays IN: it is the AI's unpaid hold (see AI_HOLD_STATUS).
        && !["cancelled", "noshow", "showed"].includes(String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase()))
      .map((e) => {
        const startIso = wallToIso(String(e.startTime ?? ""), tz);
        return {
          id: String(e.id),
          startIso,
          startMs: Date.parse(startIso),
          addedMs: Date.parse(wallToIso(String(e.dateAdded ?? ""), tz)),
          updatedMs: Date.parse(wallToIso(String(e.dateUpdated ?? ""), tz)),
          status: String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase(),
        };
      })
      .filter((e) => Number.isFinite(e.startMs) && e.startMs > now)
      .sort((a, b) => (b.addedMs || 0) - (a.addedMs || 0));
    return { tz, appts, ok: true };
  } catch (e) {
    return { tz: "", appts: [], ok: false, error: e instanceof Error ? e.message : "fetch failed" };
  }
}
