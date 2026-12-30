import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { normalizeOwnerKey } from "@/lib/normalizers";
import type { CalendarWoman } from "@/lib/booking-women";

/* Every woman on a studio's REAL GHL calendar since 06/01/2026 (when the
   bookings list starts), with how many of her appointments were kept and how
   many were cancelled (owner 12/30/2026, INBOX 390). Read live on open — the
   stored appointments table only covers pay-per-appointment studios.
   Read only: nothing is written anywhere. */

const BASE = "https://services.leadconnectorhq.com";
const SINCE = Date.UTC(2026, 5, 1);
const AHEAD_MS = 400 * 86400000;
const CHUNK_MS = 62 * 86400000; // GHL caps the events window at ~2 months
const MAX_CONTACTS = 600;       // phone/email look-ups per studio

const DROPPED = new Set(["cancelled", "canceled", "invalid"]);

export type CalendarWomenResult = { ok: true; women: CalendarWoman[]; appointments: number; partial: boolean } | { ok: false; error: string };

async function get(url: string, token: string, version: string): Promise<Response> {
  return fetch(url, { headers: { Authorization: `Bearer ${token}`, Version: version, Accept: "application/json" } });
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

export async function calendarWomen(ownerName: string): Promise<CalendarWomenResult> {
  // ghl_sync_status keys owners as the plain lower-case name (parentheses
  // kept: "client one (nickname)"); also try the normalized form.
  const keys = [...new Set([ownerName.trim().toLowerCase().replace(/\s+/g, " "), normalizeOwnerKey(ownerName)].filter(Boolean))];
  if (!keys.length) return { ok: false, error: "no owner" };
  const svc = createServiceClient();
  const { data: locRows, error } = await svc.from("ghl_sync_status").select("location_id").in("owner_key", keys).not("location_id", "is", null);
  if (error) return { ok: false, error: error.message };
  const locs = [...new Set(((locRows ?? []) as Array<{ location_id: string }>).map((r) => r.location_id))];
  if (!locs.length) return { ok: false, error: "no GHL account for this client" };

  const byContact = new Map<string, { kept: number; cancelled: number; last: string | null; loc: string; tok: string }>();
  let appointments = 0;
  for (const loc of locs) {
    let tok = (await getAppLocationToken(loc)).token;
    if (!tok) return { ok: false, error: "no GHL access" };
    let r = await get(`${BASE}/calendars/?locationId=${loc}`, tok, "2021-04-15");
    if (r.status === 401) {
      tok = (await getAppLocationToken(loc, true)).token;
      if (!tok) return { ok: false, error: "no GHL access" };
      r = await get(`${BASE}/calendars/?locationId=${loc}`, tok, "2021-04-15");
    }
    if (!r.ok) return { ok: false, error: `calendars ${r.status}` };
    const cals = ((await r.json()) as { calendars?: Array<{ id: string }> }).calendars ?? [];
    const end = Date.now() + AHEAD_MS;
    for (const cal of cals) {
      for (let from = SINCE; from < end; from += CHUNK_MS) {
        const er = await get(`${BASE}/calendars/events?locationId=${loc}&calendarId=${cal.id}&startTime=${from}&endTime=${Math.min(from + CHUNK_MS, end)}`, tok, "2021-04-15");
        if (!er.ok) return { ok: false, error: `events ${er.status}` };
        for (const e of ((await er.json()) as { events?: Array<Record<string, unknown>> }).events ?? []) {
          const cid = String(e.contactId ?? "");
          if (!cid) continue; // blocked slot
          appointments++;
          const st = String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase();
          const w = byContact.get(cid) ?? { kept: 0, cancelled: 0, last: null, loc, tok };
          if (DROPPED.has(st)) w.cancelled++;
          else {
            w.kept++;
            const s = String(e.startTime ?? "");
            if (!w.last || s > w.last) w.last = s;
          }
          byContact.set(cid, w);
        }
      }
    }
  }

  const ids = [...byContact.keys()];
  const partial = ids.length > MAX_CONTACTS;
  const women: CalendarWoman[] = [];
  await pool(ids.slice(0, MAX_CONTACTS), 8, async (cid) => {
    const w = byContact.get(cid)!;
    try {
      const r = await get(`${BASE}/contacts/${encodeURIComponent(cid)}`, w.tok, "2021-07-28");
      if (!r.ok) return;
      const c = ((await r.json()) as { contact?: Record<string, unknown> }).contact ?? {};
      women.push({
        phone: String(c.phone ?? "").replace(/\D/g, "").slice(-10),
        email: String(c.email ?? "").trim().toLowerCase(),
        kept: w.kept, cancelled: w.cancelled, last: w.last,
      });
    } catch { /* one unreadable contact must not sink the list */ }
  });
  return { ok: true, women, appointments, partial };
}
