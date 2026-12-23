/* Names shared by the board-flow reader and the Sales tab box (no server code here). */
export type OfferKey = "t124" | "nr" | "aiOffer" | "qsns";
export const OFFER_NAMES: Record<OfferKey, string> = { t124: "#124 · the 22 demo artists", nr: "#107 · current campaign", aiOffer: "Stephanie's offer", qsns: "Quick Start no-show texts" };
export const STEP_NAMES: Record<string, string> = { wait1: "got text 1", wait2: "got text 2", last: "got the last text", talking: "replied · talking", quiet: "replied · then quiet", no: "said no", stop: "stop / blocked", booked: "booked a Quick Start call", answered: "replied", none: "no text yet" };
