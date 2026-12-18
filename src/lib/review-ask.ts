import { createServiceClient } from "@/lib/supabase/server";
import { getAuth, getV3Roster } from "@/lib/ppa";
import { buildClientDrill } from "@/lib/ppa-client-drill";
import { getAppLocationToken } from "@/lib/ghl-app";
import { sendConversationMessage, fetchWithBackoff } from "@/lib/ghl-conversations";
import { locationTimezone } from "@/lib/onebox";
import { sessionOwner } from "@/lib/client-app-auth";
import { appOwner } from "@/lib/client-app";
import {
  askLink, finishedVisits, firstName, inTextHours, newCode, nextMorning, reviewText1, reviewText2,
  reviewsGained, text2Decision, writeReviewUrl, type AskVisit,
} from "@/lib/review-ask-core";

/* "Ask for a Google review" in the artist's app (owner, 12/16/2026, task #94).

   1. She confirms HER OWN Google listing ("Yes, I confirm this is my Google My
      Business account"). We show the funnel's stored place as the first
      guess only — it can be a neighbour's listing — and she can search.
   2. On a finished visit she taps "Ask for a Google review": text 1 (the
      owner's words) goes to that client from her studio's number, with a link
      on her own booking-page address that opens Google's review window.
   3. 48 hours later, only if the link was not opened, text 2 (owner's words).

   Locks before any text:
     - the master switch app_settings 'client_review_ask'.sendEnabled (OFF
       until the owner says so — while OFF a tap is a test run: she sees the
       exact text, nothing is saved, nothing is sent);
     - Google Reviews turned on for her (client_app_settings.reviews_on);
     - she signed in (or a team member with a role) — never from a link alone;
     - a listing she confirmed;
     - the visit is hers, done, its date passed, and that person was never
       asked before;
     - texting hours (9 AM – 8 PM studio time; a late tap is held for 9 AM).
   Google's rules: every client is asked the same way, no reward, never only
   the happy ones. Stars cannot be pre-filled. */

const SWITCH_KEY = "client_review_ask";
const GHL = "https://services.leadconnectorhq.com";
type Svc = ReturnType<typeof createServiceClient>;

export async function sendEnabled(svc: Svc = createServiceClient()): Promise<boolean> {
  const { data } = await svc.from("app_settings").select("value").eq("key", SWITCH_KEY).maybeSingle();
  return (data?.value as { sendEnabled?: boolean } | null)?.sendEnabled === true;
}

/** Who may act (confirm a listing, send a text) for this client: herself,
 *  signed in, or the team. A secret link alone may only look. */
export async function actorFor(ownerKey: string): Promise<string | null> {
  if (sessionOwner() === ownerKey) return "client";
  const team = await getAuth().catch(() => null);
  return team?.role ? `team:${team.email ?? team.userId}` : null;
}

export type Listing = { placeId: string; name: string; address: string; rating: number | null; count: number | null; mapsUrl: string };
export type ConfirmedListing = Listing & { confirmedAt: string; countAtConfirm: number | null; countNow: number | null };

/* ── Google Places (same key as the funnel reviews) ────────────────────────── */
type GPlace = { id?: string; displayName?: { text?: string }; formattedAddress?: string; rating?: number; userRatingCount?: number; googleMapsUri?: string };
const FIELDS = "id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri";
async function places<T>(path: string, init: RequestInit, mask: string): Promise<T> {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw new Error("Google look-up is not set up");
  const r = await fetch(`https://places.googleapis.com/v1/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": mask },
    signal: AbortSignal.timeout(12_000), cache: "no-store",
  });
  if (!r.ok) throw new Error(`Google answered ${r.status}`);
  return (await r.json()) as T;
}
const toListing = (p: GPlace): Listing | null => p.id ? {
  placeId: p.id, name: p.displayName?.text ?? "", address: p.formattedAddress ?? "",
  rating: typeof p.rating === "number" ? p.rating : null, count: typeof p.userRatingCount === "number" ? p.userRatingCount : null,
  mapsUrl: p.googleMapsUri ?? `https://www.google.com/maps/place/?q=place_id:${p.id}`,
} : null;
export async function placeDetails(placeId: string): Promise<Listing | null> {
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) return null;
  return toListing(await places<GPlace>(`places/${encodeURIComponent(placeId)}`, { method: "GET" }, FIELDS));
}
export async function searchPlaces(q: string): Promise<Listing[]> {
  const text = q.trim().slice(0, 120);
  if (text.length < 3) return [];
  const res = await places<{ places?: GPlace[] }>("places:searchText", { method: "POST", body: JSON.stringify({ textQuery: text, pageSize: 5 }) },
    FIELDS.split(",").map((f) => `places.${f}`).join(","));
  return (res.places ?? []).map(toListing).filter((x): x is Listing => !!x);
}

/* ── Her account ───────────────────────────────────────────────────────────── */
type Acct = { ownerKey: string; locationId: string; slug: string | null; studio: string; guessPlaceId: string | null; reviewsOn: boolean };
async function account(svc: Svc, ownerKey: string): Promise<Acct | null> {
  const client = (await getV3Roster()).find((c) => c.ownerKey === ownerKey);
  if (!client) return null;
  const [{ data: loc }, { data: st }] = await Promise.all([
    svc.from("ghl_lead_status").select("location_id").eq("owner_key", ownerKey).not("location_id", "is", null).limit(1),
    svc.from("client_app_settings").select("reviews_on").eq("owner_key", ownerKey).maybeSingle(),
  ]);
  const locationId = String((loc?.[0] as { location_id?: string } | undefined)?.location_id ?? "");
  let slug: string | null = null, guess: string | null = null;
  if (locationId) {
    const { data: funnels } = await svc.from("onebox_clients").select("slug, status, extras").eq("location_id", locationId);
    type F = { slug: string; status: string | null; extras: { gReviews?: { placeId?: string } } | null };
    const list = (funnels ?? []) as F[];
    const f = list.find((x) => x.status === "live") ?? null;
    slug = f?.slug ?? null;
    guess = f?.extras?.gReviews?.placeId || null;
  }
  return { ownerKey, locationId, slug, studio: client.business, guessPlaceId: guess, reviewsOn: !!(st as { reviews_on?: boolean } | null)?.reviews_on };
}

type ListingRow = { owner_key: string; place_id: string; name: string; address: string | null; rating: number | null; review_count: number | null; confirmed_at: string; current_count: number | null };
async function confirmedOf(svc: Svc, ownerKey: string): Promise<ConfirmedListing | null> {
  const { data } = await svc.from("client_review_listing").select("*").eq("owner_key", ownerKey).maybeSingle();
  const r = data as ListingRow | null;
  if (!r) return null;
  return {
    placeId: r.place_id, name: r.name, address: r.address ?? "", rating: r.rating == null ? null : Number(r.rating), count: r.review_count,
    mapsUrl: `https://www.google.com/maps/place/?q=place_id:${r.place_id}`,
    confirmedAt: r.confirmed_at, countAtConfirm: r.review_count, countNow: r.current_count ?? r.review_count,
  };
}

/* ── What the screen shows ─────────────────────────────────────────────────── */
export type AskRow = { ref: string; name: string; date: string; asked: string | null; status: string | null };
export type AskScreen = {
  reviewsOn: boolean; canAct: boolean; sending: boolean; studio: string;
  listing: ConfirmedListing | null;
  guess: Listing | null;           // first guess to confirm (stored place) — only when nothing is confirmed
  guessError: string | null;
  visits: AskRow[];
  counts: { sessionsDone: number; asked: number; gained: number | null; since: string | null };
};

export async function loadAskScreen(token: string): Promise<AskScreen | null> {
  const ownerKey = await appOwner(token);
  if (!ownerKey) return null;
  const svc = createServiceClient();
  const acct = await account(svc, ownerKey);
  if (!acct) return null;
  const [listing, canAct, sending] = await Promise.all([confirmedOf(svc, ownerKey), actorFor(ownerKey), sendEnabled(svc)]);
  let guess: Listing | null = null, guessError: string | null = null;
  if (!listing && acct.reviewsOn && acct.guessPlaceId) {
    try { guess = await placeDetails(acct.guessPlaceId); } catch (e) { guessError = e instanceof Error ? e.message : String(e); }
  }
  const visits = await herVisits(svc, ownerKey);
  const { data: asks } = await svc.from("client_review_asks").select("visit_ref, asked_at, text1_status").eq("owner_key", ownerKey);
  const byRef = new Map(((asks ?? []) as Array<{ visit_ref: string; asked_at: string; text1_status: string }>).map((a) => [a.visit_ref, a]));
  const sentCount = ((asks ?? []) as Array<{ text1_status: string }>).filter((a) => a.text1_status === "sent").length;
  return {
    reviewsOn: acct.reviewsOn, canAct: !!canAct, sending, studio: acct.studio, listing, guess, guessError,
    visits: visits.map((v) => ({ ref: v.ref, name: v.name, date: v.date, asked: byRef.get(v.ref)?.asked_at ?? null, status: byRef.get(v.ref)?.text1_status ?? null })),
    counts: {
      sessionsDone: visits.length, asked: sentCount,
      gained: listing ? reviewsGained(listing.countAtConfirm, listing.countNow) : null,
      since: listing?.confirmedAt ?? null,
    },
  };
}

async function herVisits(svc: Svc, ownerKey: string): Promise<AskVisit[]> {
  const client = (await getV3Roster()).find((c) => c.ownerKey === ownerKey);
  if (!client) return [];
  const drill = await buildClientDrill(svc, client);
  return finishedVisits(ownerKey, drill.appointments, Date.now());
}

/* ── Confirm / change her listing ──────────────────────────────────────────── */
export type Answer<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string; status: number };

async function gate(token: string): Promise<{ ownerKey: string; actor: string; svc: Svc; acct: Acct } | { error: string; status: number }> {
  const ownerKey = await appOwner(token);
  if (!ownerKey) return { error: "Not available", status: 404 };
  const actor = await actorFor(ownerKey);
  if (!actor) return { error: "Please sign in to the app first.", status: 403 };
  const svc = createServiceClient();
  const acct = await account(svc, ownerKey);
  if (!acct) return { error: "Not available", status: 404 };
  if (!acct.reviewsOn) return { error: "Google Reviews is not turned on for you yet.", status: 403 };
  return { ownerKey, actor, svc, acct };
}

export async function searchForToken(token: string, q: string): Promise<Answer<{ results: Listing[] }>> {
  const g = await gate(token);
  if ("error" in g) return { ok: false, ...g };
  try { return { ok: true, results: await searchPlaces(q) }; }
  catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e), status: 502 }; }
}

export async function confirmListing(token: string, placeId: string): Promise<Answer<{ listing: Listing }>> {
  const g = await gate(token);
  if ("error" in g) return { ok: false, ...g };
  // Never trust a name from the phone: read the listing from Google by its id.
  let l: Listing | null = null;
  try { l = await placeDetails(placeId); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e), status: 502 }; }
  if (!l) return { ok: false, error: "Google did not find that listing.", status: 400 };
  const now = new Date().toISOString();
  const { error } = await g.svc.from("client_review_listing").upsert({
    owner_key: g.ownerKey, place_id: l.placeId, name: l.name, address: l.address, rating: l.rating, review_count: l.count,
    confirmed_at: now, confirmed_by: g.actor, current_count: l.count, current_rating: l.rating, current_at: now,
  }, { onConflict: "owner_key" });
  return error ? { ok: false, error: "Could not save. Please try again.", status: 500 } : { ok: true, listing: l };
}

export async function forgetListing(token: string): Promise<Answer> {
  const g = await gate(token);
  if ("error" in g) return { ok: false, ...g };
  const { error } = await g.svc.from("client_review_listing").delete().eq("owner_key", g.ownerKey);
  return error ? { ok: false, error: "Could not change it. Please try again.", status: 500 } : { ok: true };
}

/* ── Send text 1 ───────────────────────────────────────────────────────────── */
async function findContactId(locationId: string, token: string, v: AskVisit): Promise<string | null> {
  if (v.contactId) return v.contactId;
  if (!v.email) return null;
  const r = await fetchWithBackoff(`${GHL}/contacts/search/duplicate?locationId=${encodeURIComponent(locationId)}&email=${encodeURIComponent(v.email)}`,
    { headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" } });
  if (!r.ok) return null;
  const c = ((await r.json()) as { contact?: { id?: string; email?: string } | null }).contact;
  return c?.id && String(c.email ?? "").toLowerCase() === v.email ? c.id : null;
}

export type SendAnswer = Answer<{ state: "sent" | "scheduled" | "dry_run"; text: string; at: string }>;

export async function sendAsk(token: string, ref: string): Promise<SendAnswer> {
  if (!/^[a-f0-9]{16}$/.test(ref)) return { ok: false, error: "Not available", status: 400 };
  const g = await gate(token);
  if ("error" in g) return { ok: false, ...g };
  const { svc, ownerKey, acct, actor } = g;
  const listing = await confirmedOf(svc, ownerKey);
  if (!listing) return { ok: false, error: "Confirm your Google listing first.", status: 400 };
  const v = (await herVisits(svc, ownerKey)).find((x) => x.ref === ref);
  if (!v) return { ok: false, error: "This visit can't be asked about.", status: 400 };
  if (!acct.locationId) return { ok: false, error: "Your studio account is not linked yet.", status: 400 };
  const tok = await getAppLocationToken(acct.locationId);
  if (!tok.token) return { ok: false, error: "Could not reach your studio account. Try again later.", status: 502 };
  const contactId = await findContactId(acct.locationId, tok.token, v);
  if (!contactId) return { ok: false, error: "We could not find this client in your studio account.", status: 400 };
  // Nobody is asked twice, even through another visit.
  const { data: before } = await svc.from("client_review_asks").select("id").eq("owner_key", ownerKey).eq("contact_id", contactId).limit(1);
  if ((before ?? []).length) return { ok: false, error: "This client was already asked.", status: 409 };

  const code = newCode();
  const link = acct.slug ? askLink(acct.slug, code) : writeReviewUrl(listing.placeId);
  const text = reviewText1(firstName(v.name), acct.studio, link);
  const live = await sendEnabled(svc);
  // Switch OFF = test run: she sees the exact text, nothing is saved or sent,
  // so the visit can still be asked for real once the owner turns it on.
  if (!live) return { ok: true, state: "dry_run", text, at: new Date().toISOString() };
  const { data: row, error: insErr } = await svc.from("client_review_asks").insert({
    owner_key: ownerKey, visit_ref: v.ref, location_id: acct.locationId, contact_id: contactId, client_name: v.name,
    code, slug: acct.slug, place_id: listing.placeId, asked_by: actor, text1_status: "sending",
  }).select("id, asked_at").single();
  if (insErr || !row) return { ok: false, error: /duplicate/i.test(insErr?.message ?? "") ? "This client was already asked." : "Could not save. Please try again.", status: insErr && /duplicate/i.test(insErr.message) ? 409 : 500 };

  const tz = await locationTimezone(acct.locationId, tok.token);
  const nowMs = Date.now();
  const later = inTextHours(nowMs, tz) ? undefined : Math.floor(nextMorning(nowMs, tz) / 1000);
  const res = await sendConversationMessage({ locationId: acct.locationId, token: tok.token }, { contactId, message: text, channel: "SMS", ...(later ? { scheduledAt: later } : {}) });
  await svc.from("client_review_asks").update({
    text1_status: res.ok ? "sent" : "failed", text1_error: res.ok ? null : (res.error ?? "").slice(0, 300), text1_msg_id: res.messageId ?? null,
    // Text 2's 48 hours count from when text 1 really goes out.
    ...(later ? { asked_at: new Date(later * 1000).toISOString() } : {}),
  }).eq("id", row.id);
  if (!res.ok) {
    // A failed send frees the visit so she can try again.
    await svc.from("client_review_asks").delete().eq("id", row.id);
    return { ok: false, error: "The text did not go out. Check the client's phone number in your studio account.", status: 502 };
  }
  return { ok: true, state: later ? "scheduled" : "sent", text, at: later ? new Date(later * 1000).toISOString() : (row.asked_at as string) };
}

/* ── The link in the text was opened ───────────────────────────────────────── */
export async function openAsk(code: string, countIt: boolean): Promise<string | null> {
  const svc = createServiceClient();
  const { data } = await svc.from("client_review_asks").select("id, place_id, opened_at, opens").eq("code", code).maybeSingle();
  const r = data as { id: string; place_id: string; opened_at: string | null; opens: number } | null;
  if (!r) return null;
  if (countIt) {
    await svc.from("client_review_asks").update({ opened_at: r.opened_at ?? new Date().toISOString(), opens: (r.opens ?? 0) + 1 }).eq("id", r.id).then(() => {}, () => {});
  }
  return writeReviewUrl(r.place_id);
}

/* ── Hourly run: text 2, and her review total once a day ───────────────────── */
type AskRowDb = { id: string; owner_key: string; location_id: string; contact_id: string; client_name: string | null; code: string; slug: string | null; asked_at: string; text1_status: string; text2_status: string | null; opened_at: string | null };
export async function runFollowUps(opts: { dryRun?: boolean } = {}): Promise<Record<string, unknown>> {
  const svc = createServiceClient();
  const out: Record<string, unknown> = { sent: 0, failed: 0, skipped: 0, waiting: 0, counts: 0 };
  const live = await sendEnabled(svc);
  const { data } = await svc.from("client_review_asks").select("id, owner_key, location_id, contact_id, client_name, code, slug, asked_at, text1_status, text2_status, opened_at")
    .eq("text1_status", "sent").is("text2_status", null).lte("asked_at", new Date(Date.now() - 48 * 3_600_000).toISOString()).limit(50);
  const studios = new Map<string, string>();
  for (const r of (data ?? []) as AskRowDb[]) {
    const tok = await getAppLocationToken(r.location_id);
    if (!tok.token) { out.waiting = Number(out.waiting) + 1; continue; }
    const tz = await locationTimezone(r.location_id, tok.token);
    const d = text2Decision(r, Date.now(), tz);
    if (d === "wait") { out.waiting = Number(out.waiting) + 1; continue; }
    if (d !== "send") {
      if (!opts.dryRun) await svc.from("client_review_asks").update({ text2_status: d, text2_at: new Date().toISOString() }).eq("id", r.id);
      out.skipped = Number(out.skipped) + 1; continue;
    }
    if (!live || opts.dryRun) { out.waiting = Number(out.waiting) + 1; continue; } // switch off: nothing goes out
    if (!studios.has(r.owner_key)) studios.set(r.owner_key, (await getV3Roster()).find((c) => c.ownerKey === r.owner_key)?.business ?? "");
    const studio = studios.get(r.owner_key) ?? "";
    if (!studio || !r.slug) { await svc.from("client_review_asks").update({ text2_status: "skipped_no_count", text2_at: new Date().toISOString() }).eq("id", r.id); continue; }
    // Claim the row first so two runs never send twice.
    const { data: claimed } = await svc.from("client_review_asks").update({ text2_status: "sending", text2_at: new Date().toISOString() }).eq("id", r.id).is("text2_status", null).select("id");
    if (!(claimed ?? []).length) continue;
    const res = await sendConversationMessage({ locationId: r.location_id, token: tok.token }, { contactId: r.contact_id, message: reviewText2(firstName(r.client_name), studio, askLink(r.slug, r.code)), channel: "SMS" });
    await svc.from("client_review_asks").update({ text2_status: res.ok ? "sent" : "failed", text2_error: res.ok ? null : (res.error ?? "").slice(0, 300) }).eq("id", r.id);
    out[res.ok ? "sent" : "failed"] = Number(out[res.ok ? "sent" : "failed"]) + 1;
  }
  // Her Google total, once a day per confirmed listing (for "New Google reviews").
  const { data: ls } = await svc.from("client_review_listing").select("owner_key, place_id, current_at")
    .or(`current_at.is.null,current_at.lt.${new Date(Date.now() - 20 * 3_600_000).toISOString()}`).limit(30);
  for (const l of (ls ?? []) as Array<{ owner_key: string; place_id: string }>) {
    try {
      const d = await placeDetails(l.place_id);
      if (d && !opts.dryRun) await svc.from("client_review_listing").update({ current_count: d.count, current_rating: d.rating, current_at: new Date().toISOString() }).eq("owner_key", l.owner_key);
      out.counts = Number(out.counts) + 1;
    } catch { /* next hour */ }
  }
  return out;
}
