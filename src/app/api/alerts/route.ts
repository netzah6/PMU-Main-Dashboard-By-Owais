import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import type { AlertRow } from "@/lib/alerts";
import { isNameBox } from "@/lib/name-box";
import { applyAddressFix } from "@/lib/address-check";
import { fixPayLink } from "@/lib/pay-link-alert";
import type { AddrFields } from "@/lib/address-format";
import { coachKey, isCoachAlert, isOwnerAlert, loadActiveCoaches, loadClientStatusOf, loadCoachIndex, neverOwnerAlert, offboardedCheck, pausedCheck } from "@/lib/coach-alerts";

/* Split (owner 12/04/2026): the owner's own alerts, plus coach alerts whose
   coach has no coach login (left the team, never had one, or no coach) —
   someone has to check those; the rest go under "Coaches". */
async function splitAlerts(svc: ReturnType<typeof createServiceClient>, all: AlertRow[]) {
  const [who, active] = await Promise.all([loadCoachIndex(svc), loadActiveCoaches(svc)]);
  const mine: AlertRow[] = [];
  const coach: Array<AlertRow & { coach: string | null; client: string }> = [];
  for (const a of all) {
    /* "N contacts have a client's name" (owner 12/21/2026, second order):
       shown to nobody — not his list, not under Coaches. */
    if (isNameBox(a)) continue;
    if (!isCoachAlert(a)) { mine.push(a); continue; }
    const w = who(a);
    const row = { ...a, ...w };
    if (neverOwnerAlert(a)) { coach.push(active.has(coachKey(w.coach)) ? row : { ...row, coach: null }); continue; }
    if (active.has(coachKey(w.coach))) coach.push(row);
    if (isOwnerAlert(a) || !active.has(coachKey(w.coach))) mine.push(row);
  }
  return { mine, coach };
}

export const maxDuration = 60;

// Alerts board — admin only (it's the CEO's notification center).
async function requireAdmin() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const svc = createServiceClient();
  const { data: role } = await svc.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
  if (role?.role !== "admin") return { error: NextResponse.json({ error: "Admins only" }, { status: 403 }) };
  return { user, svc };
}

// Kept off the Alerts tab (the rows still exist for dedupe and self-closing):
//   ig_drop — deposit-rate drops live on the Freeze screen;
//   discovery_no_call — owner (11/20/2026) wants "Jennifer hasn't called …"
//   only as the text to his phone, not on the Alerts tab.
//   high_declining — owner (12/04/2026): not an alert for anyone; the
//   Declining % stays on the Reports tab.
//   ad_problem — owner (12/08/2026): not on the Alerts tab for anyone, not
//   under Coaches either; coaches read ad problems on the Performance tab.
//   low_open_times — owner (12/21/2026): not on the Alerts tab; the open-times
//   problem shows as a line for the artist on the Funnels timeline's Failed /
//   Dropped studios (read live there). The daily job still runs and closes its rows.
const HIDDEN_TYPES = "(ig_drop,discovery_no_call,high_declining,ad_problem,low_open_times)";

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if ("error" in gate) return gate.error;
  const { svc } = gate;

  // ?count=1 → just the open count, for the nav badge.
  if (req.nextUrl.searchParams.get("count") === "1") {
    // Only the owner's own list counts; the coaches' ones sit under "Coaches" (lib/coach-alerts).
    const { data } = await svc.from("alerts").select("*").eq("status", "open").not("type", "in", HIDDEN_TYPES).limit(1000);
    const statusOf = await loadClientStatusOf(svc);
    const [isPaused, isOff] = [pausedCheck(statusOf), offboardedCheck(statusOf)];
    return NextResponse.json({ open: (await splitAlerts(svc, ((data ?? []) as AlertRow[]).filter((a) => !isPaused(a) && !isOff(a)))).mine.length });
  }

  const { data: openAll } = await svc
    .from("alerts").select("*").eq("status", "open").not("type", "in", HIDDEN_TYPES)
    .order("created_at", { ascending: false }).limit(400);
  /* Paused clients' alerts wait off the board until the client is active
     again (owner, 12/05/2026) — lib/coach-alerts loadPausedCheck. */
  const statusOf = await loadClientStatusOf(svc);
  const [isPaused, isOff] = [pausedCheck(statusOf), offboardedCheck(statusOf)];
  /* Offboarded clients' boxes are not shown at all (owner, 12/27/2026). */
  const shown = ((openAll ?? []) as AlertRow[]).filter((a) => !isOff(a));
  const onHold = shown.filter(isPaused);
  const { mine: open, coach } = await splitAlerts(svc, shown.filter((a) => !isPaused(a)));
  const { data: resolved } = await svc
    .from("alerts").select("*").eq("status", "resolved").not("type", "in", "(discovery_no_call,high_declining,ad_problem,low_open_times)")
    .order("resolved_at", { ascending: false }).limit(50);
  return NextResponse.json({ open, coach, resolved: ((resolved ?? []) as AlertRow[]).filter((a) => !isNameBox(a)), onHold: onHold.length });
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin();
  if ("error" in gate) return gate.error;
  const { user, svc } = gate;

  const body = (await req.json().catch(() => ({}))) as { id?: string; action?: string };
  const id = String(body.id ?? "");
  const action = String(body.action ?? "");
  if (!id || !["resolve", "mute", "reopen", "apply"].includes(action)) {
    return NextResponse.json({ error: "id and action (resolve|mute|reopen|apply) required" }, { status: 400 });
  }

  /* Approve on an "Address fix" card (owner 11/28/2026): save only the 4
     address fields in GHL, then read them back. The card is claimed first
     (open → resolved) so a double click can never save twice; any failure
     puts it back to open with the reason. */
  if (action === "apply") {
    const who = user.email ?? user.id;
    /* Fix on a "Pay link broken" card (12/08/2026): the studio is checked
       again live, the right link is saved only if it is still wrong, then
       read back. Same claim-first rule as the address card below. */
    const { data: kind } = await svc.from("alerts").select("type").eq("id", id).maybeSingle();
    if (kind?.type === "pay_link") {
      const { data: card } = await svc.from("alerts")
        .update({ status: "resolved", resolved_by: `${who} (saving…)`, resolved_at: new Date().toISOString() })
        .eq("id", id).eq("type", "pay_link").eq("status", "open")
        .select("id, meta").maybeSingle();
      if (!card) return NextResponse.json({ error: "This card was already handled — refresh the page." }, { status: 409 });
      const m = (card.meta ?? {}) as Record<string, unknown>;
      const reopen = async (error: string, code = 502) => {
        await svc.from("alerts").update({ status: "open", resolved_by: null, resolved_at: null, meta: { ...m, error, error_at: new Date().toISOString() } }).eq("id", id);
        return NextResponse.json({ error }, { status: code });
      };
      try {
        const r = await fixPayLink(svc, String(m.location_id ?? ""));
        if (!r.ok && r.final) {
          await svc.from("alerts").update({ resolved_by: `system (${r.error})`, meta: { ...m, error: r.error } }).eq("id", id);
          return NextResponse.json({ error: r.error }, { status: 409 });
        }
        if (!r.ok) return reopen(r.error);
        await svc.from("alerts").update({ resolved_by: `${who} (${r.note})`, meta: { ...m, error: null } }).eq("id", id);
        return NextResponse.json({ success: true });
      } catch (e) {
        return reopen(e instanceof Error ? e.message : "saving failed");
      }
    }
    const { data: row } = await svc.from("alerts")
      .update({ status: "resolved", resolved_by: `${who} (saving…)`, resolved_at: new Date().toISOString() })
      .eq("id", id).eq("type", "address_fix").eq("status", "open")
      .select("id, meta").maybeSingle();
    if (!row) return NextResponse.json({ error: "This card was already handled — refresh the page." }, { status: 409 });
    const meta = (row.meta ?? {}) as Record<string, unknown>;
    const loc = String(meta.location_id ?? "");
    const cur = meta.current as AddrFields | undefined;
    const sug = meta.suggested as AddrFields | null | undefined;
    const fail = async (error: string, code = 502) => {
      await svc.from("alerts").update({ status: "open", resolved_by: null, resolved_at: null, meta: { ...meta, error, error_at: new Date().toISOString() } }).eq("id", id);
      return NextResponse.json({ error }, { status: code });
    };
    if (!loc || !cur || !sug) return fail("This card has no suggested address to save.", 400);
    try {
      const r = await applyAddressFix(svc, loc, cur, sug);
      if (!r.ok && r.final) {
        // Never to be saved (do-not-change list / pool): close the card.
        await svc.from("alerts").update({ resolved_by: `system (${r.error})`, meta: { ...meta, error: r.error } }).eq("id", id);
        return NextResponse.json({ error: r.error }, { status: 409 });
      }
      if (!r.ok) return fail(r.error);
      await svc.from("alerts").update({ resolved_by: `${who} (saved in GHL, checked)`, meta: { ...meta, after: r.after, error: null } }).eq("id", id);
      return NextResponse.json({ success: true, after: r.after });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "saving failed");
    }
  }
  // mute = resolve + never file this alert again (the scanner skips muted
  // twins); reopen clears it.
  const patch = action === "reopen"
    ? { status: "open", resolved_by: null, resolved_at: null, muted: false }
    : { status: "resolved", resolved_by: user.email ?? user.id, resolved_at: new Date().toISOString(), muted: action === "mute" };
  const { error } = await svc.from("alerts").update(patch).eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
