import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runTargets } from "@/lib/budget-target";

export const maxDuration = 120;

/* Every 10 minutes: one budget step (≤ 30%, one per campaign per hour) for each
   saved budget target that is due (owner 12/21/2026, src/lib/budget-target.ts). */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await runTargets(createServiceClient());
    return NextResponse.json({ timestamp: new Date().toISOString(), ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
