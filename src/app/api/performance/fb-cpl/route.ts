import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { cplByRow, fbReadSummary, noSheetOn } from "@/lib/ad-cpl";

export const fetchCache = "force-no-store";
export const maxDuration = 30;

/* Performance CPL / Spent columns: spend and Facebook's own lead count per
   Clients Master row for the last 7 / 14 / 30 full days, from the nightly
   Facebook read (see src/lib/ad-cpl.ts). Reads our own saved data only. */
export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const svc = createServiceClient();
    const [byRow, read] = await Promise.all([cplByRow(svc), fbReadSummary(svc)]);
    /* noSheet: the Performance tab shows no Google Sheet number at all (src/lib/ad-cpl.ts NO_SHEET_KEY). */
    return NextResponse.json({ byRow: Object.fromEntries(byRow), read, noSheet: noSheetOn() });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
