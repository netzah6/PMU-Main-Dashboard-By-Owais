import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runOpenTimesField } from "@/lib/open-times-field";

export const fetchCache = "force-no-store";
export const maxDuration = 300;

/* Every 15 minutes: 3 real open times for leads whose saved time passed or
   was taken (src/lib/open-times-field.ts, #337). Ships OFF (app_settings
   "open_times_field"): while off, the timed run reads nothing.
   ?dry=1 — reads and lists what it WOULD write; writes nothing. */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const svc = createServiceClient();
  const r = await runOpenTimesField(svc, { dryRun });
  if (!dryRun && (r.changed || r.failed.length || r.errors.length)) {
    await svc.from("app_settings").upsert({ key: "open_times_field_status", value: { at: new Date().toISOString(), checked: r.checked, changed: r.changed, failed: r.failed.slice(0, 20), errors: r.errors.slice(0, 10) }, updated_by: "cron open-times-field", updated_at: new Date().toISOString() });
  }
  return NextResponse.json({ timestamp: new Date().toISOString(), ...r, changes: r.changes.slice(0, 50).map((c) => ({ ...c, name: undefined })) });
}
