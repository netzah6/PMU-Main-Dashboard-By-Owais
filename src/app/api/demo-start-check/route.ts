import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { getDemoCheckSettings, practiceDemoStartCheck, runDemoStartCheck, zoomConfigured } from "@/lib/demo-start-check";

export const maxDuration = 300;

// Admin-only page tools for the "demo not started" alert:
//   GET               → switch state + whether the Zoom keys are set
//   GET ?practice=14  → practice run on the last N days of real demos (sends nothing)
//   GET ?dry=1        → what the every-minute check sees right now (sends nothing)
//   POST {enabled}    → the on/off switch
async function requireAdmin() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const svc = createServiceClient();
  const { data: role } = await svc.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
  if (role?.role !== "admin") return { error: NextResponse.json({ error: "Admins only" }, { status: 403 }) };
  return { svc };
}

export async function GET(req: NextRequest) {
  const a = await requireAdmin();
  if ("error" in a) return a.error;
  try {
    const p = req.nextUrl.searchParams;
    if (p.get("practice")) {
      const days = Math.min(Math.max(Number(p.get("practice")) || 14, 1), 60);
      return NextResponse.json({ days, ...(await practiceDemoStartCheck(days)) });
    }
    if (p.get("dry") === "1") return NextResponse.json(await runDemoStartCheck(a.svc, { dry: true }));
    const s = await getDemoCheckSettings(a.svc);
    return NextResponse.json({ enabled: s.enabled, text: s.text, hasPhone: !!s.phone, hasPush: !!s.pushWebhook, zoomKeys: zoomConfigured() });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const a = await requireAdmin();
  if ("error" in a) return a.error;
  const body = (await req.json().catch(() => ({}))) as { enabled?: unknown };
  if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled must be true or false" }, { status: 400 });
  const { data } = await a.svc.from("app_settings").select("value").eq("key", "demo_start_check").maybeSingle();
  const value = { ...((data as { value?: Record<string, unknown> } | null)?.value ?? {}), enabled: body.enabled };
  const { error } = await a.svc.from("app_settings").upsert({ key: "demo_start_check", value, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ enabled: body.enabled });
}
