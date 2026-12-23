import type { StageKey } from "@/lib/board-flow";
import { STAGE_AI, STAGE_SUM, STAGE_TEXTS } from "@/lib/board-stage-texts";
import { AGENTS } from "@/lib/closebot-agents";

/* Sales board map (owner 12/23/2026, INBOX #122): per stage, which AI agent answers
   if she replies (by its LIVE CloseBot name) and what happens if she does not reply.
   Built from the stage texts Ben read live on 12/23 (STAGE_TEXTS / STAGE_SUM), Chloe's
   AI map (STAGE_AI) and the live agent list (AGENTS). View only. */

/* STAGE_AI uses short names; these are the same agents by their live CloseBot names
   (AGENTS, read 12/23/2026; the two demo agents became one on 12/23). */
export const AI_NAME: Record<string, string> = {
  "Survey Discovery AI": "Follow-up reply → discovery call",
  "No-show Discovery AI": "Discovery no-show → rebook",
  "No-show Demo AI": "Demo no-show or cancelled → rebook",
  "Demo Reschedule AI": "Demo no-show or cancelled → rebook",
  "PPA Closer AI": "PPA Closer",
  "Quick Start No-show AI": "Quick Start no-show → rebook",
};
/** Short names for the big AI band on each box (the full live name is in the hover). */
export const AI_SHORT: Record<string, string> = {
  "Follow-up reply → discovery call": "Follow-up reply AI",
  "Discovery no-show → rebook": "No-show rebook AI",
  "Demo no-show or cancelled → rebook": "Demo rebook AI",
  "PPA Closer": "PPA Closer AI",
  "Quick Start no-show → rebook": "Quick Start rebook AI",
};
export const liveAgent = (short: string | null) => (short ? AI_NAME[short] ?? null : null);

const CALL_STAGES: StageKey[] = ["req", "conf", "demo", "strat", "qs"];
const STAGE_WORD: Partial<Record<StageKey, string>> = { ltn: "Long term follow-up", short: "Short term follow-up" };
/* #133: the box titles are the exact GHL names, so the on-box lines use them too. */
const SHOW: Partial<Record<StageKey, string>> = { ltn: "Long Term Nurture", short: "Short Term Nurture" };
const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : "");

/** One line: what she gets when she does NOT reply. */
export function noReply(k: StageKey): string {
  if (k === "hot") return "No texts here. After 3 days with no change → Long Term Nurture";
  if (k === "dconv") return "Moved to Short Term Nurture (its texts and emails)";
  if (k === "money") return "Moved to Long Term Nurture (emails only)";
  if (k === "paid") return "Nothing automatic from this stage";
  if (k === "dq") return "Nothing (on purpose)";
  const s = STAGE_SUM[k];
  if (!s) return "Nothing automatic from this stage";
  const parts = [count(s.sms, "text", "texts"), count(s.email, "email", "emails"), count(s.voicemail, "voicemail", "voicemails"), count(s.call, "call", "calls")].filter(Boolean).join(" + ");
  if (k === "closed") return `Welcome: ${parts}`;
  if (k === "new") return `${parts} on day 1; no booking → Short Term Nurture`;
  if (CALL_STAGES.includes(k)) return `Reminders until the call: ${parts}`;
  const moves = (STAGE_TEXTS[k] ?? []).flatMap((f) => f.steps).filter((x) => x.k === "move").map((x) => x.t);
  const next = (Object.keys(STAGE_WORD) as StageKey[]).find((t) => moves.some((m) => m.includes(`"${STAGE_WORD[t]!.replace(" follow-up", " follow-up")}"`) || m.toLowerCase().includes(STAGE_WORD[t]!.toLowerCase())));
  const over = s.days ? ` over ${s.days} day${s.days === 1 ? "" : "s"}` : "";
  return `${parts}${over}${next ? `, then ${SHOW[next]}` : k === "ltn" ? ", then nothing more" : ""}`;
}

/** One line: who answers when she DOES reply. */
export function onReply(k: StageKey): { agent: string | null; text: string } {
  const a = liveAgent(STAGE_AI[k]?.ai ?? null);
  if (a) return { agent: a, text: `${a} answers (${STAGE_AI[k].what})` };
  if (k === "sdc" || k === "dcfu" || k === "money") return { agent: null, text: "No AI. PPA Closer answers only people put in the pay-per-appointment offer by hand" };
  if (k === "qs") return { agent: null, text: "No AI. Only a missed Quick Start call gets Quick Start no-show → rebook" };
  if (k === "conf") return { agent: null, text: "No AI (booking the call turns the AI off)" };
  return { agent: null, text: "No AI answers" };
}

/* The AI answers only PART of the people in these stages (Chloe's live check 12/23/2026,
   team/reports/102-ai-on-followup-replies-12-23.md). Counts are from that check. */
export const PART: Partial<Record<StageKey, { box: string; gap: string }>> = {
  dns: { box: "only people who entered since 12/17 (115 of 910 on 12/23)", gap: "about 795 who entered before 12/17 get no AI (no-show label missing)" },
  mcan: { box: "only people who entered since 12/23", gap: "people who entered before 12/23 get no AI (count not checked yet)" },
  short: { box: "27 skipped (old call / demo labels)", gap: "27 people with old call or demo labels get no AI" },
  dcan: { box: "38 skipped (old call / demo labels)", gap: "38 people with old call or demo labels get no AI" },
};
/** Every stage: an email reply gets no AI answer (the AIs answer texts only). */
export const EMAIL_GAP = "Email replies, every stage: the AIs answer texts only, so an email reply gets no AI answer";

/** The "AI coverage" check: stages where no AI answers, each with a one-line reason. Facts only; the owner decides. */
export const COVER_ORDER: StageKey[] = ["req", "conf", "demo", "strat", "qs", "sdc", "dcfu", "money", "ltn", "paid", "closed", "dq"];
export function coverage(): { k: StageKey; why: string }[] {
  return COVER_ORDER.filter((k) => !onReply(k).agent).map((k) => ({ k, why: noReply(k) }));
}
/** Stages where an AI answers, but only part of the people. */
export const partCoverage = () => (Object.keys(PART) as StageKey[]).map((k) => ({ k, why: PART[k]!.gap }));

/** Every live name we show must be a real agent in the live list. */
export const unknownAgents = () => [...new Set(Object.values(AI_NAME))].filter((n) => !AGENTS.some((a) => a.name === n));
