import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { runCancelByText } from "@/lib/cancel-by-text";

export const fetchCache = "force-no-store";
export const maxDuration = 300;

/* Hourly: "she cancels or moves by text, reminders keep coming"
   (src/lib/cancel-by-text.ts). Ships OFF (app_settings "cancel_by_text").
   ?dry=1 shows who WOULD be affected now and writes nothing — for the cron
   secret or an admin; &hours=N reads the last N hours (max 72) instead of
   the cursor; &all=1 also lists clients the model said are still coming. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const dryRun = q.get("dry") === "1";
  const authHeader = req.headers.get("authorization");
  // A real run changes GHL (workflows, tags), so it needs the cron secret — set AND matching.
  const cronOk = !!process.env.CRON_SECRET && authHeader === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const auth = dryRun ? await getAuth().catch(() => null) : null;
    if (auth?.role !== "admin") {
      return NextResponse.json({ error: process.env.CRON_SECRET ? "Unauthorized" : "CRON_SECRET is not set — this cron refuses to run without it" }, { status: 401 });
    }
  }
  const hours = Math.min(72, Math.max(0, Number(q.get("hours") ?? 0) || 0));
  try {
    const result = await runCancelByText(createServiceClient(), {
      dryRun,
      listAll: q.get("all") === "1",
      ...(dryRun && hours ? { sinceMs: Date.now() - hours * 3600_000 } : {}),
    });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
