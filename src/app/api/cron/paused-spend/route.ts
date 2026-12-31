import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { syncPausedSpendAlerts } from "@/lib/paused-spend-alert";
import { syncPpsBillingGapAlerts } from "@/lib/pps-billing-gap-alert";
import { syncPpaFactsAlert } from "@/lib/ppa-facts-alert";
import { syncNoSpendAlerts } from "@/lib/no-spend-alert";
import { syncPpaAgreementAlerts } from "@/lib/ppa-agreement-alert";
import { syncPpsRetryMissedAlerts } from "@/lib/pps-retry-missed-alert";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

/* Alerts tab boxes (owner 12/19/2026): "Our ads spend for a paused client" and
   "Pay-per-appointment client missing from the money sheet" (one way only, owner 12/31).
   After the nightly Facebook spend copy, and twice more a day so a box closes
   soon after the client is set Live. Database only. ?dry=1 = list, change nothing. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const svc = createServiceClient(); const dry = req.nextUrl.searchParams.get("dry") === "1";
    /* Same run: the PPS billing gap box (Task 145). One failing never stops the other. */
    /* + "Campaign on but spends $0" (owner order 12/21/2026). */
    /* + "Joined pay per appointment, agreement not signed" (owner order 12/21/2026). */
    /* + "Card retry due today, not tried" (owner #394 / #382 rule, 12/30/2026). */
    const [spend, billing, facts, noSpend, ppaAgreement, retryMissed] = await Promise.allSettled([syncPausedSpendAlerts(svc, { dry }), syncPpsBillingGapAlerts(svc, { dry }), syncPpaFactsAlert(svc, { dry }), syncNoSpendAlerts(svc, { dry }), syncPpaAgreementAlerts(svc, { dry }), syncPpsRetryMissedAlerts(svc, { dry })]);
    const out = (p: PromiseSettledResult<unknown>) => (p.status === "fulfilled" ? p.value : { error: p.reason instanceof Error ? p.reason.message : String(p.reason) });
    return NextResponse.json({ timestamp: new Date().toISOString(), pausedSpend: out(spend), ppsBillingGap: out(billing), depositsToBills: out(facts), noSpend: out(noSpend), ppaAgreement: out(ppaAgreement), ppsRetryMissed: out(retryMissed) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
