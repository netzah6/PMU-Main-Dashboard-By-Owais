/* Offline accuracy test for the cancel-by-text classifier (src/lib/cancel-by-text.ts).
   Sends nothing, writes nothing in GHL or the database.

   Input: a fixture JSON built from the 11/28 research data (client messages — it
   stays in the scratchpad, never in the repo):
     { cases: [{ id, group: "true"|"notcancel"|"gray", label, tz, steps: [{ now, newIds, msgs, bookings }] }],
       sample: [{ id, text, tz, steps: [...] }] }
   Each step = one hourly run of the job in which she sent texts, with the thread and
   her bookings as they were then. The test runs the SAME classifierInput → model →
   planFor as the live job.

   Pass (research plan, 11/29): the model flags (cancel / move / calendar_wrong) at
   least 92 of the 96 real cases, and at most 2 of the 89 not-cancel chats get a
   STOP (reminders stopped) at any step.

   Run:  ANTHROPIC_API_KEY=… npx tsx --env-file=.env.local scripts/cancel-by-text-eval.mts <fixture.json> <out.json> [--baseline] [--only=A12,A40]
   --baseline: a keyword rule instead of the model (no key needed; shows the harness works).
   Results are cached per step in <out.json> by prompt hash, so a re-run only pays for what changed. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { CLASSIFIER_SYSTEM, classifierInput, isChange, modelVerdict, planFor, isConfirmed, textsToJudge, type Booking, type ThreadMsg, type Verdict } from "../src/lib/cancel-by-text";

type Step = { now: number; newIds: string[]; msgs: ThreadMsg[]; bookings: Booking[] };
type Case = { id: string; group: "true" | "notcancel" | "gray"; label: string; tz: string; studio?: string; steps: Step[] };
type Sample = { id: string; text: string; tz: string; studio?: string; steps: Step[] };
type Fixture = { cases: Case[]; sample: Sample[] };

const [fixturePath, outPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!fixturePath || !outPath) { console.error("usage: cancel-by-text-eval.mts <fixture.json> <out.json> [--baseline] [--only=ids]"); process.exit(2); }
const baseline = process.argv.includes("--baseline");
const only = new Set((process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "").split(",").filter(Boolean));
const F = JSON.parse(readFileSync(fixturePath, "utf8")) as Fixture;

const promptHash = createHash("sha256").update(baseline ? "baseline-v1" : CLASSIFIER_SYSTEM).digest("hex").slice(0, 12);
type Cached = { hash: string; v: Verdict | null };
const cache: Record<string, Cached> = existsSync(outPath) ? (JSON.parse(readFileSync(outPath, "utf8")).cache ?? {}) : {};

const KEYWORDS = /\b(cancel|reschedul|re-schedul|move (my|the|it)|push (my|it|the)|change (my|the) (appointment|appt|date|time|day)|can'?t make it|cannot make it|won'?t be able|not going to make it|another (day|date|time)|different (day|date|time)|postpone|need to move|have to move|rain check)/i;
const client = !baseline && process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 3, timeout: 120_000 }) : null;
/* No model key on this machine: JUDGE_URL=https://<site>/api/cron/cancel-by-text runs the same model read on the server (cron secret). */
const JUDGE_URL = process.env.JUDGE_URL ?? "";
async function remoteVerdict(input: string): Promise<Verdict | null> {
  const r = await fetch(JUDGE_URL, { method: "POST", headers: { Authorization: `Bearer ${process.env.CRON_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ input }), signal: AbortSignal.timeout(180_000) });
  if (!r.ok) throw new Error(`judge HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { verdict: Verdict | null }).verdict;
}
if (!baseline && !client && !JUDGE_URL) { console.error("No ANTHROPIC_API_KEY — the model can't be called. Use --baseline to check the harness."); process.exit(3); }

async function judge(step: Step, tz: string): Promise<Verdict | null> {
  const input = classifierInput({ msgs: step.msgs, bookings: step.bookings, now: step.now, tz });
  const key = createHash("sha256").update(promptHash + input).digest("hex").slice(0, 24);
  if (cache[key]?.hash === promptHash && cache[key].v) return cache[key].v;
  let v: Verdict | null;
  if (baseline) {
    const newText = step.msgs.filter((m) => m.isNew).map((m) => m.body).join(" ");
    v = { answer: KEYWORDS.test(newText) ? "cancel" : "still_coming", same_day: false, quote: "", why: "keyword rule" };
  } else {
    v = JUDGE_URL ? await remoteVerdict(input) : await modelVerdict(client!, input);
    if (!v) v = JUDGE_URL ? await remoteVerdict(input) : await modelVerdict(client!, input); // one more try
  }
  cache[key] = { hash: promptHash, v };
  return v;
}

// A step the live job would run: she has a confirmed booking ahead within 14 days.
const live = (s: Step) => s.bookings.some((b) => isConfirmed(b) && b.startMs > s.now && b.startMs - s.now <= 14 * 86400_000);

type Out = { id: string; group: string; label: string; flagged: boolean; stop: boolean; errors: number; steps: { now: number; answer: string; same_day: boolean; plan: string; why: string; quote: string; newTexts: string[] }[] };
async function runCase(c: { id: string; group: string; label: string; tz: string; steps: Step[] }): Promise<Out> {
  const out: Out = { id: c.id, group: c.group, label: c.label, flagged: false, stop: false, errors: 0, steps: [] };
  for (const s0 of c.steps) {
    if (!live(s0)) continue;
    // Same as the live job: only her new texts after the last calendar change of the next visit are judged.
    const judgedIds = new Set(textsToJudge(s0.msgs.filter((m) => m.isNew), s0.bookings, s0.now, c.tz).map((m) => m.id));
    if (!judgedIds.size) continue;
    const s: Step = { ...s0, msgs: s0.msgs.map((m) => ({ ...m, isNew: judgedIds.has(m.id) })) };
    const v = await judge(s, c.tz);
    const newTexts = s.msgs.filter((m) => m.isNew).map((m) => m.body.replace(/\s+/g, " ").slice(0, 200));
    if (!v) { out.errors++; out.steps.push({ now: s.now, answer: "error", same_day: false, plan: "error", why: "", quote: "", newTexts }); continue; }
    const firstText = Math.min(...s.msgs.filter((m) => m.isNew).map((m) => m.at));
    const p = planFor(v, s.bookings, s.now, c.tz, Number.isFinite(firstText) ? firstText : undefined);
    out.steps.push({ now: s.now, answer: v.answer, same_day: v.same_day, plan: p.kind === "alert" ? `alert: ${p.why}` : p.kind === "none" ? "none" : "stop", why: v.why, quote: v.quote, newTexts });
    if (isChange(v)) out.flagged = true;
    if (p.kind === "stop") out.stop = true;
  }
  return out;
}

const todo: { id: string; group: string; label: string; tz: string; steps: Step[] }[] = [
  ...F.cases.map((c) => ({ id: c.id, group: c.group, label: c.label, tz: c.tz, steps: c.steps })),
  ...F.sample.map((s) => ({ id: s.id, group: "sample", label: "", tz: s.tz, steps: s.steps })),
].filter((c) => !only.size || only.has(c.id));

const results: Out[] = [];
let i = 0;
const save = () => writeFileSync(outPath, JSON.stringify({ promptHash, baseline, at: new Date().toISOString(), results, cache }, null, 1));
await Promise.all(Array.from({ length: 6 }, async () => {
  while (i < todo.length) {
    const c = todo[i++];
    results.push(await runCase(c));
    if (results.length % 20 === 0) { save(); process.stdout.write(`${results.length}/${todo.length}\n`); }
  }
}));
save();

const grp = (g: string) => results.filter((r) => r.group === g);
const T = grp("true"), N = grp("notcancel"), G = grp("gray"), S = grp("sample");
const text = (r: Out) => r.steps.flatMap((s) => s.newTexts).join(" / ").slice(0, 220);
console.log(`\n=== cancel-by-text offline test (${baseline ? "KEYWORD BASELINE" : "model"}, prompt ${promptHash}) ===`);
console.log(`Real cases (96): flagged ${T.filter((r) => r.flagged).length}/${T.length}  (pass ≥ 92) — of those a STOP: ${T.filter((r) => r.stop).length}`);
console.log(`Not-cancel chats (89): false STOP ${N.filter((r) => r.stop).length}/${N.length} (pass ≤ 2) — flagged at all (artist would be told): ${N.filter((r) => r.flagged).length}`);
console.log(`Gray (asked then kept / maybe): flagged ${G.filter((r) => r.flagged).length}/${G.length}, stop ${G.filter((r) => r.stop).length}`);
console.log(`No-keyword sample (160): flagged ${S.filter((r) => r.flagged).length}, stop ${S.filter((r) => r.stop).length}`);
console.log(`Model errors (steps with no answer): ${results.reduce((a, r) => a + r.errors, 0)}`);
const pass = T.filter((r) => r.flagged).length >= 92 && N.filter((r) => r.stop).length <= 2;
console.log(pass ? "RESULT: PASS" : "RESULT: FAIL");
console.log("\n-- real cases NOT flagged:");
for (const r of T.filter((x) => !x.flagged)) console.log(`  ${r.id} [${r.label}] ${r.steps.map((s) => s.answer).join(",")} | ${text(r)}`);
console.log("\n-- not-cancel chats with a STOP:");
for (const r of N.filter((x) => x.stop)) console.log(`  ${r.id} [${r.label}] ${r.steps.map((s) => `${s.answer}/${s.plan}`).join(",")} | ${text(r)}`);
console.log("\n-- not-cancel chats flagged (alert only):");
for (const r of N.filter((x) => x.flagged && !x.stop)) console.log(`  ${r.id} [${r.label}] ${r.steps.map((s) => `${s.answer}/${s.plan}`).join(",")} | ${text(r)}`);
console.log("\n-- trap phrases in not-cancel chats:");
const TRAPS = /not cancel|don'?t make me reschedule|if you need to (reschedule|push)|unless|cancel if|cancellation policy/i;
for (const r of N.filter((x) => TRAPS.test(text(x)))) console.log(`  ${r.id} [${r.label}] flagged=${r.flagged} stop=${r.stop} | ${text(r)}`);
console.log("\n-- sample texts flagged (hand-check):");
for (const r of S.filter((x) => x.flagged)) console.log(`  ${r.id} ${r.steps.map((s) => `${s.answer}${s.same_day ? "(same day)" : ""}/${s.plan}`).join(",")} | ${text(r)}`);
