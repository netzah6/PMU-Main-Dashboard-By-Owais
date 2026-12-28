import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { aiOnBatchFor, ingestAiOnResults, verifyAiOn } from "@/lib/ai-on-mini";

export const maxDuration = 300;

// AI back on in CloseBot (src/lib/ai-on-mini.ts): the Mac Mini's function in
// app.closebot.com reads its list here (GET) and sends back what it switched
// (POST). No session: the signed ?task=&sig= link works only for that list.
const CORS = { "Access-Control-Allow-Origin": "https://app.closebot.com", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

function check(req: NextRequest): string | null {
  const task = req.nextUrl.searchParams.get("task") ?? "";
  const sig = req.nextUrl.searchParams.get("sig") ?? "";
  return /^[0-9a-f-]{36}$/.test(task) && verifyAiOn(task, sig) ? task : null;
}

export async function GET(req: NextRequest) {
  const task = check(req);
  if (!task) return NextResponse.json({ error: "bad link" }, { status: 401, headers: CORS });
  const picks = await aiOnBatchFor(createServiceClient(), task);
  if (!picks) return NextResponse.json({ error: "this list expired" }, { status: 410, headers: CORS });
  return NextResponse.json(picks, { headers: { ...CORS, "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const task = check(req);
  if (!task) return NextResponse.json({ error: "bad link" }, { status: 401, headers: CORS });
  const text = await req.text();
  if (text.length > 1_000_000) return NextResponse.json({ error: "too large" }, { status: 413, headers: CORS });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "not JSON" }, { status: 400, headers: CORS }); }
  try {
    const r = await ingestAiOnResults(createServiceClient(), task, body);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422, headers: CORS });
    return NextResponse.json({ saved: r.saved, retried: r.retried }, { headers: CORS });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500, headers: CORS });
  }
}
