/* The owner's notes on an AI Agent card ("Correct & retry").

   Owner, 12/07/2026: a client asked "stop saying it's Sidney". The owner
   wrote "say it's Marie, Sidney's assistant", then a second note "and on
   GoHighLevel as well". Each re-plan was made with the NEWEST note only, so
   the second plan forgot Marie and went back to "remove the name". And even
   with the name in the note, the plan followed the client's words ("remove")
   over the owner's ("replace with Marie").

   So: every re-plan carries ALL the notes written on the card so far (one
   per line, oldest first), and the planner is told that the notes decide
   how the request is solved. Pure helpers, no I/O. */

export const OWNER_NOTES_MAX = 3000;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The notes as separate lines, oldest first. */
export function splitOwnerNotes(all: string | null | undefined): string[] {
  return String(all ?? "").split("\n").map(oneLine).filter(Boolean);
}

/** Earlier notes + the new one, one per line, oldest first. A repeat of the
    last note is not added twice; when the list is too long the OLDEST notes
    go first (the newest is what the owner just typed). */
export function mergeOwnerNotes(earlier: string | null | undefined, note: string): string {
  const lines = splitOwnerNotes(earlier);
  const fresh = oneLine(note);
  if (fresh && lines[lines.length - 1]?.toLowerCase() !== fresh.toLowerCase()) lines.push(fresh);
  while (lines.length > 1 && lines.join("\n").length > OWNER_NOTES_MAX) lines.shift();
  return lines.join("\n").slice(0, OWNER_NOTES_MAX);
}

/** The planner's prompt block for the notes ("" when there are none). */
export function ownerNotesBlock(all: string | null | undefined): string {
  const lines = splitOwnerNotes(all);
  if (!lines.length) return "";
  return `
INSTRUCTIONS FROM THE AGENCY OWNER about this conversation${lines.length > 1 ? ", oldest first" : ""} (authoritative — they override your own reading of the chat AND the client's own wording; they may name the client, correct what is being asked, or say exactly what to do).${lines.length > 1 ? " ALL of them apply together: a later note ADDS to the earlier ones, and replaces an earlier one only where the two disagree." : ""}
${lines.map((l, i) => `${i + 1}. """${l}"""`).join("\n")}
`;
}

/** The extra planning rule when the owner left notes ("" when there are none). */
export function ownerNotesRule(all: string | null | undefined): string {
  if (!splitOwnerNotes(all).length) return "";
  return `
- THE OWNER'S INSTRUCTIONS DECIDE THE PLAN. The client's messages say what the problem is; the owner's notes say how the agency solves it. "summary", "action_detail" and every "action_plan" step must carry out the owner's notes — every one of them. When the owner gives a new name, wording or value (the client says "stop saying X", the owner says "say Y instead"), the plan REPLACES X with Y and quotes Y the way the owner wrote it (fix only a clear typo of a name that is spelled correctly elsewhere in the chat or the notes). Never plan to only remove X, and never offer a "neutral" wording the owner did not ask for. When the owner names where to do it (for example GoHighLevel and CloseBot), the plan covers each place named. Fill "owner_notes_check" first, then write the rest so it matches.`;
}
