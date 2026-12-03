/* Financing sheet — pay-per-appointment amounts (owner 12/03/2026).
 *
 * The owner used to type every pay-per-appointment client's monthly total
 * into the Financing sheet by hand. Each month tab ("December V2" / "Dec V2")
 * has the client rows: B = name, E = USD, F = payment status. The owner marks
 * pay-per-appointment clients with status "PPA" (was "PPS").
 *
 * Once a day this fills column E of the "PPA" rows with what the dashboard
 * actually charged that client that month (ppa_charges, charged, not excluded).
 *   - Only rows whose status is exactly "PPA" are touched, and only column E.
 *   - No rows are added; a client with no row stays out (listed in the report).
 *   - A client with no charges that month is left as it is (no 0 written).
 *   - Account credits are not new money, so they don't count.
 *   - Refunds made in Square come off (owner 12/03/2026): each charge keeps
 *     its Square payment; that payment's refunded amount is subtracted, never
 *     more than what the dashboard counted for it. If Square can't be read,
 *     that month is not written (no wrong totals).
 *   - If the same client has two PPA rows, only the first gets the amount.
 *   - The current month and the month before (late charges) are updated.
 */
import type { createServiceClient } from "@/lib/supabase/server";
import { getSheetsClient } from "@/lib/sheets";
import { FINANCE_SHEET_ID } from "@/lib/ceo-finance";
import { listPaymentsBetween } from "@/lib/square";

type Svc = ReturnType<typeof createServiceClient>;

const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TZ = "America/Los_Angeles";
/** First month this may touch (YYYYMM). */
export const FIRST_MONTH = 202612;

/** Lowercase, no parenthetical alias, letters/digits only. */
export function baseKey(s: string): string {
  return String(s ?? "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}
/** The alias inside parentheses ("Jane Doe (Janie)" → "janie"), or "". */
function aliasKey(s: string): string {
  const m = String(s ?? "").match(/\(([^)]*)\)/);
  return m ? m[1].toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() : "";
}
function fullKey(s: string): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Does a sheet name refer to this charge owner? Exact name first, then the
 *  name without the alias, then "Mary Ann Lee (Mia Lee)" ↔ "mia lee". */
export function sameClient(sheetName: string, ownerKey: string): boolean {
  const a = fullKey(sheetName), b = fullKey(ownerKey);
  if (!a || !b) return false;
  if (a === b) return true;
  const ab = baseKey(sheetName), bb = baseKey(ownerKey);
  if (ab && ab === bb) return true;
  const aa = aliasKey(sheetName), ba = aliasKey(ownerKey);
  if (aa && aa.split(" ").length > 1 && aa === bb) return true;
  if (ba && ba.split(" ").length > 1 && ba === ab) return true;
  return false;
}

export function money(v: unknown): number {
  const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function ym(d: Date): { y: number; m: number } {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric" }).formatToParts(d);
  return { y: Number(p.find((x) => x.type === "year")?.value), m: Number(p.find((x) => x.type === "month")?.value) };
}

/** UTC bounds of a Los Angeles calendar month (offset taken mid-month). */
function monthBounds(y: number, m: number): { from: string; to: string } {
  const off = (yy: number, mm: number) => {
    const d = new Date(Date.UTC(yy, mm - 1, 1, 12));
    const local = new Date(d.toLocaleString("en-US", { timeZone: TZ }));
    return d.getTime() - local.getTime();
  };
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  return {
    from: new Date(Date.UTC(y, m - 1, 1) + off(y, m)).toISOString(),
    to: new Date(Date.UTC(ny, nm - 1, 1) + off(ny, nm)).toISOString(),
  };
}

export interface FillRow { row: number; name: string; before: number; after: number; charges: number; changed: boolean }
export interface FillMonth {
  tab: string | null;
  month: string;
  ppaRows: number;
  updated: FillRow[];
  unchanged: number;
  noCharges: string[];
  duplicates: string[];
  chargedNoRow: Array<{ client: string; amount: number }>;
  refunds: Array<{ client: string; amount: number }>;
  error?: string;
}

export async function fillPpaFinance(svc: Svc, opts: { dryRun: boolean; now?: Date }): Promise<{ months: FillMonth[] }> {
  const now = opts.now ?? new Date();
  const cur = ym(now);
  const prev = cur.m === 1 ? { y: cur.y - 1, m: 12 } : { y: cur.y, m: cur.m - 1 };
  const sheets = await getSheetsClient();
  const meta = await sheets.spreadsheets.get({ spreadsheetId: FINANCE_SHEET_ID, fields: "sheets.properties.title" });
  const have = new Set((meta.data.sheets ?? []).map((x) => String(x.properties?.title ?? "")));

  const out: FillMonth[] = [];
  // Owner 12/03/2026: December 2026 onward only — earlier months stay as typed.
  for (const { y, m } of [prev, cur].filter((x) => x.y * 100 + x.m >= FIRST_MONTH)) {
    const label = MONTH_FULL[m - 1];
    const short = label.slice(0, 3);
    // 2026 tabs have no year; 2027 tabs may ("January V2 2027").
    const candidates = [`${label} V2 ${y}`, `${label} ${y} V2`, `${short} V2 ${y}`, `${label} V2`, `${short} V2`];
    const tab = candidates.find((t) => have.has(t)) ?? null;
    const res: FillMonth = { tab, month: `${y}-${String(m).padStart(2, "0")}`, ppaRows: 0, updated: [], unchanged: 0, noCharges: [], duplicates: [], chargedNoRow: [], refunds: [] };
    out.push(res);
    if (!tab) continue;

    const { from, to } = monthBounds(y, m);
    const { data: ch, error } = await svc.from("ppa_charges")
      .select("owner_key, amount, note, excluded, square_payment_id")
      .eq("charged", true).gte("charged_at", from).lt("charged_at", to);
    if (error) throw new Error(`ppa_charges: ${error.message}`);
    const totals = new Map<string, { amount: number; n: number }>();
    const byPayment = new Map<string, { owner: string; amount: number }>();
    for (const c of (ch ?? []) as Array<{ owner_key: string; amount: number | null; note: string | null; excluded: boolean | null; square_payment_id: string | null }>) {
      if (c.excluded || /account credit/i.test(c.note ?? "")) continue;
      const t = totals.get(c.owner_key) ?? { amount: 0, n: 0 };
      t.amount += Number(c.amount ?? 0); t.n += 1;
      totals.set(c.owner_key, t);
      if (c.square_payment_id) {
        const b = byPayment.get(c.square_payment_id) ?? { owner: c.owner_key, amount: 0 };
        b.amount += Number(c.amount ?? 0);
        byPayment.set(c.square_payment_id, b);
      }
    }
    // Square refunds on those payments (a refund made later still shows on
    // the original payment). Window padded a day each side.
    if (byPayment.size) {
      try {
        const pad = 24 * 3600 * 1000;
        const pays = await listPaymentsBetween(new Date(Date.parse(from) - pad).toISOString(), new Date(Date.parse(to) + pad).toISOString());
        const refunded = new Map(pays.filter((p) => p.refundedCents > 0).map((p) => [p.id, p.refundedCents / 100]));
        for (const [pid, b] of byPayment) {
          const r = Math.min(refunded.get(pid) ?? 0, b.amount);
          if (r <= 0) continue;
          const t = totals.get(b.owner);
          if (t) t.amount -= r;
          res.refunds.push({ client: b.owner, amount: Math.round(r * 100) / 100 });
        }
      } catch (e) {
        res.error = `Square refunds not read, month not written: ${String(e instanceof Error ? e.message : e).slice(0, 160)}`;
        continue;
      }
    }

    const got = await sheets.spreadsheets.values.get({ spreadsheetId: FINANCE_SHEET_ID, range: `'${tab}'!A1:H1000`, valueRenderOption: "FORMATTED_VALUE" });
    const rows = (got.data.values ?? []) as string[][];
    const head = rows.findIndex((r) => String(r[1] ?? "").trim().toUpperCase() === "CLIENT NAME");
    if (head < 0) continue;

    const usedOwners = new Set<string>();
    const writes: Array<{ range: string; values: number[][] }> = [];
    for (let i = head + 1; i < rows.length; i++) {
      const r = rows[i];
      if (String(r[5] ?? "").trim().toUpperCase() !== "PPA") continue;
      const name = String(r[1] ?? "").trim();
      if (!name) continue;
      res.ppaRows++;
      const owner = [...totals.keys()].find((k) => sameClient(name, k));
      if (!owner) { res.noCharges.push(name); continue; }
      if (usedOwners.has(owner)) { res.duplicates.push(`${name} (row ${i + 1})`); continue; }
      usedOwners.add(owner);
      const t = totals.get(owner)!;
      const after = Math.round(t.amount * 100) / 100;
      const before = money(r[4]);
      const changed = Math.abs(after - before) >= 0.01;
      if (changed) {
        res.updated.push({ row: i + 1, name, before, after, charges: t.n, changed });
        writes.push({ range: `'${tab}'!E${i + 1}`, values: [[after]] });
      } else res.unchanged++;
    }
    for (const [k, t] of totals) if (!usedOwners.has(k)) res.chargedNoRow.push({ client: k, amount: Math.round(t.amount * 100) / 100 });

    if (!opts.dryRun && writes.length) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: FINANCE_SHEET_ID,
        requestBody: { valueInputOption: "USER_ENTERED", data: writes },
      });
    }
  }
  return { months: out };
}
