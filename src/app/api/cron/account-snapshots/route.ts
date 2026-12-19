import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runSnapshots } from "@/lib/account-changes";

export const maxDuration = 300;

/* Once a day (Task 133): each live studio's AI (from the daily CloseBot check),
   calendars and automations. A difference from yesterday becomes one mark on
   her Funnels → Timeline. Read only towards GHL. ?dry=1 saves nothing;
   ?only=<slug or location> checks one studio. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await runSnapshots(createServiceClient(), { dry: req.nextUrl.searchParams.get("dry") === "1", only: req.nextUrl.searchParams.get("only") ?? undefined });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...r, failed: r.failed.slice(0, 30), failedCount: r.failed.length });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
