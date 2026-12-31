/* Is her picked time still open? (owner, 12/31/2026, #423)
   The "finish your booking" link (pick text, pick email, rebook, still,
   time reply) opens the pay step for the time she picked earlier. It only
   checked that the time had not passed. On 12/29 a lead picked 10 AM in
   the morning; at midday the artist changed another visit to 9 AM–1 PM;
   that evening the link let her pay for 10 AM. GHL then refused the
   booking ("slot no longer available"), so she was paid with no
   appointment. Same again on 12/30 at another studio.

   GHL's own free-slots list is the exact rule its booking uses (we never
   skip its check), so: if her time is not in that list, the page must not
   take her money for it. It shows the calendar instead (the same thing it
   already does for a time that has passed).

   Fail-open on a failed read (null): the old behaviour, never a dead end. */

export type FreeSlotsFetch = (url: string, init: RequestInit) => Promise<Response>;

export function freeSlotsUrl(calendarId: string, slotMs: number): string {
  // A day either side of her time: covers any studio time zone.
  const start = slotMs - 86_400_000, end = slotMs + 86_400_000;
  return `https://services.leadconnectorhq.com/calendars/${encodeURIComponent(calendarId)}/free-slots?startDate=${start}&endDate=${end}`;
}

/** Every open start time in a GHL free-slots answer, as epoch ms. */
export function freeStarts(body: unknown): Set<number> {
  const out = new Set<number>();
  if (!body || typeof body !== "object") return out;
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    const slots = (v as { slots?: unknown } | null)?.slots;
    if (!Array.isArray(slots)) continue;
    for (const s of slots) { const ms = Date.parse(String(s)); if (Number.isFinite(ms)) out.add(ms); }
  }
  return out;
}

/** true = still open, false = taken (or closed), null = could not look. */
export async function slotStillFree(calendarId: string, slotIso: string, token: string, f: FreeSlotsFetch = fetch): Promise<boolean | null> {
  const slotMs = Date.parse(slotIso);
  if (!calendarId || !Number.isFinite(slotMs)) return null;
  try {
    const r = await f(freeSlotsUrl(calendarId, slotMs), {
      headers: { Authorization: `Bearer ${token}`, Version: "2021-04-15", Accept: "application/json" },
    });
    if (!r.ok) return null;
    return freeStarts(await r.json()).has(slotMs);
  } catch {
    return null;
  }
}
