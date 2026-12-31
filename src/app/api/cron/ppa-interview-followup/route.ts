import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runInterviewFollowup } from "@/lib/ppa-interview-followup";
import { scanNightTexts } from "@/lib/night-text-alert";

export const maxDuration = 300;

// Hourly: PPA interview reminder + morning-of-call coach note
// (src/lib/ppa-interview-followup.ts). Ships OFF. ?dry=1 only reports.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const t0 = Date.now();
    const svc = createServiceClient();
    const r = await runInterviewFollowup(svc, { dry });
    /* 🌙 Night-text box (owner 12/30/2026) rides on this hourly job: one more
       schedule makes the production deploy fail (tested 12/30 on PR #1878).
       It runs AFTER the follow-ups, in the time that is left, and can never
       change their result. */
    const night = await scanNightTexts(svc, { dryRun: dry, budgetMs: Math.max(0, 250_000 - (Date.now() - t0)) }).catch((e) => ({ error: String(e) }));
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, ...r, night });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
