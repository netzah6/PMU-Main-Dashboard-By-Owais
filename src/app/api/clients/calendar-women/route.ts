import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { calendarWomen } from "@/lib/calendar-women";

// GET ?owner=<Owner Full Name> → the women on this client's real GHL calendar
// with kept / cancelled counts (team only; Bookings box, owner 12/30/2026).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!(await getAuth())?.role) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const owner = String(req.nextUrl.searchParams.get("owner") ?? "").trim();
  if (!owner || owner.length > 120) return NextResponse.json({ ok: false, error: "no owner" });
  return NextResponse.json(await calendarWomen(owner));
}
