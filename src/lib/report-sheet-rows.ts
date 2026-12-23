// Reports sheet ("Add Data - Tracking") has a fixed number of rows. When the last
// one is filled, Google refuses every new save. Owner 12/23/2026 (#125).

/** How many empty rows to add when the tab is full (a few weeks of reports). */
export const ADD_ROWS = 500;
/** True when the next row is past the end of the tab. */
export const needsRows = (rowNumber: number, rowCount: number) => rowNumber > rowCount;
/** The same Booking % formula the sheet has on its other rows, e.g. =IFERROR(G2663/I2663). */
export const bookingFormula = (sess: string, leads: string, row: number) => `=IFERROR(${sess}${row}/${leads}${row})`;
