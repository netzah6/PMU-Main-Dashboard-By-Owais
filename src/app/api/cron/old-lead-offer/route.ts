import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { runOldLeadOffer, sendTest } from "@/lib/old-lead-offer";
import { DEMO_LOCATION } from "@/lib/knowledge-box";

export const maxDuration = 300;

// Old-lead offer texts (task #93, src/lib/old-lead-offer.ts). Ships OFF
// (app_settings old_lead_offer; each studio has its own "on").
//   (no params)   the cron: text 2s due today, then new text 1s up to the day cap
//   ?dry=1[&only=<locationId>]   live checks, sends and writes nothing
//   ?test=<contactId>&step=1|2[&force=1][&dry=1]   ONE text on the Demo account, only to testContacts
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const q = req.nextUrl.searchParams;
  try {
    const svc = createServiceClient();
    if (q.get("test")) {
      return NextResponse.json(await sendTest(svc, DEMO_LOCATION, q.get("test")!, q.get("step") === "2" ? 2 : 1, { force: q.get("force") === "1", dry: q.get("dry") === "1" }));
    }
    return NextResponse.json(await runOldLeadOffer(svc, { dry: q.get("dry") === "1", only: q.get("only") ?? undefined }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
