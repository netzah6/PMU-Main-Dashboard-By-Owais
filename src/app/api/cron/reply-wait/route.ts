import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { scanWaitingReplies } from "@/lib/reply-wait";

export const maxDuration = 120;
export const fetchCache = "force-no-store";

// Every 5 min: "she replied while the AI was switching back on" alerts — show only if nobody answered her (lib/reply-wait).
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const r = await scanWaitingReplies(svc);
  return NextResponse.json({ ok: true, ...r });
}
