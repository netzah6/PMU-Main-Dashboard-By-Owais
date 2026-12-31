import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runOutreach } from "@/lib/sales-outreach";

export const maxDuration = 300;

// Every minute (waits can be a few minutes): sends the Sales tab texts the owner started
// (297 + 298), and every 10 minutes reads delivery and replies for them (432).
// Does nothing until someone approved the words and pressed Start.
// ?dry=1 = says who would get a text now; sends and saves nothing.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const dry = req.nextUrl.searchParams.get("dry") === "1";
    return NextResponse.json({ timestamp: new Date().toISOString(), dry, ...(await runOutreach(createServiceClient(), { dry })) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
