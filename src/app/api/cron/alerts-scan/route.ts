import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { scanComplianceSynced, scanComplianceDeep, scanMakeScenarios, scanOnboardingPipeline, scanDuplicateLeads, scanIngestHealth, scanAgreementMissing, scanLeadsWhileNotLive, scanSilentLeads, scanDoubleBookings, scanLiveNoPayDate, scanOneboxNotifyMissing, scanPaidNets, scanFunnelWords } from "@/lib/alerts";
import { autoMergeClientDuplicates } from "@/lib/client-dupes";
import { scanFirstCycleLogins } from "@/lib/first-cycle";
import { scanServiceHealth } from "@/lib/service-health";
import { scanHighDeclining } from "@/lib/declining-alert";
import { scanFbNoAccess } from "@/lib/fb-access-alert";
import { scanIgLink } from "@/lib/ig-link-alert";
import { scanAbZero } from "@/lib/ab-zero-alert";
import { scanFbNoName } from "@/lib/fb-no-name-alert";
import { scanTimeReplyEnd } from "@/lib/time-reply-end-alert";
import { scanPriceKept } from "@/lib/price-kept-alert";
import { scanLowOpenTimes } from "@/lib/open-times-alert";
import { scanDiscoveryReminders } from "@/lib/discovery-reminder-alert";
import { scanQuickStartPage } from "@/lib/quick-start-page-alert";

export const maxDuration = 300;

// Alerts sweep, every 30 min: compliance footers on lead texts (synced table
// scan + rotating deep thread scan) and Make.com scenario health. Upset-client
// alerts come from the agent-scan cron, not here.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  // How long each part takes (ms), so a slow part shows in one run (owner 11/22/2026: the sweep took 4.5 of its 5 minutes).
  const ms: Record<string, number> = {};
  const timed = async <T,>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> => {
    const t0 = Date.now();
    try { return await fn(); } catch (e) { return { error: String(e) }; } finally { ms[name] = Date.now() - t0; }
  };
  // First, and on its own: are the paid-booking safety nets still running? (Must not wait behind the long scans.)
  const paidNets = await timed("scanPaidNets", () => scanPaidNets(svc));
  // 🔴 Owner's red alert (wrong words on a booking page): a cheap DB-only read, so it never waits behind the long scans.
  const funnelWords = await timed("scanFunnelWords", () => scanFunnelWords(svc));
  // 🔴 Owner 12/02: a Live client declining 20%+ of their leads (latest report) — DB-only read.
  const highDeclining = await timed("scanHighDeclining", () => scanHighDeclining(svc));
  // 📡 Owner 12/06: a Live client whose Facebook dataset refuses our tracking copy — DB-only read.
  const fbNoAccess = await timed("scanFbNoAccess", () => scanFbNoAccess(svc));
  // 📷 Owner 12/22: saved Instagram name gone, or no Instagram pictures on her page — DB-only read.
  const igLink = await timed("scanIgLink", () => scanIgLink(svc));
  // 🧪 Owner 12/13 (via Max): a running A/B test with 0 leads on a side after 6 h — DB-only read.
  const abZero = await timed("scanAbZero", () => scanAbZero(svc));
  // 🏷️ #429 (owner 12/31): most of a studio's Facebook leads come without the ad name — DB-only read.
  const fbNoName = await timed("scanFbNoName", () => scanFbNoName(svc));
  const timeReplyEnd = await timed("scanTimeReplyEnd", () => scanTimeReplyEnd(svc));
  const priceKept = await timed("scanPriceKept", () => scanPriceKept(svc));
  const lowOpenTimes = await timed("scanLowOpenTimes", () => scanLowOpenTimes(svc));
  // ⏰ Owner 12/30 (INBOX 399): a booked discovery artist who got no reminder before the call.
  const discReminders = await timed("scanDiscoveryReminders", () => scanDiscoveryReminders(svc));
  // ⚡ #343 (owner 01/01/2027): the new artist page is fine, and no Quick Start artist gets a Discovery text.
  const quickStartPage = await timed("scanQuickStartPage", () => scanQuickStartPage(svc));
  // Outside services (Apify, Claude, Google, GHL, Square…) — owner 11/27/2026.
  const serviceHealth = await timed("scanServiceHealth", () => scanServiceHealth(svc));
  // Merge exact duplicate Clients Master rows first, so the scans below see one row per client.
  // Quick: close "welcome texts NOT sent" when a teammate texted the logins by hand.
  const firstCycleLogins = await timed("scanFirstCycleLogins", () => scanFirstCycleLogins(svc));
  const [clientDupes, synced, deep, make, onboarding, dupes, ingest, agreement, notLive, silentLeads, doubleBookings, payDate, oneboxNotify] = [
    await timed("autoMergeClientDuplicates", () => autoMergeClientDuplicates(svc)),
    await timed("scanComplianceSynced", () => scanComplianceSynced(svc)),
    await timed("scanComplianceDeep", () => scanComplianceDeep(svc)),
    await timed("scanMakeScenarios", () => scanMakeScenarios(svc)),
    await timed("scanOnboardingPipeline", () => scanOnboardingPipeline(svc)),
    await timed("scanDuplicateLeads", () => scanDuplicateLeads(svc)),
    await timed("scanIngestHealth", () => scanIngestHealth(svc)),
    await timed("scanAgreementMissing", () => scanAgreementMissing(svc)),
    await timed("scanLeadsWhileNotLive", () => scanLeadsWhileNotLive(svc)),
    await timed("scanSilentLeads", () => scanSilentLeads(svc)),
    await timed("scanDoubleBookings", () => scanDoubleBookings(svc)),
    await timed("scanLiveNoPayDate", () => scanLiveNoPayDate(svc)),
    await timed("scanOneboxNotifyMissing", () => scanOneboxNotifyMissing(svc)),
  ];
  return NextResponse.json({ timestamp: new Date().toISOString(), ms, paidNets, serviceHealth, firstCycleLogins, clientDupes, synced, deep, make, onboarding, dupes, ingest, agreement, notLive, silentLeads, doubleBookings, payDate, oneboxNotify, funnelWords, highDeclining, fbNoAccess, igLink, abZero, fbNoName, timeReplyEnd, priceKept, lowOpenTimes, discReminders, quickStartPage });
}
