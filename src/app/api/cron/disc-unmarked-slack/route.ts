import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runUnmarkedSlack } from "@/lib/disc-unmarked-slack";

export const maxDuration = 300;

// Mon–Sat 8 AM Pacific: yesterday's unmarked discovery calls + demos → one private Slack message per person (OFF
// until app_settings disc_unmarked_slack.enabled). ?dry=1 = show the text only. ?test=1 = send ONE message marked "TEST" to each person, even when OFF.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const test = req.nextUrl.searchParams.get("test") === "1"; // one marked test message per person (owner 12/17)
    return NextResponse.json({ timestamp: new Date().toISOString(), ...(await runUnmarkedSlack(createServiceClient(), { dry, test })) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
