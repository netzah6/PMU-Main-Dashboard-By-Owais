import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { LATER_LEADS_KEY, planLaterLeads } from "@/lib/later-leads";
import { lastNudgePlans, queueLaterBooking } from "@/lib/later-leads-book";

export const maxDuration = 800;

/* "Later" leads check-back (Task 42), once a night. Ships OFF: does nothing
   until app_settings "later_leads" = {"on": true} (owner "go live" only).
   ?dry=1 (CRON_SECRET) = pick only and return the list, never queue: the
   owner's example list. ?loc=<id> limits a run to one studio. */
export async function GET(req: NextRequest) {
  if (process.env.CRON_SECRET && req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const loc = req.nextUrl.searchParams.get("loc");
  const { data } = await svc.from("app_settings").select("value").eq("key", LATER_LEADS_KEY).maybeSingle();
  const on = (data?.value as { on?: boolean } | null)?.on === true;
  if (!on && !dry) return NextResponse.json({ off: true });
  try {
    const run = await planLaterLeads(svc, { onlyLocations: loc ? [loc] : undefined });
    const nudges = await lastNudgePlans(svc);
    const all = [...run.plans, ...nudges.plans.filter((p) => !loc || p.locationId === loc)];
    if (dry) return NextResponse.json({ dry: true, ...run, nudges: nudges.plans, nudgeSkipped: nudges.skipped });
    const q = await queueLaterBooking(svc, all, { by: "nightly later-leads run" });
    return NextResponse.json({ studios: run.studios, read: run.read, picked: run.plans.length, nudges: nudges.plans.length, skipped: run.skipped, errors: run.errors, ...q });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
