import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth, getPpaRoster } from "@/lib/ppa";
import { buildPpaClients } from "@/lib/ppa-overview";
import { buildVerifyReport } from "@/lib/ppa-verify";
import { squareConfigured } from "@/lib/square";
import { getCoachScope } from "@/lib/coach";
import { creditBalances } from "@/lib/credits";
import { isCollected } from "@/lib/ppa-collected";

// A Client Success Coach's slice of PPS Billing: the pay-per-show clients in
// THEIR book, what each has paid us, and — since 2026-09-23, at the owner's
// request — what is still to be charged on their upcoming appointments: the
// fee, the deposits charged, Upcoming / Ready / Self-booked / No appointment,
// and whether a card is on file.
//
// This REVERSES the 2026-09-08 "no pending money" rule for the coach view. What
// stays admin-only is the ACTION, not the number: no charge buttons, no
// appointment-level amounts, no Square write path is reachable from here.
//
// The counts come from buildPpaClients() — the same code the admin table uses —
// so a coach and an admin can never read different money off the same client.
export const maxDuration = 300;

// ?cards=1 is a second, slower pass (~2 Square reads per client). The table
// renders without it and fills the column in when it lands.
async function cardStatus(ownerKeys: Set<string>, me: string) {
  if (!squareConfigured() || ownerKeys.size === 0) return [];
  const [report, skipped] = await Promise.all([buildVerifyReport(ownerKeys), notCharging(ownerKeys, me)]);
  return report.clients.map((v) => {
    const card = v.cards.find((c) => c.wouldCharge) ?? null;
    return {
      ownerKey: v.ownerKey,
      // Who she still owes for — the SAME list and amount the admin's Charge
      // button uses (owner, 11/11/2026), with how each one was booked.
      owed: {
        amount: v.amount, gross: v.grossAmount, creditApplied: v.creditApplied, fee: v.fee,
        shows: v.shows.map((s) => ({ apptId: s.apptId, name: s.contactName, date: s.apptDate, how: s.chargeStatus })),
      },
      /* Contacts taken off the bill in the last 60 days (owner 12/02/2026:
         coaches can take off a no-show or a contact we shouldn't charge). */
      skipped: skipped.get(v.ownerKey) ?? [],
      hasCard: !!card,
      brand: card?.brand ?? null,
      last4: card?.last4 ?? null,
      // Why there is no usable card, in the coach's words — they are the ones
      // who have to ask the client to update it.
      reason: card ? null : !v.match ? "No Square customer" : v.cards.length ? "No usable card" : "No card on file",
    };
  });
}

const REASON_WORDS: Record<string, string> = { no_show: "No-show", cancelled: "Cancelled", not_a_fit: "Not a fit", refunded: "Refunded", test: "Test", ai_check: "Moved to a later date", other: "Other" };
async function notCharging(ownerKeys: Set<string>, me: string) {
  const out = new Map<string, Array<{ apptId: string; name: string | null; reason: string; by: string; at: string | null; mine: boolean }>>();
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data } = await createServiceClient().from("ppa_charges")
    .select("appt_id, owner_key, exclude_reason, excluded_by, excluded_at, note")
    .eq("excluded", true).eq("charged", false).gte("excluded_at", since).in("owner_key", [...ownerKeys]);
  for (const r of (data ?? []) as Array<{ appt_id: string; owner_key: string; exclude_reason: string | null; excluded_by: string | null; excluded_at: string | null; note: string | null }>) {
    const list = out.get(r.owner_key) ?? [];
    const by = String(r.excluded_by ?? "");
    list.push({
      apptId: r.appt_id,
      name: r.note?.includes("— ") ? r.note.split("— ").pop()!.trim() : null,
      reason: REASON_WORDS[r.exclude_reason ?? ""] ?? "Other",
      by: by.split("@")[0] || "admin",
      at: r.excluded_at,
      mine: !!me && by.toLowerCase() === me.toLowerCase(),
    });
    out.set(r.owner_key, list.sort((a, b) => String(b.at).localeCompare(String(a.at))));
  }
  return out;
}

export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin" && auth.role !== "editor") {
    return NextResponse.json({ error: "Coaches and admins only" }, { status: 403 });
  }

  const svc = createServiceClient();
  const requested = (req.nextUrl.searchParams.get("coach") ?? "").trim();
  const [scope, roster] = await Promise.all([
    getCoachScope(svc, auth, requested),
    getPpaRoster(),
  ]);

  const mine = roster.clients.filter((c) => !scope.ownerKeys || scope.ownerKeys.has(c.ownerKey));
  const ownerKeys = mine.map((c) => c.ownerKey);
  const ownerKeySet = new Set(ownerKeys);

  if (req.nextUrl.searchParams.get("cards") === "1") {
    try {
      return NextResponse.json({ cards: await cardStatus(ownerKeySet, auth.email ?? "") });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Card check failed" }, { status: 502 });
    }
  }

  type ChargeRow = { appt_id: string; owner_key: string; amount: number | null; charged_at: string | null; charged: boolean; excluded: boolean; square_payment_id: string | null; note: string | null };
  const paid = new Map<string, { shows: number; total: number; last: string | null }>();
  if (ownerKeys.length) {
    const { data } = await svc
      .from("ppa_charges")
      .select("appt_id, owner_key, amount, charged_at, charged, excluded, square_payment_id, note")
      .eq("charged", true)
      .in("owner_key", ownerKeys);
    for (const r of (data ?? []) as ChargeRow[]) {
      // Billed in chat but not paid yet is still in Ready — not "paid us".
      if (!isCollected(r)) continue;
      const p = paid.get(r.owner_key) ?? { shows: 0, total: 0, last: null };
      p.shows++;
      p.total += Number(r.amount) || 0;
      if ((r.charged_at ?? "") > (p.last ?? "")) p.last = r.charged_at;
      paid.set(r.owner_key, p);
    }
  }

  const [credits, billing] = await Promise.all([
    ownerKeys.length ? creditBalances(svc, ownerKeys) : Promise.resolve(new Map<string, number>()),
    ownerKeys.length ? buildPpaClients(mine) : Promise.resolve([]),
  ]);
  const billBy = new Map(billing.map((b) => [b.ownerKey, b]));

  const clients = mine.map((c) => {
    const p = paid.get(c.ownerKey);
    const b = billBy.get(c.ownerKey);
    return {
      ownerKey: c.ownerKey,
      ownerName: c.ownerName,
      business: c.business,
      status: c.status,
      coach: scope.coachByOwner.get(c.ownerKey) ?? "",
      shows: p?.shows ?? 0,
      paid: p?.total ?? 0,
      lastChargedAt: p?.last ?? null,
      credit: credits.get(c.ownerKey) ?? 0,
      // What is still to be charged (owner request 2026-09-23).
      fee: b?.fee ?? 0,
      feeSource: b?.feeSource ?? null,
      deposits: b?.deposits ?? 0,
      refundedCount: b?.refundedCount ?? 0,
      chargedCount: b?.chargedCount ?? 0,
      chargedAmount: b?.chargedAmount ?? 0,
      upcoming: b?.upcoming ?? 0,
      readyToCharge: b?.readyToCharge ?? 0,
      readyOwed: b?.readyOwed ?? 0,
      // What the next charge takes: Ready minus account credit — the same
      // math as the admin's "Charge $X" button.
      owes: Math.max(0, (b?.readyOwed ?? 0) - Math.min(credits.get(c.ownerKey) ?? 0, b?.readyOwed ?? 0)),
      selfBooked: b?.selfBooked ?? 0,
      selfBookedReady: b?.selfBookedReady ?? 0,
      noAppt: b?.noAppt ?? 0,
      billingExempt: b?.billingExempt ?? false,
    };
  });

  return NextResponse.json({
    coach: scope.coach,
    coaches: scope.coaches,
    isAdmin: auth.role === "admin",
    cardsAvailable: squareConfigured(),
    clients,
  });
}
