import { ptLocalMs } from "@/lib/ghl-local-time";

/* Sales tab "Outreach" box (Max / owner 12/17/2026): for each outreach group
   we started, how many people are in it, how many our texts reached, how many
   are still waiting, replied, booked a call, showed up, and said stop.

   A group = everyone with one GHL label, counted from the day the group
   started. Read live from GHL by the 30-min discovery job.

     reached  — our FIRST outreach text (found by its own words) shows "delivered".
                Other texts (reminders, AI replies) do not count.
     waiting  — not reached yet and not stopped
     replied  — wrote us (text, email, Facebook, Instagram) since the start
     in group — people with the label, minus the ones taken out before their
                text (blocked from texts and never reached, or on takenOut)
     booked   — a discovery or demo call created since the start that is still
                on (not cancelled / invalid); cancelled ones are shown apart
     showed   — one of those bookings is marked Showed
     stops    — blocked from texts (STOP or set by hand), or wrote a stop
                line since the start, among the people in the group. */

export type OutreachGroup = { key: string; name: string; tag: string; start: string; firstText: string; takenOut?: string[] }; // takenOut: contact ids we pulled out by hand before their text // firstText: words only our first outreach text has

// Add a line here when a new outreach group starts.
export const OUTREACH_GROUPS: OutreachGroup[] = [
  { key: "disc-noshow-1217", name: "Missed discovery call · 2 texts (owner yes 12/17)", tag: "noshow outreach start", start: "2026-12-17T00:00:00Z", firstText: "never got to have our call", takenOut: ["ucRVjlR70bI8HnULzWCv"] }, // 12/17: 1 waiting for our answer; 2 more were text-blocked (found automatically)
];

export type OutreachMsg = { direction?: string; messageType?: string; status?: string; dateAdded: string; body?: string };
export type OutreachBooking = { dateAdded?: string; appointmentStatus?: string; calendarId?: string; deleted?: boolean };
export type OutreachPerson = { contactId: string; blocked: boolean; msgs: OutreachMsg[]; bookings: OutreachBooking[] };
export type OutreachRow = { key: string; name: string; tag: string; start: string; inGroup: number; takenOut: number; bookedCancelled: number; reached: number; waiting: number; replied: number; booked: number; showed: number; stops: number };

const TEXT = new Set(["TYPE_SMS", "SMS"]);
const WRITTEN = new Set(["TYPE_SMS", "SMS", "TYPE_EMAIL", "Email", "TYPE_FACEBOOK", "TYPE_INSTAGRAM", "TYPE_WHATSAPP"]);
export const STOP_LINE = /\b(stop|unsubscribe|remove me|take me off|don'?t (text|contact|message) me|wrong number)\b/i;

const isoMs = (s: string | undefined) => (s ? Date.parse(s) : NaN);

export function personOutcome(p: OutreachPerson, startMs: number, calendars: Set<string>, firstText: string) {
  const after = p.msgs.filter((m) => isoMs(m.dateAdded) >= startMs);
  const inbound = after.filter((m) => m.direction === "inbound" && WRITTEN.has(m.messageType ?? "") && (m.body ?? "").trim());
  const reached = after.some((m) => m.direction === "outbound" && TEXT.has(m.messageType ?? "") && (m.body ?? "").toLowerCase().includes(firstText.toLowerCase()) && ["delivered", "read"].includes((m.status ?? "").toLowerCase()));
  const stopped = p.blocked || inbound.some((m) => STOP_LINE.test(m.body ?? ""));
  const made = p.bookings.filter((b) => !b.deleted && calendars.has(b.calendarId ?? "") && ptLocalMs(b.dateAdded) >= startMs);
  const off = (b: OutreachBooking) => ["cancelled", "invalid"].includes((b.appointmentStatus ?? "").toLowerCase());
  const mine = made.filter((b) => !off(b));
  return {
    reached,
    stopped,
    replied: inbound.length > 0,
    booked: mine.length > 0,
    bookedCancelled: mine.length === 0 && made.some((b) => (b.appointmentStatus ?? "").toLowerCase() === "cancelled"),
    showed: mine.some((b) => (b.appointmentStatus ?? "").toLowerCase() === "showed"),
  };
}

export function outreachRow(g: OutreachGroup, people: OutreachPerson[], calendars: Set<string>): OutreachRow {
  const startMs = Date.parse(g.start);
  const all = people.map((p) => ({ id: p.contactId, ...personOutcome(p, startMs, calendars, g.firstText) }));
  const out = (x: (typeof all)[number]) => (g.takenOut ?? []).includes(x.id) || (x.stopped && !x.reached && !x.replied);
  const o = all.filter((x) => !out(x));
  const n = (f: (x: (typeof o)[number]) => boolean) => o.filter(f).length;
  return {
    key: g.key, name: g.name, tag: g.tag, start: g.start,
    inGroup: o.length,
    takenOut: all.length - o.length,
    bookedCancelled: n((x) => x.bookedCancelled),
    reached: n((x) => x.reached),
    waiting: n((x) => !x.reached && !x.stopped),
    replied: n((x) => x.replied),
    booked: n((x) => x.booked),
    showed: n((x) => x.showed),
    stops: n((x) => x.stopped),
  };
}

type Contact = { id: string; dnd?: boolean; dndSettings?: Record<string, { status?: string } | undefined> };
export const isBlocked = (c: Contact) => !!c.dnd || Object.values(c.dndSettings ?? {}).some((v) => ["active", "permanent"].includes((v?.status ?? "").toLowerCase()));

/** Reads every group live from GHL. `ghl` is the caller's GET helper. */
export async function buildOutreachRows(
  tok: string,
  loc: string,
  base: string,
  ghl: <T>(tok: string, path: string, version?: string) => Promise<T>,
  calendars: Set<string>,
): Promise<OutreachRow[]> {
  const rows: OutreachRow[] = [];
  for (const g of OUTREACH_GROUPS) {
    const contacts: Contact[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await fetch(`${base}/contacts/search`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: loc, page, pageLimit: 100, filters: [{ field: "tags", operator: "contains", value: g.tag }] }),
        cache: "no-store",
      });
      if (!r.ok) throw new Error(`GHL contact search failed (${r.status})`);
      const d = (await r.json()) as { contacts?: Contact[]; total?: number };
      contacts.push(...(d.contacts ?? []));
      if ((d.contacts ?? []).length < 100) break;
    }
    const people: OutreachPerson[] = [];
    for (const c of contacts) {
      const msgs: OutreachMsg[] = [];
      const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${loc}&contactId=${c.id}`);
      for (const cv of conv.conversations ?? []) {
        const r = await ghl<{ messages?: { messages?: OutreachMsg[] } }>(tok, `/conversations/${cv.id}/messages?limit=60`);
        msgs.push(...(r.messages?.messages ?? []));
      }
      const ap = await ghl<{ events?: OutreachBooking[] }>(tok, `/contacts/${c.id}/appointments`);
      people.push({ contactId: c.id, blocked: isBlocked(c), msgs, bookings: ap.events ?? [] });
    }
    rows.push(outreachRow(g, people, calendars));
  }
  return rows;
}
