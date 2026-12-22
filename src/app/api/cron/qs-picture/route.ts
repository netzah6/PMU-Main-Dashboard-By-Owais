import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runQsPicture } from "@/lib/qs-picture";

export const maxDuration = 300;

// Every 30 min: the Sales tab "Quick Start picture" numbers (owner 12/22/2026).
// Reads GHL only: sends nothing, moves nobody. ?dry=1 returns the numbers, saves nothing.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const p = await runQsPicture(createServiceClient(), { dry });
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, ...p });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
