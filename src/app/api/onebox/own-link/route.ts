import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { personForQuickToken } from "@/lib/quick-link";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

/* Public: the artist page asks if the ?qs= link she opened is good. Only her
   first name goes back; the booking finds the rest on the server. */
export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  const slug = (req.nextUrl.searchParams.get("slug") ?? "").slice(0, 100);
  try {
    const { data: client } = await createServiceClient().from("onebox_clients").select("location_id, status, extras").eq("slug", slug).maybeSingle();
    const ok = client && client.status !== "draft" && client.status !== "offboarded" && (client.extras as { template?: string } | null)?.template === "b2b";
    const p = ok ? await personForQuickToken(client.location_id as string, req.nextUrl.searchParams.get("t")) : null;
    return NextResponse.json(p ? { ok: true, first: p.firstName } : { ok: false }, { headers });
  } catch {
    return NextResponse.json({ ok: false }, { headers });
  }
}
