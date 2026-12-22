/* Coach Report, pay-per-appointment line (owner, 12/22/2026).
   For a pay-per-appointment client the line is: the deposits we got for her
   in the report month + the service fees she paid in that month, labelled
   "PPA". The Financing sheet's dollar amount for these clients is the same
   fee money typed in by hand, so it is NOT added again (adding both showed
   the same amount twice, once as "PPA" and once as "PPS"). */

/* by: how many deposits of each amount, e.g. [[50, 2], [25, 1]]. */
export type DepTotal = { n: number; usd: number; by: Array<[number, number]> };
export type PpaLine = { dep_n: number; dep_usd: number; dep_by?: Array<[number, number]>; fee_n: number; fee_usd: number; key: string };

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
): Map<string, Map<string, DepTotal>> {
  const out = new Map<string, Map<string, DepTotal>>();
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.biz_norm) continue;
    if (r.appt_id && (refunded.has(r.appt_id) || seen.has(r.appt_id))) continue;
    if (r.appt_id) seen.add(r.appt_id);
    const ym = depositMonth(r.deposit_date);
    if (!ym) continue;
    const m = out.get(ym) ?? new Map<string, DepTotal>();
    const t = m.get(r.biz_norm) ?? { n: 0, usd: 0, by: [] };
    const a = usd(r.amount);
    t.n++; t.usd += a;
    const g = t.by.find((x) => x[0] === a);
    if (g) g[1]++; else t.by.push([a, 1]);
    t.by.sort((x, y) => y[0] - x[0]);
    m.set(r.biz_norm, t); out.set(ym, m);
  }
  return out;
}

/** Is this a pay-per-appointment client this month? Fees charged, or the sheet says so. */
export const isPpaClient = (feeN: number, sheetStatus: string | null | undefined) =>
  feeN > 0 || /pp[as]|v3/i.test(String(sheetStatus ?? ""));

/** The line's words (owner, 12/22/2026), e.g. "4 X $50 = $200 + $130 = $330 PPA".
    Mixed amounts: "2 X $50 + 1 X $25 = $125 + $130 = $255 PPA".
    No deposits: "0 X $50 = $0 + $180 = $180 PPA". */
export function ppaLineText(l: PpaLine): string {
  const m = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const by = l.dep_by?.length ? l.dep_by : [[l.dep_n ? l.dep_usd / l.dep_n : 50, l.dep_n] as [number, number]];
  const groups = by.map(([amt, n]) => `${n} X ${m(amt)}`).join(" + ");
  return `${groups} = ${m(l.dep_usd)} + ${m(l.fee_usd)} = ${m(l.dep_usd + l.fee_usd)} PPA`;
}

/** Monthly (not pay-per-appointment) client who also got deposits this month
    (owner, 12/22/2026, second wording): "$200 deposits + $697 = $897 · Paid".
    No monthly number (Paid Upfront, Grace…): "$100 deposits + Paid Upfront",
    no sum. Mixed deposit amounts: just their total. */
export function monthlyDepositLine(depUsd: number, usd: number, status: string): string {
  const m = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const st = status.trim();
  if (usd > 0) return `${m(depUsd)} deposits + ${m(usd)} = ${m(depUsd + usd)}${st ? ` · ${st}` : ""}`;
  return `${m(depUsd)} deposits + ${st || "$0"}`;
}
