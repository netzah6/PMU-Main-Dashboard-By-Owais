import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runDailyOutreach } from "@/lib/daily-outreach";

export const maxDuration = 300;

// Weekdays 8 AM Pacific: daily artist outreach (owner 12/23/2026). Starts Mon 01/04/2027.
// ?dry=1 = read only: says how many it would add, adds nobody, saves nothing.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const r = await runDailyOutreach(createServiceClient(), { dry });
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
