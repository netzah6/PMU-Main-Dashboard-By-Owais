/* Which calendar a B2B (artist) funnel books on. Normal: the Discovery Call
   calendar. The Quick Start path (artist's brow price under the line) sends
   call = "quick" and uses its own calendar, only while the funnel's settings
   have the new page switched on (quickStart "1" + a calendar). */
export type B2bCalendars = { calendarId?: string; quickStart?: string; quickStartCalendarId?: string };

export function b2bCalendarId(b2b: B2bCalendars | undefined, call: unknown): string {
  if (call === "quick") return b2b?.quickStart === "1" ? b2b.quickStartCalendarId ?? "" : "";
  return b2b?.calendarId ?? "";
}
