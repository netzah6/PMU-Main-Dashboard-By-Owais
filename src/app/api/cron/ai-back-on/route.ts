import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { runAiBackOn } from "@/lib/ai-back-on";

export const fetchCache = "force-no-store";
// Each check-in is followed by ~1.5 min of keeping the AI on through CloseBot's shutoff.
export const maxDuration = 300;

/* 4 times an hour (:05, :20, :35, :50 — #378, 12/30/2026: one run reads ~400–550 of ~1,340 leads, and each
   run starts with the ones the last run left; 3 runs an hour were not enough on day one): AI back on after the artist's hand text (src/lib/ai-back-on.ts).
   Ships OFF (app_settings "ai_back_on"). ?dry=1 shows who WOULD get the
   check-in now and writes nothing — for the cron secret or an admin;
   &skips=1 also lists every skipped lead with the reason; &answer=1 also
   previews the 4-hour path (she wrote after the artist, no answer for 4 h)
   while its switch is still off; &missed=1 previews the missed-call path
   (AI back on after the phone's own missed-call text); &silent=1 previews the
   4th path (the AI is on, she wrote last, nobody answered her for 4 h). */
export async function GET(req: NextRequest) {
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const listSkips = req.nextUrl.searchParams.get("skips") === "1";
  const answer = dryRun && req.nextUrl.searchParams.get("answer") === "1" ? true : undefined;
  const missed = dryRun && req.nextUrl.searchParams.get("missed") === "1" ? true : undefined;
  const silent = dryRun && req.nextUrl.searchParams.get("silent") === "1" ? true : undefined;
  // &catch=1 previews the catch (5th path, owner 12/28/2026) while its switch is off.
  const catchOn = dryRun && req.nextUrl.searchParams.get("catch") === "1" ? true : undefined;
  const authHeader = req.headers.get("authorization");
  // Texts go to real people, so a real send needs the cron secret — set AND matching.
  const cronOk = !!process.env.CRON_SECRET && authHeader === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const auth = dryRun ? await getAuth().catch(() => null) : null;
    if (auth?.role !== "admin") {
      return NextResponse.json({ error: process.env.CRON_SECRET ? "Unauthorized" : "CRON_SECRET is not set — this cron refuses to send without it" }, { status: 401 });
    }
  }
  try {
    const result = await runAiBackOn(createServiceClient(), { dryRun, listSkips, answer, missed, silent, catch: catchOn });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
