import type { createServiceClient } from "@/lib/supabase/server";
import { fileAlert } from "@/lib/alerts";
import { DECLINING_RED } from "@/lib/declining-tone";

/* Declining % alert (owner 12/02/2026): some artists move leads to the
   "Declining" stage when the lead did not really say no, and good-fit leads
   are given up. Checked 12/02 on 139 clients' latest reports: median 7.8%,
   top quarter ≥ 20%; declining more does NOT go with booking more (corr 0.04);
   in 3 high-decline accounts many declined leads had already picked a time.
   Rule (owner): ≥ 20% = red alert (talk to the artist), 15–19.9% = orange on
   the Reports tab only. Based on each Live client's LATEST report. */

type Svc = ReturnType<typeof createServiceClient>;
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
};

export async function scanHighDeclining(svc: Svc): Promise<{ checked: number; filed: number; updated: number; resolved: number; error?: string }> {
  const rows: Array<{ sheet_row: number; data: Record<string, unknown> }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("performance_tracking").select("sheet_row, data").order("sheet_row").range(from, from + 999);
    if (error) return { checked: 0, filed: 0, updated: 0, resolved: 0, error: error.message };
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const { data: prog, error: pErr } = await svc.from("client_program_rows").select("owner_name, business_name, client_status");
  if (pErr || !prog?.length) return { checked: 0, filed: 0, updated: 0, resolved: 0, error: pErr?.message ?? "no clients" };
  const live = new Map<string, string>();
  for (const p of prog as Array<{ owner_name: string | null; business_name: string | null; client_status: string | null }>) {
    if (String(p.client_status ?? "").trim().toLowerCase() === "live" && p.owner_name) live.set(p.owner_name.trim().toLowerCase(), String(p.business_name ?? "").trim());
  }
  if (!live.size) return { checked: 0, filed: 0, updated: 0, resolved: 0, error: "no live clients" };

  // Latest report per client = highest sheet row (new reports are appended).
  const latest = new Map<string, { row: number; data: Record<string, unknown> }>();
  for (const r of rows) {
    const k = String(r.data?.["Name"] ?? "").trim().toLowerCase();
    if (k && (!latest.has(k) || r.sheet_row > latest.get(k)!.row)) latest.set(k, { row: r.sheet_row, data: r.data });
  }

  const keep = new Set<string>();
  let checked = 0, filed = 0, updated = 0;
  for (const [k, r] of latest) {
    if (!live.has(k)) continue;
    const tl = num(r.data["Total Leads"]), td = num(r.data["Total Declining"]);
    let pct: number | null = tl && tl > 0 && td != null ? (td / tl) * 100 : null;
    if (pct == null) { const d = num(r.data["Declining %"]); pct = d == null ? null : d <= 1 ? d * 100 : d; }
    if (pct == null || !tl || tl < 30) continue; // too few leads to judge
    checked++;
    if (pct < DECLINING_RED) continue;
    const name = String(r.data["Name"] ?? "").trim();
    const biz = live.get(k) || name;
    const key = `declining:${k}`;
    keep.add(key);
    const p = Math.round(pct * 10) / 10;
    const title = `${name} (${biz}): ${p}% of leads moved to Declining — talk to the artist`;
    const detail = `Latest report (${String(r.data["Date"] ?? "")}): ${td ?? "?"} of ${tl} leads are in the Declining stage (${p}%). Normal is under 10%; 20% or more usually means good-fit leads are being given up. Talk with the artist: move a lead to Declining only when they clearly said no — not when they are slow, ask about price, or did not answer. Clears itself when a new report is under 20%.`;
    const meta = { owner: name, business: biz, pct: p, declining: td, leads: tl, report_row: r.row };
    const { data: open } = await svc.from("alerts").select("id").eq("type", "high_declining").eq("source_key", key).eq("status", "open").limit(1).maybeSingle();
    if (open) { await svc.from("alerts").update({ title, detail, meta }).eq("id", (open as { id: string }).id); updated++; continue; }
    if (await fileAlert(svc, { type: "high_declining", severity: "high", title, detail, source_key: key, meta, resurfaceAfterDays: 14 })) filed++;
  }
  const { data: openAll } = await svc.from("alerts").select("id, source_key").eq("type", "high_declining").eq("status", "open");
  const close = ((openAll ?? []) as Array<{ id: string; source_key: string }>).filter((a) => !keep.has(a.source_key)).map((a) => a.id);
  if (close.length) await svc.from("alerts").update({ status: "resolved", resolved_by: "system (declining under 20% or client not Live)", resolved_at: new Date().toISOString() }).in("id", close);
  return { checked, filed, updated, resolved: close.length };
}
