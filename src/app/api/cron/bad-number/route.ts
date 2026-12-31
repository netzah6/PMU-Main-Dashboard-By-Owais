import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { scanBadNumbers } from "@/lib/bad-number";
import { scanPassedDates } from "@/lib/passed-date-alert";
import { runPassedDayStop } from "@/lib/passed-day-stop";
import { checkPassedDayStop } from "@/lib/passed-day-stop-alarm";

export const maxDuration = 300;

// Every 30 min: signed clients whose texts stop arriving (wrong or dead phone
// number) → GHL task for the contact's assigned user + 📵 box on the Alerts
// tab. ?dry=1 lists who would be alerted without writing; &hours=N widens the
// look-back (default 6). See src/lib/bad-number.ts.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const hours = Math.min(24 * 60, Math.max(1, Number(req.nextUrl.searchParams.get("hours")) || 6));
  const t0 = Date.now();
  const svc = createServiceClient();
  const out = await scanBadNumbers(svc, { dryRun, hours }).catch((e) => ({ error: String(e) }));
  /* 📆 "AI named a passed date" box (#337) rides on this job: one more schedule
     makes the production deploy fail (PR #1878). It runs after the number check,
     in the time that is left, and can never change that result. */
  const passedDates = await scanPassedDates(svc, { dryRun, budgetMs: Math.max(0, 240_000 - (Date.now() - t0)) }).catch((e) => ({ error: String(e) }));
  /* ✋ Passed-day hard stop (INBOX 427): off until app_settings "passed_day_stop" = {"on": true}. */
  const passedDayStop = dryRun ? null : await runPassedDayStop(svc, { budgetMs: Math.min(120_000, 270_000 - (Date.now() - t0)) }).catch((e) => ({ error: String(e) }));
  /* 🔔 Its same-day alarm: runs even when the stop above failed. */
  const passedDayAlarm = dryRun ? null : await checkPassedDayStop(svc).catch((e) => ({ error: String(e) }));
  return NextResponse.json({ timestamp: new Date().toISOString(), ms: Date.now() - t0, dryRun, hours, ...out, passedDates, passedDayStop, passedDayAlarm });
}
