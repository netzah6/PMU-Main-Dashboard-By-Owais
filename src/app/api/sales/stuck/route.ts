import { NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { createServiceClient } from "@/lib/supabase/server";
import { getStuckState, runStuckAfterCall } from "@/lib/stuck-after-call";
import { SALES_ROLES, type UserRole } from "@/lib/types";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

/* "Stuck after call" box on the Sales tab: GET = last saved check (every
   30 min), POST = check GHL again now. Admins and sales seats only. */
async function allowed() {
  const auth = await getAuth();
  return !!auth?.role && ["admin", ...SALES_ROLES].includes(auth.role as UserRole);
}

export async function GET() {
  if (!(await allowed())) return NextResponse.json({ error: "Admins and sales seats only" }, { status: 403 });
  const s = await getStuckState(createServiceClient());
  return NextResponse.json({ items: s?.items ?? [], checkedAt: s?.checkedAt ?? null });
}

export async function POST() {
  if (!(await allowed())) return NextResponse.json({ error: "Admins and sales seats only" }, { status: 403 });
  try {
    const r = await runStuckAfterCall(createServiceClient());
    return NextResponse.json({ items: r.items, checkedAt: r.checkedAt });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
