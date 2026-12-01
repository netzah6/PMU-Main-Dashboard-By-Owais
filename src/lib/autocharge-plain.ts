/* The Monday auto-charge notes in plain words (owner, 12/01/2026: "Why do we
   see all those errors… can you make it more simple to read?"). The full
   note stays in the tooltip; the box shows only what happened and what to do.

   NOT ORGANIZED is left out on purpose: it never stops a charge (see
   ppa-verify), so it is not a reason anything was skipped. */

/** Why a card charge failed, in everyday words. */
export function failedReason(detail: string | null): string {
  const d = detail ?? "";
  if (/TRANSACTION_LIMIT/i.test(d)) return "Bank said no (card limit)";
  if (/INSUFFICIENT/i.test(d)) return "Not enough money on the card";
  if (/EXPIR/i.test(d)) return "Card expired";
  if (/CVV/i.test(d)) return "Card security code wrong";
  if (/DECLINE|VERIFY|INVALID_CARD|CARD_NOT_SUPPORTED/i.test(d)) return "Bank declined the card";
  if (/^Refused:/i.test(d)) return "Stopped before charging — check her row";
  return "Charge did not go through";
}

/** What happens next for a failed charge: the automatic retry date, if any. */
export function failedNext(detail: string | null): string {
  const d = detail ?? "";
  const m = d.match(/will try again (\d{4})-(\d{2})-(\d{2})/);
  if (m) return `Will try again on its own ${m[2]}/${m[3]}`;
  if (/retries already running/i.test(d)) return "Already trying again on its own";
  return "Not retried — charge by hand or send a payment link";
}

/** What the owner must do so a skipped client can be charged. */
export function skippedTodo(detail: string | null): string {
  const d = detail ?? "";
  const todo: string[] = [];
  if (/Payment link just paid/i.test(d)) todo.push("She just paid by link — check her row");
  if (/Square has no default/i.test(d)) todo.push("Pick which card to charge");
  if (/Couldn't read a per-show fee/i.test(d)) todo.push("Write her per-show fee clearly in the sheet");
  if (/No Square customer found/i.test(d)) todo.push("Link her to her Square profile");
  if (/Matched by phone/i.test(d)) todo.push("Confirm her Square profile (found by phone only)");
  if (/marked Paused/i.test(d)) todo.push("She is paused — charge by hand only if she should pay");
  if (todo.length) return todo.join(" + ");
  // Anything new: its first sentence, without the NOT ORGANIZED note.
  const first = d.replace(/⚠ NOT ORGANIZED[^.]*\.[^.]*\./g, "").trim().split(/(?<=\.)\s/)[0];
  return first || "Needs a check before charging";
}
