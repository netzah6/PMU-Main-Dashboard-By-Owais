import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runClientMatchReport } from "@/lib/client-match";

export const maxDuration = 300;

// Client guard, REPORT ONLY (no schedule yet; run by hand). Matches agency
// contacts to the clients list by contact id / phone / email and counts the
// ones with an AI or outreach label. Writes no labels, sends nothing.
// ?dry=1 returns the report without saving it.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    const r = await runClientMatchReport(createServiceClient(), { dry });
    return NextResponse.json({ dry, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
