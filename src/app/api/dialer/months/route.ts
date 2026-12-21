import { NextRequest, NextResponse } from "next/server";
import { dialerUsers, token } from "@/lib/power-dialer";
import { dialerSeat } from "@/lib/power-dialer-seat";
import { firstMonth, monthPiece } from "@/lib/dialer-months";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

// Sales → Power Dialer → Activity → Calls per month (owner yes 12/21/2026).
//   GET [?cursor=<from the last piece>] → one piece of the GHL call log, counted
//   per person per Pacific month. The page asks again until done. Owner (admin)
//   only. Read only.
export async function GET(req: NextRequest) {
  try {
    const users = await dialerUsers();
    const seat = await dialerSeat(users);
    // Owner only (owner 12/21/2026: "I want it to only show to me as the admin").
    if (!seat?.isAdmin) return NextResponse.json({ error: "Owner only" }, { status: 403 });
    const from = firstMonth();
    const piece = await monthPiece(await token(), req.nextUrl.searchParams.get("cursor"), from);
    const table = piece.table;
    const names = Object.fromEntries(users.filter((u) => table[u.id]).map((u) => [u.id, u.name]));
    return NextResponse.json({ ...piece, table, names, from }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
