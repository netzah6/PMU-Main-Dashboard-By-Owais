import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { switchAd, switchCampaign, switchOn, SWITCH_LOG, type Target } from "@/lib/fb-campaign-switch";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* Performance tab → Campaigns → on/off switch (src/lib/fb-campaign-switch.ts).
   Admins only. GET: is the switch on + the last changes. POST: switch one campaign. */
export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ on: false, allowed: false });
  const svc = createServiceClient();
  const { data } = await svc.from(SWITCH_LOG).select("created_at, kind, who, client, campaign_name, ad_name, from_status, to_status, result, read_back, error").order("created_at", { ascending: false }).limit(30);
  return NextResponse.json({ on: switchOn(), allowed: true, log: data ?? [] });
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ ok: false, error: "Only the owner and admins can switch campaigns and ads." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { kind?: unknown; adId?: unknown; sheetRow?: unknown; campaignId?: unknown; accountId?: unknown; to?: unknown; client?: unknown };
  const to = b.to === "ACTIVE" || b.to === "PAUSED" ? (b.to as Target) : null;
  if (!to) return NextResponse.json({ ok: false, error: "Only on or off is allowed." }, { status: 400 });
  /* A single ad (Task 71 add-on): the client is looked up on the server from its Performance row. */
  if (b.kind === "ad") {
    const r = await switchAd(createServiceClient(), { adId: String(b.adId ?? ""), sheetRow: Number(b.sheetRow), to, who: auth.email ?? auth.userId });
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  const res = await switchCampaign(createServiceClient(), {
    campaignId: String(b.campaignId ?? ""), accountId: String(b.accountId ?? ""), to,
    client: String(b.client ?? "").slice(0, 200), who: auth.email ?? auth.userId,
  });
  return NextResponse.json(res, { status: res.ok ? 200 : 409 });
}
