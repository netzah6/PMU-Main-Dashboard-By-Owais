import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { addWatchedLabel, agencyToken, findLaunchCall, formDone, markDone, isContactId, INTERVIEWS, WATCHED_PCT, VIDEOS, TOTAL_STEPS, type Row, type VideoKey } from "@/lib/ppa-onboarding";

/* What the personal onboarding pages report (src/app/welcome).
   POST {c, kind:"open"|"done", step} or {c, kind:"video", video, pct}.
   Only for a link that already has a row (made when the page first opened
   for a real agency contact), so a made-up id writes nothing.
   GET ?c=<id> → { launchCallAt } — step 9 asks this while she books.
   GET ?c=<id>&check=form → { formDone } — step 3 asks this until her form
   answers show on her GHL contact (the Next button stays locked till then).
   Steps 3 and 9 are marked done ONLY here, from GHL proof — a "done" sent
   by the page for them is ignored. */

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let b: Record<string, unknown>;
  try { b = (await req.json()) as Record<string, unknown>; } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const c = String(b.c ?? "");
  const kind = String(b.kind ?? "");
  if (!isContactId(c) || !["open", "done", "video"].includes(kind)) return NextResponse.json({ ok: false }, { status: 400 });
  const step = Number(b.step);
  const video = String(b.video ?? "") as VideoKey;
  const pct = Math.max(0, Math.min(100, Math.round(Number(b.pct) || 0)));
  if (kind !== "video" && !(Number.isInteger(step) && step >= 1 && step <= TOTAL_STEPS)) return NextResponse.json({ ok: false }, { status: 400 });
  if (kind === "video" && !(video in VIDEOS)) return NextResponse.json({ ok: false }, { status: 400 });
  if (kind === "done" && (step === 3 || step === 9)) return NextResponse.json({ ok: true, ignored: "server-checked step" });

  const svc = createServiceClient();
  const { data } = await svc.from("ppa_onboarding").select("contact_id, steps, videos, visits, last_seen_at").eq("contact_id", c).maybeSingle();
  const row = data as Pick<Row, "contact_id" | "steps" | "videos" | "visits" | "last_seen_at"> | null;
  if (!row) return NextResponse.json({ ok: false }, { status: 404 });

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { last_seen_at: now };
  if (kind === "open" || kind === "done") {
    const steps = { ...(row.steps ?? {}) };
    const k = String(step);
    const cur = { ...(steps[k] ?? {}) };
    if (kind === "open" && !cur.opened) cur.opened = now;
    if (kind === "done") { if (!cur.opened) cur.opened = now; if (!cur.done) cur.done = now; }
    steps[k] = cur;
    patch.steps = steps;
    // A new visit = an open more than 30 min after the last thing she did.
    if (kind === "open" && Date.now() - Date.parse(row.last_seen_at) > 30 * 60_000) patch.visits = (row.visits ?? 0) + 1;
    if (kind === "open" && (row.visits ?? 0) === 0) patch.visits = 1;
  } else {
    const videos = { ...(row.videos ?? {}) };
    const old = videos[video]?.pct ?? 0;
    if (pct <= old) {
      await svc.from("ppa_onboarding").update(patch).eq("contact_id", c);
      return NextResponse.json({ ok: true });
    }
    videos[video] = { pct, at: now };
    patch.videos = videos;
    // First time an interview passes the "watched" mark → label her GHL contact,
    // so the after-live email series skips that story (owner 12/10/2026).
    if (INTERVIEWS.includes(video) && old < WATCHED_PCT && pct >= WATCHED_PCT) await addWatchedLabel(c, video);
  }
  await svc.from("ppa_onboarding").update(patch).eq("contact_id", c);
  await svc.from("ppa_onboarding_events").insert({ contact_id: c, kind, step: kind === "video" ? null : step, video: kind === "video" ? video : null, pct: kind === "video" ? pct : null });
  return NextResponse.json({ ok: true });
}

export async function GET(req: NextRequest) {
  const c = req.nextUrl.searchParams.get("c") ?? "";
  if (!isContactId(c)) return NextResponse.json({ launchCallAt: null }, { status: 400 });
  const svc = createServiceClient();
  const { data } = await svc.from("ppa_onboarding").select("contact_id, steps, launch_call_at, launch_booked_at, launch_checked_at").eq("contact_id", c).maybeSingle();
  if (!data) return NextResponse.json({ launchCallAt: null }, { status: 404 });
  const row = data as Pick<Row, "contact_id" | "steps" | "launch_call_at" | "launch_booked_at" | "launch_checked_at">;

  if (req.nextUrl.searchParams.get("check") === "form") {
    if (row.steps?.["3"]?.done) return NextResponse.json({ formDone: true });
    const tok = await agencyToken();
    const done = tok ? await formDone(tok, c) : false;
    if (done) await markDone(svc, row, 3);
    return NextResponse.json({ formDone: done });
  }

  // Ask GHL at most every 8 s per client.
  if (row.launch_checked_at && Date.now() - Date.parse(row.launch_checked_at) < 8_000) return NextResponse.json({ launchCallAt: row.launch_call_at });
  const tok = await agencyToken();
  if (!tok) return NextResponse.json({ launchCallAt: row.launch_call_at });
  const call = await findLaunchCall(tok, c);
  const now = new Date().toISOString();
  const patch = {
    launch_checked_at: now,
    launch_call_at: call?.at ?? null,
    launch_booked_at: call ? (row.launch_booked_at ?? call.booked ?? now) : row.launch_booked_at,
  };
  if (call && !row.steps?.["9"]?.done) await markDone(svc, row, 9, patch);
  else await svc.from("ppa_onboarding").update(patch).eq("contact_id", c);
  return NextResponse.json({ launchCallAt: call?.at ?? null });
}
