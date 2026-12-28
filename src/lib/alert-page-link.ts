/* Owner 12/28/2026 (#291): "whenever you show me an alert that something is
   broken … attach a little button that shows the booking [page] or the
   thank you page, depends, so we can actually see what is actually broken."

   Boxes about something a visitor SEES on a studio's page (Instagram grid,
   Google reviews, open times, page words) get the team's read-only preview
   link — the same one the Funnels tab opens (?preview: no lead, no pixel,
   no page test). Alluring and Yeni are left out (owner: hands off). */

const BASE = "https://book.pmu-care.com";
const PROTECTED = new Set(["alluring-pmu-aesthetics", "permanent-make-up-by-yeni"]);
/* What these boxes are about shows on the booking step. */
const BOOKING_TYPES = new Set(["funnel_widgets", "ig_link", "ig_drop", "low_open_times", "funnel_words"]);

type AlertLike = { type: string; title?: string | null; detail?: string | null; meta?: Record<string, unknown> | null };

export function alertPageLink(a: AlertLike): { url: string; label: string } | null {
  const m = a.meta ?? {};
  const fromLink = /book\.pmu-care\.com\/f\/([a-z0-9-]+)/i.exec(typeof m.link === "string" ? m.link : "")?.[1];
  const slug = (typeof m.slug === "string" && m.slug.trim()) || fromLink || "";
  if (!slug || PROTECTED.has(slug.toLowerCase())) return null;
  const text = `${a.title ?? ""}\n${a.detail ?? ""}`;
  const page = /thank[- ]?you page/i.test(text) ? "thankyou" : BOOKING_TYPES.has(a.type) ? "booking" : null;
  if (!page) return null;
  return { url: `${BASE}/f/${slug}?preview=${page}`, label: page === "booking" ? "See booking page" : "See thank-you page" };
}

/** A box whose own link already IS the studio page (not a GHL screen). */
export const isPageLink = (link: string) => /book\.pmu-care\.com\/f\//i.test(link);
