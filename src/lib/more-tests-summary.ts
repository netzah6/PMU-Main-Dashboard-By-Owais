import type { SupabaseClient } from "@supabase/supabase-js";

/* Funnels tab, B2C A/B tests (owner 12/27/2026, INBOX #272: "Are there any
   more A/B testings that are missing?"). Read-only counts for the running
   tests that had no card. Nothing here changes a test. */

const chunks = <T,>(a: T[], n = 200): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Contact ids that paid on the funnel after a given time (paid_at stamp), per contact. */
async function paidAfter(svc: SupabaseClient, after: Map<string, number>): Promise<Set<string>> {
  const out = new Set<string>();
  for (const ids of chunks([...after.keys()])) {
    const { data, error } = await svc.from("onebox_leads").select("ghl_contact_id, paid_at").in("ghl_contact_id", ids).not("paid_at", "is", null);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      const t = after.get(String(r.ghl_contact_id));
      if (t != null && Date.parse(String(r.paid_at)) > t) out.add(String(r.ghl_contact_id));
    }
  }
  return out;
}

/* ── "Later" leads check-back (lib/later-leads, owner yes 12/10, ON 12/18) ──
   Half of the "later" leads get ONE check-back text on the day they named
   (arm "text"), half get nothing (arm "hold"). Only the fair halves count:
   text = booked in CloseBot, hold = recorded only. Leads where CloseBot
   already had something planned ("planned") are left alone on both sides. */
export type LaterSide = { leads: number; due: number; paid: number };
export type LaterSummary = { since: string | null; on: boolean; text: LaterSide; hold: LaterSide };
type LaterEntry = { at: string; arm: string; result: string; stage: string; sendAt?: string; contactId: string };
export async function laterLeadsSummary(svc: SupabaseClient): Promise<LaterSummary> {
  const [{ data: sw }, { data: log }] = await Promise.all([
    svc.from("app_settings").select("value").eq("key", "later_leads").maybeSingle(),
    svc.from("app_settings").select("value").eq("key", "later_leads_log").maybeSingle(),
  ]);
  const entries = (((log?.value ?? {}) as { entries?: LaterEntry[] }).entries ?? []).filter((e) => e.stage === "first");
  const fair = entries.filter((e) => (e.arm === "text" && e.result === "booked") || (e.arm === "hold" && e.result === "hold"));
  const firstAt = new Map<string, number>();
  for (const e of fair) { const t = Date.parse(e.at); if (!firstAt.has(e.contactId) || t < (firstAt.get(e.contactId) as number)) firstAt.set(e.contactId, t); }
  const paid = await paidAfter(svc, firstAt);
  const now = Date.now();
  const side = (arm: "text" | "hold"): LaterSide => {
    const r = fair.filter((e) => e.arm === arm);
    const ids = new Set(r.map((e) => e.contactId));
    return { leads: ids.size, due: r.filter((e) => e.sendAt && Date.parse(e.sendAt) <= now).length, paid: [...ids].filter((id) => paid.has(id)).length };
  };
  const since = entries.length ? entries.reduce((m, e) => (e.at < m ? e.at : m), entries[0].at) : null;
  return { since, on: ((sw?.value ?? {}) as { on?: boolean }).on === true, text: side("text"), hold: side("hold") };
}

/* ── Win-back offer pilot (lib/old-lead-offer, owner yes 12/16) ──────────────
   Old leads who never booked get text 1 (+ text 2 next studio day). No second
   side: a pilot. Booked = an appointment added after text 1 (synced copy). */
export type WinbackSummary = { since: string | null; studiosOn: number; text1: number; text2: number; booked: number; paid: number };
export async function winbackPilotSummary(svc: SupabaseClient): Promise<WinbackSummary> {
  const { data: sw } = await svc.from("app_settings").select("value").eq("key", "old_lead_offer").maybeSingle();
  const studios = ((sw?.value ?? {}) as { studios?: Record<string, { on?: boolean }> }).studios ?? {};
  const rows: { location_id: string; contact_id: string; text1_at: string | null; text2_at: string | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("old_lead_offer_people").select("location_id, contact_id, text1_at, text2_at").not("text1_at", "is", null).range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const t1 = new Map(rows.map((r) => [r.contact_id, Date.parse(r.text1_at as string)]));
  const paid = await paidAfter(svc, t1);
  const booked = new Set<string>();
  for (const ids of chunks([...t1.keys()])) {
    const { data, error } = await svc.from("ghl_appointments").select("contact_id, status, raw").in("contact_id", ids);
    if (error) throw new Error(error.message);
    for (const a of data ?? []) {
      const added = Date.parse(String((a.raw as { dateAdded?: string } | null)?.dateAdded ?? ""));
      if (Number.isFinite(added) && added > (t1.get(String(a.contact_id)) ?? Infinity) && !/cancel/i.test(String(a.status ?? ""))) booked.add(String(a.contact_id));
    }
  }
  const since = rows.length ? rows.reduce((m, r) => ((r.text1_at as string) < m ? (r.text1_at as string) : m), rows[0].text1_at as string) : null;
  return { since, studiosOn: Object.values(studios).filter((s) => s.on).length, text1: rows.length, text2: rows.filter((r) => r.text2_at).length, booked: booked.size, paid: paid.size };
}

/* ── "3 times" AI test (Task 113, owner yes, live 12/20/2026 18:02 UTC) ──────
   Main AI: contact id FIRST character 0–8, a–k, A–K → side B ("times-b":
   3 open times straight away, pick → pay link with her time filled in);
   else side A (today's way: morning or afternoon first). Counted on the same
   leads as the sales-words test (words_ab_results, filled hourly from the
   live chats), since the two splits sit on the same step. */
export const TIMES_AB_START = "2026-12-20T18:02:00Z";
export const timesSide = (contactId: string): "a" | "b" => (/^[0-8a-kA-K]/.test(contactId) ? "b" : "a");
export type TimesSide = { leads: number; offer: number; booked: number; paid: number };
export type TimesSummary = { since: string; a: TimesSide; b: TimesSide };
export async function timesAbSummary(svc: SupabaseClient): Promise<TimesSummary> {
  const rows: { contact_id: string; offer_made: boolean | null; booked: boolean | null; paid: boolean | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("words_ab_results").select("contact_id, offer_made, booked, paid").gte("entered_at", TIMES_AB_START).order("contact_id").range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const side = (s: "a" | "b"): TimesSide => {
    const r = rows.filter((x) => timesSide(x.contact_id) === s);
    return { leads: r.length, offer: r.filter((x) => x.offer_made).length, booked: r.filter((x) => x.booked).length, paid: r.filter((x) => x.paid).length };
  };
  return { since: TIMES_AB_START, a: side("a"), b: side("b") };
}
