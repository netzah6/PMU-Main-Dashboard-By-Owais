import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { cleanWatch, watchSummary, type WatchRow } from "@/lib/onebox-watch";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

/* POST: public, from the artist page (INBOX 467). One row per visitor; each
   step is written once and the furthest second only grows, so the order the
   messages arrive in does not matter. No personal data is accepted. */
export async function POST(req: NextRequest) {
  const w = cleanWatch(await req.json().catch(() => null));
  if (!w) return NextResponse.json({ ok: false }, { status: 400 });
  const svc = createServiceClient();
  const mine = () => ({ slug: w.slug, visitor_id: w.visitorId });
  const { error } = await svc.from("onebox_watch").upsert(mine(), { onConflict: "slug,visitor_id", ignoreDuplicates: true });
  if (error) return NextResponse.json({ ok: false }, { status: 500 });
  const now = new Date().toISOString();
  const set = (v: Record<string, unknown>) => svc.from("onebox_watch").update(v).match(mine());
  const jobs: PromiseLike<unknown>[] = [];
  if (w.skip) jobs.push(set({ skip: true }));
  // She can go back and answer again: the last call she was sent to counts, until she books.
  if (w.step === "survey" && w.path) jobs.push(set({ survey_at: now }).is("survey_at", null), set({ path: w.path }).is("booked_at", null));
  if (w.step === "video") jobs.push(set({ video_at: now }).is("video_at", null));
  if (w.step === "play") jobs.push(set({ play_at: now }).is("play_at", null));
  if (w.step === "booked") jobs.push(set({ booked_at: now }).is("booked_at", null));
  if (w.sec) jobs.push(set({ max_sec: w.sec }).lt("max_sec", w.sec));
  await Promise.all(jobs);
  return NextResponse.json({ ok: true });
}

/* GET ?slug=&days=7|30|0: the numbers for the box on the Funnels tab. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const slug = req.nextUrl.searchParams.get("slug") ?? "";
  const days = Number(req.nextUrl.searchParams.get("days") ?? 0);
  const svc = createServiceClient();
  const rows: WatchRow[] = [];
  for (let from = 0; ; from += 1000) {
    let q = svc.from("onebox_watch").select("created_at, path, survey_at, video_at, play_at, max_sec, booked_at")
      .eq("slug", slug).eq("skip", false).order("created_at").order("visitor_id").range(from, from + 999);
    if (days > 0) q = q.gte("created_at", new Date(Date.now() - days * 86400_000).toISOString());
    const { data, error } = await q;
    // A failed read must never look like "nobody came".
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as WatchRow[]));
    if ((data ?? []).length < 1000) break;
  }
  return NextResponse.json(watchSummary(rows));
}
