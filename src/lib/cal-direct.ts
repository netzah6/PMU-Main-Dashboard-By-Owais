import type { SupabaseClient } from "@supabase/supabase-js";

/* "Add to my calendar" straight to the calendar app (owner 12/17/2026: "I
   want that button specifically will open just the add to Google Calendar.
   That's it." — no middle page with two buttons).

   12/17/2026 owner tested the one-tap version on his iPhone and did not get
   it; new ask: TWO buttons side by side on the thank-you page. So with the
   studio on the list, the thank-you page shows "Apple Calendar" (plain link
   to the .ics file) and "Google Calendar" (/cal/a/<token>?go=google → the
   filled-in Google page) instead of the one "Add to my calendar" button.
   Inside the Instagram / Facebook app on iPhone a one-line tip says how to
   open Safari if Apple Calendar doesn't open.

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
