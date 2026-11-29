/* Client app · "How did it go?" — the words and types the app screen, the
   server and the team's view share. No server code in here. */

export const FB_STATUSES = [
  { key: "showed", label: "Showed" },
  { key: "rescheduled", label: "Rescheduled" },
  { key: "no_show", label: "No show" },
  { key: "cancelled", label: "Cancelled" },
] as const;
export type FbStatus = (typeof FB_STATUSES)[number]["key"];

export const FB_OUTCOMES = [
  { key: "closed", label: "Closed" },
  { key: "consultation", label: "Consultation only" },
  { key: "disqualified", label: "Disqualified" },
  { key: "other", label: "Other" },
] as const;
export type FbOutcome = (typeof FB_OUTCOMES)[number]["key"];

export const FB_NOTES_MAX = 1000;
export const statusLabel = (k: string | null | undefined) => FB_STATUSES.find((s) => s.key === k)?.label ?? "";
export const outcomeLabel = (k: string | null | undefined) => FB_OUTCOMES.find((s) => s.key === k)?.label ?? "";
export const moneyLabel = (n: number | null | undefined) => (n == null ? "" : `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

/** What she filled in for one appointment. */
export type FbAnswer = { status: FbStatus; quality: number; outcome: FbOutcome | null; amount: number | null; notes: string };
/** One appointment on the "How did it go?" screen. */
export type FbAppt = {
  id: string; name: string; when: string;
  /** What her calendar already says, to save her a tap ("showed" / "no_show"). */
  hint: FbStatus | null;
  answer: FbAnswer | null;
};
export type FbView = { todo: FbAppt[]; done: FbAppt[]; /** false = her calendar could not be read just now */ ok: boolean };

/** The team's view of one client's answers. */
export type TeamFeedbackRow = FbAnswer & { id: string; name: string; at: string | null; filledAt: string };
export type TeamFeedback = {
  rows: TeamFeedbackRow[];
  count: number; avgQuality: number | null;
  showed: number; noShow: number; rescheduled: number; cancelled: number;
  closed: number; revenue: number;
};
