/* Budget-change rules on numbers alone (Task 125). Shared by the server
   (src/lib/fb-budget-change.ts, which decides) and the Performance edit box
   (which only previews). Amounts in dollars. */
import { acctFamily } from "@/lib/ad-account-status";

export const MIN_DAILY = 1;
const cents = (n: number) => Math.round(n * 100);
export const usd = (n: number): string => `$${n.toFixed(2)}`;

/* The rules on numbers alone (also shown in the browser before Save). old/next in dollars. */
export function budgetRuleError(old: number, next: number, s: { maxDaily: number; stepPct: number }): string | null {
  if (!Number.isFinite(next) || next <= 0) return "Enter the new daily budget in dollars.";
  if (Math.abs(cents(next) - next * 100) > 1e-6) return "Use dollars and cents only (like 48 or 48.50).";
  if (next < MIN_DAILY) return `The lowest daily budget here is ${usd(MIN_DAILY)}.`;
  /* Lowering is always allowed (also for a campaign already above the top limit). */
  if (next > s.maxDaily && next > old) return `The top limit is ${usd(s.maxDaily)} a day per campaign.`;
  if (cents(next) === cents(old)) return "That is the budget it has now.";
  if (!(old > 0)) return "This campaign has no daily budget on Facebook to change.";
  const lo = old * (1 - s.stepPct / 100), hi = old * (1 + s.stepPct / 100);
  if (next < lo - 0.005 || next > hi + 0.005) return `One change can move the budget at most ${s.stepPct}% (${usd(Math.ceil(lo * 100) / 100)} to ${usd(Math.floor(hi * 100) / 100)}). For a bigger change, do it in steps (one per hour).`;
  return null;
}

/* A saved TARGET (owner 12/21/2026): same rules, but any size — the system walks
   there in steps of at most stepPct, one per hour (src/lib/budget-target.ts). */
export function budgetTargetError(old: number, next: number, s: { maxDaily: number; stepPct: number }): string | null {
  return budgetRuleError(old, next, { ...s, stepPct: Number.POSITIVE_INFINITY });
}

/* Studios whose budget is never changed here (by business / ad account name family).
   Nu U, Framed, Faces: "not connected by choice" (owner 12/17).
   Alluring + Yeni were here as protected; owner 12/22/2026 opened them on the
   Performance tab (same budget button and on/off as every studio). */
export const BUDGET_EXCLUDED = ["Nu U Beauty Studio", "Framed Brow Studio", "Faces By Design"];
const EXCLUDED_FAMS = new Set(BUDGET_EXCLUDED.map((n) => acctFamily(n)));
export const isExcluded = (...names: unknown[]): boolean => names.some((n) => { const f = acctFamily(n); return !!f && EXCLUDED_FAMS.has(f); });


/* Who may change budgets (owner OK needed, Task 125): ONLY these logins, and
   only while their role is also allowed (admin / coach / media buyer). Not
   the robot "AI Agent" admin login, not the unnamed admin login. Add or
   remove a person here (by login email, lower case). */
export const BUDGET_PEOPLE = [
  "nicolas@pmu-bookings.com",    // Nicolas (owner, admin)
  "stephanie@pmu-bookings.com",  // Stephanie (coach)
  "viridiana@pmu-bookings.com",  // Viridiana (coach)
  "maritesmedequiso8@gmail.com", // Marie (media buyer; new email 12/29/2026, owner INBOX 354)
];
export const isBudgetPerson = (email: string | null | undefined): boolean => BUDGET_PEOPLE.includes(String(email ?? "").trim().toLowerCase());
