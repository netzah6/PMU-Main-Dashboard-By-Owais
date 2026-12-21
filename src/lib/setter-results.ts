import { BASE, LOC, getJson } from "@/lib/power-dialer";
import { firstMonth, ptMonth } from "@/lib/dialer-months";

/* Sales → Power Dialer → Activity → Calls per month: the setter's monthly
   results next to her calls (owner 12/21/2026: "make it more clear about her
   KPI's every month"). Read live from the GHL sales calendars; nothing saved.

     discovery booked — discovery calls assigned to her, by call month
     discovery held   — of those already past: not marked no-show, cancelled or invalid
                        (GHL booking status, marked by the team by hand)
     demos booked     — demo + reschedule-demo bookings SHE created, by the day she booked
     demo show rate   — her demos already past, by demo month:
                        (due − no-show − cancelled) ÷ due
   Same rules as Ben's Jennifer report (team/reports/jennifer-performance-12-21.md). */

export const DISCOVERY_CALENDARS = ["sM5ENt37b5MGwKDOSOrl", "FCh30J8vxsFdVKQsBEMH", "ttbEAT20nqZNUzQbTQUA"];
export const DEMO_CALENDARS = ["8N5925C8NxX7E0Cbw1oF", "RP7VFqOadCAfpKAfwM9F"];

export type CalEvent = {
  id: string; calendarId?: string; startTime?: string; dateAdded?: string; appointmentStatus?: string;
  assignedUserId?: string; createdBy?: { userId?: string } | null; deleted?: boolean;
};
export type MonthResult = {
  discBooked: number; discDue: number; discHeld: number; discInvalid: number;
  demosBooked: number; demoDue: number; demoNoShow: number; demoCancelled: number;
};
const empty = (): MonthResult => ({ discBooked: 0, discDue: 0, discHeld: 0, discInvalid: 0, demosBooked: 0, demoDue: 0, demoNoShow: 0, demoCancelled: 0 });

/** GHL gives "2026-12-28T08:00:00-08:00" or "2026-12-28 08:00:00" (account time, Pacific). */
export function eventMs(s: string | undefined): number {
  if (!s) return NaN;
  if (s.includes("T")) return Date.parse(s);
  return Date.parse(`${s.replace(" ", "T")}-08:00`); // close enough for a month (1 hour off in summer)
}

/** Monthly results for one person. Pure, so the test can check the rules. */
export function monthResults(events: CalEvent[], userId: string, from: string, now = Date.now()): Record<string, MonthResult> {
  const out: Record<string, MonthResult> = {};
  const row = (ym: string) => (out[ym] ??= empty());
  const seen = new Set<string>();
  for (const e of events) {
    if (!e.id || seen.has(e.id) || e.deleted) continue;
    seen.add(e.id);
    const start = eventMs(e.startTime);
    if (Number.isNaN(start)) continue;
    const startYm = ptMonth(new Date(start).toISOString());
    const status = (e.appointmentStatus ?? "").toLowerCase();
    if (DISCOVERY_CALENDARS.includes(e.calendarId ?? "") && e.assignedUserId === userId) {
      if (startYm < from) continue;
      const r = row(startYm);
      r.discBooked++;
      if (start < now) {
        r.discDue++;
        if (status === "invalid") r.discInvalid++;
        if (!["noshow", "cancelled", "invalid"].includes(status)) r.discHeld++;
      }
    } else if (DEMO_CALENDARS.includes(e.calendarId ?? "") && e.createdBy?.userId === userId) {
      const added = eventMs(e.dateAdded);
      if (!Number.isNaN(added)) {
        const addYm = ptMonth(new Date(added).toISOString());
        if (addYm >= from) row(addYm).demosBooked++;
      }
      if (start < now && startYm >= from) {
        const r = row(startYm);
        r.demoDue++;
        if (status === "noshow") r.demoNoShow++;
        if (status === "cancelled") r.demoCancelled++;
      }
    }
  }
  return out;
}

/** Every booking on the discovery + demo calendars from the first month until 2 months ahead. */
export async function salesEvents(H: Record<string, string>, now = new Date()): Promise<CalEvent[]> {
  const from = firstMonth(now);
  // Start a few days before the first Pacific month, so nothing at the edge is missed.
  const startMs = Date.parse(`${from}-01T00:00:00Z`) - 3 * 86400_000;
  const endMs = now.getTime() + 62 * 86400_000;
  const jobs: Array<[string, number, number]> = [];
  for (const cal of [...DISCOVERY_CALENDARS, ...DEMO_CALENDARS]) {
    for (let s = startMs; s < endMs; s += 30 * 86400_000) jobs.push([cal, s, Math.min(s + 30 * 86400_000, endMs)]);
  }
  const out: CalEvent[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < jobs.length) {
      const [cal, s, e] = jobs[i++];
      const r = await getJson<{ events?: CalEvent[] }>(`${BASE}/calendars/events?locationId=${LOC}&calendarId=${cal}&startTime=${s}&endTime=${e}`, H);
      out.push(...(r.events ?? []));
    }
  }));
  return out;
}
