import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { switchOn } from "@/lib/fb-campaign-switch";
import { changeBudget, getBudgetSettings } from "@/lib/fb-budget-change";
import { isBudgetPerson } from "@/lib/budget-rules";
import { canSwitch } from "@/lib/switch-roles";
import { cancelTarget, saveTarget, targetStatus } from "@/lib/budget-target";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* Performance tab → row panel → campaign "Budget ✎" (Task 125, src/lib/fb-budget-change.ts).
   People: a named list (BUDGET_PEOPLE in src/lib/budget-rules.ts) whose role is also admin, coach or media buyer.
   GET: may this person change budgets now (+ the limits). POST: change one campaign's daily budget. */
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  /* ?targets=id,id → the open budget targets of these campaigns (owner 12/21, src/lib/budget-target.ts). */
  const ids = (req.nextUrl.searchParams.get("targets") ?? "").split(",").filter((x) => /^\d{5,25}$/.test(x)).slice(0, 200);
  if (req.nextUrl.searchParams.has("targets")) return NextResponse.json({ targets: ids.length ? await targetStatus(createServiceClient(), ids) : [] });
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
  /* Owner 12/21: save a TARGET once; we walk there (≤ stepPct per change, one per hour). */
  if (body.mode === "target") {
    const r = await saveTarget(svc, {
      campaignId: String(body.campaignId ?? ""), accountId: String(body.accountId ?? ""), sheetRow: Number(body.sheetRow), target: Number(body.target),
      shownDaily: Number(body.shownDaily), client: String(body.client ?? ""), campaign: String(body.campaign ?? ""), who, role: auth.role ?? null,
    }, { settings });
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  const r = await changeBudget(svc, {
    campaignId: String(body.campaignId ?? ""), accountId: String(body.accountId ?? ""), sheetRow: Number(body.sheetRow),
    newDaily: Number(body.newDaily), confirm: String(body.confirm ?? ""), shownDaily: Number(body.shownDaily), who, role: auth.role,
  }, { settings });
  /* No owner text on budget changes any more (owner 12/18/2026, Task 137: only discovery call
     alerts). Every change is still in the budget log (the switch history on the Performance tab). */
  return NextResponse.json(r, { status: r.ok ? 200 : 409 });
}

/* Cancel a saved target (the budget stays where it is now). */
export async function DELETE(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canSwitch(auth.role) || !isBudgetPerson(auth.email)) return NextResponse.json({ ok: false, error: "Only the people the owner named can change budgets." }, { status: 403 });
  await cancelTarget(createServiceClient(), String(req.nextUrl.searchParams.get("campaignId") ?? ""));
  return NextResponse.json({ ok: true });
}
