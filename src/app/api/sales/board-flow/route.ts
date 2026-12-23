import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { boardPeople } from "@/lib/board-flow";

export const dynamic = "force-dynamic";

// The people behind one number on the Sales tab "Sales board in order" (owner 12/22/2026).
// Admins only. Read only: it returns the saved list, it changes nothing.
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth || auth.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  const q = { stage: p.get("stage") ?? undefined, kind: p.get("kind") ?? undefined, offer: p.get("offer") ?? undefined, step: p.get("step") ?? undefined };
  try {
    return NextResponse.json({ people: await boardPeople(createServiceClient(), q) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
