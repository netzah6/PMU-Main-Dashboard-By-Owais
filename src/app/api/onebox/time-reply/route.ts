import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { setTimeReplyEnabled, setTimeReplyStudios, timeReplySummary } from "@/lib/time-reply";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* The "time reply" test (owner, 12/06/2026) — admins only.
     GET                                  → switch state, the studio list and the two sides
     POST { action: "toggle", enabled }   → switch on (only first picks from now get a coin tag) / off
     POST { action: "studios", studios }  → the location ids whose survey carries the check */
async function admin() {
  const auth = await getAuth();
  return auth && auth.role === "admin" ? auth : null;
}

export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  try {
    return NextResponse.json(await timeReplySummary(createServiceClient()), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await admin();
  if (!auth) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { action?: string; enabled?: boolean; studios?: unknown };
  const by = auth.email ?? auth.userId;
  try {
    const svc = createServiceClient();
    if (body.action === "toggle" && typeof body.enabled === "boolean") return NextResponse.json({ ok: true, settings: await setTimeReplyEnabled(svc, body.enabled, by) });
    if (body.action === "studios" && Array.isArray(body.studios)) return NextResponse.json({ ok: true, settings: await setTimeReplyStudios(svc, body.studios.map(String), by) });
    return NextResponse.json({ error: "action toggle + enabled, or action studios + studios, required" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
