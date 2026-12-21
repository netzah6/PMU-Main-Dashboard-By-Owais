import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { adDataBySlug } from "@/lib/ad-data-status";
import { RECHECK_KEY, recheckAdData, stampRecheck } from "@/lib/ad-data-recheck";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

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

/* "Check now" on a red / orange dot (owner 12/21/2026): re-check ONE funnel
   right away (src/lib/ad-data-recheck.ts). At most once a minute per funnel. */
export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { slug?: unknown };
  const slug = String(body.slug ?? "");
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return NextResponse.json({ error: "bad funnel" }, { status: 400 });
  const svc = createServiceClient();
  try {
    const { data } = await svc.from("app_settings").select("value").eq("key", RECHECK_KEY).maybeSingle();
    const last = ((data?.value ?? {}) as { slugAt?: Record<string, string> }).slugAt?.[slug];
    if (last && Date.now() - Date.parse(last) < 60_000) return NextResponse.json({ error: "Checked less than a minute ago. Try again in a minute." }, { status: 429 });
    const r = await recheckAdData(svc, { slugs: [slug], maxAds: 12 });
    await stampRecheck(svc, { by: auth.email ?? auth.userId, kind: "button", ...r });
    cache = null;
    const all = await adDataBySlug(svc);
    cache = { at: Date.now(), data: all };
    return NextResponse.json({ info: all[slug] ?? null, result: r.results[0] ?? null, stopped: r.stopped, skipped: r.skipped });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
