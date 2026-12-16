// GHL time strings for the agency account (America/Los_Angeles).
// The contact's appointment list (/contacts/{id}/appointments) gives times as
// "2026-12-14 07:34:56" in the account's own time zone, with NO offset.
// new Date() / Date.parse() on the server (UTC) reads that as UTC, 8 hours
// (7 in summer) too early — 12/15/2026: a lead's 2 PM call showed as 6 AM on
// the Sales tab "Stuck after call" list. Strings that carry an offset or "Z"
// (the /calendars/events list) are read as they are.
export const AGENCY_TZ = "America/Los_Angeles";

export function ptLocalMs(v: string | null | undefined, tz = AGENCY_TZ): number {
  const s = String(v ?? "").trim();
  if (!s) return NaN;
  if (/[zZ]$|[+-]\d\d:?\d\d$/.test(s)) return Date.parse(s);
  const asUtc = Date.parse(s.replace(" ", "T") + "Z");
  if (!Number.isFinite(asUtc)) return NaN;
  const there = new Date(new Date(asUtc).toLocaleString("en-US", { timeZone: tz }));
  const utc = new Date(new Date(asUtc).toLocaleString("en-US", { timeZone: "UTC" }));
  return asUtc + (utc.getTime() - there.getTime());
}
