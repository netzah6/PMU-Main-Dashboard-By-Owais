import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { nextReportRow, reportShares } from "./report-rows";

describe("reports saved in the dashboard (#126)", () => {
  it("first dashboard report comes after every old sheet row", () => {
    assert.equal(nextReportRow(2663), 1_000_001);
    assert.equal(nextReportRow(null), 1_000_001);
  });
  it("next report takes the next number", () => assert.equal(nextReportRow(1_000_007), 1_000_008));
  it("works out Booking % and Declining % like the sheet", () => {
    assert.deepEqual(reportShares({ "Total Leads": 40, "Sessions Done?": 10, "Total Declining": 4 }), { "Booking %": 0.25, "Declining %": 0.1 });
    assert.deepEqual(reportShares({ "Total Leads": 0, "Sessions Done?": 3 }), {});
  });
});

import { saveDashboardReport, type ReportDb } from "./report-rows";
type R = { sheet_row: number; data: Record<string, unknown> };
function fakeDb(rows: R[], clashOnce = false): ReportDb {
  let clash = clashOnce;
  return {
    maxRow: async () => Math.max(...rows.map((r) => r.sheet_row)),
    insert: async (r) => {
      if (clash) { clash = false; rows.push({ sheet_row: r.sheet_row, data: { other: true } }); return { code: "23505", message: "duplicate" }; }
      if (rows.some((x) => x.sheet_row === r.sheet_row)) return { code: "23505", message: "duplicate" };
      rows.push(r); return null;
    },
  };
}
describe("saving a report in the dashboard (#126)", () => {
  const old = (): R[] => [{ sheet_row: 2662, data: { Name: "Old A" } }, { sheet_row: 2663, data: { Name: "Old B" } }];
  it("saves a new report after the old ones and leaves old rows alone", async () => {
    const rows = old(); const before = JSON.stringify(rows);
    const r = await saveDashboardReport(fakeDb(rows), { Name: "Test Ignore", Date: "12/23/2026", "Total Leads": 20, "Sessions Done?": 5 }, "coach@x");
    assert.deepEqual(r, { ok: true, rowNumber: 1_000_001 });
    assert.equal(JSON.stringify(rows.slice(0, 2)), JSON.stringify(JSON.parse(before)));
    const saved = rows[2].data;
    assert.equal(saved.Name, "Test Ignore"); assert.equal(saved["Booking %"], 0.25); assert.equal(saved.source, "dashboard"); assert.equal(saved.saved_by, "coach@x"); assert.equal(saved.row_number, 1_000_001);
  });
  it("two saves at the same moment: the second takes the next number, nothing is overwritten", async () => {
    const rows = old();
    const r = await saveDashboardReport(fakeDb(rows, true), { Name: "Test Ignore", Date: "12/23/2026" }, null);
    assert.deepEqual(r, { ok: true, rowNumber: 1_000_002 });
    assert.equal(rows.filter((x) => x.sheet_row === 1_000_001).length, 1);
  });
});
