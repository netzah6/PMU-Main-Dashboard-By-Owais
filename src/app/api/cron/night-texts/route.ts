import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { scanNightTexts } from "@/lib/night-text-alert";

export const maxDuration = 300;

// Every hour: an automatic text that went out between 9 PM and 8 AM studio
// time → 🌙 box on the Alerts tab (owner 12/30/2026). ?dry=1 lists without
// writing. See src/lib/night-text-alert.ts.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const t0 = Date.now();
  const out = await scanNightTexts(createServiceClient(), { dryRun }).catch((e) => ({ error: String(e) }));
  return NextResponse.json({ timestamp: new Date().toISOString(), ms: Date.now() - t0, dryRun, ...out });
}
