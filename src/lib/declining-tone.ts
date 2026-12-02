/* Declining % colors (owner 12/02/2026): red at 20%+, orange 15–19.9%.
   Shared by the Reports tab (browser) and the Alerts scan (server). */
export const DECLINING_RED = 20;
export const DECLINING_ORANGE = 15;
export const decliningTone = (pct: number | null | undefined): "red" | "orange" | null =>
  pct == null || !Number.isFinite(pct) ? null : pct >= DECLINING_RED ? "red" : pct >= DECLINING_ORANGE ? "orange" : null;
