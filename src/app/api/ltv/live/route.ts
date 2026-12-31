import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/onebox-insights";
import { normalizeOwnerKey } from "@/lib/normalizers";
import { clientsFrom, getLtvLive, monthTotals, parseSheetDate } from "@/lib/ltv-live";
import { ppaFromStart } from "@/lib/ltv-ppa-start";

export const fetchCache = "force-no-store";
export const maxDuration = 120;

/* LTV tab from the real payments (owner 12/28/2026, INBOX #309). Admin only.
   Read only: Square + the dashboard's own tables; the Google Sheet is never
   written. ?fresh=1 skips the 15-minute copy. See src/lib/ltv-live.ts. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const svc = createServiceClient();
  try {
    const live = await getLtvLive(svc, { fresh: req.nextUrl.searchParams.get("fresh") === "1" });

    // Old view, for the side-by-side check: every sheet row as the tab used to show it.
    const sheet = await fetchAllRows<{ data: Record<string, unknown> }>((a, b) =>
      svc.from("ltv_sheet1").select("data").order("id").range(a, b));
    const oldByMonth = new Map<string, number>();
    let oldTotal = 0;
    for (const { data: d } of sheet) {
      const amt = parseFloat(String(d?.["Amount"] ?? "").replace(/[^0-9.\-]/g, "")) || 0;
      oldTotal += amt;
      const ts = parseSheetDate(d?.["Date"]);
      if (ts == null) continue;
      const m = new Date(ts).toISOString().slice(0, 7);
      oldByMonth.set(m, (oldByMonth.get(m) ?? 0) + amt);
    }
    const newByMonth = monthTotals(live.rows);
    const months = [...new Set([...oldByMonth.keys(), ...newByMonth.keys()])].filter((m) => m >= "2025-07").sort().reverse();
    const compare = months.map((m) => ({ month: m, old: Math.round(oldByMonth.get(m) ?? 0), real: Math.round(newByMonth.get(m) ?? 0) }));

    // The sheet's Summary still gives the "signed up" names and the owner's goal inputs.
    const summary = await fetchAllRows<{ data: Record<string, unknown> }>((a, b) =>
      svc.from("ltv_sheet2").select("data").order("id").range(a, b));
    const signedByName = new Map<string, string>();
    let inputs: Record<string, unknown> = {};
    for (const { data: d } of summary) {
      const k = normalizeOwnerKey(d?.["(Name On Payment)"]);
      const s = String(d?.["(Name on Signed Up)"] ?? "").trim();
      if (k && s) signedByName.set(k, s);
      if (Number(d?.["row_number"]) === 2) inputs = { goal: d["Goal"], adSpent: d["Ad Spent"] };
    }
    const clients = clientsFrom(live.rows, signedByName);
    const total = live.rows.reduce((s, r) => s + r.Amount, 0);
    // "Started as pay per appointment" group (owner 12/28/2026, INBOX #313).
    const ppa = await ppaFromStart(svc, live.rows);
    const ppaStart = { byName: Object.fromEntries(ppa.byName), noPayment: ppa.noPayment };

    return NextResponse.json({
      builtAt: live.builtAt, cutoff: live.cutoff, warnings: live.warnings, counts: live.counts,
      rows: live.rows.map((r) => { const o: Record<string, unknown> = { ...r }; delete o.ts; delete o.origin; return o; }),
      clients, total, oldTotal, compare, inputs, ppaStart,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
