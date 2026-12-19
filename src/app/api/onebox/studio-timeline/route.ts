import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { createServiceClient } from "@/lib/supabase/server";
import { loadStudioTimeline, studioList } from "@/lib/account-changes";

/* Funnels → Timeline (Task 133, owner 12/18/2026): one studio's deposit rate
   by week + every recorded change on her account. Team dashboard, admin only
   (same as the rest of the Timeline screen). Read only. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const svc = createServiceClient();
  if (req.nextUrl.searchParams.get("list") === "1") return NextResponse.json({ studios: await studioList(svc) });
  const slug = String(req.nextUrl.searchParams.get("slug") ?? "").trim();
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return NextResponse.json({ error: "Unknown studio" }, { status: 404 });
  const weeks = Math.min(52, Math.max(4, Number(req.nextUrl.searchParams.get("weeks")) || 12));
  try {
    const t = await loadStudioTimeline(svc, slug, weeks);
    return t ? NextResponse.json(t) : NextResponse.json({ error: "Unknown studio" }, { status: 404 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
