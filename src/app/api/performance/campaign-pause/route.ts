import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { switchOn } from "@/lib/fb-campaign-switch";
import { cancelPause, guessTz, setPause, TABLE, ZONES } from "@/lib/campaign-pause";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* Performance tab → Campaigns → "Pause dates…" (src/lib/campaign-pause.ts). Admins only, like the switch.
   GET: open pauses (+ ?sheetRow=N → best-guess time zone). POST: { action: "set" | "cancel", … }. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ allowed: false, pauses: [] });
  const svc = createServiceClient();
  const sheetRow = Number(req.nextUrl.searchParams.get("sheetRow"));
  if (req.nextUrl.searchParams.has("sheetRow") && Number.isInteger(sheetRow)) {
    return NextResponse.json({ ...(await guessTz(svc, sheetRow)), zones: ZONES });
  }
  const { data } = await svc.from(TABLE).select("id, campaign_id, tz, off_on, back_on, status, was_off_already, last_error, tries")
    .in("status", ["scheduled", "paused"]);
  return NextResponse.json({ allowed: true, on: switchOn(), pauses: data ?? [], zones: ZONES });
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ ok: false, error: "Only the owner and admins can pause campaigns." }, { status: 403 });
  if (!switchOn()) return NextResponse.json({ ok: false, error: "The switch is off: Facebook has not given us the right to change campaigns yet." }, { status: 409 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const who = auth.email ?? auth.userId;
  const svc = createServiceClient();
  if (b.action === "cancel") {
    const r = await cancelPause(svc, String(b.campaignId ?? ""), who, { turnOn: b.turnOn === true });
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  if (b.action === "set") {
    const r = await setPause(svc, {
      campaignId: String(b.campaignId ?? ""), accountId: String(b.accountId ?? ""), sheetRow: Number(b.sheetRow),
      offOn: String(b.offOn ?? ""), backOn: String(b.backOn ?? ""), tz: String(b.tz ?? ""), who,
    });
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
}
