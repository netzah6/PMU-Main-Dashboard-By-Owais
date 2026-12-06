// The one palette for a client's program mark (V3 / V2.3 / V1). These are
// the exact colours the Clients main-menu tab paints its Version chip with —
// blue for V3, purple for V2.3 — so the same program reads the same wherever
// it is marked (owner, 2026-09-26: "wherever there is the V3 or V2.3 mark it
// with the same blue / purple color that we have on the clients main menu tab").
//
// The ONLY version palette (11/17/2026): ClientProfile, Reports, Performance,
// Funnel previews, Client Health, Onboarding and the Clients list all use it
// (directly or through <VersionChip>). Never copy these hexes elsewhere.

/* "Not Interested" on Clients Master = a V1 artist who does not want to move
   to V2.3 or V3 (owner, 12/06/2026). The 💎 worth box counts it as V1; every
   <VersionChip> / Reports / profile mark SHOWS it as "V1" in red; the
   Performance and Clients filters list it on its own as "V1 · not
   interested", next to plain "V1". The sheet keeps the words "Not
   Interested". Not changed: the Funnels tab sections and the live funnel page,
   which still treat it as its own value (real funnel behavior). */
export const isNotInterested = (v: unknown): boolean => /not\s*interested/i.test(String(v ?? ""));
export const NOT_INTERESTED_TIP = "V1 · not interested in moving to V2.3 or V3";

/* The text to show for a program mark: "(V3)" → "V3", "Not Interested" → "V1". */
export function versionLabel(v: unknown): string {
  if (isNotInterested(v)) return "V1";
  return String(v ?? "").replace(/[()]/g, "").trim();
}

export function versionStyle(v: string): { bg: string; text: string; border: string } {
  const u = v.toLowerCase();
  if (isNotInterested(u)) return { bg: "#fde8ee", text: "#e11d48", border: "#f5c2cf" }; // red = V1, not interested
  if (u.includes("v2.3") || u.includes("v2.2")) return { bg: "#f3e8ff", text: "#7e22ce", border: "#e3cffb" }; // purple
  if (u.includes("v3")) return { bg: "#1d4ed8", text: "#ffffff", border: "#1d4ed8" }; // blue
  if (u.includes("v2")) return { bg: "#dcf5e0", text: "#15803d", border: "#bce6c8" }; // green
  return { bg: "#f1f5f9", text: "#64748b", border: "#d7e0ea" }; // V1 / other / empty
}
