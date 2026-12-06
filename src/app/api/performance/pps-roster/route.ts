import { NextResponse } from "next/server";
import { getAuth, getPpaRoster } from "@/lib/ppa";

export const fetchCache = "force-no-store";

/* Performance tab, admin only (owner 12/06/2026): which clients are on pay
   per appointment, to filter Standard vs Pay per appointment. Same list as
   the PPS Billing tab (financing sheet's latest month marked PPS/PPA). */
export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const { clients } = await getPpaRoster();
  return NextResponse.json({
    owners: clients.map((c) => c.ownerKey),
    businesses: clients.map((c) => c.bizNorm).filter(Boolean),
  });
}
