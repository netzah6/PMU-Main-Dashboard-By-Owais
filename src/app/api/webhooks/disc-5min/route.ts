import { NextRequest, NextResponse } from "next/server";
import { agencyHeaders, MAIN_LOC } from "@/lib/first-cycle";
import { outreachSender } from "@/lib/outreach-fill";

export const maxDuration = 30;

/* 5-minute text before a booked DISCOVERY call (owner 12/24/2026, INBOX 215, his words):
   "Hi [first name], it's [sender] from PMU Bookings On Demand. I'm calling you in 5 minutes
   from this number for our call. Talk soon!"  [sender] = assigned person's first name, none →
   Nicolas; fake "Test Ignore" leads sign as "Test".
   The GHL workflow "Discovery call -> 5-minute text" waits until 5 minutes before the call and
   calls this with { contact_id }. We send ONLY if she still has a booked (not cancelled / no-show)
   discovery call starting in the next ~12 minutes, and only once per call (a text with
   "calling you in 5 minutes" in the last 30 minutes means it was already sent).
   No secret (same as the other GHL workflow routes): the caller gets back only a short status. */

const GHL = "https://services.leadconnectorhq.com";
const DISCOVERY_CALENDARS = [
  "sM5ENt37b5MGwKDOSOrl", // Nicolas (CEO) | Discovery Call
  "FCh30J8vxsFdVKQsBEMH", // Nicolas (CEO) | PPS Discovery Call
  "ttbEAT20nqZNUzQbTQUA", // IG DM's - Free Discovery Call
];
const DEAD = new Set(["cancelled", "canceled", "invalid", "noshow", "no_show"]);
const MARK = "calling you in 5 minutes";

type Appt = { calendarId?: string; appointmentStatus?: string; startTime?: string };
/** GHL gives booking times in the account's own time zone with no offset ("2026-12-24 12:38:00"). */
function whenIn(s: string | undefined, tz: string): number {
  const raw = String(s ?? "").trim();
  if (!raw) return 0;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(raw)) return Date.parse(raw) || 0;
  const asUtc = Date.parse(raw.replace(" ", "T") + "Z");
  if (!asUtc) return 0;
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(asUtc));
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value);
  const offset = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - asUtc;
  return asUtc - offset;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const contactId = String(body.contact_id ?? "").trim();
  if (!/^[A-Za-z0-9]{8,40}$/.test(contactId)) return NextResponse.json({ error: "contact_id missing" }, { status: 400 });

  const a = await agencyHeaders();
  if ("error" in a) return NextResponse.json({ error: "GHL unavailable" }, { status: 502 });
  const get = (p: string, v = "2021-07-28") =>
    fetch(GHL + p, { headers: { ...a.H, Version: v } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  const c = (await get(`/contacts/${contactId}`))?.contact as
    | { firstName?: string; lastName?: string; contactName?: string; assignedTo?: string; dnd?: boolean }
    | undefined;
  if (!c) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (c.dnd) return NextResponse.json({ ok: true, skipped: "do not disturb" });

  const tz = String(((await get(`/locations/${MAIN_LOC}`))?.location as { timezone?: string } | undefined)?.timezone || "America/Los_Angeles");
  const when = (x?: string) => whenIn(x, tz);
  const now = Date.now();
  const appts = ((await get(`/contacts/${contactId}/appointments`))?.events ?? []) as Appt[];
  const call = appts.find(
    (x) => DISCOVERY_CALENDARS.includes(x.calendarId ?? "") && !DEAD.has(String(x.appointmentStatus ?? "").toLowerCase())
      && when(x.startTime) >= now - 2 * 60_000 && when(x.startTime) <= now + 12 * 60_000,
  );
  if (!call) return NextResponse.json({ ok: true, skipped: "no booked discovery call in the next minutes" });

  // Once per call.
  const convs = ((await get(`/conversations/search?locationId=${MAIN_LOC}&contactId=${contactId}`, "2021-04-15"))?.conversations ?? []) as { id: string }[];
  for (const cv of convs) {
    const msgs = ((await get(`/conversations/${cv.id}/messages?limit=20`, "2021-04-15"))?.messages?.messages ?? []) as { body?: string; dateAdded?: string; direction?: string }[];
    if (msgs.some((m) => m.direction === "outbound" && String(m.body ?? "").toLowerCase().includes(MARK) && when(m.dateAdded) > now - 30 * 60_000))
      return NextResponse.json({ ok: true, skipped: "already sent" });
  }

  const name = c.contactName || [c.firstName, c.lastName].filter(Boolean).join(" ");
  const isTest = /test ignore/i.test(name);
  const user = !isTest && c.assignedTo ? ((await get(`/users/${c.assignedTo}`)) as { firstName?: string; name?: string } | null) : null;
  const sender = isTest ? "Test" : outreachSender(user?.firstName || user?.name);
  const first = String(c.firstName ?? "").trim();
  const message = `Hi${first ? ` ${first}` : ""}, it's ${sender} from PMU Bookings On Demand. I'm calling you in 5 minutes from this number for our call. Talk soon!`;

  const r = await fetch(`${GHL}/conversations/messages`, {
    method: "POST",
    headers: { ...a.H, Version: "2021-04-15" },
    body: JSON.stringify({ type: "SMS", contactId, message }),
  }).catch(() => null);
  if (!r?.ok) return NextResponse.json({ ok: false, error: `send HTTP ${r?.status ?? "failed"}` }, { status: 502 });
  return NextResponse.json({ ok: true, sent: true, sender, test: isTest });
}
