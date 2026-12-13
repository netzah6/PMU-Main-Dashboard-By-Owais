import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runStuckRecap } from "@/lib/stuck-after-call";

export const maxDuration = 300;

// Sunday 8 AM PT (16:00 UTC; 9 AM during summer time): fresh live check of
// deals stuck after their call, then ONE text to the owner with the recap.
// ?dry=1 returns the exact text and sends nothing.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const r = await runStuckRecap(createServiceClient(), { dry });
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
