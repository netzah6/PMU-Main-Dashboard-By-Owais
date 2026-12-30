import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { boardWomen } from "@/lib/board-women";

// GET ?owner=<Owner Full Name> → this client's paying women on her GHL board
// (Deposit Collected / Session Done / 5-star) with kept calendar bookings
// (team only; Bookings box, owner 12/30/2026). Read only.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!(await getAuth())?.role) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const owner = String(req.nextUrl.searchParams.get("owner") ?? "").trim();
  if (!owner || owner.length > 120) return NextResponse.json({ ok: false, error: "no owner" });
  return NextResponse.json(await boardWomen(owner));
}
