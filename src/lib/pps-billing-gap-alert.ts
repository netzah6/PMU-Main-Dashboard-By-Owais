import type { SupabaseClient } from "@supabase/supabase-js";
import { getSheetsClient, getTabNames } from "@/lib/sheets";
import { pickLatestMonthTab, mapColumns, isSkipRow, FINANCING_SHEET_ID } from "@/lib/payments";
import { makeFinancingMatcher } from "@/lib/financing-match";
import { normalizeOwnerKey } from "@/lib/normalizers";

/* Alerts tab box "Pay-per-appointment client missing from billing"
   (Task 145, turned around 12/31/2026 by owner order, INBOX 412/413).

   Owner's words: bring this box "only if there is a client in the dashboard
   but you don't see him on the financing Google Sheet. But not opposite."
   The Clients Master sheet is not used any more; only the dashboard and the
   money sheet "Financing - PMU Bookings On Demand 2026" count.

   One box per pay-per-appointment client ON THE DASHBOARD who has NO row on
   the money sheet's latest month tab (read live from the sheet, not the
   database copy). With no row there, nobody bills her visits.
   Pay-per-appointment on the dashboard = program "V3" on her client row, or
   marked pay-per-appointment in the billing tab's settings.
   Counted: Live and Paused clients. Left out on purpose (same as before):
   Onboarding and Offboarded clients, and rows with no owner name.
   A name on the money sheet with no dashboard client gets NO box (owner).
   Names are matched with every alias on both sides ("Ah Ra Cho (Estee Cho)",
   nicknames in brackets, partners on one row).
   Team dashboard only. No texts, no emails, nothing charged. */

type Svc = SupabaseClient;
export type DashClient = { owner: string; business: string; status: string; version: string };
export type Gap = { kind: "missing"; key: string; title: string; detail: string; meta: Record<string, unknown> };
const keyOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Pay-per-appointment client on the dashboard, in the counted statuses. */
export function counted(c: DashClient, ppaKeys: Set<string>): boolean {
  if (!c.owner.trim()) return false;
  if (c.status !== "live" && c.status !== "paused") return false;
  return /v3/i.test(c.version) || ppaKeys.has(c.owner.trim().toLowerCase()) || ppaKeys.has(normalizeOwnerKey(c.owner));
}

export function gapsFrom(clients: DashClient[], ppaKeys: Set<string>, sheetNames: string[], tab: string): Gap[] {
  const match = makeFinancingMatcher(sheetNames.map((client_name) => ({ client_name })));
  const out: Gap[] = [];
  const seen = new Set<string>();
  for (const c of clients) {
    if (!counted(c, ppaKeys)) continue;
    const key = `pps_gap:missing:${keyOf(c.owner)}`;
    if (seen.has(key) || match(c.owner, c.business)) continue;
    seen.add(key);
    const who = c.business ? `${c.owner} (${c.business})` : c.owner;
    out.push({
      kind: "missing", key,
      title: `${who}: pay-per-appointment client on the dashboard, missing from the money sheet`,
      detail: `${who} is a ${c.status === "paused" ? "Paused" : "Live"} pay-per-appointment client on the dashboard, but the money sheet ("${tab}" tab) has no row for her, so her visits are not billed.\n\nWhat to do: add her row on the money sheet, or fix the name there so it matches the dashboard. This box closes by itself when her row is found.`,
      meta: { owner: c.owner, business: c.business, status: c.status, version: c.version, tab },
    });
  }
  return out;
}

async function loadSheetNames(): Promise<{ tab: string; names: string[] }> {
  const tab = pickLatestMonthTab(await getTabNames(FINANCING_SHEET_ID));
  if (!tab) throw new Error("money sheet: no month tab found");
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: FINANCING_SHEET_ID, range: `'${tab}'!A1:H1000`, valueRenderOption: "UNFORMATTED_VALUE" });
  const rows = (res.data.values ?? []) as string[][];
  const cols = mapColumns(rows);
  if (!cols) throw new Error(`money sheet: no header row in "${tab}"`);
  const names: string[] = [];
  for (let i = cols.headerRow + 1; i < rows.length; i++) {
    const n = String(rows[i]?.[cols.name] ?? "").trim();
    if (!isSkipRow(n)) names.push(n);
  }
  // A near-empty read means the sheet did not load; never open boxes for everyone.
  if (names.length < 20) throw new Error(`money sheet: only ${names.length} names on "${tab}"`);
  return { tab, names };
}

export async function syncPpsBillingGapAlerts(svc: Svc, opts: { dry?: boolean } = {}): Promise<{ gaps: Gap[]; counted: number; opened: number; updated: number; closed: number }> {
  const [{ tab, names }, { data: cm, error: cmErr }, { data: cfg }] = await Promise.all([
    loadSheetNames(),
    svc.from("clients_master").select("data"),
    svc.from("ppa_config").select("owner_key, is_ppa"),
  ]);
  if (cmErr) throw new Error(`client list: ${cmErr.message}`);
  const ppaKeys = new Set(((cfg ?? []) as Array<{ owner_key: string; is_ppa: boolean }>).filter((r) => r.is_ppa).map((r) => r.owner_key));
  const clients: DashClient[] = ((cm ?? []) as Array<{ data: Record<string, unknown> }>).map(({ data: d }) => ({
    owner: String(d?.["Owner Full Name"] ?? "").trim(),
    business: String(d?.["Business Name"] ?? "").trim(),
    status: String(d?.["col_1"] ?? "").trim().toLowerCase(),
    version: String(d?.["Version"] ?? ""),
  }));
  const gaps = gapsFrom(clients, ppaKeys, names, tab);
  const countedN = clients.filter((c) => counted(c, ppaKeys)).length;
  let opened = 0, updated = 0, closed = 0;
  if (opts.dry) return { gaps, counted: countedN, opened, updated, closed };
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "pps_billing_gap").eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: string; source_key: string }>).map((a) => [a.source_key, a.id]));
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
    // Old-style boxes ("on the money sheet, no dashboard client") close here too: owner 12/31 said no box that way.
    const why = key.startsWith("pps_gap:missing:") ? "system (her row is on the money sheet now)" : "system (owner 12/31: no box for a money-sheet name without a dashboard client)";
    await svc.from("alerts").update({ status: "resolved", resolved_by: why, resolved_at: new Date().toISOString() }).eq("id", id);
    closed++;
  }
  return { gaps, counted: countedN, opened, updated, closed };
}
