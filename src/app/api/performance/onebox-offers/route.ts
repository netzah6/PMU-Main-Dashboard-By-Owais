import { NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { createServiceClient } from "@/lib/supabase/server";
import { offerOnly } from "@/lib/offer-text";

export const fetchCache = "force-no-store";

/* Performance tab, admin only (owner 12/06/2026): the offer each studio's
   one-box booking page shows right now — same text the live page uses
   (the sign-up note in brackets removed, lib/offer-text). */
export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const { data, error } = await createServiceClient().from("onebox_clients").select("slug, status, client_name, biz:config->>biz, offer:config->>offer");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const bySlug: Record<string, { offer: string; status: string; names: string[] }> = {};
  for (const r of (data ?? []) as { slug: string; status: string; client_name: string | null; biz: string | null; offer: string | null }[])
    bySlug[r.slug] = { offer: offerOnly(r.offer ?? "").trim(), status: r.status, names: [r.client_name, r.biz].filter(Boolean) as string[] };
  return NextResponse.json({ bySlug });
}
