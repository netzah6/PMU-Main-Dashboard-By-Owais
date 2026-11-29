import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { DISPUTE_HOOK_KEY } from "@/lib/disputes";

export const maxDuration = 30;

// One-time setup (owner-approved): ask Commas to send dispute.created /
// dispute.updated to /api/webhooks/commas-dispute, and keep the signing secret
// in app_settings (admin-only). Admin session or CRON_SECRET. Refuses to make
// a second subscription.
export async function POST(req: NextRequest) {
  const bearer = req.headers.get("authorization");
  const viaSecret = Boolean(process.env.CRON_SECRET) && bearer === `Bearer ${process.env.CRON_SECRET}`;
  if (!viaSecret) {
    const auth = await getAuth();
    if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  }
  const key = process.env.FANBASIS_API_KEY;
  if (!key) return NextResponse.json({ error: "FANBASIS_API_KEY not set" }, { status: 500 });

  const svc = createServiceClient();
  const { data: cfg } = await svc.from("app_settings").select("value").eq("key", DISPUTE_HOOK_KEY).maybeSingle();
  if ((cfg?.value as Record<string, unknown> | null)?.secret) {
    return NextResponse.json({ ok: true, already: true, subscription_id: (cfg!.value as Record<string, unknown>).subscription_id });
  }

  const url = `${req.nextUrl.origin}/api/webhooks/commas-dispute`;
  const r = await fetch("https://www.fanbasis.com/public-api/webhook-subscriptions", {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ webhook_url: url, event_types: ["dispute.created", "dispute.updated"] }),
  });
  const text = await r.text();
  if (!r.ok) return NextResponse.json({ error: `Commas HTTP ${r.status}: ${text.slice(0, 300)}` }, { status: 502 });
  const d = ((JSON.parse(text) as Record<string, unknown>).data ?? {}) as Record<string, unknown>;
  const secret = String(d.secret_key ?? "");
  if (!secret) return NextResponse.json({ error: "Commas returned no secret_key", subscription_id: d.id }, { status: 502 });
  const { error } = await svc.from("app_settings").upsert({
    key: DISPUTE_HOOK_KEY,
    value: { subscription_id: String(d.id ?? ""), secret, url, created_at: new Date().toISOString() },
    updated_by: viaSecret ? "cron-secret" : "admin", updated_at: new Date().toISOString(),
  }, { onConflict: "key" });
  if (error) return NextResponse.json({ error: `Saved on Commas (id ${d.id}) but not here: ${error.message}` }, { status: 500 });
  return NextResponse.json({ ok: true, subscription_id: d.id, url });
}
