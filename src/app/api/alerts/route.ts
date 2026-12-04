import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import type { AlertRow } from "@/lib/alerts";
import { applyAddressFix } from "@/lib/address-check";
import type { AddrFields } from "@/lib/address-format";
import { isCoachAlert, isOwnerAlert, loadCoachIndex } from "@/lib/coach-alerts";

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
const HIDDEN_TYPES = "(ig_drop,discovery_no_call)";

export async function GET(req: NextRequest) {
  const gate = await requireAdmin();
  if ("error" in gate) return gate.error;
  const { svc } = gate;

  // ?count=1 → just the open count, for the nav badge.
  if (req.nextUrl.searchParams.get("count") === "1") {
    // Only the owner's own alerts count; the coaches' ones sit under "Coaches" (lib/coach-alerts).
    const { data } = await svc.from("alerts").select("type, source_key").eq("status", "open").not("type", "in", HIDDEN_TYPES).limit(1000);
    return NextResponse.json({ open: ((data ?? []) as Array<{ type: string; source_key: string }>).filter(isOwnerAlert).length });
  }

  const { data: openAll } = await svc
    .from("alerts").select("*").eq("status", "open").not("type", "in", HIDDEN_TYPES)
    .order("created_at", { ascending: false }).limit(400);
  /* Split (owner 12/04/2026): "open" = the owner's own alerts; "coach" = the
     Client Success Coaches' client problems, each with its coach and client
     name, for the "Coaches" view (lib/coach-alerts). */
  const all = (openAll ?? []) as AlertRow[];
  const who = await loadCoachIndex(svc);
  const open = all.filter(isOwnerAlert);
  const coach = all.filter(isCoachAlert).map((a) => ({ ...a, ...who(a) }));
  const { data: resolved } = await svc
    .from("alerts").select("*").eq("status", "resolved").neq("type", "discovery_no_call")
    .order("resolved_at", { ascending: false }).limit(50);
  return NextResponse.json({ open, coach, resolved: (resolved ?? []) as AlertRow[] });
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
