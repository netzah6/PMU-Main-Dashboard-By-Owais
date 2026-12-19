import type { SupabaseClient } from "@supabase/supabase-js";
import { getPpaRoster } from "@/lib/ppa";

/* Alerts tab box (owner yes 12/19/2026, Task 145): "Pay-per-appointment
   client on the sheet but missing from the billing tab." Paula found it by
   hand on 12/19: 66 PPS rows on the money sheet, 56 on the PPS Billing tab.
   9 were left out by design (4 Onboarding, 5 Offboarded); the real gap was
   Jhon-Jhon, whose sheet name did not match the client list.

   The box: a PPS row on the money sheet that matches NO client on the
   client list (by owner name, or the name in brackets) → the billing tab
   does not show her and her visits are not billed. Closes when names match.
   Left out by design: Onboarding and Offboarded clients (they match, the tab
   hides them on purpose).
   NOT a box (checked 12/19): "Live but no start date saved". The tab bills
   from June when no start date is saved, so that is normal; 6 such Live
   clients on 12/19 had no finished visit yet, or the visit was already on
   the tab ready to charge.
   Team dashboard only. No texts, no emails, nothing charged. */

type Svc = SupabaseClient;
export type Gap = { kind: "name"; key: string; title: string; detail: string; meta: Record<string, unknown> };
const keyOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function gapsFrom(roster: { missingFromMaster: string[] }): Gap[] {
  const out: Gap[] = [];
  for (const name of roster.missingFromMaster) {
    out.push({
      kind: "name", key: `pps_gap:name:${keyOf(name)}`,
      title: `${name}: on the money sheet as pay-per-appointment, missing from the billing tab`,
      detail: `The money sheet has "${name}" as PPS, but no client on the client list has that owner name, so the billing tab does not show her and her visits are not billed.\n\nWhat to do: write the client-list owner name in brackets after her name on the money sheet (like "Ah Ra Cho (Estee Cho)"), or fix the name on the client list. This box closes by itself when the names match.`,
      meta: { sheet_name: name },
    });
  }
  return out;
}

export async function syncPpsBillingGapAlerts(svc: Svc, opts: { dry?: boolean } = {}): Promise<{ gaps: Gap[]; opened: number; updated: number; closed: number }> {
  const roster = await getPpaRoster();
  const gaps = gapsFrom(roster);
  let opened = 0, updated = 0, closed = 0;
  if (opts.dry) return { gaps, opened, updated, closed };
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "pps_billing_gap").eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: number; source_key: string }>).map((a) => [a.source_key, a.id]));
  const seen = new Set<string>();
  for (const g of gaps) {
    seen.add(g.key);
    const id = openByKey.get(g.key);
    if (id) { await svc.from("alerts").update({ title: g.title, detail: g.detail, meta: g.meta }).eq("id", id); updated++; continue; }
    const { data: last } = await svc.from("alerts").select("muted").eq("type", "pps_billing_gap").eq("source_key", g.key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.muted) continue;
    const { error } = await svc.from("alerts").insert({ type: "pps_billing_gap", severity: "high", title: g.title, detail: g.detail, source_key: g.key, meta: g.meta });
    if (!error) opened++;
  }
  for (const [key, id] of openByKey) {
    if (seen.has(key)) continue;
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (names match now — she is on the billing tab)", resolved_at: new Date().toISOString() }).eq("id", id);
    closed++;
  }
  return { gaps, opened, updated, closed };
}
