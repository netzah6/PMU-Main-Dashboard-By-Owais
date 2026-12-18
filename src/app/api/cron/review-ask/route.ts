import { NextRequest, NextResponse } from "next/server";
import { runFollowUps } from "@/lib/review-ask";

export const maxDuration = 120;

/* Every hour at :20: "Ask for a Google review" text 2 (48 h after text 1,
   only if the link was not opened, 9 AM – 8 PM studio time, only while the
   master switch is on) + each confirmed listing's Google total once a day.
   ?dry=1 changes nothing. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await runFollowUps({ dryRun: req.nextUrl.searchParams.get("dry") === "1" });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
