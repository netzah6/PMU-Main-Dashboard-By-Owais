import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { runStillSms, stillSmsSummary } from "@/lib/still-sms";

export const fetchCache = "force-no-store";
// Each text is followed by ~1.5 min of keeping the AI on through CloseBot's shutoff.
export const maxDuration = 300;
const DRY_PAGE = 200; // people per dry-run call (3 at a time → fits the 240 s dry budget)

/* Every 15 minutes: the next-day "Still want your time?" text
   (src/lib/still-sms.ts). Ships OFF (app_settings "still_sms").
   ?dry=1 — cron secret or an admin: writes and sends nothing, lists who
   WOULD get the text (and who is held back) for the picks of the last 72 h,
   with each skip and its reason and the moment the text would go; &since=<ISO>
   moves the start. ONE PAGE per call: &limit=<n> people (default 200) from
   &offset=<n> (default 0); the answer's page.nextOffset is the &offset= of
   the next call (null = everyone checked).
   ?summary=1 — cron secret or an admin: the readout ("X got the text,
   Y paid after" vs the held-back side). */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const dryRun = sp.get("dry") === "1";
  const summary = sp.get("summary") === "1";
  const authHeader = req.headers.get("authorization");
  // Texts go to real people, so a real run needs the cron secret — set AND matching.
  const cronOk = !!process.env.CRON_SECRET && authHeader === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const auth = dryRun || summary ? await getAuth().catch(() => null) : null;
    if (auth?.role !== "admin") {
      return NextResponse.json({ error: process.env.CRON_SECRET ? "Unauthorized" : "CRON_SECRET is not set — this cron refuses to send without it" }, { status: 401 });
    }
  }
  const svc = createServiceClient();
  try {
    if (summary) return NextResponse.json({ timestamp: new Date().toISOString(), ...(await stillSmsSummary(svc)) }, { headers: { "Cache-Control": "no-store" } });
    const since = sp.get("since");
    if (since && !Number.isFinite(Date.parse(since))) return NextResponse.json({ error: "since must be an ISO date" }, { status: 400 });
    const limit = Number(sp.get("limit") ?? "") || (dryRun ? DRY_PAGE : undefined);
    const offset = Math.max(0, Math.floor(Number(sp.get("offset") ?? "") || 0));
    const result = await runStillSms(svc, { dryRun, sinceIso: since ?? undefined, limit, offset: dryRun ? offset : undefined });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
