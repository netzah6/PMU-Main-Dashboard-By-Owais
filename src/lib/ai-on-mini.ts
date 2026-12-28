import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dashboardUrl } from "@/lib/agent-notify";
import { CLOSEBOT_SIGN_IN } from "@/lib/closebot-signin";

/* "AI back on" in CloseBot itself, by the Mac Mini (owner team 12/28/2026, #319).

   Why: CloseBot keeps its OWN on/off switch per lead. Any text that CloseBot
   did not write (the artist's, or ours) flips it off ("after manual message"
   shut-off, on in 94 of 100 sources 12/28). Taking the "ai off" label off in
   GHL never flips it back, so her next text gets no answer (CloseBot log:
   "No AI agent replied: the AI off tag is on the contact"). The CloseBot
   switch (PUT /lead/{id}/ai-toggle {enabled:true}) does: Demo 12/28 16:35 —
   the AI answered her waiting question by itself within a minute. A text
   CloseBot schedules as "manual" flips it off again, so: no sorry text.

   The dashboard's CloseBot key is refused (401, 12/28) and no new access is
   wanted (rule #288), so the Mac Mini — signed in to CloseBot — does it:
   the hourly reply helper queues women here; after each run ONE card goes to
   the Mini with the whole list (never one card per woman); the Mini runs ONE
   fixed function in an app.closebot.com tab that, per woman, finds her lead
   (same contact, same studio source), switches the AI on if it is off, reads
   it back, and posts the results here. A few minutes to an hour later is fine. */

type Svc = SupabaseClient;
export const AI_ON_LOCATION = "closebot-later"; // the worker's "run this fixed CloseBot function" prompt
export const AI_ON_CONV_ID = "closebot:ai_on";
export const AI_ON_QUEUE_KEY = "ai_on_queue";
export const AI_ON_LOG_KEY = "ai_on_log";
const batchKey = (taskId: string) => `ai_on_batch:${taskId}`;
const LINK_DAYS = 1;
const CHUNK = 60;
const MAX_TRIES = 2;
/** An item without its key and queue time (what enqueueAiOn takes back). */
const bare = (x: AiOnItem): Omit<AiOnItem, "key" | "at"> => ({ loc: x.loc, studio: x.studio, contactId: x.contactId, sourceId: x.sourceId, why: x.why, tries: x.tries });

export type AiOnItem = {
  key: string;          // loc:contact
  loc: string; studio: string; contactId: string; sourceId: string;
  why: string;          // catch | answer | silent | checkin
  at: string;           // queued
  tries?: number;
};
export type AiOnPick = { key: string; contactId: string; sourceId: string };
export type AiOnResult = { key: string; result: "switched" | "already_on" | "would_switch" | "no_lead" | "error"; why?: string; leadId?: string };
type Batch = { task: string; at: string; dry: boolean; items: AiOnItem[] };

function secret(): string {
  const s = process.env.AGENT_WORKER_SECRET || process.env.CRON_SECRET;
  if (!s) throw new Error("AGENT_WORKER_SECRET / CRON_SECRET not set");
  return s;
}
export const signAiOn = (taskId: string) => createHmac("sha256", secret()).update(`ai-on:${taskId}`).digest("hex").slice(0, 40);
export function verifyAiOn(taskId: string, sig: string): boolean {
  const want = Buffer.from(signAiOn(taskId));
  const got = Buffer.from(String(sig ?? ""));
  return want.length === got.length && timingSafeEqual(want, got);
}

/* ── The function the Mac Mini runs in app.closebot.com (browser_evaluate) ──
   src = signed list URL (or the list itself for a hand test); post = where the
   results go (null = only return them); dry = read only. One line "LATER: …". */
export function aiOnScript(src: string | AiOnPick[], post: string | null, dry = false): string {
  return `async () => {
  const SRC = ${JSON.stringify(src)}, POST = ${JSON.stringify(post)}, DRY = ${dry ? "true" : "false"};
  const started = Date.now(), DEADLINE = 10 * 60_000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!window.Clerk || !window.Clerk.session) return "LATER: ERROR — not signed in to CloseBot";
  const api = async (path, opt = {}) => {
    for (let i = 0; i < 3; i++) {
      const auth = "Bearer " + await window.Clerk.session.getToken();
      const r = await fetch("https://api.closebot.com" + path, { ...opt, headers: { Authorization: auth, "Content-Type": "application/json" } }).catch(() => null);
      if (r && r.status !== 429 && r.status < 500) return r;
      await sleep(3000 * (i + 1));
    }
    return null;
  };
  const json = async (r) => (r && r.ok ? r.json().catch(() => null) : null);
  const picks = typeof SRC === "string" ? await fetch(SRC).then((r) => (r.ok ? r.json() : null)).catch(() => null) : SRC;
  if (!Array.isArray(picks)) return "LATER: ERROR — could not load the list";
  const one = async (p) => {
    const res = { key: p.key };
    const j = await json(await api("/lead/search", { method: "POST", body: JSON.stringify({ search: p.contactId, sourceIds: [], channels: [], botIds: [], personaIds: [] }) }));
    if (!j) return { ...res, result: "error", why: "lead search failed" };
    const L = (j.leads || []).find((x) => x.contactId === p.contactId && x.source && x.source.id === p.sourceId);
    if (!L) return { ...res, result: "no_lead" };
    res.leadId = L.id;
    /* CloseBot's own "AI off" for her: its lead record carries an "ai off" tag (failure reason "ai_off").
       The ai-toggle GET says enabled:true even then (Demo 12/28), so the lead record decides. */
    const isOff = (x) => (x.tags || []).some((t) => String(t).toLowerCase() === "ai off") || x.mostRecentFailureReason === "ai_off";
    const full = await json(await api("/lead/" + L.id));
    if (!full) return { ...res, result: "error", why: "lead unreadable" };
    if (!isOff(full)) return { ...res, result: "already_on" };
    if (DRY) return { ...res, result: "would_switch" };
    const w = await api("/lead/" + L.id + "/ai-toggle", { method: "PUT", body: JSON.stringify({ enabled: true }) });
    if (!w || !w.ok) return { ...res, result: "error", why: "CloseBot refused the switch " + (w ? w.status : "") };
    await sleep(2000);
    const back = await json(await api("/lead/" + L.id));
    return back && !isOff(back) ? { ...res, result: "switched" } : { ...res, result: "error", why: "switched but still off when read back" };
  };
  const out = [];
  let i = 0;
  const lane = async () => { while (i < picks.length && Date.now() - started < DEADLINE) { const p = picks[i++]; out.push(await one(p).catch((e) => ({ key: p.key, result: "error", why: String(e).slice(0, 80) }))); } };
  await Promise.all([lane(), lane(), lane(), lane()]);
  const n = (k) => out.filter((o) => o.result === k).length;
  const line = "AI back on " + n("switched") + ", already on " + n("already_on") + (DRY ? ", would switch " + n("would_switch") : "") + ", no CloseBot lead " + n("no_lead") + ", errors " + n("error") + (out.length < picks.length ? ", NOT REACHED " + (picks.length - out.length) : "");
  window.__aiOnOut = out;
  if (!POST) return "LATER: DONE " + line + " " + JSON.stringify(out).slice(0, 1500);
  const r = await fetch(POST, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ results: out }) }).catch(() => null);
  const body = r ? await r.text() : "no answer";
  return "LATER: " + (r && r.ok ? "SAVED " : "ERROR ") + line + " — " + body.slice(0, 160);
}`;
}

function plan(listUrl: string, count: number): string[] {
  return [
    `Open https://app.closebot.com/bots and wait until the page has loaded. ${CLOSEBOT_SIGN_IN}`,
    `Run this exact function with the browser's evaluate tool (browser_evaluate) on that page — copy it unchanged. For ${count} leads it switches CloseBot's AI back on (only where it is off) and reads it back. Do not click anything in CloseBot and do not send or type any message yourself:\n${aiOnScript(listUrl, listUrl)}`,
    `If it returns "LATER: ERROR — not signed in to CloseBot", sign in as above, open https://app.closebot.com/bots again and run the same function once more. Never run it a third time.`,
    `Report. Your summary must be the exact line the function returned (it starts with "LATER:"). Status "done" when it says SAVED; "failed" when it says ERROR.`,
  ];
}

/* ── The waiting list ─────────────────────────────────────────────────────── */
async function readQueue(svc: Svc): Promise<AiOnItem[]> {
  const { data } = await svc.from("app_settings").select("value").eq("key", AI_ON_QUEUE_KEY).maybeSingle();
  return ((data?.value as { items?: AiOnItem[] } | null)?.items ?? []).filter((x) => x && x.key);
}
async function writeQueue(svc: Svc, items: AiOnItem[]) {
  await svc.from("app_settings").upsert({ key: AI_ON_QUEUE_KEY, value: { items: items.slice(-500) }, updated_by: "ai back on", updated_at: new Date().toISOString() });
}

/** Add women to the list (one entry per woman; a second add only refreshes it). */
export async function enqueueAiOn(svc: Svc, add: Omit<AiOnItem, "key" | "at">[]): Promise<number> {
  if (!add.length) return 0;
  const q = await readQueue(svc);
  const byKey = new Map(q.map((x) => [x.key, x] as const));
  const at = new Date().toISOString();
  for (const a of add) {
    const key = `${a.loc}:${a.contactId}`;
    byKey.set(key, { ...(byKey.get(key) ?? {}), ...a, key, at, tries: byKey.get(key)?.tries ?? 0 });
  }
  await writeQueue(svc, [...byKey.values()]);
  return add.length;
}

/** After a run: the whole list goes to the Mac Mini as ONE card (parts of 60), only when no card is still open. */
export async function flushAiOn(svc: Svc, opts: { by: string; dry?: boolean }): Promise<{ tasks: string[]; items: number; reason?: string }> {
  const { data: open } = await svc.from("agent_proposals").select("id, created_at").eq("conversation_id", AI_ON_CONV_ID).in("status", ["queued_browser", "running"]);
  for (const o of (open ?? []) as Array<{ id: string; created_at: string }>) {
    if (Date.now() - Date.parse(o.created_at) < LINK_DAYS * 86_400_000) return { tasks: [], items: 0, reason: "an earlier list is still waiting for the Mac Mini" };
    await svc.from("agent_proposals").update({ status: "failed", result: "✗ Expired before the AI Agent got to it — the women go in the next list" })
      .eq("id", o.id).in("status", ["queued_browser", "running"]);
    // Its women were taken off the waiting list: put them back.
    const { data: b } = await svc.from("app_settings").select("value").eq("key", batchKey(o.id)).maybeSingle();
    const lost = ((b?.value as Batch | null)?.items ?? []);
    if (lost.length) await enqueueAiOn(svc, lost.map(bare));
  }
  const q = await readQueue(svc);
  if (!q.length) return { tasks: [], items: 0, reason: "nobody waiting" };
  const tasks: string[] = [];
  const at = new Date().toISOString();
  for (let n = 0; n * CHUNK < q.length; n++) {
    const part = q.slice(n * CHUNK, (n + 1) * CHUNK);
    const id = randomUUID();
    const batch: Batch = { task: id, at, dry: !!opts.dry, items: part };
    await svc.from("app_settings").upsert({ key: batchKey(id), value: batch, updated_by: opts.by, updated_at: at });
    const listUrl = `${dashboardUrl()}/api/closebot/ai-on?task=${id}&sig=${signAiOn(id)}`;
    const { error } = await svc.from("agent_proposals").insert({
      id, conversation_id: AI_ON_CONV_ID, message_id: `ai-on#${id.slice(0, 8)}`, contact_id: null,
      contact_name: "AI back on (CloseBot)", channel: null,
      client_message: `Reply helper: switch CloseBot's AI back on for ${part.length} women whose texts went unanswered (no text is sent). Queued by ${opts.by}.`,
      summary: `CloseBot: AI back on for ${part.length} women`,
      action_type: "account_change", proposed_reply: null,
      action_detail: "Run the given function in CloseBot. It switches the AI back on where it is off. Click nothing, type no message.",
      action_plan: plan(listUrl, part.length).map((what) => ({ type: "manual", what })),
      location_id: AI_ON_LOCATION, status: "queued_browser",
      decided_by: `${opts.by} (AI back on)`, decided_at: at, executed_at: at,
      result: "⏳ Waiting for the AI Agent (AI back on)",
    });
    if (error) throw new Error(`could not queue the AI-on list: ${error.message}`);
    tasks.push(id);
  }
  await writeQueue(svc, []);
  return { tasks, items: q.length };
}

/** The list for the Mac Mini's function (signed link, that card only). */
export async function aiOnBatchFor(svc: Svc, taskId: string): Promise<AiOnPick[] | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", batchKey(taskId)).maybeSingle();
  const b = (data?.value ?? null) as Batch | null;
  if (!b || b.task !== taskId || Date.now() - Date.parse(b.at) > LINK_DAYS * 86_400_000) return null;
  return b.items.map((x) => ({ key: x.key, contactId: x.contactId, sourceId: x.sourceId }));
}

export type AiOnLogEntry = AiOnItem & { result: AiOnResult["result"]; why2?: string; leadId?: string; done: string; task: string };

/* ── Results come back: log them, mark the helper's row, retry an error once ── */
export async function ingestAiOnResults(svc: Svc, taskId: string, raw: unknown): Promise<{ ok: boolean; error?: string; saved?: number; retried?: number }> {
  const { data: bRow } = await svc.from("app_settings").select("value").eq("key", batchKey(taskId)).maybeSingle();
  const b = (bRow?.value ?? null) as Batch | null;
  if (!b || b.task !== taskId) return { ok: false, error: "unknown list" };
  const list = Array.isArray((raw as { results?: unknown } | null)?.results) ? ((raw as { results: unknown[] }).results) : null;
  if (!list) return { ok: false, error: "no results" };
  const byKey = new Map(b.items.map((x) => [x.key, x] as const));
  const { data: logRow } = await svc.from("app_settings").select("value").eq("key", AI_ON_LOG_KEY).maybeSingle();
  const log = ((logRow?.value as { entries?: AiOnLogEntry[] } | null)?.entries ?? []).slice();
  const done = new Date().toISOString();
  const again: Omit<AiOnItem, "key" | "at">[] = [];
  let saved = 0;
  const seen = new Set<string>();
  for (const x of list) {
    const r = x as Partial<AiOnResult>;
    const item = r?.key ? byKey.get(String(r.key)) : undefined;
    const result = String(r?.result ?? "") as AiOnResult["result"];
    if (!item || !["switched", "already_on", "would_switch", "no_lead", "error"].includes(result)) continue;
    seen.add(item.key);
    log.push({ ...item, result, why2: r.why ? String(r.why).slice(0, 120) : undefined, leadId: r.leadId ? String(r.leadId).slice(0, 40) : undefined, done, task: taskId });
    saved++;
    if (!b.dry) {
      await svc.from("ai_back_on_people").update({ ai_result: `mini_${result}` })
        .eq("contact_id", item.contactId).eq("ai_result", "queued_mini");
      if (result === "error" && (item.tries ?? 0) + 1 < MAX_TRIES) again.push({ ...bare(item), tries: (item.tries ?? 0) + 1 });
    }
  }
  // Women the function never reached go in the next list.
  for (const item of b.items) if (!seen.has(item.key) && !b.dry) again.push(bare(item));
  if (again.length) await enqueueAiOn(svc, again);
  await svc.from("app_settings").upsert({ key: AI_ON_LOG_KEY, value: { entries: log.slice(-3000) }, updated_by: "ai back on", updated_at: done });
  await svc.from("agent_proposals").update({ status: "done", executed_at: done, result: `✓ LATER: SAVED ${saved} results (${again.length} back in the list)` })
    .eq("id", taskId).in("status", ["queued_browser", "running"]);
  return { ok: true, saved, retried: again.length };
}
