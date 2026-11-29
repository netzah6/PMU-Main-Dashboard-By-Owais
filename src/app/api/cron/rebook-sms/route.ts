import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { rebookSmsSummary, runRebookSms } from "@/lib/rebook-sms";

export const fetchCache = "force-no-store";
// Each text is followed by ~1.5 min of keeping the AI on through CloseBot's shutoff.
export const maxDuration = 300;
const DRY_PAGE = 200; // people per dry-run call (~0.85 s each, 3 at a time → fits the 240 s dry budget)

/* Every 15 minutes: the "your time has passed — pick a new time" text
   (src/lib/rebook-sms.ts). Ships OFF (app_settings "rebook_sms").
   ?dry=1 — cron secret or an admin: writes and sends nothing, lists who
   WOULD get the text (and who is held back) for the times that passed in
   the last 4 days, with each skip and its reason; &since=<ISO> moves the
   start. ONE PAGE per call: a full list (~500 people) takes ~8 min, more
   than this route's 300 s, so it checks &limit=<n> people (default 200)
   from &offset=<n> (default 0). The answer's page.nextOffset is the
   &offset= of the next call; null = everyone checked. Check "partial" and
   "unchecked" too (a slow page stops at 240 s; nextOffset then still points
   at the first person not checked). For one full list in one go, run the
   dry run from a script instead (no time limit).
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
    if (summary) return NextResponse.json({ timestamp: new Date().toISOString(), ...(await rebookSmsSummary(svc)) }, { headers: { "Cache-Control": "no-store" } });
    const since = sp.get("since");
    if (since && !Number.isFinite(Date.parse(since))) return NextResponse.json({ error: "since must be an ISO date" }, { status: 400 });
    const limit = Number(sp.get("limit") ?? "") || (dryRun ? DRY_PAGE : undefined);
    const offset = Math.max(0, Math.floor(Number(sp.get("offset") ?? "") || 0));
    const result = await runRebookSms(svc, { dryRun, sinceIso: since ?? undefined, limit, offset: dryRun ? offset : undefined });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
