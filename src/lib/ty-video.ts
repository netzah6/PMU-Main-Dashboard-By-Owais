import type { SupabaseClient } from "@supabase/supabase-js";

/* One shared thank-you video (owner, 12/16/2026, #104): Margeaux's
   "your appointment is booked, here is what happens next" video, shown on
   the thank-you step a client reaches right AFTER paying the deposit.
   Owner: "add it on the thank you page after the clients complete their
   payment, for the V2.3 or V3 clients" — and "show me an example ... before
   you implement it to everyone".

   Ships OFF. It shows only when app_settings "ty_default_video" has
   on = true AND the studio's slug is in `slugs` (the team's checked list:
   Demo first, then V2.3 / V3 studios the script fits). Undo = set on to
   false (every page drops it within ~1 minute, the page cache).

   The engine (public/onebox.js, slideDone) draws it under the "Add to my
   calendar" button, only on a paid booking: never V1, free bookings or
   video consultations. No autoplay: the visitor taps play (with sound).
   preload="none": only the small cover picture loads with the page. */

export const TY_VIDEO_KEY = "ty_default_video";

export type TyVideoSetting = {
  on: boolean;
  slugs: string[];
  v: string;   // video (mp4, fast start)
  p: string;   // cover picture (jpg)
  label?: string;
};

const https = (u: unknown) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : "");

export function cleanTyVideo(raw: unknown): TyVideoSetting {
  const v = (raw ?? {}) as Partial<TyVideoSetting>;
  return {
    on: v.on === true,
    slugs: Array.isArray(v.slugs) ? v.slugs.filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => s.trim()) : [],
    v: https(v.v),
    p: https(v.p),
    label: typeof v.label === "string" ? v.label.slice(0, 80) : "",
  };
}

export async function getTyVideo(svc: SupabaseClient): Promise<TyVideoSetting> {
  const { data } = await svc.from("app_settings").select("value").eq("key", TY_VIDEO_KEY).maybeSingle();
  return cleanTyVideo(data?.value);
}

/* What the page gets ("" = no video): switch on, studio on the list, a
   real video address. */
export function tyVideoForPage(s: TyVideoSetting, slug: string): string {
  if (!s.on || !s.v || !s.slugs.includes(slug)) return "";
  return JSON.stringify({ v: s.v, p: s.p, label: s.label || "" });
}
