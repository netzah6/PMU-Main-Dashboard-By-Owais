import { NextRequest, NextResponse } from "next/server";
import { dialerUsers, token } from "@/lib/power-dialer";
import { dialerSeat } from "@/lib/power-dialer-seat";
import { firstMonth } from "@/lib/dialer-months";
import { monthResults, salesEvents, type CalEvent } from "@/lib/setter-results";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

// Sales → Power Dialer → Activity → Calls per month: one person's monthly
// results (discoveries booked/held, demos booked, demo show rate), live from
// the GHL sales calendars (owner 12/21/2026). Admins pick anyone; a sales seat
// only gets its own. Read only.
//   GET ?user=<GHL user id>
let cache: { at: number; events: CalEvent[] } | null = null;

export async function GET(req: NextRequest) {
  try {
    const users = await dialerUsers();
    const seat = await dialerSeat(users);
    if (!seat) return NextResponse.json({ error: "Admins and sales seats only" }, { status: 403 });
    const want = seat.isAdmin ? req.nextUrl.searchParams.get("user") : seat.ghlUser?.id;
    if (!want || !users.some((u) => u.id === want)) return NextResponse.json({ error: "Unknown person" }, { status: 400 });
    // One read serves every person picked within 5 minutes.
    if (!cache || Date.now() - cache.at > 5 * 60_000) cache = { at: Date.now(), events: await salesEvents(await token()) };
    const months = monthResults(cache.events, want, firstMonth());
    return NextResponse.json({ user: want, months, checkedAt: new Date(cache.at).toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
