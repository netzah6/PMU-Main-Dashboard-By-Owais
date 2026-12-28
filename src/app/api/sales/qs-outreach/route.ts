import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { loadQsOutreach, loadReadyList } from "@/lib/qs-outreach";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Sales tab, admins only: the Quick Start outreach automations with live GHL
// numbers (owner order #282) and the names behind them (#292).
// ?list=ready = the "10 spots" ready list by name. Read only — nothing is changed or sent.
export async function GET(req: Request) {
  const auth = await getAuth();
  if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  try {
    if (new URL(req.url).searchParams.get("list") === "ready") return NextResponse.json({ people: await loadReadyList(createServiceClient()) });
    return NextResponse.json(await loadQsOutreach(createServiceClient()));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
