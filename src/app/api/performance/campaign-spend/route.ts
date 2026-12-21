import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { campaignSpend, validRange } from "@/lib/campaign-spend";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Performance → campaign → "📊 Spend by day" (owner 12/21/2026, src/lib/campaign-spend.ts).
   ?campaignId=…&from=YYYY-MM-DD&to=YYYY-MM-DD → spend per day + total, from our nightly ad read. Read only. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const campaignId = String(p.get("campaignId") ?? "");
  const from = String(p.get("from") ?? ""), to = String(p.get("to") ?? "");
  if (!/^\d{5,25}$/.test(campaignId)) return NextResponse.json({ error: "Unknown campaign." }, { status: 400 });
  const bad = validRange(from, to);
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });
  try {
    return NextResponse.json(await campaignSpend(createServiceClient(), campaignId, from, to));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
