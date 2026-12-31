import type { SupabaseClient } from "@supabase/supabase-js";

/* ── 🏷️ "Facebook leads come without the ad name" (#429, owner 12/31/2026) ──
   The Performance tab ties a lead to her ad by the ad name on the page link.
   A woman who comes from Facebook (Facebook's click id on the address) with
   NO ad name can't be tied to an ad; since #429 she is shown apart as "from
   Facebook, not the ad link" when the studio ran one campaign that day.
   Normal share across all studios: 4–14% a day (11/16–12/31/2026). A studio
   where most Facebook leads suddenly come without the name means its ad
   links lost the name, and its ad numbers go wrong. Rule (every 30 min, DB
   only): a LIVE studio with 6+ Facebook leads in the last 3 days, half or
   more of them without an ad name → one box. It closes by itself when
   fewer than half come without the name, or under 6 Facebook leads. */

const TYPE = "fb_no_ad_name";
export const FBN_DAYS = 3;
export const FBN_MIN = 6;

type Svc = SupabaseClient;
export type FbnRead = { slug: string; name: string; fb: number; noName: number; before: number; beforeNoName: number };

const hasAdName = (c: Record<string, string> | null) => /^\d{6,}$/.test(String(c?.utm_content ?? ""));

/** Pure rule: does this studio fire now. */
export function fbnFires(r: Pick<FbnRead, "fb" | "noName">): boolean {
  return r.fb >= FBN_MIN && r.noName * 2 >= r.fb;
}

export async function readFbNoName(svc: Svc, now = Date.now()): Promise<FbnRead[]> {
  const { data: clients, error: ce } = await svc.from("onebox_clients").select("slug, client_name, status, extras").eq("status", "live");
  if (ce) throw new Error(ce.message);
  const live = new Map(((clients ?? []) as { slug: string; client_name: string | null; extras: { template?: string } | null }[])
    .filter((c) => c.extras?.template !== "b2b").map((c) => [c.slug, c.client_name ?? c.slug]));
  const since = new Date(now - 31 * 86400_000).toISOString();
  const recent = now - FBN_DAYS * 86400_000;
  const by = new Map<string, FbnRead>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("onebox_leads").select("id, slug, created_at, full_name, click")
      .gte("created_at", since).not("click->>fbclid", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const l of (data ?? []) as { slug: string; created_at: string; full_name: string | null; click: Record<string, string> | null }[]) {
      const name = live.get(l.slug);
      if (!name || /\b(test|ignore)\b/i.test(l.full_name ?? "")) continue;
      const r = by.get(l.slug) ?? { slug: l.slug, name, fb: 0, noName: 0, before: 0, beforeNoName: 0 };
      if (Date.parse(l.created_at) >= recent) { r.fb++; if (!hasAdName(l.click)) r.noName++; }
      else { r.before++; if (!hasAdName(l.click)) r.beforeNoName++; }
      by.set(l.slug, r);
    }
    if (!data || data.length < 1000) break;
  }
  return [...by.values()];
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
function card(r: FbnRead) {
  return {
    title: `${r.name}: Facebook leads come without the ad name`,
    detail: `${r.noName} of ${r.fb} women who came from Facebook in the last ${FBN_DAYS} days had no ad name on the link (the 4 weeks before: ${pct(r.beforeNoName, r.before)}%). The Performance tab can't tie them to an ad, so this studio's ad and campaign numbers come out too low. Check the ad's website link settings in Facebook (media buyer). This box closes by itself once most of them come with the ad name again.`,
    meta: { slug: r.slug, fb: r.fb, no_name: r.noName, before: r.before, before_no_name: r.beforeNoName },
  };
}

export async function scanFbNoName(svc: Svc, opts: { dry?: boolean } = {}): Promise<{ studios: number; firing: string[]; filed: number; updated: number; resolved: number }> {
  const reads = await readFbNoName(svc);
  const fire = reads.filter(fbnFires);
  if (opts.dry) return { studios: reads.length, firing: fire.map((r) => r.slug), filed: 0, updated: 0, resolved: 0 };
  const { data: open, error } = await svc.from("alerts").select("id, source_key, detail").eq("type", TYPE).eq("status", "open");
  if (error) throw new Error(error.message);
  const openBy = new Map(((open ?? []) as { id: string; source_key: string; detail: string | null }[]).map((o) => [o.source_key, o]));
  let filed = 0, updated = 0;
  for (const r of fire) {
    const key = `fbn:${r.slug}`, c = card(r), cur = openBy.get(key);
    if (cur) {
      if (cur.detail !== c.detail) { await svc.from("alerts").update({ title: c.title, detail: c.detail, meta: c.meta }).eq("id", cur.id); updated++; }
      continue;
    }
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twin?.muted) continue;
    const { error: e } = await svc.from("alerts").insert({ type: TYPE, severity: "medium", title: c.title, detail: c.detail, source_key: key, meta: c.meta });
    if (!e) filed++;
  }
  const firing = new Set(fire.map((r) => `fbn:${r.slug}`));
  const toClose = [...openBy.values()].filter((o) => !firing.has(o.source_key)).map((o) => o.id);
  if (toClose.length) await svc.from("alerts").update({ status: "resolved", resolved_by: "system (ad names back on Facebook leads)", resolved_at: new Date().toISOString() }).in("id", toClose);
  return { studios: reads.length, firing: fire.map((r) => r.slug), filed, updated, resolved: toClose.length };
}
