import { NextRequest, NextResponse } from "next/server";
import { dialerUsers, token } from "@/lib/power-dialer";
import { dialerSeat } from "@/lib/power-dialer-seat";
import { firstMonth, monthPiece } from "@/lib/dialer-months";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

// Sales → Power Dialer → Activity → Calls per month (owner yes 12/21/2026).
//   GET [?cursor=<from the last piece>] → one piece of the GHL call log, counted
//   per person per Pacific month. The page asks again until done. Admins see
//   everyone; a sales seat sees only its own row. Read only.
export async function GET(req: NextRequest) {
  try {
    const users = await dialerUsers();
    const seat = await dialerSeat(users);
    if (!seat) return NextResponse.json({ error: "Admins and sales seats only" }, { status: 403 });
    const from = firstMonth();
    const piece = await monthPiece(await token(), req.nextUrl.searchParams.get("cursor"), from);
    let table = piece.table;
    if (!seat.isAdmin) {
      const me = seat.ghlUser?.id;
      table = me && table[me] ? { [me]: table[me] } : {};
    }
    const names = Object.fromEntries(users.filter((u) => table[u.id]).map((u) => [u.id, u.name]));
    return NextResponse.json({ ...piece, table, names, from }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
