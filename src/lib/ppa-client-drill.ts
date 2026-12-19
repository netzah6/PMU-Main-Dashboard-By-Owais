import { createServiceClient } from "@/lib/supabase/server";
import { isCollected } from "@/lib/ppa-collected";
import type { getV3Roster } from "@/lib/ppa";
import { calendarStartRaw, visitDayOver } from "@/lib/pps-day-over";

/* The Deposits sheet writes its date as day/month/year text ("05/12/2026" =
   December 5). Screens read dates with new Date(), which takes that text
   the US way round and showed "May 12, 2026" (owner 12/08/2026). Hand the
   screens a plain date at midday instead, so it reads right and can not
   slip a day in any US time zone. Anything else (ISO, empty) is passed on
   untouched. Billing maths never used this text (the database reads the
   sheet date day-first itself), so only what people SEE changes. */
export function depositDateIso(raw: string | null): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return s;
  const day = Number(m[1]), month = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return s;
  return `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T12:00:00`;
}

/* One PPA client's full billing picture: every appointment with its charge
   status, the payments that went through, credits, and the activity log.
   Moved out of /api/ppa/client (11/11/2026) so the admin drill-down and the
   client-facing "My Billing" page read the SAME numbers. Throws if the
   refund check can't be read — showing refunded clients as Ready is a bug. */

type Svc = ReturnType<typeof createServiceClient>;
type RosterClient = Awaited<ReturnType<typeof getV3Roster>>[number];

type DepRow = {
  appt_id: string; business: string; contact_name: string | null; email: string | null;
  deposit_date: string | null; amount: string | null; status: string | null;
  notes: string | null; source: string | null;
};
type ChargeRow = {
  appt_id: string; charged: boolean; amount: number | null; note: string | null;
  charged_at: string | null; charged_by: string | null;
  excluded: boolean | null; exclude_reason: string | null;
  excluded_at: string | null; excluded_by: string | null;
  square_payment_id?: string | null;
};
type BillingRow = {
  appt_id: string; stage_name: string | null; is_session_done: boolean; is_five_star: boolean;
  position: number | null; start_time: string | null; appt_status: string | null; charge_status: string;
};

export async function buildClientDrill(svc: Svc, client: RosterClient) {
  const ownerKey = client.ownerKey;
  const [depRes, chgRes, billRes, cfgRes, refRes, sbRes, calRes, holdRes, tuRes] = await Promise.all([
    svc.from("ppa_deposit_rows").select("*").eq("biz_norm", client.bizNorm),
    svc.from("ppa_charges").select("*").eq("owner_key", ownerKey),
    svc.from("ppa_deposit_billing").select("*").eq("owner_key", ownerKey),
    svc.from("ppa_config").select("*").eq("owner_key", ownerKey).maybeSingle(),
    // Refunded deposits — the SAME rule the Ready count, the Charge button and
    // the auto-charge use (view ppa_refunded_deposits: business + email +
    // deposit date), so this list and those numbers always agree.
    svc.from("ppa_refunded_deposits").select("appt_id, refunded_at"),
    svc.from("ppa_selfbooked").select("appt_id, contact_id, contact_name, email, stage_name, done_at").eq("owner_key", ownerKey),
    svc.from("ppa_calendar_booked").select("appt_id, contact_id, contact_name, email, status, title, start_time").eq("owner_key", ownerKey),
    // Touch-up check (owner 12/19/2026): why a visit is held, and visits only
    // CALLED a touch-up. Best-effort: a read error only hides the notes — the
    // hold itself lives in charge_status from the billing view.
    svc.from("ppa_touchup_holds").select("appt_id, proof, source").eq("owner_key", ownerKey),
    svc.from("ppa_touchup_auto").select("appt_id, touchup_word").eq("owner_key", ownerKey),
  ]);
  const holdProof = new Map<string, string | null>();
  for (const h of (holdRes.data ?? []) as Array<{ appt_id: string; proof: string | null }>) holdProof.set(h.appt_id, h.proof);
  const touchupWord = new Set<string>();
  for (const t of (tuRes.data ?? []) as Array<{ appt_id: string; touchup_word: boolean }>) if (t.touchup_word) touchupWord.add(t.appt_id);

  // Owner 11/09/2026: a refunded deposit means the client didn't do the
  // appointment, so it is never billed. Fail loudly if the refund check can't
  // be read — silently showing refunded clients as Ready is the bug we fixed.
  if (refRes.error) throw new Error(`refund check failed: ${refRes.error.message}`);
  const refundedAtById = new Map<string, string | null>();
  for (const r of (refRes.data ?? []) as Array<{ appt_id: string; refunded_at: string | null }>) refundedAtById.set(r.appt_id, r.refunded_at);

  const chgBy = new Map<string, ChargeRow>();
  for (const r of (chgRes.data ?? []) as ChargeRow[]) chgBy.set(r.appt_id, r);
  const billBy = new Map<string, BillingRow>();
  for (const r of (billRes.data ?? []) as BillingRow[]) billBy.set(r.appt_id, r);

  // showedCount / noShowCount are the review decisions that measure show rate:
  // a charged appointment = the client showed; an exclude with reason "no_show"
  // = they didn't. Other exclude reasons void the row without affecting the rate.
  const summary = { deposits: 0, served: 0, pastDue: 0, upcoming: 0, noshow: 0, noAppt: 0, selfBooked: 0, readyToCharge: 0, excluded: 0, refunded: 0, duplicate: 0, touchup: 0, showed: 0, noShowMarked: 0, showRate: null as number | null };
  const appointments = ((depRes.data ?? []) as DepRow[]).map((d) => {
    const c = chgBy.get(d.appt_id);
    const b = billBy.get(d.appt_id);
    const chargeStatus = b?.charge_status ?? "no_appt";
    const charged = c?.charged ?? false;
    const excluded = c?.excluded ?? false;
    const excludeReason = c?.exclude_reason ?? null;
    // A refunded deposit is never billable — the client didn't come.
    const refunded = chargeStatus === "refunded" || refundedAtById.has(d.appt_id);
    const refundedAt = refundedAtById.get(d.appt_id) ?? null;
    summary.deposits++;
    if (chargeStatus === "served") summary.served++;
    else if (chargeStatus === "past_due") summary.pastDue++;
    else if (chargeStatus === "upcoming") summary.upcoming++;
    else if (chargeStatus === "noshow") summary.noshow++;
    // A second deposit for a visit another deposit already bills (owner 11/11/2026: one visit = one fee).
    else if (chargeStatus === "duplicate") summary.duplicate++;
    // Same client already had a session with this artist (owner 12/19/2026: bill once per client per artist).
    else if (chargeStatus === "touchup") summary.touchup++;
    else if (!refunded) summary.noAppt++; // refunded has its own count below
    if (excluded) summary.excluded++;
    if (refunded) summary.refunded++;
    if (excluded) { if (excludeReason === "no_show") summary.noShowMarked++; }
    else if (charged) summary.showed++;
    // Ready = a past appointment we haven't reviewed yet (not charged, not excluded).
    if (!charged && !excluded && !refunded && (chargeStatus === "served" || chargeStatus === "past_due")) summary.readyToCharge++;
    return {
      apptId: d.appt_id,
      // GHL contact id when the source row carries one (self-booked, calendar); deposits have only the email.
      contactId: null as string | null,
      contactName: d.contact_name,
      email: d.email,
      depositDate: depositDateIso(d.deposit_date),
      amount: d.amount,
      status: d.status,
      notes: d.notes,
      source: d.source,
      currentStage: b?.stage_name ?? null,
      appointmentDate: b?.start_time ?? null,
      appointmentStatus: b?.appt_status ?? null,
      chargeStatus,
      charged,
      excluded,
      excludeReason,
      refunded,
      refundedAt: refundedAt || null,
      chargedAmount: c?.amount ?? null,
      chargedAt: c?.charged_at ?? null,
      chargedBy: c?.charged_by ?? null,
      chargeNote: c?.note ?? null,
      touchupProof: chargeStatus === "touchup" ? (holdProof.get(d.appt_id) ?? null) : null,
      touchupWord: touchupWord.has(d.appt_id),
    };
  });
  // Self-booked shows: leads we sent that the artist booked on her end — no
  // deposit, but the show fee still applies. Same charge/void controls; the
  // view's Aug 1 cutoff keeps retainer-era history out.
  for (const s of (sbRes.data ?? []) as Array<{ appt_id: string; contact_id: string | null; contact_name: string | null; email: string | null; stage_name: string | null; done_at: string | null }>) {
    const c = chgBy.get(s.appt_id);
    const charged = c?.charged ?? false;
    const excluded = c?.excluded ?? false;
    summary.selfBooked++;
    if (excluded) summary.excluded++;
    if (excluded) { if (c?.exclude_reason === "no_show") summary.noShowMarked++; }
    else if (charged) summary.showed++;
    if (!charged && !excluded) summary.readyToCharge++;
    appointments.push({
      apptId: s.appt_id,
      contactId: s.contact_id,
      contactName: s.contact_name,
      email: s.email,
      depositDate: null,
      amount: null,
      status: null,
      notes: null,
      source: "self-booked",
      currentStage: s.stage_name,
      appointmentDate: s.done_at,
      appointmentStatus: null,
      chargeStatus: "self_booked",
      charged,
      excluded,
      excludeReason: c?.exclude_reason ?? null,
      refunded: false,
      refundedAt: null,
      chargedAmount: c?.amount ?? null,
      chargedAt: c?.charged_at ?? null,
      chargedBy: c?.charged_by ?? null,
      chargeNote: c?.note ?? null,
      touchupProof: null,
      touchupWord: false,
    });
  }
  // Chat-billed bookings ("Bill $X" on the Booked-in-chat panel). A row with
  // no Square payment id yet is decided-but-uncollected: it shows here as
  // ready so the client (e.g. Zuleika, 2026-08-23) doesn't vanish after the
  // flag is cleared; once the charge run collects it, it flips to charged.
  for (const c of (chgRes.data ?? []) as ChargeRow[]) {
    if (!c.appt_id.startsWith("chat:")) continue;
    if (!c.charged && !c.excluded) continue;
    const collected = isCollected({ ...c, excluded: false });
    const name = (c.note ?? "").split("— ").pop()?.trim() || null;
    summary.selfBooked++;
    if (c.excluded) summary.excluded++;
    else if (collected) summary.showed++;
    else summary.readyToCharge++;
    appointments.push({
      apptId: c.appt_id,
      contactId: null,
      contactName: name,
      email: null,
      depositDate: null,
      amount: null,
      status: null,
      notes: null,
      source: "chat",
      currentStage: null,
      appointmentDate: c.charged_at,
      appointmentStatus: null,
      chargeStatus: "chat_booked",
      charged: collected,
      excluded: !!c.excluded,
      excludeReason: c.exclude_reason,
      refunded: false,
      refundedAt: null,
      chargedAmount: c.amount,
      chargedAt: c.charged_at,
      chargedBy: c.charged_by,
      chargeNote: c.note,
      touchupProof: null,
      touchupWord: false,
    });
  }

  // Calendar-booked shows: the artist put a NO-DEPOSIT lead on her GHL
  // calendar. Past ones bill by default (same policy as past-due deposits);
  // future ones are upcoming info. The view excludes deposit and done-stage
  // leads, so nothing is ever double-billed across paths.
  const nowMs = Date.now();
  const calRaw = await calendarStartRaw(svc, ((calRes.data ?? []) as Array<{ appt_id: string }>).map((x) => x.appt_id));
  for (const s of (calRes.data ?? []) as Array<{ appt_id: string; contact_id: string | null; contact_name: string | null; email: string | null; status: string | null; title: string | null; start_time: string | null }>) {
    const c = chgBy.get(s.appt_id);
    const charged = c?.charged ?? false;
    const excluded = c?.excluded ?? false;
    // Billable from the day after, studio time (owner 12/14/2026).
    const past = visitDayOver(s.start_time, calRaw.get(s.appt_id) ?? null, nowMs);
    summary.selfBooked++;
    if (!past) summary.upcoming++;
    if (excluded) summary.excluded++;
    if (excluded) { if (c?.exclude_reason === "no_show") summary.noShowMarked++; }
    else if (charged) summary.showed++;
    if (past && !charged && !excluded) summary.readyToCharge++;
    appointments.push({
      apptId: s.appt_id,
      contactId: s.contact_id,
      contactName: s.contact_name,
      email: s.email,
      depositDate: null,
      amount: null,
      status: null,
      notes: s.title,
      source: "calendar",
      currentStage: null,
      appointmentDate: s.start_time,
      appointmentStatus: s.status,
      chargeStatus: past ? "calendar_booked" : "upcoming",
      charged,
      excluded,
      excludeReason: c?.exclude_reason ?? null,
      refunded: false,
      refundedAt: null,
      chargedAmount: c?.amount ?? null,
      chargedAt: c?.charged_at ?? null,
      chargedBy: c?.charged_by ?? null,
      chargeNote: c?.note ?? null,
      touchupProof: null,
      touchupWord: false,
    });
  }
  const reviewed = summary.showed + summary.noShowMarked;
  summary.showRate = reviewed > 0 ? Math.round((summary.showed / reviewed) * 100) : null;
  // Chronological by appointment date (user request: "organize by the Appt
  // date column") — oldest first so past sessions read top-down into future
  // bookings; rows with no appointment sink to the bottom (newest deposit
  // first among those).
  const apptTime = (a: (typeof appointments)[number]) => {
    const t = a.appointmentDate ? new Date(a.appointmentDate).getTime() : NaN;
    return isNaN(t) ? Number.POSITIVE_INFINITY : t;
  };
  appointments.sort((a, b) => {
    const ta = apptTime(a), tb = apptTime(b);
    if (ta !== tb) return ta - tb;
    return String(b.depositDate ?? "").localeCompare(String(a.depositDate ?? ""));
  });

  const cfg = (cfgRes.data ?? null) as { is_ppa: boolean; fee_per_appt: number; note: string | null } | null;

  // ── Payment history: every charge that went through, grouped per payment ──
  // One Square payment covers several shows (same square_payment_id); manual
  // marks batch by minute + marker. Receipt URLs derive from the payment id.
  const apptById = new Map<string, (typeof appointments)[number]>();
  for (const a of appointments) apptById.set(a.apptId, a);
  // "Square abc123 — Jane Doe" → "Jane Doe": the name saved with the charge,
  // for a show whose source row has since left the views (a calendar lead
  // moved to Session Done, a deposit row edited in the sheet).
  const nameFromNote = (note: string | null) => {
    const parts = String(note ?? "").split(" — ");
    return parts.length > 1 ? parts[parts.length - 1].trim() : "";
  };
  const coveredByCredit = (note: string | null) => String(note ?? "").startsWith("Covered by account credit");
  // Which date to show next to a charged show, and what it means. Only a
  // date that really is the session: a deposit lead's date is her LATEST
  // appointment, so one after the charge is her next booking (touch-up) and
  // is left out; a chat bill's date is when we billed; self-booked is when
  // she marked it done.
  const showDate = (r: ChargeRow, a: (typeof appointments)[number] | undefined): { date: string | null; dateLabel: string | null } => {
    if (r.appt_id.startsWith("chat:")) return { date: null, dateLabel: "booked in chat" };
    if (!a?.appointmentDate) return { date: null, dateLabel: null };
    if (a.chargeStatus === "self_booked") return { date: a.appointmentDate, dateLabel: "marked done" };
    if (r.charged_at && a.appointmentDate > r.charged_at) return { date: null, dateLabel: null };
    return { date: a.appointmentDate, dateLabel: "appointment" };
  };
  const payGroups = new Map<string, {
    paymentId: string | null; chargedAt: string | null; chargedBy: string | null;
    shows: number; gross: number; credit: number; total: number; manual: boolean; creditOnly: boolean;
    contacts: string[];
    // Which account credit(s) came off this charge, with the reason the
    // credit was given — the artist's "why only $90?" answer.
    credits: Array<{ amount: number; reason: string }>;
    // Each show, so the "Copy list" button can send the artist exactly who
    // she was charged for.
    items: Array<{ id: string; name: string; date: string | null; dateLabel: string | null }>;
  }>();
  for (const r of (chgRes.data ?? []) as ChargeRow[]) {
    if (!r.charged) continue;
    // A chat bill with no Square payment yet is decided, not collected — it
    // shows as ready above, so it doesn't belong in "went through". Unless
    // account credit settled it (no payment id by design).
    if (r.appt_id.startsWith("chat:") && !r.square_payment_id && !coveredByCredit(r.note)) continue;
    const key = r.square_payment_id ?? `manual:${(r.charged_at ?? "").slice(0, 16)}:${r.charged_by ?? ""}`;
    const g = payGroups.get(key) ?? {
      paymentId: r.square_payment_id ?? null, chargedAt: r.charged_at, chargedBy: r.charged_by,
      shows: 0, gross: 0, credit: 0, total: 0, manual: !r.square_payment_id, creditOnly: false,
      contacts: [], items: [], credits: [],
    };
    const a = apptById.get(r.appt_id);
    const name = a?.contactName || nameFromNote(r.note) || "(name not recorded)";
    g.shows++;
    g.gross += Number(r.amount) || 0;
    if (!r.square_payment_id && coveredByCredit(r.note)) g.creditOnly = true;
    g.contacts.push(name);
    g.items.push({ id: r.appt_id, name, ...showDate(r, a) });
    if ((r.charged_at ?? "") > (g.chargedAt ?? "")) g.chargedAt = r.charged_at;
    payGroups.set(key, g);
  }
  // Account credit that came off these charges. ppa_charges rows carry the
  // GROSS per-show fee, so without this a $135 run paid $100 by card + $35
  // credit would read $135. Same matching as /api/ppa/payments: by payment
  // id, and a credit-only settlement (no payment id) by day.
  const [{ data: creditRows }, { data: creditDefs }] = await Promise.all([
    svc.from("credit_applications").select("credit_id, amount, square_payment_id, applied_at").eq("owner_key", ownerKey),
    svc.from("client_credits").select("id, amount, applied, reason, decided_at").eq("owner_key", ownerKey).eq("status", "approved"),
  ]);
  type CreditDef = { id: string; amount: number | null; applied: number | null; reason: string | null; decided_at: string | null };
  const reasonOf = new Map<string, string>();
  for (const d of (creditDefs ?? []) as CreditDef[]) reasonOf.set(d.id, d.reason ?? "");
  for (const c of (creditRows ?? []) as Array<{ credit_id: string; amount: number | null; square_payment_id: string | null; applied_at: string | null }>) {
    let left = Number(c.amount) || 0;
    const reason = reasonOf.get(c.credit_id) ?? "";
    if (c.square_payment_id) {
      const g = payGroups.get(c.square_payment_id);
      if (g) { g.credit += left; g.credits.push({ amount: left, reason }); }
      continue;
    }
    // Credit-only: spread over that day's credit-settled groups (a run that
    // crosses a minute boundary lands in two manual groups).
    const day = String(c.applied_at ?? "").slice(0, 10);
    for (const g of payGroups.values()) {
      if (left <= 0 || !g.creditOnly || String(g.chargedAt ?? "").slice(0, 10) !== day) continue;
      const take = Math.min(left, Math.max(0, g.gross - g.credit));
      g.credit += take;
      if (take > 0) g.credits.push({ amount: take, reason });
      left -= take;
    }
  }
  for (const g of payGroups.values()) g.total = Math.max(0, g.gross - g.credit);
  const payments = [...payGroups.values()]
    .sort((a, b) => String(b.chargedAt ?? "").localeCompare(String(a.chargedAt ?? "")))
    .map((g) => ({
      ...g,
      receiptUrl: g.paymentId ? `https://squareup.com/receipt/preview/${g.paymentId}` : null,
    }));

  // Every approved credit, so the list can say what she was credited for and
  // how much of it is still unused.
  const credits = ((creditDefs ?? []) as CreditDef[])
    .map((d) => ({ amount: Number(d.amount) || 0, applied: Number(d.applied) || 0, reason: d.reason ?? "", approvedAt: d.decided_at }))
    .sort((a, b) => String(a.approvedAt ?? "").localeCompare(String(b.approvedAt ?? "")));

  // ── Activity log (owner, 2026-10-20) ───────────────────────────────────────
  // "We charged Tara, then gave her a $160 credit, now she has $60 left — but
  // who were the two clients the credit paid for?" One line per event, oldest
  // first, with the credit balance AFTER each step: a credit being added, a
  // card charge (and how much credit came off it), or shows settled by
  // credit alone. Built from the same groups and credit applications as the
  // lists above, so the numbers always agree with them.
  type LedgerEvent = {
    at: string; kind: "credit" | "card" | "credit_used";
    amount: number;            // credit: amount added; card: dollars collected; credit_used: credit spent
    creditUsed: number;        // card: credit that came off this charge
    names: string[]; reason: string | null; paymentId: string | null; receiptUrl: string | null; chargedBy: string | null;
    balanceAfter: number;      // unused credit after this event
  };
  const events: LedgerEvent[] = [];
  for (const d of (creditDefs ?? []) as CreditDef[]) {
    if (!d.decided_at) continue;
    events.push({ at: d.decided_at, kind: "credit", amount: Number(d.amount) || 0, creditUsed: 0, names: [], reason: d.reason ?? null, paymentId: null, receiptUrl: null, chargedBy: null, balanceAfter: 0 });
  }
  for (const g of payGroups.values()) {
    if (!g.chargedAt) continue;
    events.push({
      at: g.chargedAt, kind: g.creditOnly ? "credit_used" : "card",
      amount: g.creditOnly ? g.credit : g.total, creditUsed: g.credit,
      names: g.contacts, reason: null, paymentId: g.paymentId,
      receiptUrl: g.paymentId ? `https://squareup.com/receipt/preview/${g.paymentId}` : null, chargedBy: g.chargedBy, balanceAfter: 0,
    });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  let bal = 0;
  for (const e of events) {
    if (e.kind === "credit") bal += e.amount; else bal -= e.creditUsed;
    e.balanceAfter = Math.round(bal * 100) / 100;
  }
  const ledger = events.reverse(); // newest first on screen
  const creditLeft = Math.round(credits.reduce((n, c) => n + Math.max(0, c.amount - c.applied), 0) * 100) / 100;

  return {
    payments,
    credits,
    ledger,
    creditLeft,
    client: {
      ownerKey: client.ownerKey,
      ownerName: client.ownerName,
      business: client.business,
      status: client.status,
      isPpa: cfg?.is_ppa ?? false,
      // Sheet fee first — the financing sheet's latest month is authoritative.
      fee: client.sheetFee ?? (cfg ? Number(cfg.fee_per_appt) : 30),
      feeSource: client.sheetFee != null ? "sheet" : "dashboard",
      sheetNotes: client.sheetNotes,
      note: cfg?.note ?? null,
    },
    summary,
    appointments,
  };
}

export type ClientDrill = Awaited<ReturnType<typeof buildClientDrill>>;
