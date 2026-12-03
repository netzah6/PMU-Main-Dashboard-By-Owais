import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { fillPpaFinance } from "@/lib/ppa-finance-fill";
import { getAuth } from "@/lib/ppa";

export const maxDuration = 120;

// Daily: fills column E (USD) of the "PPA" rows in the Financing sheet's
// current and previous month tabs with what the dashboard charged each
// pay-per-appointment client that month. ?dry=1 = report only, no writing.
// See src/lib/ppa-finance-fill.ts.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const isCron = !process.env.CRON_SECRET || authHeader === `Bearer ${process.env.CRON_SECRET}`;
  let dryRun = req.nextUrl.searchParams.get("dry") === "1";
  if (!isCron) {
    // A signed-in admin may open it in the browser, but only as a dry run.
    const auth = await getAuth().catch(() => null);
    if (auth?.role !== "admin") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    dryRun = true;
  }
  const t0 = Date.now();
  try {
    const out = await fillPpaFinance(createServiceClient(), { dryRun });
    return NextResponse.json({ timestamp: new Date().toISOString(), ms: Date.now() - t0, dryRun, ...out });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e), dryRun }, { status: 500 });
  }
}

// A signed-in admin can run the real fill now (POST, so a shared link can't
// write). Same rules as the daily run.
export async function POST() {
  const auth = await getAuth().catch(() => null);
  if (auth?.role !== "admin") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const t0 = Date.now();
  try {
    const out = await fillPpaFinance(createServiceClient(), { dryRun: false });
    return NextResponse.json({ timestamp: new Date().toISOString(), ms: Date.now() - t0, dryRun: false, by: auth.email, ...out });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e), dryRun: false }, { status: 500 });
  }
}
