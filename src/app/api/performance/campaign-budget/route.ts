import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { switchOn } from "@/lib/fb-campaign-switch";
import { changeBudget, getBudgetSettings, usd } from "@/lib/fb-budget-change";
import { isBudgetPerson } from "@/lib/budget-rules";
import { canSwitch, roleLabel } from "@/lib/switch-roles";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* Performance tab → row panel → campaign "Budget ✎" (Task 125, src/lib/fb-budget-change.ts).
   People: a named list (BUDGET_PEOPLE in src/lib/budget-rules.ts) whose role is also admin, coach or media buyer.
   GET: may this person change budgets now (+ the limits). POST: change one campaign's daily budget. */
export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const s = await getBudgetSettings(createServiceClient());
  return NextResponse.json({ on: s.on && switchOn(), allowed: canSwitch(auth.role) && isBudgetPerson(auth.email), maxDaily: s.maxDaily, stepPct: s.stepPct });
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canSwitch(auth.role) || !isBudgetPerson(auth.email)) return NextResponse.json({ ok: false, error: "Only the people the owner named can change budgets." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const svc = createServiceClient();
  const settings = await getBudgetSettings(svc);
  const who = auth.email ?? auth.userId;
  const r = await changeBudget(svc, {
    campaignId: String(body.campaignId ?? ""), accountId: String(body.accountId ?? ""), sheetRow: Number(body.sheetRow),
    newDaily: Number(body.newDaily), confirm: String(body.confirm ?? ""), shownDaily: Number(body.shownDaily), who, role: auth.role,
  }, { settings });
  /* Owner's text on EVERY budget change (owner rule 12/17). Never blocks the answer. */
  if (r.ok) {
    try {
      const { data } = await svc.from("user_roles").select("team_name, sales_name").eq("user_id", auth.userId).maybeSingle();
      const name = (data?.team_name || data?.sales_name || who) as string;
      const { getCheckSettings, textTheOwner } = await import("@/lib/discovery-call-check");
      await textTheOwner((await getCheckSettings(svc)).phone,
        `💲 ${name} (${roleLabel(auth.role)}) changed a Facebook budget on the Performance tab — ${r.client.slice(0, 80)}, "${r.campaign.slice(0, 60)}": ${usd(r.from)} → ${usd(r.now)}/day (Facebook confirmed).`);
    } catch { /* the change is done and logged; the text is extra */ }
  }
  return NextResponse.json(r, { status: r.ok ? 200 : 409 });
}
