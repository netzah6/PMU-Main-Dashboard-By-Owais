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

export async function scanFbNoAccess(svc: SupabaseClient): Promise<{ noAccess: number; filed: number; resolved: number }> {
  const [{ bySlug }, { data: clients, error }] = await Promise.all([
    fbTrackingBySlug(svc, { names: false }),
    svc.from("onebox_clients").select("slug, client_name, status, config, extras"),
  ]);
  if (error) throw new Error(error.message);
  const live = new Map((clients ?? []).filter((c) => c.status === "live").map((c) => [String(c.slug), String(c.client_name ?? c.slug)]));
  /* The studio's dataset number, same read as lib/fb-tracking. */
  const pxBySlug = new Map((clients ?? []).map((c) => {
    const cfg = (c.config ?? {}) as { metaPixelId?: string }; const ex = (c.extras ?? {}) as { metaPixelId?: string };
    return [String(c.slug), String(cfg.metaPixelId || ex.metaPixelId || "").replace(/\D/g, "")];
  }));

  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", TYPE).eq("status", "open");
  const openByKey = new Map((open ?? []).map((o) => [String(o.source_key), String(o.id)]));
  let filed = 0, resolved = 0, noAccess = 0;

  for (const [slug, name] of live) {
    const state = bySlug[slug];
    const key = `fbaccess:${slug}`;
    const id = openByKey.get(key);
    if (state === "ok") {
      if (id) {
        const { error: e } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (Facebook accepts our copy now)", resolved_at: new Date().toISOString() }).eq("id", id);
        if (!e) resolved++;
      }
      continue;
    }
    /* unchecked = no answer from Facebook in the last 21 days (no sends):
       say nothing, and close an old box — it is no longer proven
       (12/11/2026: Revive MED INK, last answer 11/19). "no_pixel" is its own
       alert (funnel_pixel). See lib/alert-rules. */
    if (state !== "no_access") {
      if (id) {
        const { error: e } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${state === "no_pixel" ? "no pixel — see the pixel alert" : "no answer from Facebook in 21 days"})`, resolved_at: new Date().toISOString() }).eq("id", id);
        if (!e) resolved++;
      }
      continue;
    }
    /* Task 19 closed by the owner (12/18/2026): her dataset sits in her own
       Facebook business, we do not ask her to share it → no red box. A
       later OK, or a new dataset number, is handled as for everyone. */
    if (isClientOwnDataset(pxBySlug.get(slug))) {
      if (id) {
        const { error: e } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (dataset in the client's own Facebook business — owner closed Task 19 on 12/18/2026; her page still reports to Facebook)", resolved_at: new Date().toISOString() }).eq("id", id);
        if (!e) resolved++;
      }
      continue;
    }
    noAccess++;
    if (id) continue;
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twin?.muted) continue;
    const { error: e } = await svc.from("alerts").insert({
      type: TYPE, severity: "high",
      title: `${name}: Facebook refuses our tracking copy`,
      detail: `Her funnel's Facebook dataset belongs to an account we have no access to, so Facebook refuses our copy of her sign-ups and deposits. Her page still tells Facebook, but some sign-ups and deposits are missed (ad blockers, pay link opened in another browser), so her ads learn less.\n\nWhat to do: ask her to share her dataset with our business portfolio (Events Manager → her dataset → Settings → Share / Partners), or move her funnel to one of our shared datasets. This alert closes by itself once Facebook accepts our copy again.`,
      source_key: key, meta: { slug, business: name },
    });
    if (!e) filed++;
  }
  /* A client no longer live: close her box. */
  for (const [key, id] of openByKey) {
    if (live.has(key.replace(/^fbaccess:/, ""))) continue;
    const { error: e } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (client not live)", resolved_at: new Date().toISOString() }).eq("id", id);
    if (!e) resolved++;
  }
  return { noAccess, filed, resolved };
}
