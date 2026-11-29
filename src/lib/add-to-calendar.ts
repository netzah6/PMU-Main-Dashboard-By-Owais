import { getAppLocationToken } from "@/lib/ghl-app";
import { wallToIso } from "@/lib/onebox";
import { areaWords } from "@/lib/ai-back-on";
import { createServiceClient } from "@/lib/supabase/server";

/* "Add to my calendar" link for the booking text (owner, 11/28/2026).

   The text carries https://book.pmu-care.com/cal/{{location.id}}/{{contact.id}}.
   We read that client's next confirmed appointment live from HER studio's
   GoHighLevel account and give her a calendar entry that says what and where:
   "Eyebrows at J. Nicole Brows", the studio address, no cancel/move links.

   Why not GoHighLevel's own {{appointment.add_to_google_calendar}}: its entry
   is titled with the client's own name (the calendar's event-title setting,
   which also names the booking in the ARTIST's calendar, so we can't change
   it), has no address, and carries self-serve Cancel and Reschedule links
   that skip the artist (checked on the Demo test, 11/28/2026).

   Read only. Nothing here changes the appointment or the contact. */

const GHL = "https://services.leadconnectorhq.com";
const ID_RE = /^[A-Za-z0-9]{8,40}$/;
const AREA_FIELD_KEY = "contact.which_areas_would_you_like_treated";

export type CalEntry = {
  title: string;        // "Eyebrows at J. Nicole Brows"
  studio: string;       // "J. Nicole Brows"
  address: string;      // "1405-F Kiln Creek Parkway, Newport News VA 23602"
  startMs: number;
  endMs: number;
  tz: string;
  appointmentId: string;
  contactId: string;    // server only (the confirmation email reads her contact); never sent to a browser
};

const H = (token: string, v = "2021-07-28") => ({ Authorization: `Bearer ${token}`, Version: v, Accept: "application/json" });

async function getJson(url: string, token: string, v?: string): Promise<Record<string, unknown> | null> {
  const r = await fetch(url, { headers: H(token, v), cache: "no-store" }).catch(() => null);
  if (!r?.ok) return null;
  return (await r.json().catch(() => null)) as Record<string, unknown> | null;
}

/** Studio name as a client should read it: no hidden marks, no trailing dot. */
export function cleanStudioName(v: unknown): string {
  return String(v ?? "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "")
    .trim();
}

const toMs = (v: unknown, tz: string) => {
  const s = String(v ?? "");
  if (!s) return NaN;
  return Date.parse(/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : wallToIso(s, tz));
};

/* One account, two studios (Ink by Britt: Las Vegas + the Mesquite twin, about
   80 miles apart). A client of the twin carries its lead tag; her calendar
   entry, map and .ics must show the twin's own address, not the account's. */
export async function twinStudioAddress(locationId: string, tags: unknown): Promise<string | null> {
  const have = new Set((Array.isArray(tags) ? tags : []).map((t) => String(t).trim().toLowerCase()));
  if (!have.size) return null;
  try {
    const { data } = await createServiceClient()
      .from("onebox_clients")
      .select("extras")
      .eq("location_id", locationId)
      .eq("status", "live")
      .not("extras->>twinOf", "is", null);
    for (const r of (data ?? []) as { extras: Record<string, unknown> | null }[]) {
      const tag = String(r.extras?.leadTag ?? "").trim().toLowerCase();
      const addr = String(r.extras?.address ?? "").trim();
      if (tag && addr && have.has(tag)) return addr;
    }
  } catch {
    /* fall back to the account address */
  }
  return null;
}

/* Which studio a funnel books for, by its slug (11/29/2026). A twin funnel's
   clients go to the twin's own address; the main funnel's to the account's,
   whatever tags her contact carries (GHL tags are never removed, so a client
   who once filled in the twin's survey still carries its tag). null = can't
   tell (read error, unknown slug, another account, a twin with no address):
   callers show nothing rather than risk the other studio, 80 miles away. */
export async function funnelStudio(slug: string, locationId: string): Promise<{ twinAddress: string | null } | null> {
  try {
    const { data, error } = await createServiceClient().from("onebox_clients").select("location_id, status, extras").eq("slug", slug).maybeSingle();
    if (error || !data || String(data.location_id) !== locationId) return null;
    // A studio that left: its account may be wiped and reused by someone else.
    if (data.status === "offboarded" || data.status === "draft") return null;
    const x = (data.extras ?? {}) as Record<string, unknown>;
    if (!x.twinOf) return { twinAddress: null };
    const addr = String(x.address ?? "").trim();
    return addr ? { twinAddress: addr } : null;
  } catch {
    return null;
  }
}

/** The studio's address as one line, from its GoHighLevel location record. */
export function studioAddressOf(loc: Record<string, unknown>): string {
  const cityLine = [loc.city, loc.state].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
  const tail = [cityLine, String(loc.postalCode ?? "").trim()].filter(Boolean).join(" ");
  const street = String(loc.address ?? "").trim();
  const city = String(loc.city ?? "").trim().toLowerCase();
  // Some studios typed city/state/zip into the street line too; don't print them twice.
  return street && city && street.toLowerCase().includes(city)
    ? street.replace(/[,\s]+$/, "")
    : [street, tail].filter(Boolean).join(", ");
}

type RawAppt = { id: string; startMs: number; endMs: number };

/* Title, studio, address and time zone for one appointment of one client. */
async function entryFor(locationId: string, token: string, contactId: string, pick: (tz: string, events: Record<string, unknown>[]) => RawAppt | null, apptJ?: Record<string, unknown> | null, slug?: string | null): Promise<CalEntry | null> {
  const [locJ, contactJ, listJ, fieldsJ] = await Promise.all([
    getJson(`${GHL}/locations/${locationId}`, token),
    getJson(`${GHL}/contacts/${contactId}`, token),
    apptJ === undefined ? getJson(`${GHL}/contacts/${contactId}/appointments`, token) : Promise.resolve(null),
    getJson(`${GHL}/locations/${locationId}/customFields`, token),
  ]);
  const loc = (locJ?.location ?? null) as Record<string, unknown> | null;
  const contact = (contactJ?.contact ?? null) as Record<string, unknown> | null;
  // The contact must belong to this studio, so a link can never show another studio's data.
  if (!loc || !contact || String(contact.locationId ?? "") !== locationId) return null;

  const tz = String(loc.timezone ?? "") || "America/New_York";
  const events = apptJ === undefined ? ((listJ?.events ?? []) as Record<string, unknown>[]) : apptJ ? [apptJ] : [];
  const next = pick(tz, events);
  if (!next) return null;

  const fieldId = ((fieldsJ?.customFields ?? []) as { id: string; fieldKey?: string }[]).find((f) => f.fieldKey === AREA_FIELD_KEY)?.id;
  const rawArea = fieldId ? ((contact.customFields ?? []) as { id: string; value?: unknown }[]).find((f) => f.id === fieldId)?.value : undefined;
  const area = areaWords(rawArea);

  const studio = cleanStudioName(loc.name) || "your appointment";
  let address: string;
  if (slug) {
    const f = await funnelStudio(slug, locationId);
    if (!f) return null;
    address = f.twinAddress ?? studioAddressOf(loc);
  } else {
    address = (await twinStudioAddress(locationId, contact.tags)) ?? studioAddressOf(loc);
  }

  return {
    title: `${area || "Permanent makeup"} at ${studio}`,
    studio,
    address,
    startMs: next.startMs,
    endMs: Number.isFinite(next.endMs) && next.endMs > next.startMs ? next.endMs : next.startMs + 60 * 60_000,
    tz,
    appointmentId: next.id,
    contactId,
  };
}

/** The client's next confirmed appointment in this studio, ready for a calendar. */
export async function loadCalendarEntry(locationId: string, contactId: string): Promise<CalEntry | null> {
  if (!ID_RE.test(locationId) || !ID_RE.test(contactId)) return null;
  const { token } = await getAppLocationToken(locationId);
  if (!token) return null;
  const now = Date.now();
  return entryFor(locationId, token, contactId, (tz, evs) => evs
    .filter((e) => e && e.deleted !== true)
    .filter((e) => String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase() === "confirmed")
    .map((e) => ({ id: String(e.id ?? ""), startMs: toMs(e.startTime, tz), endMs: toMs(e.endTime, tz) }))
    .filter((e) => e.id && Number.isFinite(e.startMs) && e.startMs > now - 3 * 3600_000)
    .sort((a, b) => a.startMs - b.startMs)[0] ?? null);
}

/* One EXACT appointment (the one she just paid for, from the funnel's
   thank-you page, 11/29/2026). Unlike "her next confirmed appointment" this
   is right even for a returning client with an older booking, and also while
   an AI hold is still waiting for the studio's workflow to confirm it — only
   a cancelled or deleted appointment is refused. GoHighLevel can take a few
   seconds to list a brand-new booking, so a miss is retried once. */
export async function loadCalendarEntryByAppointment(locationId: string, appointmentId: string, slug?: string | null): Promise<CalEntry | null> {
  if (!ID_RE.test(locationId) || !ID_RE.test(appointmentId)) return null;
  const { token } = await getAppLocationToken(locationId);
  if (!token) return null;
  let appt: Record<string, unknown> | null = null;
  for (let i = 0; i < 2 && !appt; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    const j = await getJson(`${GHL}/calendars/events/appointments/${appointmentId}`, token);
    appt = ((j?.appointment ?? j?.event ?? null) as Record<string, unknown> | null);
  }
  if (!appt) return null;
  if (appt.locationId && String(appt.locationId) !== locationId) return null;
  const status = String(appt.appointmentStatus ?? appt.appoinmentStatus ?? "").toLowerCase();
  if (appt.deleted === true || status === "cancelled" || status === "canceled") return null;
  const contactId = String(appt.contactId ?? "");
  if (!ID_RE.test(contactId)) return null;
  return entryFor(locationId, token, contactId, (tz, evs) => {
    const e = evs[0];
    const startMs = toMs(e?.startTime, tz);
    return e && Number.isFinite(startMs) ? { id: String(e.id ?? appointmentId), startMs, endMs: toMs(e.endTime, tz) } : null;
  }, appt, slug);
}

const icsDate = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

export const CAL_NOTE = "Need to change the time? Just text me and I'll help.";

/** An .ics file (Apple Calendar, Outlook): one event, a reminder 2 hours before. */
export function icsFor(e: CalEntry): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PMU Bookings On Demand//Appointment//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.appointmentId}@book.pmu-care.com`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(e.startMs)}`,
    `DTEND:${icsDate(e.endMs)}`,
    `SUMMARY:${icsText(e.title)}`,
    `LOCATION:${icsText(e.address)}`,
    `DESCRIPTION:${icsText(CAL_NOTE)}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT2H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsText(e.title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}

/** Google Calendar "add event" page with everything filled in. */
export function googleUrlFor(e: CalEntry): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${icsDate(e.startMs)}/${icsDate(e.endMs)}`,
    location: e.address,
    details: CAL_NOTE,
    ctz: e.tz,
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** "Saturday, December 5, 2026 at 2:00 PM" in the studio's time zone. */
export function whenText(e: CalEntry): string {
  const d = new Date(e.startMs);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: e.tz, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: e.tz, hour: "numeric", minute: "2-digit" }).format(d);
  return `${day} at ${time}`;
}
