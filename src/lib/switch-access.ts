import type { SupabaseClient } from "@supabase/supabase-js";
import type { SwitchInput, SwitchResult, AdSwitchInput, AdSwitchResult, Target } from "@/lib/fb-campaign-switch";

/* Who may use the campaign / ad on/off switch on the Performance tab.
   Owner 12/16/2026 (#97): "why the client success coaches can't turn off / on
   the campaign and ads from the performance main menu tab? Please turn that
   option for them and for the media buyers."
   Roles as the dashboard has them (Settings → Users):
     admin       = owner + admins
     editor      = Client Success Coach
     media_buyer = Media Buyer
   Every other role (sales, closer, va, no role) is refused ON THE SERVER.
   The role list itself is ONE shared check (src/lib/switch-roles.ts), also
   used by "Pause dates" (#96, owner 06:21: "Yes, them too"). The switch's
   key check (?check=1) and the switch history stay owner/admin only. */
export { SWITCH_ROLES, canSwitch, roleLabel } from "@/lib/switch-roles";
import { canSwitch, roleLabel } from "@/lib/switch-roles";

export type Auth = { userId: string; email: string | null; role: string | null };
export type SwitchDeps = {
  campaign: (svc: SupabaseClient, inp: SwitchInput) => Promise<SwitchResult>;
  ad: (svc: SupabaseClient, inp: AdSwitchInput) => Promise<AdSwitchResult>;
  /* The owner's note when a coach or media buyer switched something. Never throws. */
  tellOwner?: (svc: SupabaseClient, message: string) => Promise<unknown>;
  name?: (svc: SupabaseClient, userId: string) => Promise<string | null>;
};

/* POST /api/performance/campaign-switch, minus the HTTP parts (so roles can be tested). */
export async function switchRequest(svc: SupabaseClient, auth: Auth | null, body: Record<string, unknown>, deps: SwitchDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!auth) return { status: 401, body: { error: "Unauthorized" } };
  if (!canSwitch(auth.role)) return { status: 403, body: { ok: false, error: "Only the owner, admins, client success coaches and media buyers can switch campaigns and ads." } };
  const to = body.to === "ACTIVE" || body.to === "PAUSED" ? (body.to as Target) : null;
  if (!to) return { status: 400, body: { ok: false, error: "Only on or off is allowed." } };
  const who = auth.email ?? auth.userId;
  const role = auth.role;
  let res: SwitchResult | AdSwitchResult;
  let what: string;
  if (body.kind === "ad") {
    res = await deps.ad(svc, { adId: String(body.adId ?? ""), sheetRow: Number(body.sheetRow), to, who, role });
    what = "ad";
  } else {
    res = await deps.campaign(svc, {
      campaignId: String(body.campaignId ?? ""), accountId: String(body.accountId ?? ""), to,
      client: String(body.client ?? "").slice(0, 200), who, role,
      ...(body.sheetRow != null ? { sheetRow: Number(body.sheetRow) } : {}),
    });
    what = "campaign";
  }
  /* Owner's note: a coach or media buyer really changed something on Facebook. */
  if (res.ok && !res.same && role !== "admin" && deps.tellOwner) {
    const name = (await deps.name?.(svc, auth.userId).catch(() => null)) || who;
    let client = String(body.client ?? "").trim();
    if (!client && Number.isInteger(Number(body.sheetRow))) {
      const { data } = await svc.from("performance_overview").select("business_name").eq("sheet_row", Number(body.sheetRow)).maybeSingle();
      client = String(data?.business_name ?? "").trim();
    }
    await deps.tellOwner(svc, `🔌 ${name} (${roleLabel(role)}) turned ${to === "ACTIVE" ? "ON" : "OFF"} ${what === "ad" ? "an ad" : "a campaign"} on the Performance tab${client ? ` — ${client.slice(0, 80)}` : ""}. Switch history: Performance tab.`).catch(() => null);
  }
  return { status: res.ok ? 200 : 409, body: res as unknown as Record<string, unknown> };
}
