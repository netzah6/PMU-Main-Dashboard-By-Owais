import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runClientMatchReport, runGuard } from "@/lib/client-match";

export const maxDuration = 300;

// Client guard. Owner yes 12/17/2026 (Task 122): weekly (vercel.json, Monday).
// Matches agency contacts to the clients list by contact id / phone / email,
// adds "client match", takes AI / outreach labels off (former clients keep
// "ppa ai on"), lists name-only matches on the Alerts tab. Sends nothing.
//   (no params)  the weekly guard
//   ?dry=1       what the guard would do, changes nothing
//   ?report=1    the old count-only report (saved)
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    if (req.nextUrl.searchParams.get("report") === "1") return NextResponse.json(await runClientMatchReport(createServiceClient(), {}));
    return NextResponse.json(await runGuard(createServiceClient(), { dry }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
