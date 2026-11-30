import { NextRequest, NextResponse } from "next/server";
import { refreshDialerData } from "@/lib/power-dialer";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Every 10 min in the team's calling hours (~3 AM–6 PM Pacific): rebuild the
// Power Dialer lists from GHL into the saved copy, so Sales → Dialer opens at
// once with a list at most ~10 min old (11/30/2026). The result (built_at or
// last_error) is written to dialer_cache, so a failing run can be seen there.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const t0 = Date.now();
  const out = await refreshDialerData();
  return NextResponse.json({ timestamp: new Date().toISOString(), ms: Date.now() - t0, ...out });
}
