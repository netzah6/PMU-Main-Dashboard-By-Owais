import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { switchOn } from "@/lib/fb-campaign-switch";
import { cancelPause, guessTz, setPause, setStartOn, TABLE, ZONES } from "@/lib/campaign-pause";
import { canSwitch, roleLabel } from "@/lib/switch-roles";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* Performance tab → Campaigns → "Pause dates…" (src/lib/campaign-pause.ts). Same people as the on/off
   switch — owner, admins, coaches, media buyers — by the ONE shared check (src/lib/switch-roles.ts).
   GET: open pauses (+ ?sheetRow=N → best-guess time zone). POST: { action: "set" | "cancel", … }. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canSwitch(auth.role)) return NextResponse.json({ allowed: false, pauses: [] });
  const svc = createServiceClient();
  const sheetRow = Number(req.nextUrl.searchParams.get("sheetRow"));
  if (req.nextUrl.searchParams.has("sheetRow") && Number.isInteger(sheetRow)) {
    return NextResponse.json({ ...(await guessTz(svc, sheetRow)), zones: ZONES });
  }
  const { data } = await svc.from(TABLE).select("id, campaign_id, tz, off_on, back_on, status, was_off_already, last_error, tries, off_at")
    .in("status", ["scheduled", "paused"]);
  return NextResponse.json({ allowed: true, on: switchOn(), pauses: data ?? [], zones: ZONES });
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canSwitch(auth.role)) return NextResponse.json({ ok: false, error: "Only the owner, admins, client success coaches and media buyers can pause campaigns." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  /* Needs Facebook only to set a pause or to turn it on now. "Cancel and leave it off" always works, even with no Facebook key. */
  const needsFb = b.action === "set" || b.action === "start" || (b.action === "cancel" && b.turnOn === true);
  if (needsFb && !switchOn()) return NextResponse.json({ ok: false, error: "The switch is off: Facebook has not given us the right to change campaigns yet. You can still cancel a pause and leave the campaign off.", canLeaveOff: b.action === "cancel" }, { status: 409 });
  /* Recorded on the pause (set_by + every history line): who and their role. */
  const who = `${auth.email ?? auth.userId} (${roleLabel(auth.role)})`;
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
  if (b.action === "start") {
    const r = await setStartOn(svc, {
      campaignId: String(b.campaignId ?? ""), accountId: String(b.accountId ?? ""), sheetRow: Number(b.sheetRow),
      startOn: String(b.startOn ?? ""), tz: String(b.tz ?? ""), who,
    });
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
}
