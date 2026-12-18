import { NextRequest, NextResponse } from "next/server";
import { confirmListing, forgetListing, searchForToken } from "@/lib/review-ask";

/* Client app · her Google listing for "Ask for a Google review" (task #94):
   search, confirm ("Yes, I confirm this is my Google My Business account"),
   or change it. Only when she is signed in (or the team) — never from a link alone. */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { token?: string; action?: string; q?: string; placeId?: string };
  const token = String(b.token ?? "");
  const a = b.action === "search" ? await searchForToken(token, String(b.q ?? ""))
    : b.action === "confirm" ? await confirmListing(token, String(b.placeId ?? ""))
    : b.action === "forget" ? await forgetListing(token)
    : { ok: false as const, error: "Unknown action", status: 400 };
  return a.ok ? NextResponse.json(a) : NextResponse.json({ error: a.error }, { status: a.status });
}
