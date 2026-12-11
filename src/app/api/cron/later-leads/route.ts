import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { LATER_LEADS_KEY, ONCE_MAX_DAYS, planLaterLeads } from "@/lib/later-leads";

const LATER_ONCE_KEY = "later_leads_once";
import { lastNudgePlans, queueLaterBooking } from "@/lib/later-leads-book";

export const maxDuration = 800;

/* "Later" leads check-back (Task 42), once a night. Ships OFF: does nothing
   until app_settings "later_leads" = {"on": true} (owner "go live" only).
   ?dry=1 (CRON_SECRET) = pick only and return the list, never queue: the
   owner's example list. ?loc=<id> limits a run to one studio.
   ?once=1&days=N (CRON_SECRET, owner-started): the ONE-TIME catch-up over the
   last N days of chats (default 60, max 120). It runs even while the nightly
   switch is off, books through the same Mac Mini step, and refuses a second
   time (app_settings "later_leads_once") unless &again=1. */
export async function GET(req: NextRequest) {
  if (process.env.CRON_SECRET && req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const loc = req.nextUrl.searchParams.get("loc");
  const once = req.nextUrl.searchParams.get("once") === "1";
  const days = Math.min(ONCE_MAX_DAYS, Math.max(1, Number(req.nextUrl.searchParams.get("days")) || 60));
  if (once) {
    const { data: done } = await svc.from("app_settings").select("value").eq("key", LATER_ONCE_KEY).maybeSingle();
    if (done?.value && !dry && req.nextUrl.searchParams.get("again") !== "1") return NextResponse.json({ error: "the one-time run already ran", ran: done.value }, { status: 409 });
    try {
      const run = await planLaterLeads(svc, { onlyLocations: loc ? [loc] : undefined, lookbackDays: days });
      if (dry) return NextResponse.json({ dry: true, once: true, days, ...run });
      const q = await queueLaterBooking(svc, run.plans, { by: "one-time later-leads catch-up (owner)" });
      await svc.from("app_settings").upsert({ key: LATER_ONCE_KEY, value: { at: new Date().toISOString(), days, picked: run.plans.length, task: q.taskId }, updated_by: "later leads once", updated_at: new Date().toISOString() });
      return NextResponse.json({ once: true, days, studios: run.studios, read: run.read, picked: run.plans.length, skipped: run.skipped, errors: run.errors, ...q });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
    }
  }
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
