import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { saveDashboardReport } from "@/lib/report-rows";

// New coach report from the Reports tab → saved straight into the dashboard
// (owner 12/23/2026, #126: no Google sheet any more; the old sheet stays as a
// frozen backup). Booking % and Declining % are worked out here.
const FIELDS = [
  "Name", "Date", "Happy?", "Last Strategy?", "Deposits?", "Sessions Done?", "Call or Chat?",
  "Total Leads", "Total Declining", "Dashboard Organized?", "Call 2X In a Row?", "Call In 24/H?",
  "5-7 PM?", "3X Follow Ups?", "What’s the price?", "Follow Script?", "Action", "Notes",
];
const NUMERIC = new Set(["Sessions Done?", "Total Leads", "Total Declining"]);

export async function POST(req: NextRequest) {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { values?: Record<string, unknown> };
  const vals: Record<string, string | number> = {};
  for (const f of FIELDS) {
    const raw = body.values?.[f];
    if (raw == null || String(raw).trim() === "") continue;
    if (NUMERIC.has(f)) {
      const n = Number(String(raw).replace(/[,\s]/g, ""));
      if (!Number.isFinite(n)) return NextResponse.json({ error: `${f} must be a number` }, { status: 400 });
      vals[f] = n;
    } else vals[f] = String(raw).trim();
  }
  if (!vals["Name"] || !vals["Date"]) return NextResponse.json({ error: "Name and Date are required" }, { status: 400 });
  if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(vals["Date"]))) return NextResponse.json({ error: "Date must be MM/DD/YYYY" }, { status: 400 });

  // Saved in the dashboard only; the Google sheet is a frozen backup (#126).
  const svc = createServiceClient();
  const res = await saveDashboardReport({
    maxRow: async () => {
      const { data } = await svc.from("performance_tracking").select("sheet_row").not("sheet_row", "is", null)
        .order("sheet_row", { ascending: false }).limit(1).maybeSingle();
      return (data as { sheet_row: number } | null)?.sheet_row ?? null;
    },
    insert: async (row) => (await svc.from("performance_tracking").insert(row)).error,
  }, vals, user.email ?? null);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 500 });
  return NextResponse.json({ success: true, rowNumber: res.rowNumber });
}
