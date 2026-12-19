import type { SupabaseClient } from "@supabase/supabase-js";

/* Alerts tab box (owner yes 12/19/2026, Task 146): "Deposits not reaching
   the visit bills." Paula found it on 12/19: since 12/07, 0 of 141 paid
   deposits reached the billing view, because the copy step
   (refresh_ppa_facts) hits its time limit every run.

   Opens when:
     - paid deposits of known clients from YESTERDAY or the day before are
       missing from the billing view (today is left out: the copy runs every
       3 hours, so today's newest deposits can be missing for a while), or
     - the last recorded run of the copy step failed.
   Shows: how many are missing (since the oldest missing day), the oldest
   missing day, the last good run. Closes by itself when both are clear.
   Facts only (owner rule 12/19): the box never says who, when or how to
   charge, and nothing here touches automatic charging. Team dashboard only. */

type Svc = SupabaseClient;
export const FACTS_RUN_KEY = "ppa_facts_refresh";
export type FactsRun = { lastOkAt?: string; lastErrorAt?: string; lastError?: string; lastSource?: string };
export type GapDay = { day: string; deposits: number; missing: number };

/** Run the copy step and record how it went (every caller goes through here). */
export async function refreshPpaFacts(svc: Svc, source: string): Promise<string | null> {
  const { error } = await svc.rpc("refresh_ppa_facts");
  try {
    const { data } = await svc.from("app_settings").select("value").eq("key", FACTS_RUN_KEY).maybeSingle();
    const prev = (data?.value ?? {}) as FactsRun;
    const now = new Date().toISOString();
    const next: FactsRun = error
      ? { ...prev, lastErrorAt: now, lastError: error.message.slice(0, 300), lastSource: source }
      : { ...prev, lastOkAt: now, lastSource: source };
    await svc.from("app_settings").upsert({ key: FACTS_RUN_KEY, value: next, updated_at: now });
  } catch { /* the record never blocks the copy */ }
  return error ? error.message : null;
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const usDay = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const usTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " Pacific";

export type FactsVerdict = { open: boolean; recentMissing: number; totalMissing: number; oldestMissing: string | null; lastGoodDeposit: string | null; failing: boolean };
export function factsVerdict(days: GapDay[], run: FactsRun, today: string): FactsVerdict {
  const recent = days.filter((d) => d.day >= addDays(today, -2) && d.day <= addDays(today, -1));
  const recentMissing = recent.reduce((s, d) => s + d.missing, 0);
  const missingDays = days.filter((d) => d.missing > 0);
  const oldestMissing = missingDays[0]?.day ?? null;
  const totalMissing = missingDays.reduce((s, d) => s + d.missing, 0);
  const full = days.filter((d) => d.deposits > 0 && d.missing === 0 && (!oldestMissing || d.day < oldestMissing));
  const failing = !!run.lastErrorAt && (!run.lastOkAt || run.lastErrorAt > run.lastOkAt);
  return { open: recentMissing > 0 || failing, recentMissing, totalMissing, oldestMissing, lastGoodDeposit: full.at(-1)?.day ?? null, failing };
}

export function factsText(v: FactsVerdict, run: FactsRun): { title: string; detail: string } {
  const title = v.totalMissing
    ? `${v.totalMissing} paid deposits are not on the visit bills (since ${usDay(v.oldestMissing!)})`
    : "The step that copies deposits to the visit bills is failing";
  const lines = [
    v.totalMissing ? `Missing from the billing view: ${v.totalMissing} paid deposits, the oldest from ${usDay(v.oldestMissing!)}. ${v.recentMissing} of them are from the last 2 days.` : "No deposit is missing yet.",
    `Last good copy run: ${run.lastOkAt ? usTime(run.lastOkAt) : "not recorded yet"}${v.lastGoodDeposit ? ` · the newest day fully on the bills: ${usDay(v.lastGoodDeposit)}` : ""}`,
    v.failing ? `Last run failed ${usTime(run.lastErrorAt!)}: ${run.lastError ?? "error"}` : "",
    "",
    "Visits from these deposits do not show on the PPS Billing tab until the copy works again. This box closes by itself when nothing is missing and the copy runs without error.",
  ];
  return { title, detail: lines.filter((l, i) => l !== "" || i === 3).join("\n") };
}

export async function syncPpaFactsAlert(svc: Svc, opts: { dry?: boolean } = {}): Promise<{ verdict: FactsVerdict; run: FactsRun; action: string }> {
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await svc.rpc("ppa_facts_gap", { p_since: addDays(today, -60) });
  if (error) throw new Error(error.message);
  const days = ((data ?? []) as Array<{ day: string; deposits: number; missing: number }>).map((d) => ({ day: String(d.day).slice(0, 10), deposits: Number(d.deposits), missing: Number(d.missing) }));
  const { data: rs } = await svc.from("app_settings").select("value").eq("key", FACTS_RUN_KEY).maybeSingle();
  const run = (rs?.value ?? {}) as FactsRun;
  const verdict = factsVerdict(days, run, today);
  if (opts.dry) return { verdict, run, action: verdict.open ? "would open / update" : "would close" };
  const KEY = "ppa_facts:copy";
  const { data: open } = await svc.from("alerts").select("id").eq("type", "ppa_facts_gap").eq("source_key", KEY).eq("status", "open").maybeSingle();
  if (!verdict.open) {
    if (open) { await svc.from("alerts").update({ status: "resolved", resolved_by: "system (deposits reach the bills again)", resolved_at: new Date().toISOString() }).eq("id", open.id); return { verdict, run, action: "closed" }; }
    return { verdict, run, action: "none" };
  }
  const { title, detail } = factsText(verdict, run);
  const meta = { missing: verdict.totalMissing, recent_missing: verdict.recentMissing, oldest_missing: verdict.oldestMissing, last_ok_at: run.lastOkAt ?? null, failing: verdict.failing };
  if (open) { await svc.from("alerts").update({ title, detail, meta }).eq("id", open.id); return { verdict, run, action: "updated" }; }
  const { data: last } = await svc.from("alerts").select("muted").eq("type", "ppa_facts_gap").eq("source_key", KEY).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (last?.muted) return { verdict, run, action: "muted" };
  await svc.from("alerts").insert({ type: "ppa_facts_gap", severity: "high", title, detail, source_key: KEY, meta });
  return { verdict, run, action: "opened" };
}
