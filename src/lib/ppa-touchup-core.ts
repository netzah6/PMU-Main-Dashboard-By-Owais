/* Touch-up check for the PPA billing tab (owner 12/19/2026, "Yes, add it").

   Rule: bill ONCE per client per artist. A visit leaves "ready to charge"
   ONLY when the same client already had a session with the SAME artist:
     - an earlier deposit with her whose session happened,
     - a GHL "showed" appointment with her before this deposit,
     - an earlier visit with her that was already billed, or
     - a team mark "earlier session confirmed" (our records can miss sessions
       from before our system — Evelia at Leila's, 12/19).
   The database does the matching (view ppa_touchup_holds; the billing view
   then gives the visit charge_status "touchup"). A first visit with the artist
   stays billable even when its appointment is CALLED a touch-up — that one
   only gets a note so the owner can see it.

   Pure shaping only — no database, so it is unit-tested. */

export type HoldRow = {
  appt_id: string; owner_key: string; proof: string | null;
  source: "team" | "auto"; marked_by: string | null; marked_at: string | null;
};
export type AutoRow = { appt_id: string; owner_key: string; proof: string | null; title: string | null; touchup_word: boolean };
export type BillRow = { appt_id: string; owner_key: string; charge_status: string; start_time: string | null };
export type ChargeRow = { appt_id: string; charged: boolean | null; excluded: boolean | null };
export type DepRow = { appt_id: string; contact_name: string | null; deposit_date: string | null };

export type TouchupItem = {
  apptId: string; ownerKey: string; ownerName: string; contactName: string | null;
  apptDate: string | null; depositDate: string | null; title: string | null;
  /** Why it is held — empty for a "word only" note. */
  proof: string | null;
  source: "team" | "auto" | null;
  markedBy: string | null;
};

/** Statuses that would be "ready to charge" if nothing held them. */
const BILLABLE = new Set(["served", "past_due"]);

export function buildTouchupLists(input: {
  holds: HoldRow[]; auto: AutoRow[]; billing: BillRow[]; charges: ChargeRow[]; deposits: DepRow[];
  nameByOwner: Map<string, string>;
}): { held: TouchupItem[]; wordOnly: TouchupItem[] } {
  const bill = new Map(input.billing.map((b) => [b.appt_id, b]));
  const chg = new Map(input.charges.map((c) => [c.appt_id, c]));
  const dep = new Map(input.deposits.map((d) => [d.appt_id, d]));
  const auto = new Map(input.auto.map((a) => [a.appt_id, a]));
  const onTab = (k: string) => input.nameByOwner.has(k);
  const open = (id: string) => { const c = chg.get(id); return !c?.charged && !c?.excluded; };

  const item = (apptId: string, ownerKey: string, proof: string | null, source: TouchupItem["source"], markedBy: string | null): TouchupItem => ({
    apptId, ownerKey, ownerName: input.nameByOwner.get(ownerKey) ?? ownerKey,
    contactName: dep.get(apptId)?.contact_name ?? null,
    apptDate: bill.get(apptId)?.start_time ?? null,
    depositDate: dep.get(apptId)?.deposit_date ?? null,
    title: auto.get(apptId)?.title ?? null,
    proof, source, markedBy,
  });

  // Held = the billing view says "touchup" (it already checked: billable
  // otherwise, not charged). Only clients on the tab, not voided.
  const held: TouchupItem[] = [];
  const heldIds = new Set<string>();
  for (const h of input.holds) {
    const b = bill.get(h.appt_id);
    if (!b || b.charge_status !== "touchup" || !onTab(b.owner_key) || !open(h.appt_id)) continue;
    if (heldIds.has(h.appt_id)) continue;
    heldIds.add(h.appt_id);
    held.push(item(h.appt_id, b.owner_key, h.proof, h.source, h.marked_by));
  }

  // Word only = the appointment is CALLED a touch-up, but no earlier session
  // with this artist was found → still billable; the owner sees a note.
  const wordOnly: TouchupItem[] = [];
  for (const a of input.auto) {
    if (!a.touchup_word || heldIds.has(a.appt_id)) continue;
    const b = bill.get(a.appt_id);
    if (!b || !BILLABLE.has(b.charge_status) || !onTab(b.owner_key) || !open(a.appt_id)) continue;
    wordOnly.push(item(a.appt_id, b.owner_key, null, null, null));
  }

  const byDate = (x: TouchupItem, y: TouchupItem) => String(y.apptDate ?? "").localeCompare(String(x.apptDate ?? ""));
  return { held: held.sort(byDate), wordOnly: wordOnly.sort(byDate) };
}

/** Plain reason text for a team mark — required, trimmed, capped. */
export function cleanReason(v: unknown): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (s.length < 3) return null;
  return s.slice(0, 500);
}

/**
 * Does an EARLIER deposit count as a real session with the artist?
 * Mirror of SQL public.ppa_earlier_visit_is_session (keep the two in step).
 * Only proof that belongs to THAT visit counts: it was charged (not voided,
 * not refunded). The client's lead stage (Session Done / 5-star) and the
 * appointment status are shared by every deposit of the client, so they are
 * NOT proof on their own (owner rule 12/19/2026). A "showed" appointment
 * before the new deposit, an earlier billed visit, or a team mark are checked
 * separately in the database.
 */
export function earlierVisitIsSession(v: {
  charged: boolean | null; excluded: boolean | null; refunded: boolean | null;
  // Present on purpose so callers see they are ignored:
  clientStageSessionDone?: boolean; clientStageFiveStar?: boolean;
}): boolean {
  return !!v.charged && !v.excluded && !v.refunded;
}
