import type { SupabaseClient } from "@supabase/supabase-js";
import { inspectLocation, isProtectedLocation, listLeftoverNames, type InspectResult, type LeftoverNames } from "@/lib/ghl-cleanup";
import { finalizeLocation, matchClient } from "@/lib/cleanup-finalize";
import { fileAlert } from "@/lib/alerts";
import { ALLURING_LOCATION, YENI_LOCATION } from "@/lib/knowledge-box";
import { fastDeleteScript, MAX_DELETE, type FastItems } from "@/lib/pool-leftovers-fast";

/* ── Cleanup auto-finish (owner, 12/20/2026) ─────────────────────────────────
   "That thing's supposed to happen automatically right there on the
   dashboard. So if there is any issue, the system should take care of that."

   The Cleanup wipe deletes contacts, custom values/fields, calendars, users
   and conversations by API. Pipelines, automations and funnels have no
   delete in the GHL API, so the account sat "wiped — blocked from pool"
   until a person deleted them on the GHL screen (21 accounts on 12/20).

   Now: as soon as only those are left, ONE Mac Mini task deletes them on
   the GHL screens (pmu-cleanup-tab recipe). When it closes, the dashboard
   inspects the account itself; empty → the normal finalize runs (pool
   rename, sheet Paused → Offboarded, CNAM + CloseBot-off tasks). Anything
   else → one box on the Alerts tab. No text to the owner either way.

   Task row: agent_proposals with conversation_id = 'pool:<location>:leftovers'.
   Max 12/20: only accounts a person wiped with Clean (who + when saved);
   the names of everything the Mini deletes are saved first, per account,
   in app_settings 'cleanup_leftovers:<location>' (before / after / deleted);
   at most 5 accounts per sweep run. The daily sweep runs only while
   app_settings 'cleanup_autofinish' has {"sweep": true} (on after the
   first real-account proof). */

type Svc = SupabaseClient;
const now = () => new Date().toISOString();
const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });

export const LEFTOVERS_PREFIX = "pool:";
export const LEFTOVERS_KEY = "leftovers";
export const LEFTOVERS_BY = "AI Agent (Cleanup auto-finish)";
const MAX_TRIES = 2; // Mini tasks per account; after that it is an Alerts box until someone looks
const SWEEP_DAYS = 60; // the daily sweep looks at accounts cleaned in this window
const NEVER = new Set([ALLURING_LOCATION, YENI_LOCATION]); // owner: never touched (agency + Demo are in PROTECTED_LOCATIONS)

export const leftoversConvId = (locationId: string) => `${LEFTOVERS_PREFIX}${locationId}:${LEFTOVERS_KEY}`;
export function parseLeftoversConvId(conversationId: string | null | undefined): { locationId: string } | null {
  if (!conversationId?.startsWith(LEFTOVERS_PREFIX)) return null;
  const [, locationId, key] = conversationId.split(":");
  return locationId && key === LEFTOVERS_KEY ? { locationId } : null;
}

export type Leftovers = { pipelines: number; workflows: number; funnels: number };

/* What the API wipe already removed must be zero; only the screen-only
   things may be left. Funnels: -1 = unreadable (no scope) → not counted. */
export function leftoversOf(c: InspectResult["counts"]): { dataLeft: number; left: Leftovers; total: number } {
  const dataLeft = c.contacts + c.customFields + c.customValues + c.calendars;
  const left = { pipelines: Math.max(0, c.pipelines), workflows: Math.max(0, c.workflows), funnels: Math.max(0, c.funnels) };
  return { dataLeft, left, total: left.pipelines + left.workflows + left.funnels };
}

const BLOCK_STATUS = /live|grace|onboard/i;

/* Owner safety rules. Paused is the normal state of an account that is being
   cleaned (finalize flips it to Offboarded), so it is allowed — but only for
   an account a person already wiped with Clean (cleanup_log has it). */
export async function safetyBlock(svc: Svc, locationId: string, name: string): Promise<string | null> {
  if (isProtectedLocation(locationId)) return "protected account (agency / Demo)";
  if (NEVER.has(locationId)) return "protected account (Alluring / Yeni)";
  if (/alluring|yeni/i.test(name)) return "protected account (Alluring / Yeni)";
  const client = await matchClient(name);
  if (client && BLOCK_STATUS.test(client.status)) return `Clients Master says "${client.status.trim()}" for ${client.business}`;
  const { data: log } = await svc.from("cleanup_log").select("cleaned_at, cleaned_by").eq("location_id", locationId).maybeSingle();
  const l = log as { cleaned_at?: string | null; cleaned_by?: string | null } | null;
  if (!l?.cleaned_at || !l?.cleaned_by) return "no saved record of a person clicking Clean (who + when)";
  return null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export function describeLeftovers(l: Leftovers): string {
  return [l.pipelines ? plural(l.pipelines, "pipeline") : "", l.workflows ? plural(l.workflows, "automation") : "", l.funnels ? plural(l.funnels, "funnel") : ""]
    .filter(Boolean).join(", ");
}

export function leftoversPlan(locationId: string, name: string, l: Leftovers, items?: FastItems): string[] {
  const base = `https://app.gohighlevel.com/v2/location/${locationId}`;
  const steps = [
    `Open ${base}/dashboard and read the sub-account name at the top left. It must be "${name}". If it is a different name, change NOTHING and end with "LEFTOVERS: STUCK — account is named <name>". This account was already wiped by the dashboard Cleanup (no contacts, values, fields or calendars left). Your job is ONLY to delete what the API cannot: ${describeLeftovers(l)}. Change nothing else (no users, no phone numbers, no settings, no Trust Center).`,
    `BEFORE deleting anything by clicking, open that list (pipelines, automations including every folder, funnels) and write down the exact name of every item you see. Put that list in your report (one "steps" line per kind, e.g. "Seen before deleting — automations: A, B, C"). For the FAST WAY step, its "deleted" answer is that list. This is kept as the record of what was deleted.`,
  ];
  // Max 12/20: the fast way first (Gina's recipe, lib/pool-leftovers-fast);
  // clicking below stays the fallback for whatever it leaves.
  const fastCount = (items?.workflows.length ?? 0) + (items?.pipelines.length ?? 0);
  if (items && fastCount > 0 && fastCount <= MAX_DELETE) steps.push(
    `FAST WAY FIRST (pipelines + automations only). Stay on ${base}/dashboard and run this with browser_evaluate, exactly as given, unchanged:\n${fastDeleteScript(locationId, name, items)}\nIt checks the account name and that the account is wiped, then deletes ONLY the ${fastCount} items the dashboard saved for this account, and returns JSON {"ok", "deleted", "left", "error"}. Copy its "deleted" names into your report. If "ok" is true, SKIP the PIPELINES and AUTOMATIONS steps below (the funnels step still applies). If it returns an error that starts with "account name is", "not a wiped account" or "refused", change NOTHING else and end with "LEFTOVERS: STUCK — <that error>". Any other error or "left" not empty: do the click steps below for what is left. Never change or re-type the script.`,
  );
  if (l.pipelines) steps.push(
    `PIPELINES — use the Opportunities page, NOT Settings (Settings shows an old list and its delete box often has an empty name). Open ${base}/opportunities/pipeline. For each pipeline: click ⋮ in the Actions column → Delete → wait for the box and check it names the pipeline (if the box says Delete pipeline "" with an empty name, click Cancel, reload and try again; never confirm an empty one) → type DELETE → confirm. Reload the page: it must say "No pipelines yet". Screenshot "after-pipelines.png".`,
  );
  if (l.workflows) steps.push(
    `AUTOMATIONS — open ${base}/automation/workflows. Deleting a FOLDER only moves its workflows out, so go INTO each folder: tick the select-all box in the list header → red Delete → type "Delete" in the box → confirm → Back. Then on the main list tick select-all again and Delete any workflows left at the top level (the list shows 10–50 per page: repeat until empty). Done when the page shows "What do you want to automate?" or an empty list. The "Deleted" tab keeping them 30 days is normal. Screenshot "after-automations.png".`,
  );
  if (l.funnels) steps.push(
    `FUNNELS — open ${base}/funnels-websites/funnels. For each funnel: click the funnel NAME → Settings tab → scroll down → Delete → in the box type DELETE (if asked) → confirm. Reload the list: it must say "Start by creating a funnel" (or show 0). Screenshot "after-funnels.png".`,
  );
  steps.push(
    `If a screen ignores your clicks, a box will not open, or something will not delete after 2 tries, stop there and report exactly what the screen shows. Your last "steps" line must be "DELETED — pipelines: <names or none>; automations: <names or none>; funnels: <names or none>" (only what you really deleted). End your summary with "LEFTOVERS: DONE" if every list above is empty, or "LEFTOVERS: STUCK — <what is still there and why>". The dashboard checks the account itself after you finish.`,
  );
  return steps;
}

export type QueueResult = { taskId: string; reused: boolean } | { skipped: string };

/* Queue the Mini when the wipe is complete and only screen-only things are
   left. Safe to call after every Clean pass: it does nothing until the data
   is gone, and never queues twice or past MAX_TRIES. */
export async function maybeQueueLeftovers(svc: Svc, locationId: string, opts: { by: string; inspect?: InspectResult }): Promise<QueueResult> {
  const inspect = opts.inspect ?? (await inspectLocation(locationId));
  if (inspect.protected) return { skipped: "protected" };
  const { dataLeft, left, total } = leftoversOf(inspect.counts);
  if (dataLeft > 0) return { skipped: "wipe not finished yet" };
  if (total === 0) return { skipped: "nothing left" };
  const block = await safetyBlock(svc, locationId, inspect.name);
  if (block) return { skipped: block };

  const conversationId = leftoversConvId(locationId);
  const { data: open } = await svc.from("agent_proposals").select("id")
    .eq("conversation_id", conversationId).in("status", ["queued_browser", "running"]).limit(1).maybeSingle();
  if (open) return { taskId: (open as { id: string }).id, reused: true };
  const { count } = await svc.from("agent_proposals").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId);
  if ((count ?? 0) >= MAX_TRIES) return { skipped: `the AI Agent already tried ${count} times — see the Alerts tab` };

  const what = describeLeftovers(left);
  // Max 12/20: save what will be deleted BEFORE the Mini touches it.
  const names = await listLeftoverNames(locationId);
  const nameLines = describeNames(names);
  const { data: ins, error } = await svc.from("agent_proposals").insert({
    conversation_id: conversationId,
    message_id: `${LEFTOVERS_KEY}#${(count ?? 0) + 1}`,
    contact_id: null,
    contact_name: inspect.name,
    channel: null,
    client_message: `Cleanup auto-finish: ${inspect.name} (${locationId}) was wiped by the Cleanup but still has ${what}, which the API cannot delete. Delete them on the GHL screen so the account can go into the clean pool. Queued by ${opts.by} on ${usDate(now())}.\n${nameLines}`.slice(0, 4000),
    summary: `Cleanup: delete the leftover ${what} in ${inspect.name}`.slice(0, 500),
    action_type: "account_change",
    proposed_reply: null,
    action_detail: `Delete ONLY the leftover ${what} in ${inspect.name} (already wiped). The dashboard re-checks the account and puts it into the clean pool by itself.`.slice(0, 1500),
    action_plan: leftoversPlan(locationId, inspect.name, left, names.items).map((w) => ({ type: "manual", what: w })),
    location_id: locationId,
    status: "queued_browser",
    decided_by: `${opts.by} (Cleanup auto-finish)`,
    decided_at: now(),
    executed_at: now(),
    result: "⏳ Waiting for the AI Agent (Cleanup leftovers)",
  }).select("id").maybeSingle();
  if (error || !ins) throw new Error(`could not queue the leftovers task: ${error?.message ?? "insert failed"}`);
  const taskId = (ins as { id: string }).id;
  await svc.from("app_settings").upsert({
    key: namesKey(locationId),
    value: { name: inspect.name, task_id: taskId, listed_at: now(), before: names },
    updated_by: LEFTOVERS_BY, updated_at: now(),
  });
  return { taskId, reused: false };
}

export const namesKey = (locationId: string) => `cleanup_leftovers:${locationId}`;
export function describeNames(n: LeftoverNames): string {
  const list = (xs: string[]) => xs.map((x) => `"${x}"`).join(", ");
  return [
    n.pipelines.length ? `Pipelines: ${list(n.pipelines)}` : "",
    n.workflows.length ? `Automations: ${list(n.workflows)}` : "",
    n.funnels === null ? "Funnels: not readable" : n.funnels.length ? `Funnels: ${list(n.funnels)}` : "",
  ].filter(Boolean).join("\n");
}
const gone = (before: string[] | null | undefined, after: string[] | null | undefined) => {
  const left = [...(after ?? [])];
  return (before ?? []).filter((x) => { const i = left.indexOf(x); if (i >= 0) { left.splice(i, 1); return false; } return true; });
};

/* After the Mini: what is left now, and so what was deleted. */
async function recordAfter(svc: Svc, locationId: string, taskId: string): Promise<string | null> {
  try {
    const { data } = await svc.from("app_settings").select("value").eq("key", namesKey(locationId)).maybeSingle();
    const v = (data?.value ?? {}) as { before?: LeftoverNames; runs?: unknown[] };
    const after = await listLeftoverNames(locationId);
    const deleted = v.before ? {
      pipelines: gone(v.before.pipelines, after.pipelines),
      workflows: gone(v.before.workflows, after.workflows),
      funnels: v.before.funnels ? gone(v.before.funnels, after.funnels) : null,
    } : null;
    await svc.from("app_settings").upsert({
      key: namesKey(locationId),
      value: { ...v, checked_at: now(), after, deleted, runs: [...((v.runs as unknown[]) ?? []), { task_id: taskId, at: now(), deleted }] },
      updated_by: LEFTOVERS_BY, updated_at: now(),
    });
    // Kept on the task card too (Max 12/20: "keep that list in the task result").
    return [
      v.before ? `Saved before deleting (dashboard read):\n${describeNames(v.before) || "nothing"}` : "",
      deleted ? `Deleted (before minus what is left now):\n${describeNames(deleted) || "nothing"}` : "",
    ].filter(Boolean).join("\n");
  } catch { return null; /* the "before" list is still there */ }
}

const alertKey = (locationId: string) => `cleanup-leftovers:${locationId}`;

async function resolveAlert(svc: Svc, locationId: string, by: string): Promise<void> {
  await svc.from("alerts").update({ status: "resolved", resolved_by: by, resolved_at: now() })
    .eq("type", "cleanup_leftovers").eq("source_key", alertKey(locationId)).eq("status", "open");
}

async function fileStuck(svc: Svc, locationId: string, name: string, why: string): Promise<void> {
  const base = `https://app.gohighlevel.com/v2/location/${locationId}`;
  await fileAlert(svc, {
    type: "cleanup_leftovers",
    severity: "medium",
    title: `Cleanup: ${name} is not in the clean pool yet — ${why}`.slice(0, 300),
    detail: [
      `The Mac Mini tried to finish the Cleanup by itself and could not.`,
      `Why: ${why}`,
      `Fix on the GHL screen: pipelines ${base}/opportunities/pipeline · automations ${base}/automation/workflows · funnels ${base}/funnels-websites/funnels`,
      `Then open the Cleanup tab, look the account up and click "Add to pool". This box closes by itself when the account is in the pool.`,
    ].join("\n"),
    source_key: alertKey(locationId),
    meta: { location_id: locationId, name },
    resurfaceAfterDays: 3,
  });
}

/* Worker finish hook. Never trusts the Mini's word alone: inspects live. */
export async function onLeftoversClosed(svc: Svc, p: { id: string; conversation_id: string; status: string; result: string | null }): Promise<{ finalized: boolean; note: string }> {
  const ref = parseLeftoversConvId(p.conversation_id);
  if (!ref) return { finalized: false, note: "not a leftovers task" };
  const firstLine = String(p.result ?? "").split("\n")[0].replace(/^[✓✗👤]\s*/, "").slice(0, 200);
  const record = await recordAfter(svc, ref.locationId, p.id);
  if (record) {
    p = { ...p, result: `${p.result ?? ""}\n${record}`.trim() };
    await svc.from("agent_proposals").update({ result: p.result }).eq("id", p.id);
  }
  let inspect: InspectResult;
  try {
    inspect = await inspectLocation(ref.locationId);
  } catch (e) {
    const why = `could not read the account after the AI Agent finished (${e instanceof Error ? e.message : "error"})`;
    await fileStuck(svc, ref.locationId, ref.locationId, why);
    return { finalized: false, note: why };
  }
  const { dataLeft, left, total } = leftoversOf(inspect.counts);
  if (dataLeft === 0 && total === 0) {
    const block = await safetyBlock(svc, ref.locationId, inspect.name);
    if (block) {
      await fileStuck(svc, ref.locationId, inspect.name, `empty now, but not pooled by itself: ${block}`);
      return { finalized: false, note: block };
    }
    const r = await finalizeLocation(svc, ref.locationId, LEFTOVERS_BY);
    if (r.ok) {
      await resolveAlert(svc, ref.locationId, `system (auto-finished → ${r.poolName})`);
      await svc.from("agent_proposals").update({ result: `${p.result ?? ""}\nDashboard check: empty ✓ → ${r.oldName} is now ${r.poolName} · ${r.sheetChange}`.trim() }).eq("id", p.id);
      return { finalized: true, note: `${r.oldName} → ${r.poolName}` };
    }
    await fileStuck(svc, ref.locationId, inspect.name, `empty, but "Add to pool" failed: ${r.error}`);
    return { finalized: false, note: r.error };
  }
  const still = [dataLeft ? `${dataLeft} wiped items came back (contacts / values / fields / calendars)` : "", describeLeftovers(left)].filter(Boolean).join(", ");
  const { count } = await svc.from("agent_proposals").select("id", { count: "exact", head: true }).eq("conversation_id", p.conversation_id);
  // One more Mini try when it left something and has a try left; otherwise a box.
  if ((count ?? 0) < MAX_TRIES && dataLeft === 0) {
    try {
      const q = await maybeQueueLeftovers(svc, ref.locationId, { by: LEFTOVERS_BY, inspect });
      if ("taskId" in q) return { finalized: false, note: `still has ${still} — queued once more` };
    } catch { /* fall through to the box */ }
  }
  await fileStuck(svc, ref.locationId, inspect.name, `still has ${still}${firstLine ? ` (AI Agent: ${firstLine})` : ""}`);
  return { finalized: false, note: `still has ${still}` };
}

/* Daily sweep: accounts wiped in the last SWEEP_DAYS days that never reached
   the pool (the 21 of 12/20, and any Clean that stopped halfway). Read-only
   until maybeQueueLeftovers decides; at most `limit` new Mini tasks a run. */
export async function sweepLeftovers(svc: Svc, limit = 5): Promise<{ checked: number; queued: string[]; skipped: number; off?: true }> {
  const { data: sw } = await svc.from("app_settings").select("value").eq("key", "cleanup_autofinish").maybeSingle();
  if ((sw?.value as { sweep?: boolean } | null)?.sweep !== true) return { checked: 0, queued: [], skipped: 0, off: true };
  limit = Math.min(limit, 5); // Max 12/20: at most 5 accounts per run (first week)
  const since = new Date(Date.now() - SWEEP_DAYS * 86400_000).toISOString();
  const { data } = await svc.from("cleanup_log").select("location_id, old_name, cleaned_at")
    .is("pool_name", null).gte("cleaned_at", since).order("cleaned_at", { ascending: true });
  const rows = (data ?? []) as Array<{ location_id: string; old_name: string | null }>;
  const queued: string[] = [];
  let checked = 0, skipped = 0;
  for (const r of rows) {
    if (queued.length >= limit) break;
    if (isProtectedLocation(r.location_id) || NEVER.has(r.location_id)) { skipped++; continue; }
    checked++;
    try {
      const q = await maybeQueueLeftovers(svc, r.location_id, { by: "daily Cleanup sweep" });
      if ("taskId" in q && !q.reused) queued.push(r.old_name ?? r.location_id);
      else skipped++;
    } catch { skipped++; }
  }
  return { checked, queued, skipped };
}
