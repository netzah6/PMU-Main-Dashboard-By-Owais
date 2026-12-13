import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { previewRebook, runRebookText, sendTest, type Kind, type Step } from "@/lib/rebook-text";

export const maxDuration = 300;

// Rebook text sender (src/lib/rebook-text.ts). Ships OFF
// (app_settings rebook_text_sender {enabled:false}).
//   (no params)        the cron: deals in the 2 reschedule stages → first text / check-in
//   ?dry=1             same live checks, sends and saves nothing
//   ?preview=id,id&kind=discovery|demo[&step=checkin]   times + text for any contacts, sends nothing
//   ?test=<contactId>&kind=…[&step=…]   ONE real text, only to a contact in testContacts
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const q = req.nextUrl.searchParams;
  const kind = (q.get("kind") === "demo" ? "demo" : "discovery") as Kind;
  const step = (q.get("step") === "checkin" ? "checkin" : "first") as Step;
  try {
    if (q.get("preview")) {
      const ids = q.get("preview")!.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 25);
      return NextResponse.json({ preview: await previewRebook(ids.map((contactId) => ({ contactId, kind })), step) });
    }
    if (q.get("test")) return NextResponse.json(await sendTest(createServiceClient(), q.get("test")!, kind, step));
    const r = await runRebookText(createServiceClient(), { dry: q.get("dry") === "1" });
    return NextResponse.json({ timestamp: new Date().toISOString(), ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
