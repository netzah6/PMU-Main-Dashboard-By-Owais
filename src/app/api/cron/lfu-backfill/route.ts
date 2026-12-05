import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { runLfuBuild, runLfuDaily } from "@/lib/lfu-backfill";

export const fetchCache = "force-no-store";
export const maxDuration = 300;

/* Older open leads → the long follow-up (src/lib/lfu-backfill.ts).
   Mon–Sat 15:00 UTC: tags the leads whose next text is due today (ONE tag
   each; GHL sends the text). Ships OFF (app_settings "lfu_backfill").
   - ?build=<locationId>  reads one studio from GHL and writes its plan rows
     (no GHL writes). Resumable: call again until "complete": true.
   - ?dry=1               writes nothing anywhere: with build → counts by first
     text + 10 sample rows; without → who WOULD be tagged today.
   - &judge=1             (build) the model also reads replied threads now.
   A real run (tags, or build rows) needs the cron secret; ?dry=1 is also
   open to an admin. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const dryRun = q.get("dry") === "1";
  const build = q.get("build");
  const cronOk = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const auth = dryRun ? await getAuth().catch(() => null) : null;
    if (auth?.role !== "admin") {
      return NextResponse.json({ error: process.env.CRON_SECRET ? "Unauthorized" : "CRON_SECRET is not set — this cron refuses to run without it" }, { status: 401 });
    }
  }
  if (build !== null && !/^[A-Za-z0-9]{10,40}$/.test(build)) return NextResponse.json({ error: "build=<locationId> expected" }, { status: 400 });
  try {
    const svc = createServiceClient();
    const result = build
      ? await runLfuBuild(svc, { locationId: build, dryRun, judge: q.get("judge") === "1" })
      : await runLfuDaily(svc, { dryRun });
    return NextResponse.json({ timestamp: new Date().toISOString(), mode: build ? "build" : "daily", ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
