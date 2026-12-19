import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { syncPausedSpendAlerts } from "@/lib/paused-spend-alert";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

/* Alerts tab box "Our ads spend for a paused client" (owner 12/19/2026).
   After the nightly Facebook spend copy, and twice more a day so a box closes
   soon after the client is set Live. Database only. ?dry=1 = list, change nothing. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await syncPausedSpendAlerts(createServiceClient(), { dry: req.nextUrl.searchParams.get("dry") === "1" });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
