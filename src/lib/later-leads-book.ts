import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dashboardUrl } from "@/lib/agent-notify";
import { CLOSEBOT_SIGN_IN } from "@/lib/closebot-signin";
import { getAppLocationToken } from "@/lib/ghl-app";
import { history } from "@/lib/ai-back-on";
import { isCall } from "@/lib/rebook-sms";
import { laterText, tagStop, dndOn, LATER_SKIP_LOCATIONS, type LaterPlan } from "@/lib/later-leads";

/* "Later" leads — the booking step (Task 42, owner "Yes, build it" 12/11/2026).

   The nightly picker (src/lib/later-leads.ts) chooses the leads and the exact
   approved text. This file hands the list to the Mac Mini, which is signed in
   to CloseBot, and runs ONE fixed function in an app.closebot.com tab:

     for each lead: find her CloseBot lead (same contact, same studio source)
       → "already planned?": a CloseBot check-in still to come, or a scheduled
         text still pending → leave her alone (result "planned")
       → comparison half ("hold") → nothing is written (result "hold")
       → else book the one text as a CloseBot scheduled text at 11 AM her time,
         cancel-on-reply, then READ IT BACK (result "booked" only when the
         read-back shows it pending with the same words and time).

   The function POSTs the results here; the dashboard keeps a log
   (app_settings "later_leads_log") and labels the GHL contact "later-leads"
   (text half) or "later-leads hold" (comparison half) so she is never picked
   twice. 3 weeks after a booked first text that got no answer, the picker
   adds ONE last nudge (text 4) the same way. Then nothing.

   Ships OFF: nothing runs until app_settings "later_leads" = {"on": true}.
   Demo proof 12/11/2026: see team/reports/later-leads-plan-12-10.md. */

type Svc = SupabaseClient;
const GHL = "https://services.leadconnectorhq.com";
export const LATER_LOCATION = "closebot-later"; // not a GHL sub-account — the worker's prompt switches on it
export const LATER_CONV_ID = "closebot:later_leads";
export const LATER_BATCH_KEY = "later_leads_batch";
export const LATER_LOG_KEY = "later_leads_log";
export const isLaterTask = (conversationId: string | null | undefined) => conversationId === LATER_CONV_ID;
const LINK_DAYS = 2;
const NUDGE_WINDOW_MS = 36 * 3600_000; // a last nudge is booked the night before its day
const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });

/** One line of the list the Mac Mini books. */
export type LaterPick = {
  key: string;            // loc:contact:stage
  contactId: string; sourceId: string;
  arm: "text" | "hold"; stage: "first" | "last";
  sendAt: string; text: string;
};
export type LaterResult = { key: string; result: "booked" | "planned" | "hold" | "would_book" | "no_lead" | "error"; why?: string; leadId?: string; smId?: string; sendAt?: string };
export type LaterLogEntry = {
  key: string; loc: string; studio: string; contactId: string; lead: string; arm: "text" | "hold"; kind: string;
  stage: "first" | "last"; sendAt: string; lastNudgeAt: string | null; text: string;
  sourceId: string; fill: { first: string; name: string; area: string };
  result: LaterResult["result"] | "queued"; why?: string; smId?: string; at: string; task: string;
};
type Batch = { task: string; at: string; dry: boolean; picks: LaterPick[]; meta: Record<string, Omit<LaterLogEntry, "result" | "at" | "task" | "why" | "smId">> };

function secret(): string {
  const s = process.env.AGENT_WORKER_SECRET || process.env.CRON_SECRET;
  if (!s) throw new Error("AGENT_WORKER_SECRET / CRON_SECRET not set");
  return s;
}
export const signLater = (taskId: string) => createHmac("sha256", secret()).update(`later-leads:${taskId}`).digest("hex").slice(0, 40);
export function verifyLater(taskId: string, sig: string): boolean {
  const want = Buffer.from(signLater(taskId));
  const got = Buffer.from(String(sig ?? ""));
  return want.length === got.length && timingSafeEqual(want, got);
}

/* ── The function the Mac Mini runs in app.closebot.com (browser_evaluate) ──
   `src` = the signed list URL (or, for a hand test, the list itself).
   `post` = where the results go (null = only return them).
   `dry` = check only, never write. Returns ONE line starting "LATER:". */
export function laterBookScript(src: string | LaterPick[], post: string | null, dry = false): string {
  return `async () => {
  const SRC = ${JSON.stringify(src)}, POST = ${JSON.stringify(post)}, DRY = ${dry ? "true" : "false"};
  const started = Date.now(), DEADLINE = 12 * 60_000;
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
  const pending = (list) => (Array.isArray(list) ? list : []).filter((s) => String(s.status || "").toLowerCase() === "pending");
  const one = async (p) => {
    const res = { key: p.key };
    const j = await json(await api("/lead/search", { method: "POST", body: JSON.stringify({ search: p.contactId, sourceIds: [], channels: [], botIds: [], personaIds: [] }) }));
    if (!j) return { ...res, result: "error", why: "lead search failed" };
    const L = (j.leads || []).find((x) => x.contactId === p.contactId && x.source && x.source.id === p.sourceId);
    if (!L) return { ...res, result: "no_lead" };
    res.leadId = L.id;
    /* "Already planned?" 1: a CloseBot check-in still to come. followUpTime is
       her clock without a zone, so allow 14 h either way (when unsure = planned). */
    const fu = (L.instances || []).map((i) => i.followUpTime).filter(Boolean).sort().pop();
    if (fu && Date.parse(String(fu).slice(0, 19) + "Z") > Date.now() - 14 * 3600_000) return { ...res, result: "planned", why: "CloseBot check-in " + String(fu).slice(0, 16) };
    /* "Already planned?" 2: a scheduled text still pending. */
    const sm = await json(await api("/lead/" + L.id + "/scheduled-message"));
    if (!Array.isArray(sm)) return { ...res, result: "error", why: "scheduled texts unreadable" };
    const pend = pending(sm);
    if (pend.length) return { ...res, result: "planned", why: "scheduled text " + String(pend[0].sendAt || "").slice(0, 16) };
    if (p.arm !== "text") return { ...res, result: "hold" };
    if (DRY) return { ...res, result: "would_book" };
    if (!(Date.parse(p.sendAt) > Date.now() + 30 * 60_000)) return { ...res, result: "error", why: "send time already passed" };
    const w = await api("/lead/" + L.id + "/scheduled-message", { method: "POST", body: JSON.stringify({ kind: "manual", body: p.text, sendAt: p.sendAt, cancelOnReply: true }) });
    if (!w || !w.ok) return { ...res, result: "error", why: "CloseBot refused the booking " + (w ? w.status : "") };
    const back = pending(await json(await api("/lead/" + L.id + "/scheduled-message")));
    const hit = back.find((s) => s.body === p.text && Math.abs(Date.parse(String(s.sendAt).replace(/(\\d)$/, "$1Z")) - Date.parse(p.sendAt)) < 60_000);
    return hit ? { ...res, result: "booked", smId: hit.id, sendAt: p.sendAt } : { ...res, result: "error", why: "booked but not found when read back" };
  };
  const out = [];
  let i = 0;
  const lane = async () => { while (i < picks.length && Date.now() - started < DEADLINE) { const p = picks[i++]; out.push(await one(p).catch((e) => ({ key: p.key, result: "error", why: String(e).slice(0, 80) }))); } };
  await Promise.all([lane(), lane(), lane(), lane()]);
  const n = (k) => out.filter((o) => o.result === k).length;
  const line = "booked " + n("booked") + ", already planned " + n("planned") + ", comparison " + n("hold") + (DRY ? ", would book " + n("would_book") : "") + ", no CloseBot lead " + n("no_lead") + ", errors " + n("error") + (out.length < picks.length ? ", NOT REACHED " + (picks.length - out.length) : "");
  window.__laterOut = out;
  if (!POST) return "LATER: DONE " + line;
  const r = await fetch(POST, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ results: out }) }).catch(() => null);
  const body = r ? await r.text() : "no answer";
  return "LATER: " + (r && r.ok ? "SAVED " : "ERROR ") + line + " — " + body.slice(0, 160);
}`;
}

function bookPlan(listUrl: string, postUrl: string, count: number): string[] {
  return [
    `Open https://app.closebot.com/bots and wait until the page has loaded. ${CLOSEBOT_SIGN_IN}`,
    `Run this exact function with the browser's evaluate tool (browser_evaluate) on that page — copy it unchanged. It checks ${count} leads in CloseBot and books the owner-approved check-back texts itself. Do not click anything in CloseBot and do not send or type any message yourself:\n${laterBookScript(listUrl, postUrl)}`,
    `If it returns "LATER: ERROR — not signed in to CloseBot", sign in as above, open https://app.closebot.com/bots again and run the same function once more. Never run it a third time.`,
    `Report. Your summary must be the exact line the function returned (it starts with "LATER:"). Status "done" when it says SAVED; "failed" when it says ERROR.`,
  ];
}

/* ── Queue a night's list for the Mac Mini ─────────────────────────────────── */
/* A long list goes to the Mac Mini in parts of CHUNK leads (one task each,
   a few minutes each): one very long in-page run could outlive the browser
   tool's time limit (one-time catch-up 12/11/2026: ~450 leads). */
const CHUNK = 60;
const batchKey = (taskId: string) => `${LATER_BATCH_KEY}:${taskId}`;

export async function queueLaterBooking(svc: Svc, plans: (LaterPlan & { stage?: "first" | "last" })[], opts: { by: string; dry?: boolean }): Promise<{ taskId: string | null; tasks: string[]; picks: number; reason?: string }> {
  const { data: open } = await svc.from("agent_proposals").select("id, created_at").eq("conversation_id", LATER_CONV_ID).in("status", ["queued_browser", "running"]);
  for (const o of (open ?? []) as Array<{ id: string; created_at: string }>) {
    if (Date.now() - Date.parse(o.created_at) < LINK_DAYS * 86_400_000) return { taskId: o.id, tasks: [], picks: 0, reason: "an earlier list is still waiting for the Mac Mini" };
    await svc.from("agent_proposals").update({ status: "failed", result: "✗ Expired before the AI Agent got to it — the leads are picked again" })
      .eq("id", o.id).in("status", ["queued_browser", "running"]);
  }
  const safe = plans.filter((p) => !LATER_SKIP_LOCATIONS.has(p.locationId));
  if (!safe.length) return { taskId: null, tasks: [], picks: 0, reason: "nobody to book" };
  const tasks: string[] = [];
  const parts = Math.ceil(safe.length / CHUNK);
  for (let n = 0; n < parts; n++) {
    const part = safe.slice(n * CHUNK, (n + 1) * CHUNK);
    const id = randomUUID();
    const batch: Batch = { task: id, at: new Date().toISOString(), dry: !!opts.dry, picks: [], meta: {} };
    for (const p of part) {
      const stage = p.stage ?? "first";
      const key = `${p.locationId}:${p.contactId}:${stage}`;
      batch.picks.push({ key, contactId: p.contactId, sourceId: p.sourceId, arm: p.arm, stage, sendAt: p.sendAt, text: p.text });
      batch.meta[key] = { key, loc: p.locationId, studio: p.studio, contactId: p.contactId, lead: p.lead, arm: p.arm, kind: p.kind, stage, sendAt: p.sendAt, lastNudgeAt: stage === "first" ? p.lastNudgeAt : null, text: p.text, sourceId: p.sourceId, fill: p.fill };
    }
    await svc.from("app_settings").upsert({ key: batchKey(id), value: batch, updated_by: opts.by, updated_at: batch.at });
    const listUrl = `${dashboardUrl()}/api/later-leads/batch?task=${id}&sig=${signLater(id)}`;
    const texts = batch.picks.filter((p) => p.arm === "text").length;
    const { error } = await svc.from("agent_proposals").insert({
      id,
      conversation_id: LATER_CONV_ID,
      message_id: `later#${id.slice(0, 8)}`,
      contact_id: null,
      contact_name: "Later leads check-back",
      channel: null,
      client_message: `"Later" leads list${parts > 1 ? ` (part ${n + 1} of ${parts})` : ""} (owner yes 12/11/2026): ${batch.picks.length} leads, ${texts} get the approved check-back text if nothing is planned in CloseBot yet. Queued by ${opts.by} on ${usDate(batch.at)}.`,
      summary: `CloseBot: book ${texts} check-back texts (later leads${parts > 1 ? ` ${n + 1}/${parts}` : ""})`,
      action_type: "account_change",
      proposed_reply: null,
      action_detail: "Run the given function in CloseBot. It checks each lead and books the owner-approved text itself. Click nothing, type no message.",
      action_plan: bookPlan(listUrl, listUrl, batch.picks.length).map((what) => ({ type: "manual", what })),
      location_id: LATER_LOCATION,
      status: "queued_browser",
      decided_by: `${opts.by} (later leads)`,
      decided_at: batch.at,
      executed_at: batch.at,
      result: "⏳ Waiting for the AI Agent (later leads)",
    });
    if (error) throw new Error(`could not queue the later-leads list: ${error.message}`);
    tasks.push(id);
  }
  return { taskId: tasks[0] ?? null, tasks, picks: safe.length };
}

/** The list for the Mac Mini's function (signed link, one open task only). */
export async function laterBatchFor(svc: Svc, taskId: string): Promise<LaterPick[] | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", batchKey(taskId)).maybeSingle();
  const b = (data?.value ?? null) as Batch | null;
  if (!b || b.task !== taskId || Date.now() - Date.parse(b.at) > LINK_DAYS * 86_400_000) return null;
  return b.picks;
}

/* ── The function's results come back ─────────────────────────────────────── */
async function addTag(loc: string, contactId: string, tag: string): Promise<boolean> {
  const tok = (await getAppLocationToken(loc)).token;
  if (!tok) return false;
  const r = await fetch(`${GHL}/contacts/${contactId}/tags`, {
    method: "POST", headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ tags: [tag] }), signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  return !!r?.ok;
}

export async function ingestLaterResults(svc: Svc, taskId: string, raw: unknown): Promise<{ ok: boolean; error?: string; saved?: number; tagged?: number }> {
  const { data: bRow } = await svc.from("app_settings").select("value").eq("key", batchKey(taskId)).maybeSingle();
  const b = (bRow?.value ?? null) as Batch | null;
  if (!b || b.task !== taskId) return { ok: false, error: "unknown list" };
  const list = Array.isArray((raw as { results?: unknown } | null)?.results) ? ((raw as { results: unknown[] }).results) : null;
  if (!list) return { ok: false, error: "no results" };
  const { data: logRow } = await svc.from("app_settings").select("value").eq("key", LATER_LOG_KEY).maybeSingle();
  const log = ((logRow?.value as { entries?: LaterLogEntry[] } | null)?.entries ?? []).slice();
  const byKey = new Map(log.map((e, i) => [e.key, i] as const));
  const at = new Date().toISOString();
  let saved = 0, tagged = 0;
  for (const x of list) {
    const r = x as Partial<LaterResult>;
    const meta = r?.key ? b.meta[String(r.key)] : null;
    const result = String(r?.result ?? "");
    if (!meta || !["booked", "planned", "hold", "would_book", "no_lead", "error"].includes(result)) continue;
    const entry: LaterLogEntry = { ...meta, result: result as LaterResult["result"], why: r.why ? String(r.why).slice(0, 120) : undefined, smId: r.smId ? String(r.smId).slice(0, 80) : undefined, at, task: taskId };
    if (byKey.has(entry.key)) log[byKey.get(entry.key)!] = entry; else { byKey.set(entry.key, log.length); log.push(entry); }
    saved++;
    // Never picked twice: label her once her side of the test is settled.
    if (!b.dry && meta.stage === "first" && (result === "booked" || result === "hold")) {
      if (await addTag(meta.loc, meta.contactId, result === "booked" ? "later-leads" : "later-leads hold")) tagged++;
    }
  }
  await svc.from("app_settings").upsert({ key: LATER_LOG_KEY, value: { entries: log.slice(-5000) }, updated_by: "later leads", updated_at: at });
  await svc.from("agent_proposals").update({ status: "done", executed_at: at, result: `✓ LATER: SAVED ${saved} results (${tagged} labelled)` })
    .eq("id", taskId).eq("status", "queued_browser");
  return { ok: true, saved, tagged };
}

/* ── The one last nudge (text 4), 3 weeks after a booked first text ────────── */
export async function lastNudgePlans(svc: Svc, now = Date.now()): Promise<{ plans: (LaterPlan & { stage: "last" })[]; skipped: Record<string, number> }> {
  const { data } = await svc.from("app_settings").select("value").eq("key", LATER_LOG_KEY).maybeSingle();
  const log = (data?.value as { entries?: LaterLogEntry[] } | null)?.entries ?? [];
  const have = new Set(log.map((e) => e.key));
  const skipped: Record<string, number> = {};
  const skip = (w: string) => { skipped[w] = (skipped[w] ?? 0) + 1; };
  const plans: (LaterPlan & { stage: "last" })[] = [];
  for (const e of log) {
    if (e.stage !== "first" || e.arm !== "text" || e.result !== "booked" || !e.lastNudgeAt) continue;
    const due = Date.parse(e.lastNudgeAt);
    if (!(due > now + 30 * 60_000 && due - now < NUDGE_WINDOW_MS)) continue;
    if (have.has(`${e.loc}:${e.contactId}:last`)) continue;
    if (LATER_SKIP_LOCATIONS.has(e.loc)) continue;
    const tok = (await getAppLocationToken(e.loc)).token;
    if (!tok) { skip("no token"); continue; }
    const cr = await fetch(`${GHL}/contacts/${e.contactId}`, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" } }).catch(() => null);
    const c = cr?.ok ? (((await cr.json()) as { contact?: Record<string, unknown> }).contact ?? null) : null;
    if (!c) { skip("contact unreadable"); continue; }
    const tags = ((c.tags as string[] | undefined) ?? []).map((t) => String(t).toLowerCase());
    const stop = tagStop(tags.filter((t) => t !== "later-leads"));
    if (stop) { skip(`tag ${stop}`); continue; }
    if (tags.includes("ai off")) { skip("ai off"); continue; }
    if (dndOn(c)) { skip("DND"); continue; }
    const h = await history(tok, e.loc, e.contactId, now + 1);
    if (!h) { skip("thread unreadable"); continue; }
    if (h.msgs.some((m) => m.dir === "inbound" && !isCall(m) && m.at > Date.parse(e.sendAt) - 60_000)) { skip("she answered"); continue; }
    const text = laterText("last", e.fill);  // same name and area as her first text
    if (!text || !e.sourceId) { skip("first text details missing"); continue; }
    plans.push({ locationId: e.loc, studio: e.studio, contactId: e.contactId, lead: e.lead, arm: "text", kind: e.kind as LaterPlan["kind"], sourceId: e.sourceId, fill: e.fill,
      herWords: "", why: "last nudge, no answer to the first text", sendAt: e.lastNudgeAt, text, lastNudgeAt: e.lastNudgeAt, stage: "last" });
  }
  return { plans, skipped };
}
