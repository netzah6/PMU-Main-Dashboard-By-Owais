/* The page offer is the OFFER only (owner, 12/02/2026). The client sign-up
   form's offer choice reads "Free Consultation – Limited Time Only! (Best for
   services over $500)" — the note in brackets helps the CLIENT pick an offer,
   it is not for her leads. It was copied as-is onto 9 booking pages (8
   studios). Drop that note wherever an offer is made or saved; any other
   words stay exactly. */

/* Anchored to the real sign-up wording (Clients Master "Offer", 12/02/2026):
   "(Best for services over $500)", "(Best Value for services under $500)",
   "(Recommend for services under $500)". A condition the lead should see,
   like "$100 OFF (for services over $500)" or "(Over $100 Value!)", stays. */
const OFFER_NOTE = /\s*\(\s*(?:best(?:\s+value)?|recommend(?:ed)?)\s+for\s+services\s+(?:over|under|above|below)\s+\$\s?[\d,]+\+?\s*\)\s*/gi;

export function offerOnly(offer: string): string {
  const s = String(offer ?? "");
  const cut = s.replace(OFFER_NOTE, " ");
  return cut === s ? s : cut.replace(/\s{2,}/g, " ").trim();
}

/** True when the offer still carries a note meant for the client, not the lead. */
export function offerHasNote(offer: string): boolean {
  return offerOnly(offer) !== String(offer ?? "");
}
