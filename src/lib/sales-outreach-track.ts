/* Sales tab "Send texts": the pure part (no GHL, no database), used by the screen,
   the sender and the tests. Waits in minutes or days + who got what, who replied
   and the reply rate (owner 432, 12/31/2026). */

/** afterMin wins over afterDays when set. Both count from the text before. */
export type Step = { afterDays: number; afterMin?: number; text: string };
export type Draft = { stageIds: string[]; contactIds: string[]; names?: Record<string, string>; from?: string; steps: Step[]; approved?: { by: string; at: string; key: string } | null; savedAt?: string };
export type Done = "replied" | "booked" | "stop" | "client" | "failed" | "finished";
/** One text that went out. status is what GHL says about it. */
export type SentText = { step: number; at: string; msgId?: string; status: "sent" | "delivered" | "failed"; err?: string };
export type RunPerson = {
  id: string; name: string; first: string; tz?: string;
  log: SentText[]; // one line per text, in order
  claim?: { step: number; at: string }; // "about to send this one": saved BEFORE the send, so a crash never sends it twice
  done?: Done; err?: string;
  reply?: { at: string; step: number; text: string }; // her first written answer, and the text it came after
  optedOut?: string; // when she wrote stop
};
/** test: the "Send a test" button. Goes only to a contact named Test Ignore, at any hour. */
export type Run = { id: string; test?: boolean; startedAt: string; startedBy: string; steps: Step[]; people: RunPerson[]; status: "sending" | "stopped" | "done"; stoppedAt?: string; stoppedBy?: string; lastRunAt?: string; lastSendAt: string; trackedAt: string };
export type LeftKey = "client" | "stop" | "notInterested" | "noPhone" | "test" | "dq";
/** busy: people in "send" who already get other texts now, or are planned for other texts (owner decides; left out by default). */
export type Busy = { now: { id: string; name: string; why: string }[]; planned: { id: string; name: string; why: string }[] };
export type Audience = { checkedAt: string; send: { id: string; name: string; stage: string }[]; left: Record<LeftKey, { id: string; name: string }[]>; unread: number; busy?: Busy };
export type StageOpt = { id: string; name: string };

/** Who really gets it: everyone in send, minus the busy people when "leave them out" is ticked. */
export function finalSend(a: Pick<Audience, "send" | "busy">, skipBusy: boolean) {
  if (!skipBusy || !a.busy) return a.send;
  const out = new Set([...a.busy.now, ...a.busy.planned].map((p) => p.id));
  return a.send.filter((p) => !out.has(p.id));
}

/* ── waits ── */
export const MAX_MIN = 240, MAX_DAYS = 30;
const MIN = 60_000, DAY = 86_400_000;
export const waitMs = (s: Step) => (s.afterMin ? s.afterMin * MIN : s.afterDays * DAY);
export const waitWords = (s: Step) => { const n = s.afterMin || s.afterDays, u = s.afterMin ? "minute" : "day"; return `${n} ${u}${n === 1 ? "" : "s"}`; };

/** Mon–Fri, 10 AM to 6 PM in her own time zone (unknown zone: Central). */
export function inWindow(now: number, tz?: string): boolean {
  let zone = tz || "America/Chicago";
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { zone = "America/Chicago"; }
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", hour12: false }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const h = Number(p.hour) % 24;
  return !["Sat", "Sun"].includes(p.weekday) && h >= 10 && h < 18;
}
/** Texts that follow within minutes belong together. A group starts only when all of it fits
    before 6 PM, so text 2 does not land the next morning. A group too long for that just starts. */
export function groupFits(steps: Step[], i: number, now: number, tz?: string): boolean {
  let ms = 0;
  for (let k = i + 1; k < steps.length && steps[k].afterMin; k++) ms += waitMs(steps[k]);
  return ms > 4 * 60 * MIN || inWindow(now + ms, tz);
}

/** Is her next text due? (does not look at the clock window) */
export function nextDue(p: Pick<RunPerson, "done" | "log">, steps: Step[], now: number): boolean {
  const i = p.log.length;
  if (p.done || i >= steps.length) return false;
  if (i === 0) return true;
  return now >= Date.parse(p.log[i - 1].at) + waitMs(steps[i]);
}
/** May it go out right now? (due + texting hours; a new group must also fit before 6 PM) */
export function mayGoNow(p: Pick<RunPerson, "done" | "log" | "tz">, steps: Step[], now: number): boolean {
  if (!nextDue(p, steps, now) || !inWindow(now, p.tz)) return false;
  const i = p.log.length;
  return steps[i].afterMin && i > 0 ? true : groupFits(steps, i, now, p.tz);
}

/* ── tracking ── */
export const STOP_WORDS = /\b(stop|unsubscribe|remove me|wrong number|take me off)\b/i;
export type Msg = { id: string; contactId: string; direction: string; status?: string; body?: string; dateAdded: string; error?: string };
const same = (a?: string, b?: string) => (a ?? "").replace(/\s+/g, " ").trim() === (b ?? "").replace(/\s+/g, " ").trim();
export const statusOf = (s?: string): SentText["status"] => (/^(failed|undelivered)$/i.test(s ?? "") ? "failed" : /^(delivered|read|opened)$/i.test(s ?? "") ? "delivered" : "sent");

/** Put GHL's text messages on a run: delivered / failed per text, first reply, stop. */
export function applyMessages(run: Run, msgs: Msg[], textFor: (p: RunPerson, step: number, at: number) => string) {
  const by = new Map<string, Msg[]>();
  for (const m of msgs) by.set(m.contactId, [...(by.get(m.contactId) ?? []), m]);
  for (const p of run.people) {
    if (!p.log.length) continue;
    const ms = (by.get(p.id) ?? []).sort((a, b) => Date.parse(a.dateAdded) - Date.parse(b.dateAdded));
    for (const s of p.log) {
      const at = Date.parse(s.at);
      const m = ms.find((x) => x.direction === "outbound" && s.msgId && x.id === s.msgId)
        ?? (s.msgId ? undefined : ms.find((x) => x.direction === "outbound" && Math.abs(Date.parse(x.dateAdded) - at) < 5 * MIN && same(x.body, textFor(p, s.step, at))));
      if (!m) continue;
      s.msgId = m.id; s.status = statusOf(m.status);
      if (s.status === "failed") s.err = m.error?.slice(0, 160) ?? s.err; else delete s.err;
    }
    for (const m of ms) if (m.direction === "inbound") addReply(p, m.dateAdded, m.body ?? "");
    if (!p.done && p.optedOut) p.done = "stop";
    else if (!p.done && p.reply) p.done = "replied";
  }
}
/** Her answer belongs to the last text that went out before it. "Stop" is not counted as a reply. */
export function addReply(p: RunPerson, at: string, body: string) {
  const t = Date.parse(at);
  const s = [...p.log].reverse().find((x) => Date.parse(x.at) <= t);
  if (!s) return;
  if (STOP_WORDS.test(body)) { if (!p.optedOut || t < Date.parse(p.optedOut)) p.optedOut = at; return; }
  if (!p.reply || t < Date.parse(p.reply.at)) p.reply = { at, step: s.step, text: body.slice(0, 200) };
}

export type TextStat = { step: number; sent: number; delivered: number; failed: number; replied: number; rate: number | null };
export type Summary = { people: number; got: number; waiting: number; failed: number; replied: number; rate: number | null; optedOut: number; texts: TextStat[] };
const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
/** Reply rate = artists who replied ÷ artists who got the text (failed texts are not counted as got). */
export function summarize(run: Run): Summary {
  const ok = (p: RunPerson) => p.log.some((s) => s.status !== "failed");
  const ps = run.people;
  const texts = run.steps.map((_, i) => {
    const l = ps.flatMap((p) => p.log.filter((s) => s.step === i));
    const failed = l.filter((s) => s.status === "failed").length;
    const replied = ps.filter((p) => p.reply?.step === i).length;
    return { step: i, sent: l.length, delivered: l.filter((s) => s.status === "delivered").length, failed, replied, rate: rate(replied, l.length - failed) };
  });
  const got = ps.filter(ok).length, replied = ps.filter((p) => p.reply).length;
  return {
    people: ps.length, got, replied, rate: rate(replied, got), texts,
    waiting: run.status === "sending" ? ps.filter((p) => !p.done).length : 0,
    failed: ps.filter((p) => !ok(p) && (p.log.length > 0 || p.done === "failed")).length,
    optedOut: ps.filter((p) => p.optedOut).length,
  };
}
