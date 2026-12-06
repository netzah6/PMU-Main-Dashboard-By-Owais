/* Owner 12/06/2026: Performance filter — clients whose offer is money off
   ("$150 OFF", "$200 Voucher", "Just $297 for new clients") vs clients whose
   offer gives value ("Free Consultation", "+ Free Aftercare Kit", anything
   else). An offer with both ("$200 OFF + Free Aftercare Kit") counts as money
   off. Text in brackets is ignored ("(Best for services over $500)" is a note,
   not a discount). Safe to import in the browser. */
export type OfferKind = "discount" | "value" | "none";

export function offerKind(raw: unknown): OfferKind {
  const t = String(raw ?? "").replace(/\((?![^)]*off)[^)]*\)/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
  if (!t || t === "false" || t.includes("@") || /^will provide/.test(t)) return "none";
  if (/\$\s*\d|\d+\s*(%|off\b|dollars)|\boff\b|vou?c?uher|voucher|discount/.test(t)) return "discount";
  return "value";
}
