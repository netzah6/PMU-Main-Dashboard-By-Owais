/* LTV guard (owner 12/28/2026, INBOX #311: "I want to make sure no clients
   stay behind... any client that we add will be there").

   Once a day, ONE Alerts box that names:
   1. Live clients with no payment on the LTV tab in the last GUARD_DAYS days
      (the tab = live Square from 2026 + sheet history, src/lib/ltv-live.ts).
      Left out on purpose: Financing status Paid Upfront / Grace / Paused /
      Need More Bookings / PPS (no payment due every month), and test rows.
   2. Square payments in the same window whose payer matches no client
      (any status) by name or email — money that sits on nobody.
   The box closes by itself when both lists are empty, and its text is
   refreshed each day while it stays open. Read only everywhere else. */
import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/onebox-insights";
import { makeFinancingMatcher } from "@/lib/financing-match";
import { isTestContact } from "@/lib/alerts";
import { getLtvLive, parseSheetDate } from "@/lib/ltv-live";

type Svc = ReturnType<typeof createServiceClient>;

export const GUARD_DAYS = 35;
const TYPE = "ltv_guard";
const KEY = "ltv-guard";
const NO_MONTHLY_PAY = /paid upfront|upfront|grace|paused|need more bookings|\bpps\b|\bppa\b|pay per/i;

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const usDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Los_Angeles" });

export type GuardResult = { live: number; behind: string[]; unmatched: number; skipped: number; filed: boolean; resolved: boolean; updated: boolean; error?: string };

export async function scanLtvGuard(svc: Svc, now = Date.now()): Promise<GuardResult> {
  const since = now - GUARD_DAYS * 86400_000;
  const [master, fin] = await Promise.all([
    fetchAllRows<{ data: Record<string, unknown> }>((a, b) => svc.from("clients_master").select("data").order("id").range(a, b)),
    svc.from("client_payments").select("client_name, payment_status, month"),
  ]);
  if (!master.length) return { live: 0, behind: [], unmatched: 0, skipped: 0, filed: false, resolved: false, updated: false, error: "Clients Master empty — skipped" };

  const live = await getLtvLive(svc, { fresh: true });
  if (live.warnings.some((w) => /isn't connected/i.test(w))) return { live: 0, behind: [], unmatched: 0, skipped: 0, filed: false, resolved: false, updated: false, error: "Square not connected — skipped" };
  const recent = live.rows.filter((r) => (parseSheetDate(r.Date) ?? r.ts) >= since);

  type Owner = { client_name: string; business: string; email: string; status: string };
  const owners: Owner[] = master.map((m) => ({
    client_name: String(m.data?.["Owner Full Name"] ?? "").trim(),
    business: String(m.data?.["Business Name"] ?? "").trim(),
    email: String(m.data?.["Email"] ?? "").trim().toLowerCase(),
    status: String(m.data?.["col_1"] ?? "").trim().toLowerCase(),
  })).filter((o) => o.client_name && !isTestContact(o.client_name));
  const byEmail = new Map(owners.filter((o) => o.email).map((o) => [o.email, o]));
  const ownerFor = makeFinancingMatcher(owners);

  // Who each recent payment belongs to.
  const paidBy = new Map<Owner, number>();
  const unmatched: typeof recent = [];
  for (const r of recent) {
    const o = (r.Email && byEmail.get(r.Email.toLowerCase())) || ownerFor(r["Full Name (On Payment)"], "");
    if (o) paidBy.set(o, (paidBy.get(o) ?? 0) + r.Amount);
    else if (r.Source === "Square") unmatched.push(r);
  }

  // Latest Financing status per client (newest month wins).
  type Fin = { client_name: string; payment_status: string | null; month: string | null };
  const finRows = ((fin.data ?? []) as Fin[]).sort((a, b) => String(b.month ?? "").localeCompare(String(a.month ?? "")));
  const finFor = makeFinancingMatcher(finRows);

  const behind: Array<{ o: Owner; note: string }> = [];
  let skipped = 0;
  const liveOwners = owners.filter((o) => o.status === "live");
  for (const o of liveOwners) {
    if (paidBy.has(o)) continue;
    const f = finFor(o.client_name, o.business);
    if (f && NO_MONTHLY_PAY.test(String(f.payment_status ?? ""))) { skipped++; continue; }
    behind.push({ o, note: f ? `Financing: ${f.payment_status || "no status"}` : "not on the Financing sheet" });
  }

  const lines: string[] = [];
  if (behind.length) {
    lines.push(`Live clients with no payment in the last ${GUARD_DAYS} days (${behind.length}):`);
    for (const b of behind.slice(0, 40)) lines.push(`• ${b.o.client_name}${b.o.business ? ` — ${b.o.business}` : ""} (${b.note})`);
    if (behind.length > 40) lines.push(`…and ${behind.length - 40} more`);
  }
  if (unmatched.length) {
    lines.push("", `Square payments that match no client by name or email (${unmatched.length}):`);
    for (const u of unmatched.slice(0, 25)) lines.push(`• ${u["Full Name (On Payment)"]} ${money(u.Amount)} on ${usDay(parseSheetDate(u.Date) ?? u.ts)}`);
    if (unmatched.length > 25) lines.push(`…and ${unmatched.length - 25} more`);
  }
  lines.push("", `Not counted on purpose: ${skipped} Live clients on upfront, Grace, paused, "need more bookings" or pay-per-visit. Zelle, PayPal and Fanbasis payments are not read live. Closes by itself when both lists are empty.`);

  const { data: open } = await svc.from("alerts").select("id, detail").eq("type", TYPE).eq("source_key", KEY).eq("status", "open").maybeSingle();
  const problem = behind.length > 0 || unmatched.length > 0;
  const title = `No client left behind: ${[behind.length ? `${behind.length} Live client${behind.length === 1 ? "" : "s"} with no payment in ${GUARD_DAYS} days` : "", unmatched.length ? `${unmatched.length} payment${unmatched.length === 1 ? "" : "s"} on no client` : ""].filter(Boolean).join(" · ")}`;
  const detail = lines.join("\n").slice(0, 2000);
  const meta = { behind: behind.map((b) => b.o.client_name), unmatched: unmatched.map((u) => ({ name: u["Full Name (On Payment)"], amount: u.Amount, date: u.Date })), skipped, days: GUARD_DAYS };

  if (!problem) {
    if (open) await svc.from("alerts").update({ status: "resolved", resolved_by: "system (every Live client paid / every payment has a client)", resolved_at: new Date().toISOString() }).eq("id", open.id);
    return { live: liveOwners.length, behind: [], unmatched: 0, skipped, filed: false, resolved: !!open, updated: false };
  }
  if (open) {
    if (open.detail !== detail) await svc.from("alerts").update({ title: title.slice(0, 300), detail, meta }).eq("id", open.id);
    return { live: liveOwners.length, behind: meta.behind, unmatched: unmatched.length, skipped, filed: false, resolved: false, updated: open.detail !== detail };
  }
  const { error } = await svc.from("alerts").insert({ type: TYPE, severity: "medium", title: title.slice(0, 300), detail, source_key: KEY, meta });
  return { live: liveOwners.length, behind: meta.behind, unmatched: unmatched.length, skipped, filed: !error, resolved: false, updated: false, error: error?.message };
}
