import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runDemoStartCheck } from "@/lib/demo-start-check";

export const maxDuration = 60;

// Every minute: demos 8–20 min past their start whose Zoom is not started and
// no call to the lead → push + text to the owner. Ships OFF (app_settings
// demo_start_check.enabled). ?dry=1 only reports.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const r = await runDemoStartCheck(createServiceClient(), { dry });
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
