import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth, getPpaRoster } from "@/lib/ppa";
import { buildTouchupLists, cleanReason, type AutoRow, type BillRow, type ChargeRow, type DepRow, type HoldRow } from "@/lib/ppa-touchup-core";

/* "Touch-up? check" box on the PPA billing tab (owner 12/19/2026).
   GET  → visits held out of "ready to charge" because the same client already
          had a session with the same artist, plus visits only CALLED a
          touch-up (still billable, shown as a note).
   POST → a team mark "earlier session confirmed" on one visit (with the
          reason), or { action: "remove" } to take a mark away.
   Admin only. Moves no money and touches no auto-charge setting. */

export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const svc = createServiceClient();
  const { clients } = await getPpaRoster();
  const nameByOwner = new Map(clients.map((c) => [c.ownerKey, c.ownerName]));
  const ownerKeys = [...nameByOwner.keys()];

  const [holdRes, autoRes] = await Promise.all([
    svc.from("ppa_touchup_holds").select("appt_id, owner_key, proof, source, marked_by, marked_at").in("owner_key", ownerKeys),
    svc.from("ppa_touchup_auto").select("appt_id, owner_key, proof, title, touchup_word").in("owner_key", ownerKeys),
  ]);
  if (holdRes.error) return NextResponse.json({ error: holdRes.error.message }, { status: 500 });
  if (autoRes.error) return NextResponse.json({ error: autoRes.error.message }, { status: 500 });
  const holds = (holdRes.data ?? []) as HoldRow[];
  const auto = (autoRes.data ?? []) as AutoRow[];
  const ids = [...new Set([...holds.map((h) => h.appt_id), ...auto.map((a) => a.appt_id)])];
  if (ids.length === 0) return NextResponse.json({ held: [], wordOnly: [] });

  const [billRes, chgRes, depRes] = await Promise.all([
    svc.from("ppa_deposit_billing").select("appt_id, owner_key, charge_status, start_time").in("appt_id", ids),
    svc.from("ppa_charges").select("appt_id, charged, excluded").in("appt_id", ids),
    svc.from("ppa_deposit_rows").select("appt_id, contact_name, deposit_date").in("appt_id", ids),
  ]);
  const err = billRes.error ?? chgRes.error ?? depRes.error;
  if (err) return NextResponse.json({ error: err.message }, { status: 500 });

  return NextResponse.json(buildTouchupLists({
    holds, auto,
    billing: (billRes.data ?? []) as BillRow[],
    charges: (chgRes.data ?? []) as ChargeRow[],
    deposits: (depRes.data ?? []) as DepRow[],
    nameByOwner,
  }));
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json().catch(() => ({})) as { appt_id?: string; owner_key?: string; reason?: string; action?: string };
  const apptId = String(body.appt_id ?? "").trim();
  // Deposit visits only: the other paths (calendar, self-booked, chat) already
  // bill one visit per client.
  if (!/^d_[a-f0-9]{6,}$/.test(apptId)) return NextResponse.json({ error: "Pick a deposit visit" }, { status: 400 });
  const svc = createServiceClient();

  if (body.action === "remove") {
    const { error } = await svc.from("ppa_touchup_marks").delete().eq("appt_id", apptId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, removed: apptId });
  }

  const reason = cleanReason(body.reason);
  if (!reason) return NextResponse.json({ error: "Write why — e.g. her chat words saying the artist did her brows before" }, { status: 400 });
  // The visit must exist and belong to the client named.
  const { data: bill } = await svc.from("ppa_deposit_billing").select("owner_key").eq("appt_id", apptId).maybeSingle();
  if (!bill) return NextResponse.json({ error: "Visit not found" }, { status: 404 });
  const ownerKey = String((bill as { owner_key: string }).owner_key);
  if (body.owner_key && body.owner_key !== ownerKey) return NextResponse.json({ error: "That visit belongs to another client" }, { status: 400 });

  const { error } = await svc.from("ppa_touchup_marks").upsert({
    appt_id: apptId, owner_key: ownerKey, reason,
    marked_by: auth.email ?? auth.userId, marked_at: new Date().toISOString(),
  }, { onConflict: "appt_id" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, marked: apptId });
}
