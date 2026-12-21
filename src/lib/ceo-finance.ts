import { getSheetsClient } from "@/lib/sheets";

// Agency finance, read straight from the Financing workbook.
//
// This replaces the embedded CEO page, which fetched the same workbook from the
// browser via public gviz links against a HARDCODED month list that stopped at
// May — so June, July and August simply did not exist on it.
//
// The workbook carries two layouts and both are authoritative:
//   Jan / Feb / March   header row 3 — client in col G, amount in col D
//   April V2 … Aug V2   header row 6 — client in col B, amount in col E,
//                       plus Total Income / Expense / Profit already summed on
//                       row 3, which we prefer over re-adding the column.
export const FINANCE_SHEET_ID = "1h0QdmsUVm6Ss8OQWz0yXt6dy5fkXHL2wwQWpjV3_P7A";

type Schema = "old" | "new";

// Tab titles are stable; the "V2" suffix marks the layout change in April.
const MONTHS: { label: string; ym: string; tab: string; schema: Schema }[] = [
  { label: "January",   ym: "2026-01", tab: "Jan",       schema: "old" },
  { label: "February",  ym: "2026-02", tab: "Feb",       schema: "old" },
  { label: "March",     ym: "2026-03", tab: "March",     schema: "old" },
  { label: "April",     ym: "2026-04", tab: "April V2",  schema: "new" },
  { label: "May",       ym: "2026-05", tab: "May V2",    schema: "new" },
  { label: "June",      ym: "2026-06", tab: "June V2",   schema: "new" },
  { label: "July",      ym: "2026-07", tab: "July V2",   schema: "new" },
  { label: "August",    ym: "2026-08", tab: "August V2", schema: "new" },
  // Later months are read once their tab exists (checked on every load).
  { label: "September", ym: "2026-09", tab: "September V2", schema: "new" },
  { label: "October",   ym: "2026-10", tab: "October V2",   schema: "new" },
  { label: "November",  ym: "2026-11", tab: "November V2",  schema: "new" },
  { label: "December",  ym: "2026-12", tab: "December V2",  schema: "new" },
];
/* 2027 tabs (the $100k goal runs to March 2027). Their names aren't known
   yet, so each month accepts the first of these that exists — and never a
   2026 tab name ("April V2" is already April 2026). */
const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const USED_2026 = new Set(MONTHS.map((m) => m.tab));
const MONTHS_2027 = MONTH_FULL.map((label, i) => ({
  label, ym: `2027-${String(i + 1).padStart(2, "0")}`, schema: "new" as Schema,
  tabs: [`${label} V2 2027`, `${label} 2027 V2`, `${label} 2027`, `${label} V2`].filter((t) => !USED_2026.has(t)),
}));

/** One client row of a V2 month tab: B client, C plan note, D day of payment
 *  (a day number, or free text like "Jan 14th 2027" / "Dec?" on prepaid rows),
 *  E USD, F payment status, G billing status. */
export interface FinanceRow {
  name: string; note: string; dayRaw: string; day: number | null; amount: number; status: string; billing: string;
}

export interface MonthFinance {
  label: string;
  ym: string;
  newClients: number;
  newCash: number;
  recurringClients: number;
  recurringCash: number;
  /** Whop + Fanbasis deposits collected from clients — income, but not a
   *  subscription payment, so it belongs to neither new nor recurring. */
  depositIncome: number;
  totalCash: number;
  /** totalCash split by program (owner 12/21/2026): pay per appointment (per-show
   *  rows + "Deposits From Clients") vs the standard program (every other row). */
  ppaCash: number;
  standardCash: number;
  /** Only the pay-per-appointment service fee the artists pay (owner 12/21/2026):
   *  per-show payment rows, WITHOUT the "Deposits From Clients" lines.
   *  standardCash + ppaFeeCash + depositIncome = totalCash. */
  ppaFeeCash: number;
  /** The part of ppaFeeCash that sits inside newCash (a client's first payment);
   *  the rest (ppaFeeCash − ppaFeeNew) sits inside recurringCash. */
  ppaFeeNew: number;
  /** Straight from the tab's own summary row; null on the old layout. */
  totalIncome: number | null;
  totalExpense: number | null;
  totalProfit: number | null;
  newNames: string[];
  /** Clients who paid anything this month (one per name). */
  payingClients: number;
  /** Paid last month, nothing this month — churn (or a skipped payment). */
  lostClients: number | null;
  /** RETAINER clients whose total payment this month was under $500
   *  (pay-per-appointment clients pay per show, so they're left out). */
  under500: number;
  /** Everyone who paid this month: name as written, total, and whether the
   *  row is a pay-per-appointment charge ("$50 deposit + $45 per show"). */
  payers: Array<{ name: string; amount: number; pps: boolean; note: string; status: string; day: number | null;
    /** BILLING STATUS (col G on the new layout): "Card On File", "Deposit",
     *  "No Card On File", "Subscription Active"… blank on the old layout. */
    billing: string;
    /** Of `amount`: rows marked Paid / Paid Upfront / PPS (old layout: all),
     *  and rows with no status yet. Pending / Grace / Paused rows are in neither. */
    paid: number; unmarked: number }>;
  /** Every client row on the tab as written (new layout only), $0 rows
   *  included — the owner keeps the current month's statuses up to date, so
   *  the month plan reads them straight from here. */
  rows: FinanceRow[];
  /** Pay-per-show rows this month, $0 ones included ("$50 deposit + $45 per
   *  show" with nothing billed yet) — proof the client was active. */
  ppsNames: string[];
  /** Rows marked "Grace" — a free month (posted in the Facebook group) or a
   *  month the agency covered for a client short on money. Not churn. */
  graceNames: string[];
  /** $0 rows marked "Paid Upfront" — covered by an earlier prepayment. */
  upfrontNames: string[];
  /** Prospects who only paid a hold deposit (billing status "Deposit", or a
   *  bare "$150 deposit" note) — not clients yet, so never churn or a close. */
  depositOnlyNames: string[];
  /** First month this name ever paid (> $0). */
  firstTimePayers: string[];
  /** Paid last month, not this month (names as written last month). */
  lostNames: string[];
  /** Per-show fees billed to pay-per-appointment clients (their sheet rows). */
  ppsFeeCash: number;
  /** The agency's own Facebook ads (the tab's expense list, "FB ads"). */
  adSpend: number | null;
}

export interface FinanceResult {
  months: MonthFinance[];
  generatedAt: string;
  error?: string;
}

/** Join key for "have we billed this person before?" — tolerant of the
 *  parenthetical aliases the sheet uses ("Hang Le (Sydney)"). */
function nameKey(s: string): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function money(v: unknown): number {
  const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

// Rows in the client column that aren't clients: section labels, the aggregate
// deposit lines, and stray totals that land in the same column.
const NOT_A_CLIENT = /deposits from clients|^total|^client name$|^customer$|^\s*\$/i;

/** A plan note that is only a hold deposit ("$200 deposit", "Deposit $150
 *  Mariya") — not "$500/mo + $50 deposit" or a per-show plan. */
function bareDepositNote(note: string): boolean {
  return /\$\s*\d[\d,]*\s*deposit|deposit\s*\$\s*\d/i.test(note) && !/\+|per\s*show|monthly|\/mo\b|plan/i.test(note);
}

export async function getAgencyFinance(): Promise<FinanceResult> {
  try {
    const sheets = await getSheetsClient();
    // Only tabs that exist — a month tab is created when the month starts,
    // and batchGet fails outright on a missing one.
    const meta = await sheets.spreadsheets.get({ spreadsheetId: FINANCE_SHEET_ID, fields: "sheets.properties.title" });
    const have = new Set((meta.data.sheets ?? []).map((x) => String(x.properties?.title ?? "")));
    const MONTHS_HERE = [
      // The team sometimes shortens a new month's tab ("Nov V2" for "November
      // V2", 11/2026 — the dashboard lost November until both were accepted).
      ...MONTHS.map((m) => ({ ...m, tab: [m.tab, m.tab.replace(m.label, m.label.slice(0, 3))].find((t) => have.has(t)) ?? "" })).filter((m) => m.tab),
      ...MONTHS_2027.map((m) => ({ ...m, tab: m.tabs.find((t) => have.has(t)) ?? "" })).filter((m) => m.tab),
    ];
    const ranges = MONTHS_HERE.map((m) => `'${m.tab}'!A1:N1000`);
    const res = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: FINANCE_SHEET_ID,
      ranges,
      valueRenderOption: "FORMATTED_VALUE",
    });
    const valueRanges = res.data.valueRanges ?? [];

    // A client counts as NEW the first month their name ever appears, and as
    // recurring every month after — so the set carries across the whole year.
    const seen = new Set<string>();
    const everPaid = new Set<string>();
    const months: MonthFinance[] = [];
    let prevPayers: Map<string, string> | null = null; // key → name as written

    MONTHS_HERE.forEach((m, i) => {
      const rows = (valueRanges[i]?.values ?? []) as string[][];
      const nameIdx = m.schema === "old" ? 6 : 1;
      const amtIdx = m.schema === "old" ? 3 : 4;

      let newClients = 0, newCash = 0, recurringClients = 0, recurringCash = 0, ppaRowCash = 0, ppaFeeNew = 0;
      let depositIncome = 0;
      const newNames: string[] = [];
      const paidBy = new Map<string, { name: string; amount: number; pps: boolean; note: string; status: string; day: number | null; billing: string; paid: number; unmarked: number }>(); // key → this month
      const sheetRows: FinanceRow[] = [];
      const ppsNames: string[] = [];
      const graceNames: string[] = [];
      const upfrontNames: string[] = [];
      const depositOnlyNames: string[] = [];
      let adSpend: number | null = null;

      for (const row of rows) {
        // The new layout lists the month's expenses in L/M; "FB ads" is the
        // agency's own ad spend (client campaigns live elsewhere).
        if (m.schema === "new" && /^\s*fb ads\s*$/i.test(String(row?.[11] ?? ""))) adSpend = (adSpend ?? 0) + money(row?.[12]);
        const raw = String(row?.[nameIdx] ?? "").trim();
        // Deposit lines are real income and are what makes the month tie to the
        // sheet's own Total Income — they just aren't a client subscription.
        if (/deposits from clients/i.test(raw)) {
          depositIncome += money(row?.[amtIdx]);
          continue;
        }
        if (!raw || NOT_A_CLIENT.test(raw)) continue;
        const key = nameKey(raw);
        if (key.length < 3) continue;
        const amt = money(row?.[amtIdx]);
        // The plan note says how they're billed: "$50 deposit + $45 per show" = pay per appointment.
        const note = m.schema === "new" ? String(row?.[2] ?? "") : "";
        const pps = /per\s*show|\bpps\b|per\s*appointment|pay\s*per/i.test(note);
        const st = m.schema === "new" ? String(row?.[5] ?? "").trim() : "";
        // New layout: D = day of payment (a day number — "15?" still parses —
        // or free text like "Jan 14th 2027" on prepaid rows), G = billing status.
        const dayRaw = m.schema === "new" ? String(row?.[3] ?? "").trim() : "";
        const dayNum = m.schema === "new" ? parseInt(dayRaw, 10) : NaN;
        const day = dayNum >= 1 && dayNum <= 31 ? dayNum : null;
        const billing = m.schema === "new" ? String(row?.[6] ?? "").trim() : "";
        if (m.schema === "new") sheetRows.push({ name: raw, note, dayRaw, day, amount: amt, status: st, billing });
        // Pay-per-show by the plan note, or by the PAYMENT STATUS column — "PPS",
        // and "PPA" since the December 2026 tab (the team renamed the mark).
        const isPps = pps || /^(pps|ppa)$/i.test(st);
        if (isPps) ppsNames.push(raw);
        if (m.schema === "new") {
          if (/\bgrace\b/i.test(st)) graceNames.push(raw);
          else if (/paid\s*upfront/i.test(st) && !(amt > 0)) upfrontNames.push(raw);
          // A hold deposit from a prospect ("$150 Deposit Mariya", billing
          // "Deposit") is not a client paying — they haven't started.
          if (/^deposit$/i.test(billing) || (!isPps && bareDepositNote(note))) depositOnlyNames.push(raw);
        }
        if (amt > 0 && isPps) ppaRowCash += amt; // CEO cash split (owner 12/21/2026)
        if (amt > 0) {
          // F = payment status (Paid / Pending / PPS…).
          const isPaid = m.schema === "old" || /^(paid|paid upfront|pps|ppa)$/i.test(st);
          const cur = paidBy.get(key);
          paidBy.set(key, {
            name: cur?.name ?? raw, amount: (cur?.amount ?? 0) + amt, pps: (cur?.pps ?? false) || pps, note: cur?.note || note,
            status: cur?.status || st, day: cur?.day ?? day, billing: cur?.billing || billing,
            paid: (cur?.paid ?? 0) + (isPaid ? amt : 0), unmarked: (cur?.unmarked ?? 0) + (!isPaid && !st ? amt : 0),
          });
        }
        if (seen.has(key)) {
          recurringClients++;
          recurringCash += amt;
        } else {
          seen.add(key);
          newClients++;
          newCash += amt;
          if (amt > 0 && isPps) ppaFeeNew += amt; // the fee part inside new cash (CEO bar, owner 12/21/2026)
          newNames.push(raw);
        }
      }

      // New layout sums itself on row 3 (B/C/D). Trust the sheet's own figures
      // over our re-addition where they exist.
      const summary = m.schema === "new" ? (rows[2] ?? []) : [];
      const totalIncome = m.schema === "new" ? money(summary[1]) || null : null;
      const totalExpense = m.schema === "new" ? money(summary[2]) || null : null;
      const totalProfit = m.schema === "new" ? money(summary[3]) || null : null;

      const prev: Map<string, string> | null = prevPayers;
      const payers = [...paidBy.values()];
      const firstTimePayers = [...paidBy.entries()].filter(([k]) => !everPaid.has(k)).map(([, v]) => v.name);
      for (const k of paidBy.keys()) everPaid.add(k);
      const lostNames = prev ? [...prev.entries()].filter(([k]) => !paidBy.has(k)).map(([, n]) => n) : [];
      months.push({
        label: m.label, ym: m.ym,
        newClients, newCash, recurringClients, recurringCash, depositIncome,
        totalCash: newCash + recurringCash + depositIncome,
        /* Split by program (owner 12/21/2026). Pay per appointment = rows whose plan
           note says per show / per appointment, or whose payment status is PPS / PPA,
           plus the "Deposits From Clients" lines. Standard = every other payment row.
           The two add up to totalCash. */
        ppaCash: ppaRowCash + depositIncome,
        standardCash: newCash + recurringCash - ppaRowCash,
        ppaFeeCash: ppaRowCash,
        ppaFeeNew,
        totalIncome, totalExpense, totalProfit,
        newNames,
        payingClients: payers.length,
        lostClients: prev ? lostNames.length : null,
        under500: payers.filter((p) => !p.pps && p.amount < 500).length,
        adSpend,
        payers: payers.sort((a, b) => a.amount - b.amount),
        rows: sheetRows,
        firstTimePayers,
        lostNames,
        ppsNames,
        graceNames,
        upfrontNames,
        depositOnlyNames,
        ppsFeeCash: payers.filter((p) => p.pps).reduce((t, p) => t + p.amount, 0),
      });
      prevPayers = new Map([...paidBy.entries()].map(([k, v]) => [k, v.name]));
    });

    return { months, generatedAt: new Date().toISOString() };
  } catch (err) {
    return { months: [], generatedAt: new Date().toISOString(), error: String(err) };
  }
}

// ── Upfront collected & closes ──────────────────────────────────────────────
//
// Sources, confirmed against the live workbooks:
//   Closes + upfront -> Cash workbook, tab "Demos (unique entries)" (gid
//                       1137757254): Full Name, Status, Assigned Person,
//                       Close Date, Upfront Collected.
//   Expected LTV     -> LTV workbook, Sheet2!E4 ("Real LTV - $250 & Deposits").
//
// Ad spend is deliberately absent. The embedded page filtered the Facebook
// Campaign Stats workbook for a campaign called "PMU Conversions - New", which
// does not exist in it — that workbook holds CLIENT campaigns only, and zero
// rows match. That is why the old card showed $0 spend and ROI +0%. Rather than
// reproduce a broken number, ROI is left out until the agency's own ad spend has
// a real source.
export const CASH_SHEET_ID = "11lqrr8C-GdrqAhMJ5cNU9lRMfFP3dqyJQle2pxaMH9s";
const DEMOS_TAB = "Demos (unique entries)";

export interface Close {
  name: string;
  closedOn: string;   // ISO date
  upfront: number;
  assignedTo: string;
}

export interface Window {
  key: "month" | "d14" | "d30";
  label: string;
  closes: Close[];
  closeCount: number;
  upfrontTotal: number;
  expectedLtv: number;
  /** True when the window is built from payments rather than close dates. */
  fromPayments?: boolean;
}

export interface UpfrontResult {
  windows: Window[];
  avgLtv: number;
  /** Rows marked Closed in the Demos tab with no Close Date. */
  undatedClosed: number;
  /** How many of those were placed in time using the Financing payment date. */
  datedFromPayment: number;
  generatedAt: string;
  error?: string;
}

/** First-time payers in one month, straight from the Financing workbook —
 *  the sheet Square payments actually land in. */
async function newPayersForMonth(ym: string): Promise<{ name: string; amount: number }[]> {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: FINANCE_SHEET_ID,
    ranges: MONTHS.map((m) => `'${m.tab}'!A1:H400`),
    valueRenderOption: "FORMATTED_VALUE",
  });
  const seen = new Set<string>();
  const out: { name: string; amount: number }[] = [];
  MONTHS.forEach((m, i) => {
    const rows = (res.data.valueRanges?.[i]?.values ?? []) as string[][];
    const nameIdx = m.schema === "old" ? 6 : 1;
    const amtIdx = m.schema === "old" ? 3 : 4;
    for (const r of rows) {
      const raw = String(r?.[nameIdx] ?? "").trim();
      if (!raw || NOT_A_CLIENT.test(raw) || /deposits from clients/i.test(raw)) continue;
      const k = nameKey(raw);
      if (k.length < 3 || seen.has(k)) continue;
      seen.add(k);
      if (m.ym === ym) out.push({ name: raw, amount: money(r?.[amtIdx]) });
    }
  });
  return out;
}

/** "01/03/2022" (DD/MM/YYYY) or a long-form date -> UTC Date, else null. */
function parseCloseDate(raw: string): Date | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * name key -> the client's first payment in the Financing workbook: the month
 * they first appear, plus DAY OF PAYMENT where the sheet records one.
 *
 * The payment date IS the close date when the pipeline sheet has none, which is
 * how 119 undated "Closed" rows get placed in time instead of disappearing.
 */
async function firstBillingMonth(): Promise<Map<string, { ym: string; date: string }>> {
  const out = new Map<string, { ym: string; date: string }>();
  try {
    const sheets = await getSheetsClient();
    const res = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: FINANCE_SHEET_ID,
      ranges: MONTHS.map((m) => `'${m.tab}'!A1:H400`),
      valueRenderOption: "FORMATTED_VALUE",
    });
    MONTHS.forEach((m, i) => {
      const rows = (res.data.valueRanges?.[i]?.values ?? []) as string[][];
      const nameIdx = m.schema === "old" ? 6 : 1;
      for (const r of rows) {
        const raw = String(r?.[nameIdx] ?? "").trim();
        if (!raw || NOT_A_CLIENT.test(raw) || /deposits from clients/i.test(raw)) continue;
        const k = nameKey(raw);
        if (k.length < 3) continue;
        if (out.has(k)) continue;
        // "DAY OF PAYMENT" is a day-of-month on the V2 layout; 0/blank means it
        // was never filled in, in which case fall back to the 1st.
        const day = m.schema === "new" ? parseInt(String(r?.[3] ?? "").replace(/\D/g, ""), 10) : NaN;
        const dd = Number.isFinite(day) && day >= 1 && day <= 31 ? day : 1;
        out.set(k, { ym: m.ym, date: `${m.ym}-${String(dd).padStart(2, "0")}` });
      }
    });
  } catch { /* if the workbook is unreadable, treat every close as new */ }
  return out;
}

export async function getUpfrontAndCloses(ym?: string): Promise<UpfrontResult> {
  try {
    const sheets = await getSheetsClient();
    const [demos, ltv] = await Promise.all([
      sheets.spreadsheets.values.get({
        spreadsheetId: CASH_SHEET_ID,
        range: `'${DEMOS_TAB}'!A1:J4000`,
        valueRenderOption: "FORMATTED_VALUE",
      }),
      sheets.spreadsheets.values.get({
        spreadsheetId: process.env.SHEET2_ID!,
        range: "'Sheet2'!E4",
        valueRenderOption: "FORMATTED_VALUE",
      }),
    ]);

    const avgLtv = money(ltv.data.values?.[0]?.[0]);
    const rows = (demos.data.values ?? []) as string[][];

    // Header row 1: Date | Full Name | Status | Assigned Person | | Discovery
    // Date | | Demo Date | Close Date | Upfront Collected
    const pending: Close[] = [];
    let undatedClosed = 0;
    for (const r of rows.slice(1)) {
      const name = String(r?.[1] ?? "").trim();
      const status = String(r?.[2] ?? "").trim().toLowerCase();
      if (!name || status !== "closed") continue;
      const on = parseCloseDate(String(r?.[8] ?? ""));
      if (!on) undatedClosed++;
      pending.push({
        name,
        closedOn: on ? on.toISOString().slice(0, 10) : "",
        upfront: money(r?.[9]),
        assignedTo: String(r?.[3] ?? "").trim(),
      });
    }

    // NEW cash only. A close belongs to a client who was already paying us
    // before that month is a renewal, not new cash — so it is dropped, using
    // the same first-appearance rule the New vs Recurring card uses.
    const firstSeen = await firstBillingMonth();

    // Close Date wins. When the pipeline sheet has none, the payment date from
    // the Financing sheet stands in for it — same event, recorded elsewhere.
    const all: Close[] = pending.map((c) =>
      c.closedOn ? c : { ...c, closedOn: firstSeen.get(nameKey(c.name))?.date ?? "" }
    ).filter((c) => c.closedOn);
    const datedFromPayment = all.filter((c) => !pending.find((x) => x.name === c.name && x.closedOn)).length;
    const isNewCash = (c: Close) => {
      const first = firstSeen.get(nameKey(c.name));
      if (!first) return true;                   // never billed before -> new
      return first.ym >= c.closedOn.slice(0, 7); // first bill is this month or later
    };
    const newOnly = all.filter(isNewCash);

    const now = new Date();
    const since = (days: number) => {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - days);
      return d.toISOString().slice(0, 10);
    };
    const build = (key: Window["key"], label: string, keep: (c: Close) => boolean): Window => {
      const closes = newOnly.filter(keep).sort((a, b) => b.closedOn.localeCompare(a.closedOn));
      const upfrontTotal = closes.reduce((s, c) => s + c.upfront, 0);
      return { key, label, closes, closeCount: closes.length, upfrontTotal, expectedLtv: closes.length * avgLtv };
    };

    const d14 = since(14), d30 = since(30);
    const windows: Window[] = [
      build("d14", "Last 14 days", (c) => c.closedOn >= d14),
      build("d30", "Last 30 days", (c) => c.closedOn >= d30),
    ];

    if (ym) {
      // The MONTH window is driven by payments, not by the pipeline sheet.
      // 119 of 569 "Closed" rows carry no Close Date, and some clients (Martin
      // Aba) have no Demos row at all — they were invisible even though the
      // money arrived. The Financing workbook is where Square payments land, so
      // first-time payers there ARE the month's new cash. Demos is demoted to
      // enrichment: it supplies the closer and close date when a row matches.
      const byName = new Map<string, Close>();
      for (const c of all) {
        const k = nameKey(c.name);
        if (!byName.has(k)) byName.set(k, c);
      }
      const payers = await newPayersForMonth(ym);
      const monthCloses: Close[] = payers.map((p) => {
        const hit = byName.get(nameKey(p.name));
        return {
          name: p.name,
          closedOn: hit?.closedOn ?? "",
          upfront: p.amount || hit?.upfront || 0,
          assignedTo: hit?.assignedTo ?? "",
        };
      });
      const monthLabel = MONTHS.find((m) => m.ym === ym)?.label ?? ym;
      windows.unshift({
        key: "month",
        label: monthLabel,
        closes: monthCloses,
        closeCount: monthCloses.length,
        upfrontTotal: monthCloses.reduce((s, c) => s + c.upfront, 0),
        expectedLtv: monthCloses.length * avgLtv,
        fromPayments: true,
      });
    }

    return { windows, avgLtv, undatedClosed, datedFromPayment, generatedAt: new Date().toISOString() };
  } catch (err) {
    return { windows: [], avgLtv: 0, undatedClosed: 0, datedFromPayment: 0, generatedAt: new Date().toISOString(), error: String(err) };
  }
}
