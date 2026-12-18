import { NextRequest, NextResponse } from "next/server";
import { sendAsk } from "@/lib/review-ask";

/* Client app · "Ask for a Google review" on one finished visit (task #94).
   All the locks live in sendAsk (master switch, signed in, confirmed listing,
   her own done visit, never twice, texting hours). */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { token?: string; ref?: string };
  const a = await sendAsk(String(b.token ?? ""), String(b.ref ?? ""));
  return a.ok ? NextResponse.json(a) : NextResponse.json({ error: a.error }, { status: a.status });
}
