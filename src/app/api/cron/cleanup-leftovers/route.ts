import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { sweepLeftovers } from "@/lib/pool-leftovers";

export const maxDuration = 300;

// Daily: accounts wiped by the Cleanup tab that never reached the clean pool
// (pipelines / automations / funnels left) get ONE Mac Mini task each, at most
// 5 new tasks a day (owner 12/20/2026, lib/pool-leftovers). Read-only apart
// from queuing those tasks.
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const svc = createServiceClient();
  const result = await sweepLeftovers(svc, 5);
  return NextResponse.json({ timestamp: new Date().toISOString(), ...result });
}
