import type { CalEntry } from "@/lib/add-to-calendar";

/* Sample "Add to my calendar" entry for the TEAM preview of the thank-you
   page (owner 12/17/2026 tapped the preview button and nothing happened).
   Made-up data only: no real studio, client or appointment. The day is
   always 2 days from now at 2:00 PM Eastern, so the page looks current. */
export const CAL_SAMPLE_NOTE = "Sample \u2014 clients see their own appointment here.";

export function sampleCalEntry(now = Date.now()): CalEntry {
  const tz = "America/New_York";
  const d = new Date(now + 2 * 86400000);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  // 2:00 PM in New York: try both offsets and keep the one that reads 14:00 there.
  let startMs = Date.parse(`${ymd}T14:00:00-05:00`);
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false }).format(new Date(startMs)));
  if (hour !== 14) startMs = Date.parse(`${ymd}T14:00:00-04:00`);
  return {
    title: "Eyebrows at Your Studio",
    studio: "Your Studio",
    address: "123 Main Street, Your City",
    startMs,
    endMs: startMs + 30 * 60000,
    tz,
    appointmentId: "sample",
    contactId: "",
  };
}
