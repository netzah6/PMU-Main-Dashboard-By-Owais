import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { refreshAdStats, listAssignedAdAccounts } from "@/lib/ad-stats";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/* Once a night, right after the ad-name job: spend, status, budgets and
   ad account health (see src/lib/ad-stats.ts for the safety rules). A few
   runs in a row; each continues where the last one stopped. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    /* ?list=1 → which ad accounts AdsReader holds (owner check, no writes). */
    if (req.nextUrl.searchParams.get("list") === "1") return NextResponse.json(await listAssignedAdAccounts(createServiceClient()));
    return NextResponse.json({ timestamp: new Date().toISOString(), result: await refreshAdStats(createServiceClient()) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
