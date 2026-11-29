import { createHmac, timingSafeEqual } from "crypto";

/* "Add to my calendar" link from the funnel's thank-you page (owner,
   11/29/2026): /cal/a/<token>. The token names ONE appointment in one studio
   and is signed with CRON_SECRET, so nobody can make a link for someone
   else's booking by guessing ids. It carries no name, phone or contact id
   (the booking route finds the contact by phone without a login, so handing
   the contact id to the browser would let a phone number unlock details). */

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sig = (payload: string, key: string) => createHmac("sha256", key).update(`cal:${payload}`).digest("base64url").slice(0, 22);

/* The funnel's slug may ride along (11/29/2026): on an account with two
   studios (a twin funnel), the slug she booked on — not her contact's tags —
   says which studio's address the calendar entry and directions show. */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function signCalToken(locationId: string, appointmentId: string, slug?: string | null): string | null {
  const key = process.env.CRON_SECRET ?? "";
  if (!key || !locationId || !appointmentId) return null;
  const withSlug = slug && SLUG_RE.test(slug) ? `.${slug}` : "";
  const payload = b64(`${locationId}.${appointmentId}${withSlug}`);
  return `${payload}.${sig(payload, key)}`;
}

export function readCalToken(token: string): { locationId: string; appointmentId: string; slug: string | null } | null {
  const key = process.env.CRON_SECRET ?? "";
  const [payload, mac] = String(token ?? "").split(".");
  if (!key || !payload || !mac || payload.length > 240) return null;
  const want = Buffer.from(sig(payload, key));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [locationId, appointmentId, slug] = Buffer.from(payload, "base64url").toString().split(".");
  if (!/^[A-Za-z0-9]{8,40}$/.test(locationId ?? "") || !/^[A-Za-z0-9]{8,40}$/.test(appointmentId ?? "")) return null;
  return { locationId, appointmentId, slug: slug && SLUG_RE.test(slug) ? slug : null };
}
