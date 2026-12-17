import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runDiscCalendarStats } from "@/lib/disc-calendar-stats";

export const maxDuration = 300;

// Every 30 min: Sales tab discovery numbers from the 2 discovery calendars
// (sends nothing). ?dry=1 reads GHL and returns the numbers, saves nothing.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const s = await runDiscCalendarStats(createServiceClient(), { dry });
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, checkedAt: s.checkedAt, seats: s.seats, all90: s.stats.ALL?.[90], unmarked: s.unmarked.length });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
