/* Plain words for why a pause step failed (Task 142, Max 12/18/2026): shown on the red chip on the
   Performance tab and in the task to the person who set it. Browser-safe (no server imports). */
export function failWords(err: string | null | undefined): string {
  const e = String(err ?? "");
  if (/^client check/i.test(e)) return "could not check if she is Live";
  if (/does not have the right|permission|\(#200\)|\(#10\)/i.test(e)) return "Facebook refused, no rights on this ad account";
  if (/archived|deleted|does not exist/i.test(e)) return "Facebook refused, the campaign is deleted or archived";
  if (/could not reach|timeout|network|fetch failed/i.test(e)) return "Facebook could not be reached";
  return "Facebook refused";
}
