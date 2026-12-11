import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { LATER_LEADS_KEY, ONCE_MAX_DAYS, planLaterLeads } from "@/lib/later-leads";

import { lastNudgePlans, queueLaterBooking } from "@/lib/later-leads-book";
import type { LaterPlan } from "@/lib/later-leads";

const LATER_ONCE_KEY = "later_leads_once";
const LATER_ONCE_PLANS = "later_leads_once_plans";
type Kept = { studios: Record<string, string>; plans: LaterPlan[] };

export const maxDuration = 800;

/* "Later" leads check-back (Task 42), once a night. Ships OFF: does nothing
   until app_settings "later_leads" = {"on": true} (owner "go live" only).
   ?dry=1 (CRON_SECRET) = pick only and return the list, never queue: the
   owner's example list. ?loc=<id> limits a run to one studio.
   ?once=1&days=N (CRON_SECRET, owner-started): the ONE-TIME catch-up over the
   last N days of chats (default 60, max 120), one studio per call, then one
   &queue=1. It runs even while the nightly switch is off, books through the
   same Mac Mini step, and refuses a second time (app_settings
   "later_leads_once") unless &again=1. */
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
    /* One studio per call (a whole-fleet read does not fit in one call):
       ?once=1&loc=<id>        read that studio, keep its picks (no texts yet)
       ?once=1&loc=<id>&dry=1  read and show only, keep nothing
       ?once=1&queue=1         hand ALL kept picks to the Mac Mini (books the texts)
       ?once=1&status=1        what is kept so far */
    const { data: done } = await svc.from("app_settings").select("value").eq("key", LATER_ONCE_KEY).maybeSingle();
    const ran = done?.value as { at?: string; task?: string } | null;
    const again = req.nextUrl.searchParams.get("again") === "1";
    const { data: keptRow } = await svc.from("app_settings").select("value").eq("key", LATER_ONCE_PLANS).maybeSingle();
    const kept = (keptRow?.value as Kept | null) ?? { studios: {}, plans: [] };
    try {
      if (req.nextUrl.searchParams.get("status") === "1") {
        return NextResponse.json({ once: true, ran, studios: Object.keys(kept.studios).length, picks: kept.plans.length, texts: kept.plans.filter((p) => p.arm === "text").length, comparison: kept.plans.filter((p) => p.arm === "hold").length });
      }
      if (ran?.task && !dry && !again) return NextResponse.json({ error: "the one-time run already ran", ran }, { status: 409 });
      if (req.nextUrl.searchParams.get("queue") === "1") {
        if (!kept.plans.length) return NextResponse.json({ error: "nothing kept yet" }, { status: 409 });
        const q = await queueLaterBooking(svc, kept.plans, { by: "one-time later-leads catch-up (owner)" });
        if (q.tasks.length) await svc.from("app_settings").upsert({ key: LATER_ONCE_KEY, value: { at: new Date().toISOString(), days, picked: kept.plans.length, task: q.taskId, tasks: q.tasks }, updated_by: "later leads once", updated_at: new Date().toISOString() });
        return NextResponse.json({ once: true, queued: true, ...q });
      }
      if (!loc) return NextResponse.json({ error: "give one studio (&loc=), or &queue=1" }, { status: 400 });
      const run = await planLaterLeads(svc, { onlyLocations: [loc], lookbackDays: days });
      if (dry) return NextResponse.json({ dry: true, once: true, days, ...run });
      const plans = [...kept.plans.filter((p) => p.locationId !== loc), ...run.plans];
      await svc.from("app_settings").upsert({ key: LATER_ONCE_PLANS, value: { studios: { ...kept.studios, [loc]: new Date().toISOString() }, plans }, updated_by: "later leads once", updated_at: new Date().toISOString() });
      return NextResponse.json({ once: true, kept: run.plans.length, keptTotal: plans.length, read: run.read, skipped: run.skipped, errors: run.errors });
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
