/* "ai handoff" — the AI handed this client to her artist (owner, 11/29–11/30/2026).

   When a lead who has NOT paid still wants to cancel or get her money back
   after one try to help, the CloseBot flow sends one closing line ("I
   understand. Your artist will take it from here.") and tags her "ai off"
   + "ai handoff". From then on the artist handles her; the AI must stay
   quiet "even if she reaches out again".

   "ai off" alone is not enough to tell this case apart: the survey, the
   artist's hand text (Bot Auto Shutoff) and the stage stops all add it too,
   and some of our jobs take "ai off" off again (keepAiOn). "ai handoff" is
   only added by the handoff, so every job of ours that texts a lead or turns
   the AI back on must leave a contact with this tag alone — no text, and
   never take "ai off" off. A person who wants the AI back removes both tags
   by hand. */
import { hasGoodbyeTag } from "@/lib/goodbye-detect";

export const AI_HANDOFF_TAG = "ai handoff";

/** True when the AI handed her to the artist. `tags` = her GHL tags, any case. */
export const isHandedOff = (tags: readonly string[]): boolean =>
  tags.some((t) => String(t).trim().toLowerCase() === AI_HANDOFF_TAG);

/* The pick-a-time follow-ups (the deposit email and the pick text) stop for
   a lead whose chat the AI already closed: handed to the artist ("ai
   handoff"), or said goodbye to ("goodbye sent", CloseBot's own tag). The
   value is the skip reason those jobs record; null = no such tag. */
export function closedByTag(tags: readonly string[]): "ai_handoff" | "goodbye_sent" | null {
  const low = tags.map((t) => String(t).trim().toLowerCase());
  if (isHandedOff(low)) return "ai_handoff";
  if (hasGoodbyeTag(low)) return "goodbye_sent";
  return null;
}
