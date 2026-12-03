import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { checkWords } from "@/lib/words-ab";

export const fetchCache = "force-no-store";
export const maxDuration = 300;

// Hourly: which side of the AI sales words test each new slay lead is on
// (her words-a / words-b tag), and whether she booked / paid within 8 days
// (the Funnels-tab "AI sales words test" card). Read only in GHL. Does
// nothing until app_settings words_ab_start exists. See src/lib/words-ab.ts.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await checkWords(createServiceClient());
    return NextResponse.json({ timestamp: new Date().toISOString(), ...result });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, { status: 500 });
  }
}
