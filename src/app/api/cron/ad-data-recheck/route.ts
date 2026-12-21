import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { inUsBusinessHours, recheckAdData, stampRecheck } from "@/lib/ad-data-recheck";
import { recheckCardProblems } from "@/lib/card-recheck";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/* Hourly, US business hours only (also re-reads card problems, src/lib/card-recheck.ts) (Mon–Fri, 9 AM Eastern – 6 PM Pacific):
   re-check the red / orange "Ad data" dots (owner 12/21/2026,
   src/lib/ad-data-recheck.ts). Outside those hours: stamp "skipped", no reads. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const by = (req.headers.get("user-agent") ?? "").slice(0, 80);
  try {
    if (!inUsBusinessHours()) {
      await stampRecheck(svc, { by, kind: "timer", skipped: "outside US business hours" });
      return NextResponse.json({ timestamp: new Date().toISOString(), skipped: "outside US business hours" });
    }
    const r = await recheckAdData(svc);
    /* Owner 12/21/2026: the same hourly check re-reads every "Card problem" ad account. */
    const cards = r.stopped ? { results: [], stopped: r.stopped } : await recheckCardProblems(svc);
    await stampRecheck(svc, { by, kind: "timer", ...r, stopped: r.stopped ?? cards.stopped });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...r, cards });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
