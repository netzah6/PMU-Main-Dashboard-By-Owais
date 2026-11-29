import { createHmac, timingSafeEqual } from "crypto";

/* "Add to my calendar" link from the funnel's thank-you page (owner,
   11/29/2026): /cal/a/<token>. The token names ONE appointment in one studio
   and is signed with CRON_SECRET, so nobody can make a link for someone
   else's booking by guessing ids. It carries no name, phone or contact id
   (the booking route finds the contact by phone without a login, so handing
   the contact id to the browser would let a phone number unlock details). */

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sig = (payload: string, key: string) => createHmac("sha256", key).update(`cal:${payload}`).digest("base64url").slice(0, 22);

export function signCalToken(locationId: string, appointmentId: string): string | null {
  const key = process.env.CRON_SECRET ?? "";
  if (!key || !locationId || !appointmentId) return null;
  const payload = b64(`${locationId}.${appointmentId}`);
  return `${payload}.${sig(payload, key)}`;
}

export function readCalToken(token: string): { locationId: string; appointmentId: string } | null {
  const key = process.env.CRON_SECRET ?? "";
  const [payload, mac] = String(token ?? "").split(".");
  if (!key || !payload || !mac || payload.length > 120) return null;
  const want = Buffer.from(sig(payload, key));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [locationId, appointmentId] = Buffer.from(payload, "base64url").toString().split(".");
  return /^[A-Za-z0-9]{8,40}$/.test(locationId ?? "") && /^[A-Za-z0-9]{8,40}$/.test(appointmentId ?? "") ? { locationId, appointmentId } : null;
}
