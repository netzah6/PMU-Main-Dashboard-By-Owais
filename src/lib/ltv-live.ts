/* LTV tab from the real payments (owner 12/28/2026, INBOX #309: "Yes, real payments").

   Why: the LTV tab used to be a plain copy of the ".Customer Lifetime Value"
   Google Sheet, and since ~May 2026 that sheet misses most money the
   dashboard itself charges in Square (monthly plans on saved cards, pay-per-visit
   fees), so the tab showed far less than really came in.

   Now:
   - Before CUTOFF (01/01/2026): the sheet rows, unchanged (history kept).
   - From CUTOFF on: every COMPLETED Square payment, read live, minus refunds
     and lost chargebacks. Sheet rows from 2026 that say "Square" are dropped
     (live Square replaces them, so nothing counts twice). 2026 sheet rows from
     other sources (PayPal, Whop…) are kept — Square can't see those.
   - Dashboard charge tables only LABEL Square payments (plan / pay per visit);
     they are never added on top, so nothing counts twice.
   - Lead $50 deposits are Fanbasis money, never in this list (as before).

   The Google Sheet is only read, never written. */
import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/onebox-insights";
import { normalizeOwnerKey } from "@/lib/normalizers";
import { getCustomers, getOrderCustomers, listAllCardOwners, listAllCustomers, listDisputes, listPaymentsBetween, squareConfigured, type RecentPayment, type SquareCustomer } from "@/lib/square";

type Svc = ReturnType<typeof createServiceClient>;

export const LTV_CUTOFF = "2026-01-01T00:00:00Z";
const CUTOFF_MS = Date.parse(LTV_CUTOFF);

export type LtvRow = {
  Date: string;                       // DD/MM/YYYY like the sheet
  "Full Name (On Payment)": string;
  "Full Name (When Sign Up)": string;
  Email: string;
  Amount: number;
  Source: string;                     // Square / PayPal / Whop / … (sheet values kept)
  Kind: string;                       // "Monthly plan" / "Pay per visit" / "Square" / "Sheet"
  origin: "sheet" | "square";
  ts: number;                         // ms, for sorting + month grouping
  receiptUrl?: string | null;
};

export type LtvLive = {
  builtAt: string;
  cutoff: string;
  rows: LtvRow[];
  warnings: string[];
  counts: { sheetKept: number; sheetSquare2026Dropped: number; square: number; squareNoName: number; refundedCents: number; chargebackCents: number };
};

/* Sheet dates: dd/mm/yyyy (day first, also single digits) or ISO. */
export function parseSheetDate(s: unknown): number | null {
  const v = String(s ?? "").trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v);
  if (m) {
    const a = +m[1], b = +m[2], y = +m[3];
    const [d, mo] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b];
    const t = Date.UTC(y, mo - 1, d, 12);
    return isNaN(t) ? null : t;
  }
  const t = Date.parse(v);
  return isNaN(t) ? null : t;
}

const ddmmyyyy = (ms: number) => {
  // Pacific day, like the business runs.
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(ms));
  return p; // dd/mm/yyyy
};
const usd = (v: unknown) => {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, ""));
  return isNaN(n) ? 0 : n;
};

let cache: { ts: number; data: LtvLive } | null = null;
const TTL_MS = 15 * 60 * 1000;

export async function getLtvLive(svc: Svc, opts: { fresh?: boolean } = {}): Promise<LtvLive> {
  if (!opts.fresh && cache && Date.now() - cache.ts < TTL_MS) return cache.data;
  const data = await build(svc);
  cache = { ts: Date.now(), data };
  return data;
}

async function build(svc: Svc): Promise<LtvLive> {
  const warnings: string[] = [];
  const counts = { sheetKept: 0, sheetSquare2026Dropped: 0, square: 0, squareNoName: 0, refundedCents: 0, chargebackCents: 0 };
  const rows: LtvRow[] = [];

  // 1) The sheet: history before the cut-off, and non-Square rows after it.
  const sheet = await fetchAllRows<{ data: Record<string, unknown> }>((a, b) =>
    svc.from("ltv_sheet1").select("data").order("id").range(a, b));
  const nameByEmail = new Map<string, string>(); // email → the name the sheet already uses for her
  for (const { data: d } of sheet) {
    const ts = parseSheetDate(d?.["Date"]);
    const src = String(d?.["Source"] ?? "").trim();
    const email = String(d?.["Email"] ?? "").trim().toLowerCase();
    const name = String(d?.["Full Name (On Payment)"] ?? "").trim();
    if (email && name && !nameByEmail.has(email)) nameByEmail.set(email, name);
    if (ts != null && ts >= CUTOFF_MS && src.toLowerCase() === "square") { counts.sheetSquare2026Dropped++; continue; }
    counts.sheetKept++;
    rows.push({
      Date: String(d?.["Date"] ?? ""), "Full Name (On Payment)": name,
      "Full Name (When Sign Up)": String(d?.["Full Name (When Sign Up)"] ?? "").trim(),
      Email: email, Amount: usd(d?.["Amount"]), Source: src, Kind: "Sheet", origin: "sheet", ts: ts ?? 0,
    });
  }

  // 2) Live Square from the cut-off.
  if (!squareConfigured()) {
    warnings.push("Square isn't connected here — showing only the sheet.");
    return { builtAt: new Date().toISOString(), cutoff: LTV_CUTOFF, rows, warnings, counts };
  }
  const payments = await listPaymentsBetween(LTV_CUTOFF, new Date().toISOString());
  if (payments.length >= 3000) warnings.push("Square returned 3,000 payments (the most one read takes); the oldest 2026 payments may be cut off.");

  // Labels from the dashboard's own charge records (same Square payment id).
  const kind = new Map<string, string>();
  const [subQ, ppsQ, ppsLog] = await Promise.all([
    svc.from("subscription_charges").select("square_payment_id").eq("status", "succeeded").not("square_payment_id", "is", null),
    svc.from("ppa_charges").select("square_payment_id").not("square_payment_id", "is", null),
    svc.from("ppa_autocharge_log").select("square_payment_id").eq("status", "charged").not("square_payment_id", "is", null),
  ]);
  for (const r of (subQ.data ?? []) as Array<{ square_payment_id: string }>) kind.set(r.square_payment_id, "Monthly plan");
  for (const r of [...(ppsQ.data ?? []), ...(ppsLog.data ?? [])] as Array<{ square_payment_id: string }>) kind.set(r.square_payment_id, "Pay per visit");

  // Who paid: payment's customer → card holder → order's customer.
  await nameCustomers(payments, warnings);
  const need = [...new Set(payments.map((p) => p.customerId).filter(Boolean) as string[])];
  const custById = new Map<string, SquareCustomer>();
  if (need.length) {
    try {
      const all = await listAllCustomers();
      for (const c of all.customers) custById.set(c.id, c);
      const missing = need.filter((id) => !custById.has(id));
      if (missing.length) for (const [id, c] of await getCustomers(missing.slice(0, 300))) custById.set(id, c);
      if (all.truncated) warnings.push("Square has more customers than one scan reads; a few payments may show without a name.");
    } catch (e) {
      warnings.push(`Couldn't read Square customers: ${String(e).slice(0, 120)}`);
    }
  }

  // Lost chargebacks come off, like Payment Check.
  const lost = new Map<string, number>();
  try {
    for (const d of await listDisputes()) if (d.paymentId && d.state !== "WON") lost.set(d.paymentId, (lost.get(d.paymentId) ?? 0) + d.amountCents);
  } catch (e) {
    warnings.push(`Couldn't read Square chargebacks: ${String(e).slice(0, 120)}`);
  }

  for (const p of payments) {
    const ts = Date.parse(p.createdAt);
    if (isNaN(ts) || ts < CUTOFF_MS) continue;
    const cb = lost.get(p.id) ?? 0;
    const net = p.amountCents - (p.refundedCents ?? 0) - cb;
    counts.refundedCents += p.refundedCents ?? 0;
    counts.chargebackCents += cb;
    if (net <= 0) continue;
    const c = p.customerId ? custById.get(p.customerId) : undefined;
    const email = (c?.email ?? "").trim().toLowerCase();
    // Keep her history together: the sheet's name for the same email wins.
    const name = (email && nameByEmail.get(email)) || (c?.name ?? "").trim();
    if (!name) counts.squareNoName++;
    counts.square++;
    rows.push({
      Date: ddmmyyyy(ts), "Full Name (On Payment)": name || "No name in Square", "Full Name (When Sign Up)": "",
      Email: email, Amount: net / 100, Source: "Square", Kind: kind.get(p.id) ?? "Square", origin: "square", ts,
      receiptUrl: p.receiptUrl,
    });
  }
  rows.sort((a, b) => b.ts - a.ts);
  return { builtAt: new Date().toISOString(), cutoff: LTV_CUTOFF, rows, warnings, counts };
}

async function nameCustomers(payments: RecentPayment[], warnings: string[]) {
  if (payments.some((p) => !p.customerId && (p.cardId || p.cardFingerprint))) {
    try {
      const owners = await listAllCardOwners();
      for (const p of payments) {
        if (p.customerId) continue;
        p.customerId = (p.cardId && owners.byCardId.get(p.cardId)) || (p.cardFingerprint && owners.byFingerprint.get(p.cardFingerprint)) || null;
      }
    } catch (e) {
      warnings.push(`Couldn't read Square saved cards: ${String(e).slice(0, 120)}`);
    }
  }
  const orderIds = [...new Set(payments.filter((p) => !p.customerId && p.orderId).map((p) => p.orderId as string))];
  if (orderIds.length) {
    try {
      const byOrder = await getOrderCustomers(orderIds);
      for (const p of payments) if (!p.customerId && p.orderId) p.customerId = byOrder.get(p.orderId) ?? null;
    } catch (e) {
      warnings.push(`Couldn't read Square orders: ${String(e).slice(0, 120)}`);
    }
  }
}

/* Client list for the Summary tab: one line per payment name, like the sheet's
   own Summary (Sheet2 groups by "Name On Payment"). */
export type LtvClient = { name: string; signed: string; ltv: number; payments: number; last: number };
export function clientsFrom(rows: LtvRow[], signedByName: Map<string, string>): LtvClient[] {
  const by = new Map<string, LtvClient>();
  for (const r of rows) {
    const name = r["Full Name (On Payment)"] || r["Full Name (When Sign Up)"];
    const key = normalizeOwnerKey(name);
    if (!key) continue;
    const c = by.get(key) ?? { name, signed: signedByName.get(key) ?? r["Full Name (When Sign Up)"] ?? "", ltv: 0, payments: 0, last: 0 };
    c.ltv += r.Amount;
    c.payments++;
    c.last = Math.max(c.last, r.ts);
    by.set(key, c);
  }
  return [...by.values()].sort((a, b) => b.ltv - a.ltv);
}

/* Per-month totals, sheet-only vs real, for the before/after check. */
export function monthTotals(rows: LtvRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const t = parseSheetDate(r.Date) ?? r.ts; // the shown (Pacific) day decides the month
    if (!t) continue;
    const m = new Date(t).toISOString().slice(0, 7);
    out.set(m, (out.get(m) ?? 0) + r.Amount);
  }
  return out;
}
