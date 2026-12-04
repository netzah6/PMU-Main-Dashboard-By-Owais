import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runMissedBookingCheck } from "@/lib/missed-booking-check";

export const maxDuration = 300;

// Once a day (8 AM PT): sales calls that happened 20 h – 4 days ago with no
// newer booking → AI reads the calls + texts → phone alert to the owner when a
// next call / reschedule was agreed but not booked. ?dry=1&days=N only reports.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const days = Number(req.nextUrl.searchParams.get("days") ?? "") || undefined;
    const r = await runMissedBookingCheck(createServiceClient(), { dry, lookBackDays: dry ? days : undefined });
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
