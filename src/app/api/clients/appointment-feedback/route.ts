import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { teamFeedback } from "@/lib/client-app-feedback";

// GET ?owner=<Owner Full Name> → what this client told us in her app after
// her appointments (team only; shown on the client profile).
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // Anyone on the team (a dashboard role), nobody else.
  if (!(await getAuth())?.role) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ownerKey = String(req.nextUrl.searchParams.get("owner") ?? "").trim().toLowerCase();
  if (!ownerKey || ownerKey.length > 120) return NextResponse.json({ feedback: null });
  return NextResponse.json({ feedback: await teamFeedback(ownerKey) });
}
