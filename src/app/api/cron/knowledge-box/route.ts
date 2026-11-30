import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { runKnowledgeBoxSync } from "@/lib/knowledge-box";

export const fetchCache = "force-no-store";
// ~90 studios × 3–4 GHL calls, 4 at a time; the run stops itself at 240 s.
export const maxDuration = 300;

/* Every hour at :19 (was daily 13:19 UTC; hourly since 11/30/2026 so a price
   or offer edit reaches the AI within about an hour): every studio's AI
   answer box "CC - PMU Knowledge (AI)" re-rendered from its own values and
   written only when it changed (src/lib/knowledge-box.ts) — an unchanged box
   costs two GHL reads, no write, no alert. Ships OFF
   (app_settings knowledge_box_sync {enabled:false}).
   ?dry=1 — cron secret or an admin: writes nothing, lists per studio what
   WOULD happen (create / update with the changed lines / same / blocked) and
   who is left out and why. &only=<locationId>[,<locationId>] narrows it;
   &text=1 (with only) also returns the rendered text.
   A real run needs the cron secret AND the switch on; &only= works there too
   (e.g. right after a snapshot was loaded over a live studio's account). */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const dryRun = sp.get("dry") === "1";
  const only = (sp.get("only") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const withText = sp.get("text") === "1" && only.length > 0 && only.length <= 5;
  const authHeader = req.headers.get("authorization");
  // Writes go into every studio's GHL, so a real run needs the cron secret — set AND matching.
  const cronOk = !!process.env.CRON_SECRET && authHeader === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const auth = dryRun ? await getAuth().catch(() => null) : null;
    if (auth?.role !== "admin") {
      return NextResponse.json({ error: process.env.CRON_SECRET ? "Unauthorized" : "CRON_SECRET is not set — this cron refuses to run without it" }, { status: 401 });
    }
  }
  try {
    const result = await runKnowledgeBoxSync(createServiceClient(), { dryRun, only: only.length ? only : undefined, withText });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
