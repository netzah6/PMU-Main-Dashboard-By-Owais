/* ONE shared "we already said goodbye to her" detector (11/29/2026).

   Several automatic texts close a lead's file in words, with no tag to mark
   it: the survey's old day-6 text, the Nurture series' last text, the
   deposit follow-up's last text, the Declining stage text, the new last
   Reactivation text. Anything we send after one of them talks past our own
   goodbye. Every job that must not do that reads the thread through this
   file, so a change to a goodbye's words is made here once and reaches all
   of them (the "missed booking" re-book text, the goodbye-then-texting
   leak fix, and any later one).

   The phrases come from the live outbound texts of the last 60 days
   (ghl_conversations, read 11/29/2026): each line below names where the
   text comes from and how often it was the LAST text of a chat. Matching
   is case-blind and ignores the name in front ("Hey Maria, …"). The AI's
   own goodbye is marked by the "goodbye sent" tag instead (CloseBot adds it). */

export const GOODBYE_TAGS = ["goodbye sent"];

const GOODBYE_TEXTS: { kind: string; re: RegExp }[] = [
  // Survey day 6, old words (until 11/23): "I'm going to assume the timing isn't right right now… I'll close out your file" (~220).
  { kind: "timing_not_right", re: /assume the timing isn.?t right/i },
  // Nurture's last text, old and new: "I'll assume you're busy, so I'll go ahead and close out your file…" / "…just shoot me a text when you're ready" (~600).
  { kind: "assume_busy", re: /assume you.?re busy/i },
  // Deposit follow-up's last text: "I haven't heard back, so I'll assume now isn't the right time" (74).
  { kind: "not_right_time", re: /assume (now|this) isn.?t the right time/i },
  // Any "close (out) your file" wording.
  { kind: "close_file", re: /clos(e|ing) (out )?your file/i },
  // Declining stage: "I totally understand your decision to decline our service…" (229).
  { kind: "declined", re: /understand your decision to decline/i },
  // 90-day goodbye: "just wanted to wish you the best on your brow journey" (and the Declining text above).
  { kind: "best_wishes", re: /wish you the best on your/i },
  // Survey canned reply after she says no: "Ok have a great day!" (65).
  { kind: "have_a_great_day", re: /^\s*ok(ay)?,? have a great day!?\s*$/i },
  // New last Reactivation text (11/26): "I'll stop checking in for now to give you some space…".
  { kind: "stop_checking_in", re: /stop checking in/i },
  // "…no worries at all—I'll remove you from my follow-up list" (92).
  { kind: "remove_from_list", re: /remove you from my/i },
  // "I just wanted to reach out one last time…" / "last one from me".
  { kind: "last_time", re: /\bone last time\b|\blast one from me\b/i },
  // The studio's number is going away: "I will no longer be accessible by this number" / "won't be using this line".
  { kind: "number_retired", re: /no longer be (accessible|available|reachable) (at|by|on) this|won.?t be using this (number|line)/i },
];

/** The kind of goodbye this text is, or null. */
export function goodbyeKind(body: string | null | undefined): string | null {
  const b = String(body ?? "");
  if (!b.trim()) return null;
  for (const g of GOODBYE_TEXTS) if (g.re.test(b)) return g.kind;
  return null;
}

/** She has the AI's goodbye tag. Tags must already be lower case. */
export const hasGoodbyeTag = (lowerTags: string[]) => lowerTags.some((t) => GOODBYE_TAGS.includes(t));
