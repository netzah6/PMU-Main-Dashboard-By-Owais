import { getAppLocationToken } from "@/lib/ghl-app";
import { cleanStudioName, studioAddressOf, twinStudioAddress } from "@/lib/add-to-calendar";
import { createServiceClient } from "@/lib/supabase/server";

/* "Directions" link in the 2-hour reminder text (owner, 11/28/2026):
   https://book.pmu-care.com/go/{{location.id}}/{{contact.id}}

   Opens Apple Maps or Google Maps with the studio as the destination. The
   address is read live from the studio's GoHighLevel account, the same
   address the text prints (or the twin studio's own address for its clients,
   like the calendar page).

   Google gets the studio's Google place id only when we trust it: it came
   from the studio's OWN Google link (the reviews setup keeps it in
   extras.gReviews). Place ids found by a name search are left out (some point
   to another business, found 11/25/2026), and then Google is given the plain
   address, which takes her to the right building. Read only. */

const GHL = "https://services.leadconnectorhq.com";
const ID_RE = /^[A-Za-z0-9]{8,40}$/;

/* Studios whose stored pin must not steer Google even though it came from
   their own link (a second location, no house number in the street line):
   a list of location ids in app_settings "directions_no_place_id". */
async function noPlaceIdList(): Promise<Set<string>> {
  try {
    const { data } = await createServiceClient().from("app_settings").select("value").eq("key", "directions_no_place_id").maybeSingle();
    const v = (data?.value ?? []) as unknown;
    return new Set(Array.isArray(v) ? v.map((x) => String(x)) : []);
  } catch {
    return new Set();
  }
}

export type StudioPlace = { studio: string; address: string; placeId: string | null };

async function getJson(url: string, token: string): Promise<Record<string, unknown> | null> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" }, cache: "no-store" }).catch(() => null);
  if (!r?.ok) return null;
  return (await r.json().catch(() => null)) as Record<string, unknown> | null;
}

/** A Google place id that came from the studio's own Google link, or null. */
async function trustedPlaceId(locationId: string): Promise<string | null> {
  if ((await noPlaceIdList()).has(locationId)) return null;
  try {
    const { data } = await createServiceClient()
      .from("onebox_clients")
      .select("extras")
      .eq("location_id", locationId)
      .eq("status", "live");
    const rows = (data ?? []) as { extras: Record<string, unknown> | null }[];
    const main = rows.find((r) => !r.extras?.twinOf);
    const g = (main?.extras?.gReviews ?? null) as { placeId?: unknown; fromLink?: unknown } | null;
    const placeId = String(g?.placeId ?? "").trim();
    const fromLink = String(g?.fromLink ?? "").trim();
    const ownLink = /(^|\/\/|\.)(google\.[a-z.]+|goo\.gl|g\.page|share\.google)(\/|$)/i.test(fromLink);
    return ownLink && /^[A-Za-z0-9_-]{10,}$/.test(placeId) ? placeId : null;
  } catch {
    return null;
  }
}

/** Where the client is going: studio name, one-line address, and a trusted place id. */
export async function loadStudioPlace(locationId: string, contactId: string): Promise<StudioPlace | null> {
  if (!ID_RE.test(locationId)) return null;
  const { token } = await getAppLocationToken(locationId);
  if (!token) return null;
  const [locJ, contactJ] = await Promise.all([
    getJson(`${GHL}/locations/${locationId}`, token),
    ID_RE.test(contactId) ? getJson(`${GHL}/contacts/${contactId}`, token) : Promise.resolve(null),
  ]);
  const loc = (locJ?.location ?? null) as Record<string, unknown> | null;
  if (!loc) return null;
  const contact = (contactJ?.contact ?? null) as Record<string, unknown> | null;
  // A twin studio's client goes to the twin's own address (never the account's), with no place id.
  const twin = contact && String(contact.locationId ?? "") === locationId ? await twinStudioAddress(locationId, contact.tags) : null;
  const address = twin ?? studioAddressOf(loc);
  if (!address) return null;
  return {
    studio: cleanStudioName(loc.name),
    address,
    placeId: twin ? null : await trustedPlaceId(locationId),
  };
}

/** Google Maps directions to the studio (opens the Google Maps app when she has it). */
export function googleDirectionsUrl(p: StudioPlace): string {
  const q = new URLSearchParams({ api: "1", destination: p.address });
  if (p.placeId) q.set("destination_place_id", p.placeId);
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/** Apple Maps directions to the studio's address. */
export function appleDirectionsUrl(p: StudioPlace): string {
  return `https://maps.apple.com/?${new URLSearchParams({ daddr: p.address }).toString()}`;
}
