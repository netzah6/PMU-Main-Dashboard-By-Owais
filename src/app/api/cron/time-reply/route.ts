import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { runTimeReply, timeReplySummary } from "@/lib/time-reply";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* Every 2 minutes: the "time reply" test's bookkeeping (src/lib/time-reply.ts).
   Sends no message to anyone. It closes each lead's 60-minute window (tag
   "time-reply-done", read back) and reads each closed window's thread once.
   Runs while the switch is off too, so open windows are always closed.
   ?summary=1 — cron secret or an admin: the two sides so far. */
export async function GET(req: NextRequest) {
  const summary = req.nextUrl.searchParams.get("summary") === "1";
  const cronOk = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const auth = summary ? await getAuth().catch(() => null) : null;
    if (auth?.role !== "admin") return NextResponse.json({ error: process.env.CRON_SECRET ? "Unauthorized" : "CRON_SECRET is not set" }, { status: 401 });
  }
  const svc = createServiceClient();
  try {
    if (summary) return NextResponse.json({ timestamp: new Date().toISOString(), ...(await timeReplySummary(svc)) }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...(await runTimeReply(svc)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
