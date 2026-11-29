import { getAppLocationToken } from "@/lib/ghl-app";
import { cleanStudioName, funnelStudio, studioAddressOf, twinStudioAddress } from "@/lib/add-to-calendar";
import { createServiceClient } from "@/lib/supabase/server";
import { placeIdFromLink } from "@/lib/g-reviews";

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

type StudioRows = { mainExtras: Record<string, unknown> | null; hasTwin: boolean };

/** The studio's funnel rows: the main one's extras, and whether a twin studio shares the account. */
async function studioRows(locationId: string): Promise<StudioRows | null> {
  try {
    const { data, error } = await createServiceClient()
      .from("onebox_clients")
      .select("extras")
      .eq("location_id", locationId)
      .eq("status", "live");
    if (error) return null;
    const rows = (data ?? []) as { extras: Record<string, unknown> | null }[];
    return { mainExtras: rows.find((r) => !r.extras?.twinOf)?.extras ?? null, hasTwin: rows.some((r) => !!r.extras?.twinOf) };
  } catch {
    return null;
  }
}

/* A Google place id we trust: the very id written in the studio's own Google
   link. The reviews setup also stores ids it found by a name search next to
   that link (a short link with no id in it, or a link whose id it swapped),
   so "has a Google link" is not enough: the stored id must BE the link's id. */
async function trustedPlaceId(locationId: string, extras: Record<string, unknown> | null): Promise<string | null> {
  if ((await noPlaceIdList()).has(locationId)) return null;
  const g = (extras?.gReviews ?? null) as { placeId?: unknown; fromLink?: unknown } | null;
  const placeId = String(g?.placeId ?? "").trim();
  return placeId && placeIdFromLink(String(g?.fromLink ?? "")) === placeId ? placeId : null;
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
  const ownContact = !!contact && String(contact.locationId ?? "") === locationId;
  const rows = await studioRows(locationId);
  /* Two studios on one account: only the client's own record says which one
     she booked. If it can't be read (or the studio list can't), show the
     "couldn't load" card rather than risk sending her to the other studio. */
  if (rows === null || (rows.hasTwin && !ownContact)) return null;
  // A twin studio's client goes to the twin's own address (never the account's), with no place id.
  const twin = rows.hasTwin && ownContact ? await twinStudioAddress(locationId, contact!.tags) : null;
  const address = twin ?? studioAddressOf(loc);
  if (!address) return null;
  return {
    studio: cleanStudioName(loc.name),
    address,
    placeId: twin ? null : await trustedPlaceId(locationId, rows.mainExtras),
  };
}

/** Where the client is going, by the funnel she booked on (the confirmation
    email's link): a twin funnel → the twin's own address and no place id;
    any other funnel → the account's address. Unknown funnel → null. */
export async function loadStudioPlaceForFunnel(locationId: string, slug: string): Promise<StudioPlace | null> {
  if (!ID_RE.test(locationId)) return null;
  const f = await funnelStudio(slug, locationId);
  if (!f) return null;
  const { token } = await getAppLocationToken(locationId);
  if (!token) return null;
  const loc = ((await getJson(`${GHL}/locations/${locationId}`, token))?.location ?? null) as Record<string, unknown> | null;
  if (!loc) return null;
  const address = f.twinAddress ?? studioAddressOf(loc);
  if (!address) return null;
  let placeId: string | null = null;
  if (!f.twinAddress) {
    const rows = await studioRows(locationId);
    placeId = rows ? await trustedPlaceId(locationId, rows.mainExtras) : null;
  }
  return { studio: cleanStudioName(loc.name), address, placeId };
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
