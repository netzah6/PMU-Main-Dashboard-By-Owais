import type { SupabaseClient } from "@supabase/supabase-js";
import { getPriceHead } from "@/lib/price-head";

/* ── 💲 "Booking page shows no price" (owner 01/01/2027, INBOX 460) ──
   The price test ended with "keep the price shown": every visitor of a
   studio in the 3 price groups sees the price header. Each lead who reaches
   the booking page is marked price "k" (header shown) or "n" (no known
   price for her area, so today's title, as before).

   One box (DB only, every alerts run) when a studio that was in the test
   (had test leads in the 14 days before the end) has a lead from the last
   24 hours who picked a time but is NOT marked "k" or "n": her page ran
   without the price header. Test leads (Test, Ignore) are left out. It
   closes by itself when no such lead is left in the last 24 hours. No box
   while the test runs again or before the switch says "kept". */
const TYPE = "price_kept";
const KEY = "price_kept";
const DAY = 86400_000;
type Svc = SupabaseClient;

export type PkRead = { kept: boolean; studios: number; checked: number; missing: { slug: string; n: number }[] };

/** Pure rule: a lead's mark is fine when the page ran the kept price. */
export const pkMarkOk = (price: unknown) => price === "k" || price === "n";
export const pkFires = (r: PkRead) => r.kept && r.missing.length > 0;

export async function readPriceKept(svc: Svc, now = Date.now()): Promise<PkRead> {
  const s = await getPriceHead(svc);
  if (s.on || s.kept !== "p" || !s.endedAt) return { kept: false, studios: 0, checked: 0, missing: [] };
  const end = Date.parse(s.endedAt);
  const inTest = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("onebox_leads").select("slug")
      .gte("created_at", new Date(end - 14 * DAY).toISOString()).lt("created_at", s.endedAt)
      .in("answers->>price", ["a", "p"]).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) inTest.add(String(r.slug));
    if (!data || data.length < 1000) break;
  }
  // Pages cache for about a minute: start 10 minutes after the switch.
  const since = new Date(Math.max(end + 10 * 60_000, now - DAY)).toISOString();
  const { data: leads, error } = await svc.from("onebox_leads").select("slug, full_name, answers")
    .gte("created_at", since).not("picked_time_at", "is", null).in("slug", [...inTest].length ? [...inTest] : ["-"]);
  if (error) throw new Error(error.message);
  const by = new Map<string, number>();
  let checked = 0;
  for (const l of (leads ?? []) as { slug: string; full_name: string | null; answers: { price?: string } | null }[]) {
    if (/\b(test|ignore)\b/i.test(l.full_name ?? "")) continue;
    checked++;
    if (!pkMarkOk(l.answers?.price)) by.set(l.slug, (by.get(l.slug) ?? 0) + 1);
  }
  return { kept: true, studios: inTest.size, checked, missing: [...by].map(([slug, n]) => ({ slug, n })).sort((a, b) => b.n - a.n) };
}

function card(r: PkRead) {
  const total = r.missing.reduce((a, m) => a + m.n, 0);
  const top = r.missing.slice(0, 5).map((m) => `${m.slug} (${m.n})`).join(", ");
  return {
    title: "Booking page shown without the price",
    detail: `The owner ended the price test on 01/01/2027 and kept the price shown for everyone. In the last 24 hours ${total} lead${total === 1 ? "" : "s"} who picked a time saw the page WITHOUT the price header, in ${r.missing.length} studio${r.missing.length === 1 ? "" : "s"}: ${top}. Check the price test switch (kept "p") and the studio's page. This box closes by itself when every new lead sees the price.`,
    meta: { checked: r.checked, studios: r.studios, missing: r.missing },
  };
}

export async function scanPriceKept(svc: Svc, opts: { dry?: boolean } = {}): Promise<PkRead & { filed: number; updated: number; resolved: number }> {
  const r = await readPriceKept(svc);
  if (opts.dry) return { ...r, filed: 0, updated: 0, resolved: 0 };
  const { data: open, error } = await svc.from("alerts").select("id, detail").eq("type", TYPE).eq("source_key", KEY).eq("status", "open");
  if (error) throw new Error(error.message);
  const cur = (open ?? [])[0] as { id: string; detail: string | null } | undefined;
  if (pkFires(r)) {
    const c = card(r);
    if (cur) {
      if (cur.detail === c.detail) return { ...r, filed: 0, updated: 0, resolved: 0 };
      await svc.from("alerts").update({ title: c.title, detail: c.detail, meta: c.meta }).eq("id", cur.id);
      return { ...r, filed: 0, updated: 1, resolved: 0 };
    }
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", KEY).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twin?.muted) return { ...r, filed: 0, updated: 0, resolved: 0 };
    const { error: e } = await svc.from("alerts").insert({ type: TYPE, severity: "high", title: c.title, detail: c.detail, source_key: KEY, meta: c.meta });
    return { ...r, filed: e ? 0 : 1, updated: 0, resolved: 0 };
  }
  const ids = ((open ?? []) as { id: string }[]).map((o) => o.id);
  if (ids.length) await svc.from("alerts").update({ status: "resolved", resolved_by: "system (every new lead sees the price)", resolved_at: new Date().toISOString() }).in("id", ids);
  return { ...r, filed: 0, updated: 0, resolved: ids.length };
}
