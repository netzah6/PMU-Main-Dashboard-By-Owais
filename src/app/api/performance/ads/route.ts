import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { adAccountBreakdown, adBreakdown } from "@/lib/ad-breakdown";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Performance → open a client → "Which ad brings deposits" panel.
   ?slug=<one-box slug>&days=30&biz=<dashboard business name> */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const slug = (p.get("slug") ?? "").trim();
  const acct = (p.get("acct") ?? "").trim();
  /* No one-box funnel: campaigns and ads by ad account name, spend only (owner 12/07/2026). */
  if (!slug && acct && p.get("days") === "all") {
    const svc = createServiceClient();
    try {
      const [d7, d14, d30, d90] = await Promise.all([7, 14, 30, 90].map((d) => adAccountBreakdown(svc, acct, d)));
      return NextResponse.json({ ranges: { 7: d7, 14: d14, 30: d30, 90: d90 } });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
    }
  }
  if (!slug) return NextResponse.json({ error: "slug required" }, { status: 400 });
  const biz = [p.get("biz") ?? ""];
  try {
    /* ?days=all (owner 12/07/2026: "show 7, 14, 30 and 90 days all at once,
       so we don't switch"): the four counts side by side in one answer. */
    if (p.get("days") === "all") {
      const svc = createServiceClient();
      const [d7, d14, d30, d90] = await Promise.all([7, 14, 30, 90].map((d) => adBreakdown(svc, slug, d, biz)));
      return NextResponse.json({ ranges: { 7: d7, 14: d14, 30: d30, 90: d90 } });
    }
    const days = Math.min(Math.max(Number(p.get("days")) || 30, 1), 365);
    return NextResponse.json(await adBreakdown(createServiceClient(), slug, days, biz));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
