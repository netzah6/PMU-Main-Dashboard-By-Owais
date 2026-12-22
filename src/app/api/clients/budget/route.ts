import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { cplByRow, noSheetOn } from "@/lib/ad-cpl";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Daily budget chip on the client profile (owner 12/22/2026, INBOX #56).
   Same number and same rules as the Performance tab's Daily Budget column:
   Facebook's nightly read (our campaigns that are Active now or spent in the
   last 7 days, summed) when it has the client; the sheet's number only where
   the Performance tab still shows it; nothing (null → "—") otherwise. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const row = Number(req.nextUrl.searchParams.get("row"));
  if (!Number.isFinite(row) || row <= 0) return NextResponse.json({ budget: null, source: null });
  try {
    const svc = createServiceClient();
    const f = (await cplByRow(svc)).get(row);
    if (f?.connected === false) return NextResponse.json({ budget: null, source: null, why: f.why.camp ?? "no Facebook ad account" });
    if (f?.camp) return NextResponse.json({ budget: f.camp.budget, source: "facebook", paused: f.camp.paused, campaigns: f.camp.campaigns.filter((c) => c.active || (c.spent ?? 0) > 0).length });
    if (noSheetOn()) return NextResponse.json({ budget: null, source: null, why: f?.why.camp ?? "Facebook has no budget for this client" });
    const { data } = await svc.from("performance_overview").select("daily_budget").eq("sheet_row", row).maybeSingle();
    const n = Number(String((data as { daily_budget?: unknown } | null)?.daily_budget ?? "").replace(/[$,\s]/g, ""));
    return NextResponse.json(Number.isFinite(n) && n > 0 ? { budget: n, source: "sheet" } : { budget: null, source: null });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
