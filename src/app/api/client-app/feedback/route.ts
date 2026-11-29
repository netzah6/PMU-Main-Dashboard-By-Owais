import { NextRequest, NextResponse } from "next/server";
import { saveFeedback, type FeedbackInput } from "@/lib/client-app-feedback";

/* Client app · "How did it go?": she saved what happened at one appointment.
   Information for the team only — nothing here touches billing, credits or
   her calendar. All the checks live in client-app-feedback. */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as ({ token?: string } & FeedbackInput) | null;
    if (!body) return NextResponse.json({ error: "Not available" }, { status: 400 });
    const r = await saveFeedback(String(body.token ?? ""), body);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status });
  } catch (e) {
    console.error("[client-app/feedback POST]", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
