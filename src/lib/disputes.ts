// Bank disputes (chargebacks) on Commas deposits — owner, 11/29/2026.
// A payment with an OPEN dispute can't be refunded (Commas answers "card was
// declined"); the bank decides and returns the money itself. The Deposits tab
// lists open disputes and blocks Refund for those buyers.
// Shared by the Deposits page (client) and the API routes — no server-only imports here.

export const OPEN_DISPUTE_STATUSES = ["needs_response", "under_review", "warning_needs_response"] as const;
export const isOpenDispute = (s: unknown) => (OPEN_DISPUTE_STATUSES as readonly string[]).includes(String(s ?? ""));

export type DepositDispute = {
  id: string; status: string; reason: string | null; amount: number | null; dispute_fee: number | null;
  buyer_name: string | null; buyer_email: string | null; item_title: string | null;
  due_by: string | null; disputed_at: string | null;
};

/** app_settings key holding the webhook subscription id + its signing secret (admin-only table). */
export const DISPUTE_HOOK_KEY = "commas_dispute_webhook";

const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** Does this open dispute belong to this deposit? Same buyer email, and the
 *  disputed product ("Owner - Business") names the deposit's business when both are known. */
export function disputeMatchesDeposit(d: Pick<DepositDispute, "buyer_email" | "item_title">, email: unknown, business: unknown): boolean {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e || String(d.buyer_email ?? "").trim().toLowerCase() !== e) return false;
  const biz = norm(business), title = norm(d.item_title);
  return !biz || !title || title.includes(biz);
}
