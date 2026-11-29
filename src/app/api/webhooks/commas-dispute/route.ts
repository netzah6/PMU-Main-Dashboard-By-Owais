import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { DISPUTE_HOOK_KEY } from "@/lib/disputes";
import { saveDisputeEvent, validSignature } from "@/lib/disputes-server";

// Commas dispute.created / dispute.updated → deposit_disputes (owner, 11/29/2026).
// Signed with the subscription's secret (x-webhook-signature = hex HMAC-SHA256
// of the raw body). Commas never retries a failed delivery, so answer fast.
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const svc = createServiceClient();
  const { data: cfg } = await svc.from("app_settings").select("value").eq("key", DISPUTE_HOOK_KEY).maybeSingle();
  const secret = String((cfg?.value as Record<string, unknown> | null)?.secret ?? "");
  if (!validSignature(raw, req.headers.get("x-webhook-signature") ?? "", secret)) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  const type = String(body.type ?? "");
  if (type !== "dispute.created" && type !== "dispute.updated") return NextResponse.json({ ok: true, ignored: type });
  try {
    await saveDisputeEvent(svc, (body.data ?? {}) as Record<string, unknown>);
  } catch (e) {
    // Still 200: a non-2xx is never redelivered anyway; the error is in the logs.
    console.error("commas-dispute webhook:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false });
  }
  return NextResponse.json({ ok: true });
}
