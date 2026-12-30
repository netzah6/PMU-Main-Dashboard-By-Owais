/* One row per studio in the Clients list (owner, 12/30/2026, INBOX 390:
   "Only show one per client, no duplicates").

   The master sheet holds accidental copies of the same studio. The list folds
   them into one row; the kept row is the one with a real status, then the
   newest sheet row. Two rows are the same studio when:
     1. same owner, and the same business ignoring case/punctuation — or a
        business left blank on one row; or
     2. the same GHL contact (Studio A written under two business names and
        two owner spellings, one contact); or
     3. the same email AND the same business (Studio B: two owner spellings,
        one email, one address).
   Email alone is NOT enough: two different studios can share an email by a
   typo. Two different women can also carry one business name (different
   email, phone, contact), and many offboarded owners carry our placeholder
   name "PMU Bookings On Demand" — they stay apart.

   Pure, browser-safe: used by the Clients page and by the Alerts scan that
   opens a box when a studio still shows twice. */

type Row = Record<string, unknown>;

const norm = (v: unknown) => (v === false || v == null ? "" : String(v).toLowerCase().replace(/[^a-z0-9]/g, ""));
const field = (r: Row, ...keys: string[]) => { for (const k of keys) if (r[k] != null && r[k] !== "") return r[k]; return ""; };
const owner = (r: Row) => norm(field(r, "owner_name", "Owner Full Name"));
const biz = (r: Row) => norm(field(r, "business_name", "Business Name"));
const status = (r: Row) => String(field(r, "status", "col_1") ?? "").trim();
const email = (r: Row) => { const e = field(r, "Email", "email"); return e === false ? "" : String(e ?? "").trim().toLowerCase(); };
const contact = (r: Row) => { const c = String(field(r, "Contact ID") ?? "").trim(); return /^not found$/i.test(c) ? "" : c; };
const rowNum = (r: Row) => Number(r._row_number ?? r.row_number ?? 0);

/** Placeholder business names that many different owners carry. */
export const PLACEHOLDER_BUSINESS = new Set(["pmubookingsondemand"]);

export function sameStudio(a: Row, b: Row): boolean {
  const ca = contact(a), cb = contact(b);
  if (ca && ca === cb) return true;
  const ba = biz(a), bb = biz(b);
  const ea = email(a), eb = email(b);
  if (ea && ea === eb && ba && ba === bb && !PLACEHOLDER_BUSINESS.has(ba)) return true;
  const oa = owner(a), ob = owner(b);
  return !!oa && oa === ob && (ba === bb || ba === "" || bb === "");
}

function better<T extends Row>(a: T, b: T): T {
  const aHas = status(a) !== "", bHas = status(b) !== "";
  if (aHas !== bHas) return aHas ? a : b;
  return rowNum(a) >= rowNum(b) ? a : b;
}

/** Fold copies of the same studio into one row (input order kept). */
export function collapseClients<T extends Row>(rows: T[]): T[] {
  const kept: T[] = [];
  for (const r of rows) {
    const i = kept.findIndex((k) => sameStudio(k, r));
    if (i >= 0) kept[i] = better(kept[i], r);
    else kept.push(r);
  }
  return kept;
}

export type TwiceShown = { key: string; business: string; rows: Array<{ business: string; owner: string; status: string; row: number }>; why: string };

/* After folding, does any studio still show twice? Same business name or same
   GHL contact on two shown rows. Phone and email alone are NOT used: on
   12/30/2026 a shared phone linked a Live studio to an old offboarded
   studio of another owner (a typed-in number), and a shared email linked two
   different studios by a typo. Skipped on purpose (normal):
     - every row of the group Offboarded or VOID (old history, not on the
       working list);
     - placeholder business names (PMU Bookings On Demand);
     - test / Demo rows. */
export function findTwiceShown(shown: Row[]): TwiceShown[] {
  const isTest = (r: Row) => /\b(test|demo|ignore)\b/i.test(`${field(r, "business_name", "Business Name")} ${field(r, "owner_name", "Owner Full Name")}`);
  const active = (r: Row) => !/^(offboarded|void)$/i.test(status(r));
  const out: TwiceShown[] = [];
  const seen = new Set<string>();
  const checks: Array<[string, (r: Row) => string]> = [
    ["same business name", (r) => (PLACEHOLDER_BUSINESS.has(biz(r)) ? "" : biz(r))],
    ["same contact", contact],
  ];
  for (const [why, keyOf] of checks) {
    const groups = new Map<string, Row[]>();
    for (const r of shown) {
      if (isTest(r)) continue;
      const k = keyOf(r);
      if (!k) continue;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    for (const g of groups.values()) {
      if (g.length < 2 || !g.some(active)) continue;
      const rowsKey = g.map(rowNum).sort((x, y) => x - y).join("-");
      if (seen.has(rowsKey)) continue;
      seen.add(rowsKey);
      out.push({
        key: `client-twice:${rowsKey}`,
        business: String(field(g[0], "business_name", "Business Name") ?? ""),
        rows: g.map((r) => ({ business: String(field(r, "business_name", "Business Name") ?? ""), owner: String(field(r, "owner_name", "Owner Full Name") ?? ""), status: status(r), row: rowNum(r) })),
        why,
      });
    }
  }
  return out;
}
