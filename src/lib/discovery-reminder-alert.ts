import type { SupabaseClient } from "@supabase/supabase-js";
import { agencyHeaders, MAIN_LOC } from "@/lib/first-cycle";
import { fileAlert, ghlContactUrl, isTestContact } from "@/lib/alerts";

/* ⏰ A booked discovery call where the artist got NO reminder (owner 12/30/2026,
   INBOX 399; the "alarm with every fix" rule is INBOX 382).

   Why: artists who did not reply CONFIRM got stuck in one step of the GHL
   automation "Discovery Call Flow" and never got a reminder. Nobody saw it,
   because a missing text leaves no error. This looks at the real chats.

   Every 30 minutes (the alerts sweep), read only towards GHL:
   - calls on our 3 discovery calendars that start in the next 90 minutes
     (the 2-hour reminder must be out by then) or started in the last 48 hours
   - cancelled calls, test contacts, and calls booked less than 9 hours before
     (too late for the 2-hour reminder) are left out
   - a reminder = an outbound text or email after the booking, in the 26 hours
     before the call, with the reminder words; the 5-minute text does not count
   One box per call. It closes by itself when a reminder is found, the call is
   cancelled or moved, or 48 hours after the call. No texts, no emails. */

type Svc = SupabaseClient;
const TYPE = "discovery_no_reminder" as const;
const GHL = "https://services.leadconnectorhq.com";
export const DISCOVERY_CALENDARS = [
  "sM5ENt37b5MGwKDOSOrl", // Nicolas (CEO) | Discovery Call
  "FCh30J8vxsFdVKQsBEMH", // Nicolas (CEO) | PPS Discovery Call
  "ttbEAT20nqZNUzQbTQUA", // IG DM's - Free Discovery Call
];
const HOUR = 3600_000;
export const DUE_BEFORE_MS = 1.5 * HOUR;
export const KEEP_AFTER_MS = 48 * HOUR;
export const MIN_NOTICE_MS = 9 * HOUR; // unconfirmed artists reach the reminders ~6.5 h after booking; the last one goes 2 h before
const OFF = new Set(["cancelled", "canceled", "invalid"]);

export type Call = { id: string; contactId: string; start: number; booked: number; status: string };
export type Msg = { direction?: string; messageType?: string; body?: string; at: number };

/** Should this call have had a reminder by now? */
export function isDue(c: Call, now: number): boolean {
  if (OFF.has(c.status.toLowerCase())) return false;
  if (c.start - c.booked < MIN_NOTICE_MS) return false;
  return c.start - now <= DUE_BEFORE_MS && now - c.start <= KEEP_AFTER_MS;
}

export const isReminder = (body: string | undefined) =>
  /just a reminder that your discovery call|discovery call is in 2 hours/i.test(String(body ?? "").replace(/&nbsp;/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));

export function gotReminder(c: Call, msgs: Msg[]): boolean {
  return msgs.some((m) => m.direction === "outbound" && m.at >= c.booked && m.at >= c.start - 26 * HOUR && m.at < c.start && isReminder(m.body));
}

export async function scanDiscoveryReminders(svc: Svc, opts: { dry?: boolean; now?: number } = {}): Promise<Record<string, unknown>> {
  const now = opts.now ?? Date.now();
  const a = await agencyHeaders();
  if ("error" in a) return { error: a.error };
  // Throws on any failed read: an unread chat must never look like "no reminder" (nor close a box).
  const get = async (path: string, version = "2021-04-15") => {
    for (let i = 0; ; i++) {
      const r = await fetch(GHL + path, { headers: { ...a.H, Version: version }, cache: "no-store", signal: AbortSignal.timeout(20000) });
      if (r.status === 429 && i < 4) { await new Promise((ok) => setTimeout(ok, 1500 * (i + 1))); continue; }
      if (!r.ok) throw new Error(`GHL ${r.status} on ${path.split("?")[0]}`);
      return r.json();
    }
  };

  const calls: Call[] = [];
  for (const cal of DISCOVERY_CALENDARS) {
    const j = (await get(`/calendars/events?locationId=${MAIN_LOC}&calendarId=${cal}&startTime=${now - KEEP_AFTER_MS}&endTime=${now + DUE_BEFORE_MS}`)) as
      { events?: Array<{ id: string; contactId?: string; startTime?: string; dateAdded?: string; appointmentStatus?: string; deleted?: boolean }> };
    for (const e of j.events ?? []) {
      if (e.deleted || !e.contactId || !e.startTime || !e.dateAdded) continue;
      calls.push({ id: e.id, contactId: e.contactId, start: Date.parse(e.startTime), booked: Date.parse(e.dateAdded), status: String(e.appointmentStatus ?? "") });
    }
  }

  const due = calls.filter((c) => isDue(c, now));
  const missed: Array<{ c: Call; name: string }> = [];
  const failed = new Set<string>();
  let checked = 0;
  for (const c of due) {
    try {
      const contact = ((await get(`/contacts/${c.contactId}`, "2021-07-28")) as { contact?: { firstName?: string; lastName?: string } }).contact ?? {};
      const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "No name";
      if (isTestContact(name)) continue;
      const convs = ((await get(`/conversations/search?locationId=${MAIN_LOC}&contactId=${c.contactId}`)) as { conversations?: Array<{ id: string }> }).conversations ?? [];
      const msgs: Msg[] = [];
      for (const cv of convs) {
        let last = "";
        for (let page = 0; page < 3; page++) {
          const m = ((await get(`/conversations/${cv.id}/messages?limit=100${last ? `&lastMessageId=${last}` : ""}`)) as
            { messages?: { messages?: Array<{ direction?: string; messageType?: string; body?: string; dateAdded?: string }>; nextPage?: boolean; lastMessageId?: string } }).messages;
          for (const x of m?.messages ?? []) msgs.push({ direction: x.direction, messageType: x.messageType, body: x.body, at: Date.parse(x.dateAdded ?? "") || 0 });
          if (!m?.nextPage || !m.lastMessageId || msgs[msgs.length - 1]?.at < c.booked) break;
          last = m.lastMessageId;
        }
      }
      checked++;
      if (!gotReminder(c, msgs)) missed.push({ c, name });
    } catch { failed.add(c.id); }
  }

  const res = { calls: calls.length, due: due.length, checked, failed: failed.size, missed: missed.map((m) => m.name), filed: 0, resolved: 0 };
  if (opts.dry) return res;

  for (const { c, name } of missed) {
    const when = new Date(c.start).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });
    const ok = await fileAlert(svc, {
      type: TYPE, severity: "high", source_key: `disc-reminder:${c.id}`,
      title: `${name}: no reminder before the discovery call`,
      detail: `Discovery call: ${when} Pacific. No reminder text or email went out before it. ${c.start > now ? "Send a text now, so the artist knows the call is coming." : "If the artist missed the call, that can be why."} The reminders come from the GHL automation "Discovery Call Flow": check where the artist is waiting in it. Closes by itself 2 days after the call.`,
      meta: { appointment_id: c.id, contact_id: c.contactId, start: new Date(c.start).toISOString(), url: ghlContactUrl(MAIN_LOC, c.contactId) },
    });
    if (ok) res.filed++;
  }

  const keep = new Set([...missed.map((m) => m.c.id), ...failed]);
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", TYPE).eq("status", "open");
  for (const o of (open ?? []) as Array<{ id: string; source_key: string }>) {
    if (keep.has(o.source_key.replace(/^disc-reminder:/, ""))) continue;
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (reminder found, call cancelled or 2 days passed)", resolved_at: new Date(now).toISOString() }).eq("id", o.id);
    if (!error) res.resolved++;
  }
  return res;
}
