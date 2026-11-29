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

/* Colors (owner, 11/29/2026): "showed" green, "reschedule" yellow, "no show"
   and "cancelled" red; outcome "closed" green, the other three red; the 1–10
   quality goes from red (1) through yellow (middle) to green (10). The app
   form and the team's view use the same ones.

   Owner, same day, on the first version: "make them look more positive
   colors, those reds are too much" — so "red" here is a soft warm coral with
   dark text, never an alarm red, and the low end of the 1–10 row starts at
   that same coral. */
export type FbTone = "green" | "yellow" | "red";
export const statusTone = (k: string | null | undefined): FbTone => (k === "showed" ? "green" : k === "rescheduled" ? "yellow" : "red");
export const outcomeTone = (k: string | null | undefined): FbTone => (k === "closed" ? "green" : "red");
/** Solid = the picked choice; soft = a small label. `ink` is the text color on the solid one. */
export const FB_TONES: Record<FbTone, { solid: string; ink: string; softBg: string; softInk: string }> = {
  green: { solid: "#16a34a", ink: "#ffffff", softBg: "#e6f7ee", softInk: "#15803d" },
  yellow: { solid: "#facc15", ink: "#1c2b3a", softBg: "#fff4c2", softInk: "#8a6100" },
  red: { solid: "#f8a394", ink: "#1c2b3a", softBg: "#ffece8", softInk: "#b0452f" },
};
/** 1 → soft coral … 5–6 → yellow … 10 → green. Dark text where white would be hard to read. */
const QUALITY: Array<{ color: string; ink: string }> = [
  { color: "#f8a394", ink: "#1c2b3a" }, { color: "#f9ae8a", ink: "#1c2b3a" }, { color: "#fabb7c", ink: "#1c2b3a" },
  { color: "#fac769", ink: "#1c2b3a" }, { color: "#f9d255", ink: "#1c2b3a" }, { color: "#eed84e", ink: "#1c2b3a" },
  { color: "#cdd75a", ink: "#1c2b3a" }, { color: "#a3cf63", ink: "#1c2b3a" }, { color: "#63bd5c", ink: "#ffffff" },
  { color: "#16a34a", ink: "#ffffff" },
];
export const qualityColor = (n: number) => QUALITY[Math.min(10, Math.max(1, Math.round(n) || 1)) - 1];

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
