// Coach reports live in the dashboard now (owner 12/23/2026, #126). The old
// Google sheet rows keep their sheet row number as their key (1 … 2,663).
// Reports saved in the dashboard get numbers from 1,000,001 up, so the two
// can never clash and new reports always sort after the old ones.
export const DASHBOARD_ROW_START = 1_000_000;

/** The number for the next new report, from the highest number used so far. */
export function nextReportRow(maxUsed: number | null | undefined): number {
  return Math.max(DASHBOARD_ROW_START, Number(maxUsed) || 0) + 1;
}

/** Booking % and Declining % the way the sheet worked them out (a share, 0–1). */
export function reportShares(v: Record<string, string | number>) {
  const leads = typeof v["Total Leads"] === "number" ? v["Total Leads"] : 0;
  const out: Record<string, number> = {};
  if (leads > 0) {
    if (typeof v["Sessions Done?"] === "number") out["Booking %"] = v["Sessions Done?"] / leads;
    if (typeof v["Total Declining"] === "number") out["Declining %"] = v["Total Declining"] / leads;
  }
  return out;
}

/** The few database calls a save needs (the real client, or a fake in tests). */
export type ReportDb = {
  maxRow(): Promise<number | null>;
  insert(row: { sheet_row: number; data: Record<string, unknown>; synced_at: string }): Promise<{ code?: string; message: string } | null>;
};

/** Save one new coach report in the dashboard. Two coaches saving at the same
   moment could pick the same number; the table refuses a second copy of a
   number (unique), so then we just take the next one. Old rows are never touched. */
export async function saveDashboardReport(db: ReportDb, vals: Record<string, string | number>, savedBy: string | null) {
  const row: Record<string, unknown> = { ...vals, ...reportShares(vals), source: "dashboard", saved_by: savedBy };
  for (let attempt = 0; attempt < 5; attempt++) {
    const rowNumber = nextReportRow(await db.maxRow());
    const err = await db.insert({ sheet_row: rowNumber, data: { ...row, row_number: rowNumber }, synced_at: new Date().toISOString() });
    if (!err) return { ok: true as const, rowNumber };
    if (err.code !== "23505") return { ok: false as const, error: err.message };
  }
  return { ok: false as const, error: "Busy, please try again" };
}
