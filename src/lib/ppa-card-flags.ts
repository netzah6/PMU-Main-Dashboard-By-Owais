/* Card rules for the PPA billing check — pure, no network. Tests:
   npx tsx --test src/lib/ppa-card-flags.test.ts */

export type CardFlagLevel = "block" | "warn" | "info";
export interface CardFlag { key: string; level: CardFlagLevel; message: string }

/**
 * A usable card that expires soon (within 60 days) still works, so it is
 * charged on Monday as usual (owner, 12/21/2026: "if the card is valid the
 * system should charge"). It is only a note on her row. Expired, disabled or
 * missing cards are NOT usable and still stop the charge elsewhere.
 */
export function expiringCardNote(card: { brand: string; last4: string; expMonth: number | null; expYear: number | null }): CardFlag {
  return {
    key: "card_expiring",
    level: "info",
    message: `Card expires ${String(card.expMonth ?? "?").padStart(2, "0")}/${card.expYear ?? "?"} (${card.brand} ••${card.last4}) — still works, charged as usual.`,
  };
}

/** Does this flag stop Monday's automatic charge? Blocks and warnings do;
 *  notes don't. NOT ORGANIZED never does (billed as shown by default). */
export function flagStopsAutoCharge(f: { key: string; level: CardFlagLevel }): boolean {
  return (f.level === "block" || f.level === "warn") && f.key !== "not_organized";
}
