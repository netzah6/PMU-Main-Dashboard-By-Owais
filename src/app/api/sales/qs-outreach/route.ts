import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { loadQsOutreach } from "@/lib/qs-outreach";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Sales tab, admins only: the Quick Start outreach automations with live GHL
// numbers (owner order #282). Read only — nothing is changed or sent.
export async function GET() {
  const auth = await getAuth();
  if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  try {
    return NextResponse.json(await loadQsOutreach(createServiceClient()));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
