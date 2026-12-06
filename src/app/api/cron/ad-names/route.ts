import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { refreshAdNames } from "@/lib/ad-names";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/* Once a night: read names + pictures of NEW ads only, slowly
   (see src/lib/ad-names.ts for the safety rules). */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ timestamp: new Date().toISOString(), result: await refreshAdNames(createServiceClient()) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
