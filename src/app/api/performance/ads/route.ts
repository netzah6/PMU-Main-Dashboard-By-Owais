import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { adBreakdown } from "@/lib/ad-breakdown";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Performance → open a client → "Which ad brings deposits" panel.
   ?slug=<one-box slug>&days=30&biz=<dashboard business name> */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const slug = (p.get("slug") ?? "").trim();
  if (!slug) return NextResponse.json({ error: "slug required" }, { status: 400 });
  const days = Math.min(Math.max(Number(p.get("days")) || 30, 1), 365);
  try {
    return NextResponse.json(await adBreakdown(createServiceClient(), slug, days, [p.get("biz") ?? ""]));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
