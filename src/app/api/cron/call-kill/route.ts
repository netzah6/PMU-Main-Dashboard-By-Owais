import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { computeCallKillStats } from "@/lib/call-kill";

export const fetchCache = "force-no-store";
export const maxDuration = 300;

// Daily refresh of call_kill_stats — the CPD tab's "Kill %" column: how often
// each sub-account's AI dies after an artist's outgoing call. See
// src/lib/call-kill.ts for the definition and the root-cause story.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  /* ?part=0..2&of=3: the day's run is split in 3 (12/15/2026) — reading every
     studio's call and text log takes about 4 minutes in one go. */
  const q = req.nextUrl.searchParams;
  const of = Math.min(Math.max(Number(q.get("of")) || 1, 1), 6);
  const part = Math.min(Math.max(Number(q.get("part")) || 0, 0), of - 1);
  const result = await computeCallKillStats(svc, 240_000, { part, of, dry: q.get("dry") === "1" });
  return NextResponse.json({ timestamp: new Date().toISOString(), part, of, ...result, rows: undefined, dryRows: q.get("dry") === "1" ? result.rows : undefined });
}
