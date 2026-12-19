import type { SupabaseClient } from "@supabase/supabase-js";

/* Leads who left before the email step (owner 12/18/2026, Task 135).
   The booking page sends them to GHL at the phone step (since 10/26, so
   quitters still get the AI), but onebox_leads only saves a FINISHED form —
   so their lead and a later deposit in the AI chat never reached the
   dashboard (805 of 7,118 page leads in 30 days; 10 paid).
   Two switches in app_settings "partial_leads", both OFF until the owner
   says yes (his numbers change: leads go up ~11%, deposits per 100 leads go
   down a little):
     save  — keep a copy of every phone-step lead in onebox_partial_leads
     count — the Performance ad rows count them (lead + later deposit)  */
export const PARTIAL_KEY = "partial_leads";
export type PartialSwitch = { save: boolean; count: boolean };

export async function partialSwitch(svc: SupabaseClient): Promise<PartialSwitch> {
  const { data } = await svc.from("app_settings").select("value").eq("key", PARTIAL_KEY).maybeSingle();
  const v = (data?.value ?? {}) as Record<string, unknown>;
  return { save: v.save === true, count: v.count === true };
}

/* Ad click data from the page URL + cookies, the same shape onebox_leads.click has. */
export function clickFrom(pageUrl: string, fbc: string, fbp: string, fbclid: string, ua: string): Record<string, string> {
  const click: Record<string, string> = {};
  if (fbc) click.fbc = fbc.slice(0, 600);
  if (fbp) click.fbp = fbp.slice(0, 200);
  if (fbclid) click.fbclid = fbclid;
  try {
    const u = new URL(pageUrl);
    let n = 0;
    for (const [k, v] of u.searchParams) {
      if (n >= 15) break;
      if (/^(utm_[a-z]+|h_ad_id|ad_id|adset_id|campaign_id|ad_name|adset_name|campaign_name|placement|site_source_name)$/i.test(k) && v) {
        click[k.toLowerCase()] = v.slice(0, 200); n++;
      }
    }
    click.page = (u.origin + u.pathname).slice(0, 300);
  } catch { /* no usable page URL */ }
  if (ua) click.ua = ua.slice(0, 400);
  click.at = new Date().toISOString();
  return click;
}

/* Only phone-step leads with no finished form at the same page (by phone):
   a finished form always wins, so nobody is counted twice. */
export function onlyUnfinished<T extends { phone: string | null }>(partials: T[], finished: { phone: string | null }[]): T[] {
  const d10 = (p: string | null) => String(p ?? "").replace(/\D/g, "").slice(-10);
  const have = new Set(finished.map((f) => d10(f.phone)).filter(Boolean));
  return partials.filter((p) => d10(p.phone) && !have.has(d10(p.phone)));
}

/* Her FIRST ad click (Task 135b, owner yes 12/19/2026): the page remembers the first visit that came from
   an ad (in her browser, per studio, 28 days) and sends it with the form when the visit she fills it on
   did NOT come from an ad. Only the ad numbers are kept, as first_utm_*. */
export function firstAdFrom(firstAdUrl: unknown, firstAt?: unknown): Record<string, string> {
  try {
    const u = new URL(String(firstAdUrl ?? ""));
    const g = (k: string) => (u.searchParams.get(k) ?? "").trim();
    if (!/^\d{6,25}$/.test(g("utm_content"))) return {};
    const out: Record<string, string> = { first_utm_content: g("utm_content") };
    if (/^\d{6,25}$/.test(g("utm_term"))) out.first_utm_term = g("utm_term");
    if (/^\d{6,25}$/.test(g("utm_campaign"))) out.first_utm_campaign = g("utm_campaign");
    if (g("utm_source")) out.first_utm_source = g("utm_source").slice(0, 40);
    const t = Number(firstAt);
    if (Number.isFinite(t) && t > 0) out.first_at = new Date(t).toISOString();
    return out;
  } catch { return {}; }
}
