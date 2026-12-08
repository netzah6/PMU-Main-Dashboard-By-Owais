import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { accountStatusByRow } from "@/lib/ad-account-status";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Performance "Status" column: the ad account status per Clients Master row,
   Facebook's own nightly reading when it is fresh, else the sheet's value
   (see src/lib/ad-account-status.ts). Reads our own saved data only. */
export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const byRow = await accountStatusByRow(createServiceClient());
    return NextResponse.json({ byRow: Object.fromEntries(byRow) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
