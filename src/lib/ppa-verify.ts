import { createHash } from "node:crypto";
import { isChatAwaiting } from "@/lib/ppa-collected";
import { createServiceClient } from "@/lib/supabase/server";
import { creditBalances, consumeCredit } from "@/lib/credits";
import { calendarStartRaw, visitDayOver } from "@/lib/pps-day-over";
import { closeLinksForShows, linksByOwner, type OpenLinkInfo } from "@/lib/ppa-links";
import { getPpaRoster, notesHaveAmount, type V3Client } from "@/lib/ppa";
import { failureGeneration, noteFailedAttempt, isReplayedAnswer, REPLAY_MARK } from "@/lib/ppa-retry";
import { expiringCardNote, flagStopsAutoCharge } from "@/lib/ppa-card-flags";
import {
  listCards,
  listAllCustomers,
  listRecentPayments,
  createCardPayment,
  SquarePaymentError,
  searchCustomersByEmail,
  searchCustomersByPhone,
  type SquareCard,
  type SquareCustomer,
} from "@/lib/square";

// ── PPS payment-method verification ──────────────────────────────────────────
// Answers, per PPS client, the question the billing tab can't: "if we charged
// this artist today, WHO would we charge and on WHAT card?" Read-only — this
// module never moves money. It exists so nothing is ever charged against a
// guessed Square customer or a stale card.
//
// Two rules it is built around:
//  1. Cards are read live, never cached against a client. Artists change their
//     payment method, so a stored card id is a wrong charge waiting to happen.
//  2. Square has no "default card" flag. Whoever charges must pick one; this
//     report names the card it would pick (newest enabled) and flags any client
//     where that choice isn't obvious.

export type FlagLevel = "block" | "warn" | "info";
export interface VerifyFlag { key: string; level: FlagLevel; message: string }

export interface VerifyCard {
  id: string;
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  cardholderName: string | null;
  enabled: boolean;
  expired: boolean;
  expiringSoon: boolean;   // within 60 days
  wouldCharge: boolean;    // the card this report would charge
  lastUsedAt: string | null; // most recent COMPLETED Square payment on this card
  isChosenDefault: boolean;  // admin picked this card on the Payment check tab
}

export interface VerifyShow {
  apptId: string;
  contactName: string | null;
  apptDate: string | null;
  chargeStatus: string;    // served | past_due | self_booked
}

export type MatchMethod = "email" | "phone" | "name" | "business" | "manual" | null;
export type MatchConfidence = "high" | "medium" | "low" | "none";

export interface VerifyMatch {
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  method: MatchMethod;
  confidence: MatchConfidence;
  /** Other customers that matched as well — an ambiguous match, not a match. */
  otherCandidates: Array<{ id: string; name: string; email: string | null }>;
}

export interface VerifyRow {
  ownerKey: string;
  ownerName: string;
  business: string;
  status: string;
  version: string;
  /** What we matched FROM (Clients Master). */
  email: string | null;
  phone: string | null;
  fee: number;
  feeSource: "sheet" | "dashboard";
  sheetNotes: string | null;
  autoCharge: boolean;
  /** Payment links that are open (waiting to be paid) or paid but need a
   *  human check — see src/lib/ppa-links.ts. */
  links: OpenLinkInfo[];
  /** Pending decline-retry loop, if a charge attempt failed on this client. */
  retry: { status: string; attempts: number; nextAttemptAt: string | null; lastError: string | null } | null;
  readyToCharge: number;
  /** What is actually charged: gross fees minus any approved account credit. */
  amount: number;
  /** Fees before credit — equal to `amount` when the client has no credit. */
  grossAmount: number;
  /** Approved credit being applied to this charge (0 when there is none). */
  creditApplied: number;
  pastDue: number;
  /** Set only on a partial charge: how many shows were ready in full. */
  partialOfShows?: number;
  /* An ARBITRARY-amount collection (owner, 2026-09-26: "I'd like to charge any
     amount"). The amount is cash off the card; it settles as many whole ready
     shows as it covers and the remainder below one fee becomes account credit,
     so a $30 payment against a $45 show is not lost — it comes off the next
     charge. Set even when it settles ZERO shows, which is the whole point. */
  amountOnly?: boolean;
  /** Cash collected beyond the whole shows it settled — becomes credit. */
  overpayCredit?: number;
  /** Extra entropy for the Square idempotency key — see restrictRowToAmount. */
  idempotencyBasis?: string;
  shows: VerifyShow[];
  match: VerifyMatch | null;
  cards: VerifyCard[];
  flags: VerifyFlag[];
  /** No blocking or warning flag, and there is actually something to charge. */
  safeToAutoCharge: boolean;
}

export interface VerifyReport {
  clients: VerifyRow[];
  missingFromMaster: string[];
  /** True when the Square customer list hit its page cap during name matching. */
  customerScanTruncated: boolean;
  totals: { clients: number; shows: number; amount: number; ready: number; blocked: number };
  generatedAt: string;
}

const normEmail = (v: unknown) => String(v ?? "").trim().toLowerCase();
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
/** Last 10 digits — ignores +1 / 001 country prefixes on either side. */
const phoneKey = (v: unknown) => { const d = digits(v); return d.length >= 10 ? d.slice(-10) : ""; };
const nameKey = (v: unknown) =>
  String(v ?? "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const bizKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

async function mapWithConcurrency<I, O>(items: I[], limit: number, worker: (item: I) => Promise<O>): Promise<O[]> {
  const out = new Array<O>(items.length);
  let next = 0;
  async function lane() { while (next < items.length) { const i = next++; out[i] = await worker(items[i]); } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  return out;
}

/** Expiry checks against the END of the expiry month (cards work all month). */
function expiryState(card: SquareCard, now: Date): { expired: boolean; expiringSoon: boolean } {
  if (!card.expMonth || !card.expYear) return { expired: false, expiringSoon: false };
  const endOfExpiry = new Date(Date.UTC(card.expYear, card.expMonth, 1)); // 1st of the following month
  const expired = endOfExpiry.getTime() <= now.getTime();
  const soon = !expired && endOfExpiry.getTime() - now.getTime() < 60 * 24 * 3600 * 1000;
  return { expired, expiringSoon: soon };
}

// Find the artist's Square customer against a pre-built local index of the
// whole customer list. One paginated list fetch serves every client — the
// per-client SearchCustomers calls this replaces are what tripped Square's
// per-method rate limit and painted the first live run red.
// Email is the only identifier trusted outright; phone is close behind; a
// name match is a suggestion the human has to confirm (name matching has put
// us on the wrong record before).
class CustomerIndex {
  byEmail = new Map<string, SquareCustomer[]>();
  byPhone = new Map<string, SquareCustomer[]>();
  byName = new Map<string, SquareCustomer[]>();
  byBiz = new Map<string, SquareCustomer[]>();
  constructor(customers: SquareCustomer[]) {
    const add = (m: Map<string, SquareCustomer[]>, k: string, c: SquareCustomer) => {
      if (!k) return;
      const list = m.get(k) ?? [];
      list.push(c);
      m.set(k, list);
    };
    for (const c of customers) {
      add(this.byEmail, normEmail(c.email), c);
      add(this.byPhone, phoneKey(c.phone), c);
      add(this.byName, nameKey(c.name), c);
      add(this.byBiz, bizKey(c.company), c);
      add(this.byBiz, bizKey(c.name), c);
    }
  }
}

async function matchCustomer(
  c: V3Client,
  email: string | null,
  phone: string | null,
  index: CustomerIndex,
): Promise<VerifyMatch | null> {
  const pick = (hits: SquareCustomer[], method: MatchMethod, confidence: MatchConfidence): VerifyMatch => {
    const [first, ...rest] = hits;
    return {
      customerId: first.id,
      customerName: first.name,
      customerEmail: first.email,
      customerPhone: first.phone ?? null,
      method,
      confidence: rest.length ? "low" : confidence,
      otherCandidates: rest.map((r) => ({ id: r.id, name: r.name, email: r.email })),
    };
  };

  const byEmail = email ? index.byEmail.get(normEmail(email)) : undefined;
  if (byEmail?.length) return pick(byEmail, "email", "high");

  const byPhone = phone ? index.byPhone.get(phoneKey(phone)) : undefined;
  if (byPhone?.length) return pick(byPhone, "phone", "medium");

  const byName = index.byName.get(nameKey(c.ownerName));
  if (byName?.length) return pick(byName, "name", "low");

  const byBiz = index.byBiz.get(bizKey(c.business));
  if (byBiz?.length) return pick(byBiz, "business", "low");

  // Not in the bulk list — which is CAPPED, and Square auto-creates customer
  // profiles for nearly every payment, so real artists can sit beyond it
  // (Abegail did). Targeted search for the misses only: a couple of requests
  // through the retrying squareFetch, nothing like the old per-client storm.
  if (email) {
    const hits = await searchCustomersByEmail(email).catch(() => []);
    if (hits.length) return pick(hits, "email", "high");
  }
  if (phone) {
    const want = phoneKey(phone);
    const hits = (await searchCustomersByPhone(phone).catch(() => []))
      .filter((h) => want && phoneKey(h.phone) === want);
    if (hits.length) return pick(hits, "phone", "medium");
  }

  return null;
}

type BillingRow = { owner_key: string; appt_id: string; charge_status: string; start_time: string | null };
type ChargeRow = {
  appt_id: string; owner_key?: string; charged: boolean | null; excluded: boolean | null;
  square_payment_id?: string | null; charged_at?: string | null; note?: string | null;
};
type DepRow = { appt_id: string; biz_norm: string; contact_name: string | null };

/**
 * @param ownerKeyFilter one owner key, or a set of them (a coach's book).
 *   Undefined = the whole roster.
 */
export async function buildVerifyReport(ownerKeyFilter?: string | Set<string>): Promise<VerifyReport> {
  const svc = createServiceClient();
  const { clients: allRoster, missingFromMaster } = await getPpaRoster();
  const keep = typeof ownerKeyFilter === "string"
    ? (k: string) => k === ownerKeyFilter
    : ownerKeyFilter instanceof Set ? (k: string) => ownerKeyFilter.has(k) : null;
  const roster = keep ? allRoster.filter((c) => keep(c.ownerKey)) : allRoster;
  const ownerKeys = roster.map((c) => c.ownerKey);
  const bizNorms = roster.map((c) => c.bizNorm).filter(Boolean);

  const [masterRes, cfgRes, billRes, chgRes, depRes, sbRes, calRes] = await Promise.all([
    svc.from("clients_master").select("data"),
    svc.from("ppa_config").select("owner_key, fee_per_appt, auto_charge, billing_exempt").in("owner_key", ownerKeys),
    svc.from("ppa_deposit_billing").select("owner_key, appt_id, charge_status, start_time").in("owner_key", ownerKeys),
    svc.from("ppa_charges").select("appt_id, owner_key, charged, excluded, square_payment_id, charged_at, note").in("owner_key", ownerKeys),
    svc.from("ppa_deposit_rows").select("appt_id, biz_norm, contact_name").in("biz_norm", bizNorms),
    svc.from("ppa_selfbooked").select("appt_id, owner_key, contact_name, done_at").in("owner_key", ownerKeys),
    svc.from("ppa_calendar_booked").select("appt_id, owner_key, contact_name, start_time").in("owner_key", ownerKeys),
  ]);

  // Approved-but-unused account credit knocks money off what we charge.
  const creditBy = await creditBalances(svc, ownerKeys);

  // Contact details come from Clients Master, the same sheet the roster is
  // built from — so a mismatch here is a sheet problem, visible in the report.
  const contactByKey = new Map<string, { email: string | null; phone: string | null }>();
  for (const r of (masterRes.data ?? []) as Array<{ data: Record<string, unknown> }>) {
    const d = r.data ?? {};
    const key = String(d["Owner Full Name"] ?? "").trim().toLowerCase();
    if (!key || contactByKey.has(key)) continue;
    contactByKey.set(key, {
      email: normEmail(d["Email"]) || null,
      phone: String(d["Phone"] ?? "").trim() || null,
    });
  }

  const feeBy = new Map<string, number>();
  const autoBy = new Map<string, boolean>();
  const exemptBy = new Map<string, boolean>();
  for (const r of (cfgRes.data ?? []) as Array<{ owner_key: string; fee_per_appt: number; auto_charge: boolean | null; billing_exempt?: boolean }>) {
    feeBy.set(r.owner_key, Number(r.fee_per_appt));
    autoBy.set(r.owner_key, !!r.auto_charge);
    exemptBy.set(r.owner_key, !!r.billing_exempt);
  }

  const chgBy = new Map<string, ChargeRow>();
  for (const r of (chgRes.data ?? []) as ChargeRow[]) chgBy.set(r.appt_id, r);

  const nameByAppt = new Map<string, string | null>();
  for (const r of (depRes.data ?? []) as DepRow[]) nameByAppt.set(r.appt_id, r.contact_name);

  // Same rule as ppa_billing_summary.ready_to_charge, so the money here always
  // equals the "To charge" worklist on the billing tab.
  const showsBy = new Map<string, VerifyShow[]>();
  const pastDueBy = new Map<string, number>();
  for (const b of (billRes.data ?? []) as BillingRow[]) {
    if (b.charge_status === "past_due") pastDueBy.set(b.owner_key, (pastDueBy.get(b.owner_key) ?? 0) + 1);
    if (b.charge_status !== "served" && b.charge_status !== "past_due") continue;
    const ch = chgBy.get(b.appt_id);
    if (ch?.charged || ch?.excluded) continue;
    const list = showsBy.get(b.owner_key) ?? [];
    list.push({
      apptId: b.appt_id,
      contactName: nameByAppt.get(b.appt_id) ?? null,
      apptDate: b.start_time,
      chargeStatus: b.charge_status,
    });
    showsBy.set(b.owner_key, list);
  }
  // Self-booked shows (leads we sent, booked directly with the artist — no
  // deposit) bill at the same fee. The view already applies the Aug 1 cutoff.
  for (const s of (sbRes.data ?? []) as Array<{ appt_id: string; owner_key: string; contact_name: string | null; done_at: string | null }>) {
    const ch = chgBy.get(s.appt_id);
    if (ch?.charged || ch?.excluded) continue;
    const list = showsBy.get(s.owner_key) ?? [];
    list.push({
      apptId: s.appt_id,
      contactName: s.contact_name,
      apptDate: s.done_at,
      chargeStatus: "self_booked",
    });
    showsBy.set(s.owner_key, list);
  }
  // Calendar-booked shows: no-deposit leads on the artist's GHL calendar whose
  // appointment DAY is over in the studio's own time — billed as shown by
  // default, same policy as past-due deposit appointments. Same-day and future
  // ones aren't billable yet (owner 12/14/2026: charge the day after, so the
  // artist had time to mark a no-show). The local day needs the GHL start
  // time with its offset, read from ghl_appointments.
  const nowMs = Date.now();
  const calRows = (calRes.data ?? []) as Array<{ appt_id: string; owner_key: string; contact_name: string | null; start_time: string | null }>;
  const rawStartBy = await calendarStartRaw(svc, calRows.filter((s) => s.start_time && Date.parse(s.start_time) < nowMs).map((s) => s.appt_id));
  for (const s of calRows) {
    if (!visitDayOver(s.start_time, rawStartBy.get(s.appt_id) ?? null, nowMs)) continue;
    const ch = chgBy.get(s.appt_id);
    if (ch?.charged || ch?.excluded) continue;
    const list = showsBy.get(s.owner_key) ?? [];
    list.push({
      apptId: s.appt_id,
      contactName: s.contact_name,
      apptDate: s.start_time,
      chargeStatus: "calendar_booked",
    });
    showsBy.set(s.owner_key, list);
  }

  // Chat-billed bookings awaiting collection: the "Bill $X" button on the
  // Booked-in-chat panel records the decision as a ppa_charges row, but no
  // Square payment exists yet (square_payment_id is null). Those join the
  // ready list here so the Monday auto-charge (or the manual Charge button)
  // actually collects the money — before 2026-08-23 they were silently
  // recorded as "charged" and never billed to anyone.
  for (const r of (chgRes.data ?? []) as ChargeRow[]) {
    if (!r.appt_id?.startsWith("chat:") || !r.owner_key) continue;
    if (!isChatAwaiting(r)) continue; // paid, voided, or settled from credit
    const name = (r.note ?? "").split("— ").pop()?.trim() || null;
    const list = showsBy.get(r.owner_key) ?? [];
    list.push({ apptId: r.appt_id, contactName: name, apptDate: r.charged_at ?? null, chargeStatus: "chat_booked" });
    showsBy.set(r.owner_key, list);
  }

  // One list fetch, matched locally — never a per-client Square search.
  // Recent payments feed each card's "last used"; if that call fails the
  // report still renders, just without last-used info.
  const [{ customers, truncated }, recentPayments, prefRes, retryRes, linkRes, payLinkBy] = await Promise.all([
    listAllCustomers(),
    listRecentPayments().catch(() => []),
    svc.from("ppa_card_prefs").select("owner_key, customer_id, card_id").in("owner_key", ownerKeys),
    svc.from("ppa_charge_retries").select("owner_key, status, attempts, next_attempt_at, last_error")
      .in("owner_key", ownerKeys).in("status", ["active", "exhausted"]),
    svc.from("ppa_customer_links").select("owner_key, customer_id").in("owner_key", ownerKeys),
    linksByOwner(ownerKeys).catch(() => new Map<string, OpenLinkInfo[]>()),
  ]);
  const index = new CustomerIndex(customers);

  // Newest COMPLETED payment per card (payments arrive newest-first). Cards
  // are matched by id when Square includes it, else by fingerprint.
  const lastUsedByCardId = new Map<string, string>();
  const lastUsedByFingerprint = new Map<string, string>();
  for (const p of recentPayments) {
    if (p.cardId && !lastUsedByCardId.has(p.cardId)) lastUsedByCardId.set(p.cardId, p.createdAt);
    if (p.cardFingerprint && !lastUsedByFingerprint.has(p.cardFingerprint)) lastUsedByFingerprint.set(p.cardFingerprint, p.createdAt);
  }

  const prefBy = new Map<string, { customer_id: string; card_id: string }>();
  for (const r of (prefRes.data ?? []) as Array<{ owner_key: string; customer_id: string; card_id: string }>)
    prefBy.set(r.owner_key, { customer_id: r.customer_id, card_id: r.card_id });

  // Admin-made links (drill-down "link this profile") — they override the
  // automatic matcher entirely.
  const linkBy = new Map<string, string>();
  for (const r of (linkRes.data ?? []) as Array<{ owner_key: string; customer_id: string }>)
    linkBy.set(r.owner_key, r.customer_id);

  const retryBy = new Map<string, { status: string; attempts: number; nextAttemptAt: string | null; lastError: string | null }>();
  for (const r of (retryRes.data ?? []) as Array<{ owner_key: string; status: string; attempts: number; next_attempt_at: string | null; last_error: string | null }>)
    retryBy.set(r.owner_key, { status: r.status, attempts: r.attempts, nextAttemptAt: r.next_attempt_at, lastError: r.last_error });

  const now = new Date();

  // Concurrency 2: after the customer list, the only Square traffic left is
  // one ListCards call per matched client, kept slow enough to stay under the
  // per-method rate limit even right after other tabs hit Square.
  const rows = await mapWithConcurrency(roster, 2, async (c): Promise<VerifyRow> => {
    const contact = contactByKey.get(c.ownerKey) ?? { email: null, phone: null };
    // The financing sheet's latest month states the fee; dashboard fee is the
    // fallback when the notes don't parse to one.
    const fee = c.sheetFee ?? feeBy.get(c.ownerKey) ?? 30;
    // Deposit-only client: keeps deposits, owes no per-show fee. No shows are
    // ever billable, so the auto-charge and Charge button have nothing to take.
    const exempt = exemptBy.get(c.ownerKey) ?? false;
    const shows = (exempt ? [] : showsBy.get(c.ownerKey) ?? []).sort((a, b) =>
      String(b.apptDate ?? "").localeCompare(String(a.apptDate ?? "")));
    const pastDue = pastDueBy.get(c.ownerKey) ?? 0;
    const flags: VerifyFlag[] = [];

    let match: VerifyMatch | null = null;
    let cards: VerifyCard[] = [];
    const pref = prefBy.get(c.ownerKey);
    let prefMissing = false;
    try {
      const linkedId = linkBy.get(c.ownerKey);
      if (linkedId) {
        // Manual link: the human already said WHO gets charged — find the
        // profile in the bulk list for display details (fall back to a bare
        // record if it's beyond the cap; cards still load by id).
        const prof = customers.find((x) => x.id === linkedId);
        match = {
          customerId: linkedId,
          customerName: prof?.name ?? "(linked profile)",
          customerEmail: prof?.email ?? null,
          customerPhone: prof?.phone ?? null,
          method: "manual",
          confidence: "high",
          otherCandidates: [],
        };
      } else {
        match = await matchCustomer(c, contact.email, contact.phone, index);
      }
      if (match) {
        const usable = (k: SquareCard) => k.enabled && !expiryState(k, now).expired;
        let raw = await listCards(match.customerId);
        // Square auto-creates duplicate customer profiles, and the artist's
        // working card can live on a different profile than the one her email
        // matched to. When the matched profile has no usable card, check every
        // other profile sharing her email / phone / name before concluding
        // "no usable card" (Abegail's case).
        if (!raw.some(usable)) {
          const altIds = [...new Set([
            ...match.otherCandidates.map((o) => o.id),
            ...(contact.email ? (index.byEmail.get(normEmail(contact.email)) ?? []) : []).map((x) => x.id),
            ...(contact.phone ? (index.byPhone.get(phoneKey(contact.phone)) ?? []) : []).map((x) => x.id),
            ...(index.byName.get(nameKey(c.ownerName)) ?? []).map((x) => x.id),
            ...(index.byBiz.get(bizKey(c.business)) ?? []).map((x) => x.id),
          ])].filter((id) => id !== match!.customerId).slice(0, 5);
          for (const id of altIds) {
            const alt = await listCards(id).catch(() => [] as SquareCard[]);
            if (alt.some(usable)) {
              raw = alt;
              // Charge the profile that actually owns the working card.
              match = { ...match, customerId: id };
              flags.push({
                key: "duplicate_profile_card",
                level: "warn",
                message: "Square holds duplicate profiles for this artist — her usable card lives on a different profile than the primary match, so that one will be charged. Consider merging her profiles in Square (Customers → Merge).",
              });
              break;
            }
          }
        }
        const lastUsedOf = (k: SquareCard) =>
          lastUsedByCardId.get(k.id) ?? (k.fingerprint ? lastUsedByFingerprint.get(k.fingerprint) : undefined) ?? null;
        // Which card gets charged, in order of trust:
        //   1. the card the admin explicitly chose (only if still usable —
        //      if it's gone or dead we BLOCK below, never silently switch),
        //   2. the card the client most recently paid with,
        //   3. the newest card on file (adding a card is a signal to use it).
        const chosen = pref && pref.customer_id === match.customerId
          ? raw.find((k) => k.id === pref.card_id)
          : undefined;
        if (pref && pref.customer_id === match.customerId && (!chosen || !usable(chosen))) prefMissing = true;
        const byLastUsed = raw.filter(usable).sort((a, b) =>
          String(lastUsedOf(b) ?? "").localeCompare(String(lastUsedOf(a) ?? "")));
        const wouldChargeId =
          (chosen && usable(chosen) ? chosen.id : null) ??
          (byLastUsed[0] && lastUsedOf(byLastUsed[0]) ? byLastUsed[0].id : null) ??
          raw.find(usable)?.id ?? null;
        cards = raw.map((k) => {
          const e = expiryState(k, now);
          return {
            id: k.id,
            brand: k.brand,
            last4: k.last4,
            expMonth: k.expMonth,
            expYear: k.expYear,
            cardholderName: k.cardholderName,
            enabled: k.enabled,
            expired: e.expired,
            expiringSoon: e.expiringSoon,
            wouldCharge: k.id === wouldChargeId,
            lastUsedAt: lastUsedOf(k),
            isChosenDefault: chosen?.id === k.id,
          };
        });
      }
    } catch (e) {
      flags.push({
        key: "square_error",
        level: "block",
        message: `Square lookup failed: ${e instanceof Error ? e.message : "unknown error"}`,
      });
    }

    // ── Flags ────────────────────────────────────────────────────────────────
    if (!match && !flags.length) {
      flags.push({
        key: "no_customer",
        level: "block",
        message: contact.email
          ? `No Square customer found for ${contact.email}${contact.phone ? `, ${contact.phone}` : ""}, "${c.ownerName}" or "${c.business}".`
          : `No email in Clients Master and no Square customer found for "${c.ownerName}" or "${c.business}".`,
      });
    }
    if (!contact.email) {
      flags.push({ key: "no_email_on_file", level: "warn", message: "No email in Clients Master — can't match on the one identifier we trust." });
    }
    if (match && match.otherCandidates.length) {
      flags.push({
        key: "ambiguous_match",
        level: "block",
        message: `${match.otherCandidates.length + 1} Square customers matched (${[match.customerName, ...match.otherCandidates.map((o) => o.name)].join(", ")}) — pick the right one before charging.`,
      });
    }
    if (match && (match.method === "name" || match.method === "business")) {
      flags.push({
        key: "name_match_only",
        level: "block",
        message: `Matched by ${match.method === "name" ? "name" : "business name"} only — Square has ${match.customerEmail ?? "no email"} on this customer, the sheet has ${contact.email ?? "none"}. Confirm it's the same person.`,
      });
    }
    if (match && match.method === "phone") {
      flags.push({ key: "phone_match", level: "warn", message: `Matched by phone (${contact.phone}) — email didn't match any Square customer.` });
    }
    if (match && !flags.some((f) => f.key === "square_error")) {
      const usable = cards.filter((k) => k.enabled && !k.expired);
      const charging = cards.find((k) => k.wouldCharge);
      if (prefMissing) {
        flags.push({
          key: "chosen_card_gone",
          level: "block",
          message: "The card you picked as default is no longer on file (or expired/disabled) — pick a card again before charging.",
        });
      }
      if (cards.length === 0) {
        flags.push({ key: "no_card", level: "block", message: "No card on file in Square — nothing to charge." });
      } else if (usable.length === 0) {
        // Spell out WHICH cards and why each is unusable, so "no usable card"
        // is checkable against what Square's dashboard shows.
        const why = cards.map((k) =>
          `${k.brand} ••${k.last4} (${!k.enabled ? "disabled" : `expired ${String(k.expMonth ?? "?").padStart(2, "0")}/${k.expYear ?? "?"}`})`).join(", ");
        flags.push({ key: "no_usable_card", level: "block", message: `${cards.length} card(s) on file, none usable: ${why}. Checked her duplicate Square profiles too. Add a current card in Square or send a payment link.` });
      } else if (usable.length > 1 && !charging?.isChosenDefault) {
        // Owner, 12/01/2026: with no card picked, always charge the one she
        // last paid with (newest if she never paid) — several cards must never
        // stop Monday's charge. It stays visible as a note.
        const how = charging?.lastUsedAt ? "the one they last paid with" : "the newest";
        flags.push({
          key: "multiple_cards",
          level: "info",
          message: `${usable.length} usable cards (${usable.map((k) => `${k.brand} ••${k.last4}`).join(", ")}). No card picked — charging ${how}, ${charging?.brand} ••${charging?.last4}. Pick one on her row to use a different card.`,
        });
      }
      const expiring = usable.find((k) => k.expiringSoon);
      if (expiring) {
        // Owner 12/21/2026: a card that still works is charged — only a note.
        flags.push(expiringCardNote(expiring));
      }
      const expiredCards = cards.filter((k) => k.expired);
      if (expiredCards.length && usable.length) {
        flags.push({
          key: "expired_card_on_file",
          level: "info",
          message: `${expiredCards.length} expired card(s) still on file (${expiredCards.map((k) => `••${k.last4}`).join(", ")}).`,
        });
      }
    }
    // Paused still pays for the appointments she already had (owner,
    // 12/01/2026: "we can still charge them for the appointments they owe"),
    // so it is a note, not something that stops Monday's charge.
    if (c.status === "paused") {
      flags.push({ key: "paused", level: "info", message: "Client is marked Paused in Clients Master — still charged for the appointments she owes." });
    }
    if (pastDue >= 3) {
      flags.push({
        key: "not_organized",
        level: "warn",
        message: `⚠ NOT ORGANIZED — ${pastDue} past appointments still sitting in "confirmed". Billed as shown by default, so double-check before charging.`,
      });
    }
    // The dashboard fee is written in the sheet notes → they agree, nothing
    // to check (owner, 12/01/2026: "$50 deposit + $50 per show" was flagged).
    const dashFee = feeBy.get(c.ownerKey);
    const sheetAgrees = dashFee != null && notesHaveAmount(c.sheetNotes, dashFee);
    if (c.sheetFee == null && !sheetAgrees && shows.length > 0) {
      flags.push({
        key: "fee_not_in_sheet",
        level: "warn",
        message: `Couldn't read a per-show fee from the financing sheet notes ("${c.sheetNotes ?? "no notes"}") — using the dashboard fee ${"$" + fee}. State it in the sheet to be sure.`,
      });
    }
    if (exempt) {
      flags.push({ key: "billing_exempt", level: "info", message: "No service fee — deposit-only client. Never charged." });
    } else if (shows.length === 0) {
      flags.push({ key: "nothing_to_charge", level: "info", message: "No shows waiting to be charged." });
    }

    // The admin picking a default card IS the identity confirmation: the pick
    // pins one Square profile + card, so match-quality warnings (phone-only
    // match, name-only match, ambiguous candidates) stop applying — and stop
    // permanently blocking Monday's auto-charge for that client.
    const chosenInEffect = cards.some((k) => k.isChosenDefault && k.wouldCharge);
    const resolvedByPick = new Set(["phone_match", "name_match_only", "ambiguous_match"]);
    const effectiveFlags = chosenInEffect ? flags.filter((f) => !resolvedByPick.has(f.key)) : flags;

    // NOT ORGANIZED never gates auto-charge: the agreement bills unorganized
    // "confirmed" appointments as shown BY DEFAULT, and most artists never
    // touch their pipeline — treating the nudge chip as a blocker would mean
    // Monday almost never charges anyone. It stays visible as a warning.
    const blocking = effectiveFlags.some(flagStopsAutoCharge);
    return {
      ownerKey: c.ownerKey,
      ownerName: c.ownerName,
      business: c.business,
      status: c.status,
      version: c.version,
      email: contact.email,
      phone: contact.phone,
      fee,
      feeSource: (c.sheetFee != null ? "sheet" : "dashboard") as "sheet" | "dashboard",
      sheetNotes: c.sheetNotes,
      autoCharge: autoBy.get(c.ownerKey) ?? false,
      retry: retryBy.get(c.ownerKey) ?? null,
      links: payLinkBy.get(c.ownerKey) ?? [],
      readyToCharge: shows.length,
      ...(() => {
        const gross = shows.length * fee;
        const credit = Math.min(creditBy.get(c.ownerKey) ?? 0, gross);
        return { amount: Math.max(0, gross - credit), grossAmount: gross, creditApplied: credit };
      })(),
      pastDue,
      shows,
      match,
      cards,
      flags: effectiveFlags,
      safeToAutoCharge: shows.length > 0 && !blocking,
    };
  });

  rows.sort((a, b) => b.amount - a.amount || a.ownerName.localeCompare(b.ownerName));

  return {
    clients: rows,
    missingFromMaster: ownerKeyFilter ? [] : missingFromMaster,
    customerScanTruncated: truncated,
    totals: {
      clients: rows.length,
      shows: rows.reduce((s, r) => s + r.readyToCharge, 0),
      amount: rows.reduce((s, r) => s + r.amount, 0),
      ready: rows.filter((r) => r.safeToAutoCharge).length,
      blocked: rows.filter((r) => r.amount > 0 && !r.safeToAutoCharge).length,
    },
    generatedAt: now.toISOString(),
  };
}

// ── Executing a charge ───────────────────────────────────────────────────────
// Shared by the manual Charge button and the Monday auto-charge cron, so both
// paths enforce identical rules. Throws ChargeRefused when the row isn't
// chargeable; throws plain Error when Square declines.

export class ChargeRefused extends Error {}

// ── Partial charges ──────────────────────────────────────────────────────────
// Owner request 2026-09-26: "option to charge partially a client". A charge is
// recorded PER APPOINTMENT (one ppa_charges row each, carrying the Square
// payment id that covered it), so the honest way to collect part of the money
// is to charge a SUBSET of the ready shows: every dollar still maps to the
// exact shows it paid for, and the shows left out stay in Ready, so the
// remainder is never lost. Anything finer than one show has nowhere to live —
// a half-paid appointment would be marked charged for less than its fee and
// the difference would vanish from the ledger.
//
// Returns the row narrowed to `apptIds` with the money recomputed. The clamp
// lives HERE, server-side, so a stale or hand-edited request can only ever
// charge LESS than the ready amount, never more.
export function restrictRowToShows(row: VerifyRow, apptIds: string[]): VerifyRow {
  const wanted = new Set(apptIds.map((id) => String(id).trim()).filter(Boolean));
  if (wanted.size === 0) throw new ChargeRefused("Pick at least one show to charge.");
  // Only shows that are ready on THIS freshly built row count — an id that was
  // ready when the page rendered but has since been charged or voided is gone.
  const shows = row.shows.filter((s) => wanted.has(s.apptId));
  if (shows.length !== wanted.size) {
    throw new ChargeRefused(
      `${wanted.size - shows.length} of the ${wanted.size} shows you picked are no longer ready to charge (already charged, voided, or the list moved) — reload and pick again.`,
    );
  }
  const gross = shows.length * row.fee;
  // Credit comes off the gross, same as a full charge. Capped at the full
  // charge's credit (all we know is approved) and at this partial's own gross,
  // so `amount` here can never exceed the full ready amount.
  const credit = Math.min(row.creditApplied, gross);
  return {
    ...row,
    shows,
    readyToCharge: shows.length,
    // Kept so the Square note (and any later dispute) reads "3 of 9 shows"
    // rather than looking like the client only ever owed 3.
    partialOfShows: shows.length < row.readyToCharge ? row.readyToCharge : undefined,
    grossAmount: gross,
    creditApplied: credit,
    amount: Math.max(0, gross - credit),
  };
}

/**
 * Narrow a row to an ARBITRARY cash amount instead of a set of shows.
 *
 * The amount is what comes off the card. It settles as many whole ready shows
 * as it covers, oldest first, and whatever is left over (always less than one
 * fee) is recorded as approved account credit, which the next charge draws
 * down automatically. So $30 against a $45 show settles nothing today and
 * leaves $15 owed next time — the money is never lost and never double-counted.
 *
 * Deliberately does NOT spend existing credit: the admin typed a cash figure,
 * and the cap is the NET amount owed (gross minus credit already approved), so
 * the client is never asked for money they do not owe. Any untouched credit
 * still applies to their next charge, and the totals reconcile across the two.
 */
export function restrictRowToAmount(row: VerifyRow, amountUsd: number): VerifyRow {
  const cents = Math.round(Number(amountUsd) * 100);
  if (!Number.isFinite(cents) || cents <= 0) {
    throw new ChargeRefused("Enter an amount greater than $0 to charge.");
  }
  /* Compare in CENTS. row.amount is shows x fee minus credit in floats, so
     5 x 44.99 is 224.94999999999996 and typing the 224.95 the screen shows
     was refused as "more than owed" by a fraction of a cent. */
  const owedCents = Math.round(row.amount * 100);
  if (cents > owedCents) {
    throw new ChargeRefused(
      `$${(cents / 100).toFixed(2)} is more than the $${(owedCents / 100).toFixed(2)} this client owes right now — lower the amount.`,
    );
  }
  const feeCents = Math.round(row.fee * 100);
  /* Integer division, for the same reason: with a $32.50 fee, 97.5/32.5 is
     2.9999999999999996 in floats, so an exact 3-show payment floored to 2 and
     banked a whole fee as "leftover" credit. */
  const covered = feeCents > 0 ? Math.min(row.shows.length, Math.floor(cents / feeCents)) : 0;
  /* OLDEST first — a balance is paid down from the front. buildVerifyReport
     sorts row.shows NEWEST first (line ~397), so slicing it directly settled
     the most recent appointments and left the most past-due ones outstanding. */
  const oldestFirst = [...row.shows].sort((a, b) =>
    String(a.apptDate ?? "").localeCompare(String(b.apptDate ?? "")));
  const shows = oldestFirst.slice(0, covered);
  /* Square is asked to be idempotent on the show set + amount, but an amount
     below one fee settles NO show, so that key collapsed to owner+amount and a
     second identical part payment was answered with the FIRST payment: nothing
     collected, "Charged" on screen. Bind the key to the client's billing state
     as well — the ready shows and the credit already approved. A double-click
     on one screen shares that state (still idempotent, as intended); a genuine
     second collection cannot, because the first one moved it (credit banked,
     and/or shows settled). */
  const basis = `${[...row.shows].map((sh) => sh.apptId).sort().join(",")}|${Math.round(row.creditApplied * 100)}|${Math.round(row.grossAmount * 100)}`;
  return {
    ...row,
    shows,
    readyToCharge: shows.length,
    partialOfShows: row.readyToCharge,
    amountOnly: true,
    idempotencyBasis: basis,
    grossAmount: cents / 100,
    creditApplied: 0,
    amount: cents / 100,
    overpayCredit: (cents - covered * feeCents) / 100,
  };
}

export interface ChargeOutcome {
  /** null when account credit covered the whole bill and no card was charged. */
  paymentId: string | null;
  receiptUrl: string | null;
  amount: number;
  shows: number;
  card: string;
  /** Set when the payment succeeded but recording it in the dashboard failed. */
  warning?: string;
}

export async function executeChargeForRow(row: VerifyRow, chargedBy: string): Promise<ChargeOutcome> {
  /* A cash amount that settles no whole show yet (e.g. $30 of a $45 show) is
     still a real collection — it becomes credit — so only the show-based paths
     require a ready show. */
  if (row.readyToCharge === 0 && !row.amountOnly) throw new ChargeRefused("Nothing to charge — no ready shows.");
  const blocks = row.flags.filter((f) => f.level === "block");
  if (blocks.length) throw new ChargeRefused(blocks.map((b) => b.message).join(" "));
  const apptIds = row.shows.map((s) => s.apptId).sort();

  // Approved credit covers the whole bill: settle the shows against the credit
  // and never touch the card. Square rejects $0 payments anyway.
  if (row.amount <= 0 && row.creditApplied > 0) {
    const svcFree = createServiceClient();
    const nowFree = new Date().toISOString();
    const namesFree = new Map(row.shows.map((sh) => [sh.apptId, sh.contactName]));
    const { error: freeErr } = await svcFree.from("ppa_charges").upsert(
      apptIds.map((apptId) => ({
        appt_id: apptId, owner_key: row.ownerKey, charged: true, amount: row.fee,
        charged_at: nowFree, charged_by: chargedBy, square_payment_id: null,
        note: `Covered by account credit${namesFree.get(apptId) ? ` — ${namesFree.get(apptId)}` : ""}`,
        excluded: false, exclude_reason: null, updated_at: nowFree,
      })),
      { onConflict: "appt_id" }
    );
    /* Fail CLOSED: if the shows were not recorded, the credit must not be
       spent. This used to consume the credit regardless and return a soft
       warning, so a failed upsert burned the client's balance while leaving
       every show still sitting in Ready — collectable a second time. Partial
       charges made this reachable for any picked subset whose gross fits
       inside the balance, not just a whole bill. */
    if (freeErr) {
      throw new ChargeRefused(
        `Could not record the shows, so the credit was NOT spent: ${freeErr.message}`
      );
    }
    await consumeCredit(svcFree, row.ownerKey, row.creditApplied, null);
    const linkWarnFree = await closeLinksForShows(row.ownerKey, apptIds).catch(() => null);
    return {
      ...(linkWarnFree ? { warning: linkWarnFree } : {}),
      paymentId: null, receiptUrl: null, amount: 0, shows: row.readyToCharge,
      card: `account credit ($${row.creditApplied})`,
    };
  }

  if (!row.match) throw new ChargeRefused("No Square customer matched.");
  const card = row.cards.find((c) => c.wouldCharge);
  if (!card) throw new ChargeRefused("No usable card to charge.");
  // Same client + same exact show set + same amount → same key → Square
  // returns the one existing payment instead of creating another. The show set
  // AND the amount are both in the key on purpose: with partial charges, two
  // collections on the same client differ only in which shows (and how much)
  // they cover, and a key that ignored that would make the second one silently
  // return the first payment — money never collected, shows marked charged.
  // Max 45 chars for Square.
  // …and after a failure Square ANSWERED, the key moves on (failureGeneration):
  // otherwise Square replays that old failure forever and the bank never sees
  // the retry. A double-click still shares one key; a network timeout does not
  // move it (the payment may have gone through).
  const generation = await failureGeneration(row.ownerKey);
  const idempotencyKey = createHash("sha256")
    .update(`pps:${row.ownerKey}:${apptIds.join(",")}:${row.amount}:${row.idempotencyBasis ?? ""}${generation ? `:f${generation}` : ""}`)
    .digest("hex")
    .slice(0, 45);

  let payment: Awaited<ReturnType<typeof createCardPayment>>;
  try {
    payment = await createCardPayment({
      customerId: row.match.customerId,
      cardId: card.id,
      amountCents: Math.round(row.amount * 100),
      idempotencyKey,
      note: row.amountOnly
        ? `PPS part payment $${row.amount}${row.readyToCharge ? ` — settles ${row.readyToCharge} of ${row.partialOfShows} show${row.partialOfShows === 1 ? "" : "s"} × $${row.fee}` : ""}${(row.overpayCredit ?? 0) > 0 ? `, $${row.overpayCredit} to account credit` : ""} — ${row.ownerName} (${row.business})`
        : `PPS ${row.readyToCharge}${row.partialOfShows ? ` of ${row.partialOfShows}` : ""} show${row.readyToCharge === 1 ? "" : "s"} × $${row.fee}${row.creditApplied > 0 ? ` less $${row.creditApplied} credit` : ""}${row.partialOfShows ? " (partial)" : ""} — ${row.ownerName} (${row.business})`,
      referenceId: row.ownerKey,
    });
  } catch (e) {
    if (e instanceof SquarePaymentError && e.httpStatus >= 400 && e.httpStatus < 500) {
      // Owner #397: every try must be a NEW try the bank sees. If Square
      // answered with a payment made minutes or days ago, it replayed an old
      // answer (same payment key) and the card was NOT tried. Say so in the
      // message, which lands in the run log and the retry list, where the
      // Alerts box finds it.
      const err = isReplayedAnswer(e.payment?.createdAt ?? null, Date.now())
        ? new SquarePaymentError(`${REPLAY_MARK} (Square sent back its answer from ${e.payment!.createdAt.slice(0, 16).replace("T", " ")} UTC, payment ${e.payment!.id}) — ${e.message}`, e.httpStatus, e.codes, e.payment)
        : e;
      await noteFailedAttempt(row.ownerKey, err.message).catch(() => {});
      throw err;
    }
    throw e;
  }

  // Mark every included appointment charged, carrying the Square payment id so
  // any later dispute can be traced back to the exact shows it covered.
  const now = new Date().toISOString();
  const svc = createServiceClient();
  const nameByApptId = new Map(row.shows.map((sh) => [sh.apptId, sh.contactName]));
  const { error } = await svc.from("ppa_charges").upsert(
    apptIds.map((apptId) => ({
      appt_id: apptId,
      owner_key: row.ownerKey,
      charged: true,
      amount: row.fee,
      charged_at: now,
      charged_by: chargedBy,
      square_payment_id: payment.id,
      note: `Square ${payment.id}${nameByApptId.get(apptId) ? ` — ${nameByApptId.get(apptId)}` : ""}`,
      excluded: false,
      exclude_reason: null,
      updated_at: now,
    })),
    { onConflict: "appt_id" }
  );

  // The charge was reduced by this much, so the credit is now spent.
  if (row.creditApplied > 0) await consumeCredit(svc, row.ownerKey, row.creditApplied, payment.id);

  // These shows are paid on the card now: delete any open payment link that
  // covers them, so the artist can't pay the same shows a second time.
  // Always — even if recording the shows failed, the card DID take the money.
  const linkWarning = await closeLinksForShows(row.ownerKey, apptIds).catch(() => null);

  /* Cash collected beyond the whole shows it settled is money we now hold for
     this client: bank it as APPROVED credit (it is a payment received, not a
     discretionary grant, so it needs no second approval) and the next charge
     draws it down automatically. Keyed on the Square payment id and written
     only if absent, so a retry that Square answers with the SAME payment
     cannot bank the remainder twice. */
  let creditWarning: string | null = null;
  const overpay = row.overpayCredit ?? 0;
  if (overpay > 0) {
    const reason = `Part payment ${payment.id} — $${overpay} left over after ${row.readyToCharge} show${row.readyToCharge === 1 ? "" : "s"}`;
    const { data: already } = await svc
      .from("client_credits").select("id").eq("owner_key", row.ownerKey).eq("reason", reason).limit(1);
    if (!already?.length) {
      const { error: creditErr } = await svc.from("client_credits").insert({
        owner_key: row.ownerKey,
        client_label: row.ownerName,
        amount: overpay,
        reason,
        status: "approved",
        applied: 0,
        requested_by: chargedBy,
        decided_by: chargedBy,
        decided_at: now,
      });
      /* This row is the ONLY record of the leftover — and when the amount
         settled no whole show it is the only record of the payment at all,
         because the ppa_charges upsert was handed an empty list. Swallowing
         the error would lose collected cash silently, so say it loudly with
         everything needed to repair it by hand. The payment already went
         through, so this must NOT throw. */
      if (creditErr) {
        creditWarning =
          `Charged $${row.amount} (Square ${payment.id}) but FAILED to record the $${overpay} leftover as credit: ${creditErr.message}.` +
          ` Add $${overpay} of approved credit to ${row.ownerName} by hand, or the client is short that much.`;
      }
    }
  }

  return {
    paymentId: payment.id,
    receiptUrl: payment.receiptUrl,
    amount: row.amount,
    shows: row.readyToCharge,
    card: `${card.brand} ••${card.last4}`,
    // The payment went through — a bookkeeping failure must be loud but must
    // NOT read as "charge failed" (an explicit retry is safe thanks to the
    // idempotency key, but the human needs to know money moved).
    ...(error || creditWarning || linkWarning ? {
      warning: [
        error && `CHARGED $${row.amount} (Square ${payment.id}) but recording it in the dashboard failed: ${error.message}. Mark the appointments charged manually.`,
        creditWarning,
        linkWarning,
      ].filter(Boolean).join(" "),
    } : {}),
  };
}
