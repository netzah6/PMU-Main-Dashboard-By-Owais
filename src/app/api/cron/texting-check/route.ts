import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { TEXTING_STATUS_KEY, scanTexting } from "@/lib/texting-check";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Daily: every live studio's outgoing texts of the last 2 days are read live;
// a studio whose texts the carriers refuse as "not registered" (A2P) becomes
// a box on the Alerts tab (lib/texting-check). Read-only toward GHL.
// ?dry=1 lists what it would flag and files nothing.
// Each run leaves its result in app_settings (texting_check_status).
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const started = new Date().toISOString();
  const save = (value: Record<string, unknown>) =>
    svc.from("app_settings").upsert({ key: TEXTING_STATUS_KEY, value, updated_by: "cron texting-check", updated_at: new Date().toISOString() })
      .then(({ error }) => { if (error) console.error("[texting-check] could not save the run status:", error.message); });
  try {
    const r = await scanTexting(svc, { dryRun });
    const out = { started_at: started, at: new Date().toISOString(), dry: dryRun, studios: r.studios, checked: r.checked, filed: r.filed, resolved: r.resolved, bad: r.bad.map((f) => ({ name: f.name, slug: f.slug, from: f.from, refused: f.refused, sent: f.sent })), not_checked: r.notChecked, quiet: r.quiet };
    if (!dryRun) await save(out);
    return NextResponse.json(out);
  } catch (e) {
    const error = e instanceof Error ? e.message : "failed";
    if (!dryRun) await save({ started_at: started, at: new Date().toISOString(), error });
    return NextResponse.json({ error }, { status: 500 });
  }
}
