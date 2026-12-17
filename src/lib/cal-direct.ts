import type { SupabaseClient } from "@supabase/supabase-js";

/* "Add to my calendar" straight to the calendar app (owner 12/17/2026: "I
   want that button specifically will open just the add to Google Calendar.
   That's it." — no middle page with two buttons).

   With the studio on the list, the thank-you button skips the /cal/a page:
   iPhone / iPad → the Apple Calendar file (Apple Calendar is what iPhones
   use; 76% of paying clients in the last 30 days were on iPhone);
   everyone else → Google Calendar, already filled in.

   app_settings "cal_direct" = { slugs: [...] }. No row / empty list = every
   page keeps the two-button page. Ships with Demo only until owner yes. */

export const CAL_DIRECT_KEY = "cal_direct";

export async function getCalDirectSlugs(svc: SupabaseClient): Promise<string[]> {
  const { data } = await svc.from("app_settings").select("value").eq("key", CAL_DIRECT_KEY).maybeSingle();
  const v = (data?.value ?? null) as { slugs?: unknown } | null;
  return Array.isArray(v?.slugs) ? (v!.slugs as unknown[]).filter((s): s is string => typeof s === "string") : [];
}

/** `?go=` on /cal/a/<token> and /cal/sample: which calendar to jump to. */
export function calGo(v: unknown): "google" | "apple" | null {
  return v === "google" || v === "apple" ? v : null;
}
