import type { SupabaseClient } from "@supabase/supabase-js";
import { fbTrackingBySlug } from "@/lib/fb-tracking";
import { isClientOwnDataset } from "@/lib/fb-client-own-datasets";

/* One "fb_no_access" alert per LIVE client whose Facebook dataset refuses
   our server copy of Lead + Purchase (owner, 12/06/2026: "make sure to let
   me know if we have that kind of issue that we do not track any data for
   our clients"). The browser pixel still fires for them, but without the
   server copy Facebook misses part of the sign-ups and purchases (ad
   blockers, a text pay link opened in another browser).
   Proof = Meta's own answer to our real sends (capi_events, via
   fbTrackingBySlug): "no_access" means every key we hold was refused.
   Closes by itself when a send to her dataset succeeds again, or when she
   is no longer live. "No pixel at all" is its own alert (funnel_pixel). */

const TYPE = "fb_no_access";

/* OWNER 12/31/2026 (Max chat): "please don't show it to me on the alerts main
   menu tab anymore" — if we have access we connect the right dataset; if we
   can't, nobody can act on this error. So this scan opens NO box any more and
   closes every open one. It still counts the refused studios (quiet number in
   the scan result); the per-studio tracking view elsewhere is unchanged. */
export async function scanFbNoAccess(svc: SupabaseClient, opts: { dry?: boolean } = {}): Promise<{ noAccess: number; filed: number; resolved: number }> {
  const [{ bySlug }, { data: clients, error }] = await Promise.all([
    fbTrackingBySlug(svc, { names: false }),
    svc.from("onebox_clients").select("slug, status, config, extras"),
  ]);
  if (error) throw new Error(error.message);
  const pxBySlug = new Map((clients ?? []).map((c) => {
    const cfg = (c.config ?? {}) as { metaPixelId?: string }; const ex = (c.extras ?? {}) as { metaPixelId?: string };
    return [String(c.slug), String(cfg.metaPixelId || ex.metaPixelId || "").replace(/\D/g, "")];
  }));
  const noAccess = (clients ?? []).filter((c) => c.status === "live" && bySlug[String(c.slug)] === "no_access" && !isClientOwnDataset(pxBySlug.get(String(c.slug)))).length;
  const { data: open } = await svc.from("alerts").select("id").eq("type", TYPE).eq("status", "open");
  let resolved = 0;
  for (const o of open ?? []) {
    if (opts.dry) { resolved++; continue; }
    const { error: e } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (owner 12/31/2026: no Alerts box for Facebook refusing our tracking copy)", resolved_at: new Date().toISOString() }).eq("id", String(o.id));
    if (!e) resolved++;
  }
  return { noAccess, filed: 0, resolved };
}
