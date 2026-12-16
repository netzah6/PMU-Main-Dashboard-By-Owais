import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runPauses } from "@/lib/campaign-pause";

export const maxDuration = 120;

/* Every 30 minutes: pause dates (src/lib/campaign-pause.ts) — turn campaigns off at 8 AM
   client time on the start day, back on at 8 AM on the back-on day, retry refusals. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await runPauses(createServiceClient());
    return NextResponse.json({ timestamp: new Date().toISOString(), ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
