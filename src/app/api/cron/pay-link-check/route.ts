import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { PAY_LINK_STATUS_KEY, scanPayLinks } from "@/lib/pay-link-alert";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Daily: every live studio's pay link (the GHL value the AI builds the
// deposit link from) is read live and opened; a broken one becomes a box on
// the Alerts tab (lib/pay-link-alert). Read-only toward GHL.
// ?dry=1 lists what it would flag and files nothing.
// Each run leaves its result in app_settings (pay_link_check_status).
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const started = new Date().toISOString();
  const save = (value: Record<string, unknown>) =>
    svc.from("app_settings").upsert({ key: PAY_LINK_STATUS_KEY, value, updated_by: "cron pay-link-check", updated_at: new Date().toISOString() })
      .then(({ error }) => { if (error) console.error("[pay-link-check] could not save the run status:", error.message); });
  try {
    const r = await scanPayLinks(svc, { dryRun });
    const out = { started_at: started, at: new Date().toISOString(), dry: dryRun, studios: r.studios, checked: r.checked, filed: r.filed, resolved: r.resolved, bad: r.bad.map((f) => ({ name: f.name, slug: f.slug, problem: f.problem, value: f.value })), empty_no_ai: r.emptyNoAi.map((f) => f.name), not_checked: r.notChecked };
    if (!dryRun) await save(out);
    return NextResponse.json(out);
  } catch (e) {
    const error = e instanceof Error ? e.message : "failed";
    if (!dryRun) await save({ started_at: started, at: new Date().toISOString(), error });
    return NextResponse.json({ error }, { status: 500 });
  }
}
