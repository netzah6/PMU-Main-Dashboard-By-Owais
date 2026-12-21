import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { accountStatusByRow } from "@/lib/ad-account-status";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Performance "Status" column: the ad account status per Clients Master row,
   Facebook's own nightly reading when it is fresh, else the sheet's value
   (see src/lib/ad-account-status.ts). Reads our own saved data only. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    /* ?row=N: one client only (Clients profile ad-account button, owner 12/21/2026). */
    const row = Number(req.nextUrl.searchParams.get("row"));
    if (Number.isInteger(row) && row > 0) {
      const one = await accountStatusByRow(createServiceClient(), row);
      return NextResponse.json({ info: one.get(row) ?? null });
    }
    const byRow = await accountStatusByRow(createServiceClient());
    return NextResponse.json({ byRow: Object.fromEntries(byRow) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
