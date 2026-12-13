import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runStuckAfterCall } from "@/lib/stuck-after-call";

export const maxDuration = 300;

// Every 30 min: discovery / demo deals whose call is over (2+ h) but the stage
// never moved → Sales tab list (sends nothing; the owner's Sunday recap is
// /api/cron/stuck-recap). ?dry=1 reads GHL and reports, saves nothing.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const r = await runStuckAfterCall(createServiceClient(), { dry });
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, count: r.items.length, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
