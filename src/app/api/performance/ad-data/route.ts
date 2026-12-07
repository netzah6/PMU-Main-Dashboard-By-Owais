import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { adDataBySlug } from "@/lib/ad-data-status";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Performance "Ad data" dot per one-box funnel (see src/lib/ad-data-status.ts).
   Reads our own saved data only; cached 5 minutes per server instance. */
let cache: { at: number; data: Awaited<ReturnType<typeof adDataBySlug>> } | null = null;

export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    if (!cache || Date.now() - cache.at > 5 * 60_000) cache = { at: Date.now(), data: await adDataBySlug(createServiceClient()) };
    return NextResponse.json({ bySlug: cache.data });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
