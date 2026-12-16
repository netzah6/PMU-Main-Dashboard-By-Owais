import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { LOGIN_CHECK_STATUS_KEY, scanLoginBackOn } from "@/lib/login-back-on";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

// Daily: every client whose login we switched off is read live from GHL; a
// login with any real switch on again becomes a red box on the Alerts tab
// (lib/login-back-on). Read-only toward GHL. ?dry=1 lists, files nothing.
// Each run leaves its result in app_settings (login_back_on_status).
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const started = new Date().toISOString();
  const save = (value: Record<string, unknown>) =>
    svc.from("app_settings").upsert({ key: LOGIN_CHECK_STATUS_KEY, value, updated_by: "cron login-back-on", updated_at: new Date().toISOString() })
      .then(({ error }) => { if (error) console.error("[login-back-on] could not save the run status:", error.message); });
  try {
    const r = await scanLoginBackOn(svc, { dryRun });
    const out = { started_at: started, at: new Date().toISOString(), dry: dryRun, off: r.off, checked: r.checked, filed: r.filed, resolved: r.resolved, back: r.back.map((f) => ({ business: f.business, logins: f.logins })), not_checked: r.notChecked };
    if (!dryRun) await save(out);
    return NextResponse.json(out);
  } catch (e) {
    const error = e instanceof Error ? e.message : "failed";
    if (!dryRun) await save({ started_at: started, at: new Date().toISOString(), error });
    return NextResponse.json({ error }, { status: 500 });
  }
}
