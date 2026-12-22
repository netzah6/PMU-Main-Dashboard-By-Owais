/* Coach Report, pay-per-appointment line (owner, 12/22/2026).
   For a pay-per-appointment client the line is: the deposits we got for her
   in the report month + the service fees she paid in that month, labelled
   "PPA". The Financing sheet's dollar amount for these clients is the same
   fee money typed in by hand, so it is NOT added again (adding both showed
   the same amount twice, once as "PPA" and once as "PPS"). */

export type PpaLine = { dep_n: number; dep_usd: number; fee_n: number; fee_usd: number; key: string };

/** Business name → the key the deposit list uses (letters and digits, lowercased). */
export const bizKey = (biz: string) => biz.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Deposit dates arrive as DD/MM/YYYY (sheet) or ISO (webhook). → "YYYY-MM", or null. */
export function depositMonth(v: string | null | undefined): string | null {
  const s = String(v ?? "").trim();
  const dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dm) return `${dm[3]}-${dm[2].padStart(2, "0")}`;
  const iso = s.match(/^(\d{4})-(\d{2})-\d{2}/);
  return iso ? `${iso[1]}-${iso[2]}` : null;
}

const usd = (v: unknown) => Number(String(v ?? "").replace(/[^0-9.]/g, "")) || 0;

/** Deposits per business per month, refunded deposits left out. */
export function depositsByMonth(
  rows: Array<{ appt_id: string | null; biz_norm: string | null; amount: string | null; deposit_date: string | null }>,
  refunded: Set<string>,
): Map<string, Map<string, { n: number; usd: number }>> {
  const out = new Map<string, Map<string, { n: number; usd: number }>>();
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.biz_norm) continue;
    if (r.appt_id && (refunded.has(r.appt_id) || seen.has(r.appt_id))) continue;
    if (r.appt_id) seen.add(r.appt_id);
    const ym = depositMonth(r.deposit_date);
    if (!ym) continue;
    const m = out.get(ym) ?? new Map<string, { n: number; usd: number }>();
    const t = m.get(r.biz_norm) ?? { n: 0, usd: 0 };
    t.n++; t.usd += usd(r.amount);
    m.set(r.biz_norm, t); out.set(ym, m);
  }
  return out;
}

/** Is this a pay-per-appointment client this month? Fees charged, or the sheet says so. */
export const isPpaClient = (feeN: number, sheetStatus: string | null | undefined) =>
  feeN > 0 || /pp[as]|v3/i.test(String(sheetStatus ?? ""));

/** The line's words: "3 deposits $150 + 2 fees $130 = $280 · PPA". */
export function ppaLineText(l: PpaLine): string {
  const m = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const parts = [
    `${l.dep_n} deposit${l.dep_n === 1 ? "" : "s"} ${m(l.dep_usd)}`,
    `${l.fee_n} fee${l.fee_n === 1 ? "" : "s"} ${m(l.fee_usd)}`,
  ];
  return `${parts.join(" + ")} = ${m(l.dep_usd + l.fee_usd)} · PPA`;
}
