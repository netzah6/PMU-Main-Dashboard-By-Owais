import type { SupabaseClient } from "@supabase/supabase-js";
import { CLOSEBOT_SIGN_IN } from "@/lib/closebot-signin";
import { fileAlert } from "@/lib/alerts";

/* ── CloseBot off for cleaned accounts (owner, 11/20/2026) ──────────────────
   Cleaning a client's sub-account wipes GoHighLevel, but CloseBot keeps the
   old source attached to its agents with the AI ON. 16 accounts cleaned on
   11/19 still had the slay agent on the next day. When such an account is
   given to a new client, the old source (and its old artist name) would
   answer the new client's leads. Owner: removing the account from CloseBot
   is part of cleaning it.

   So every Cleanup "finalize" queues ONE Mac Mini task per account: open each
   CloseBot agent, find the source whose GoHighLevel location id is THIS
   account (read from the page, never guessed from the name), remove it from
   that agent and publish. The daily CloseBot check is the safety net: a pool
   account still found with the AI on gets the same task again (at most once
   every 3 days), and its alert closes on the next check once it is off.
   11/30/2026 (owner): taking it off the agents is not enough. CloseBot keeps
   the source itself, with the OLD client's name, and when the next client is
   connected to this account CloseBot re-uses it — John John's profile showed
   "Lourdes Beauty PMU & Lashes". CloseBot has no rename and never refreshes
   the name (support ticket 11/06, still open). Tested 11/30 on John John:
   Uninstall Source → Add New Source gave a fresh source named after the
   CURRENT GoHighLevel account. So the task now also uninstalls the source.
   Task: agent_proposals row, conversation_id = 'pool:<location id>:closebot_off'.
   The report's LAST line must be one of:
     "CLOSEBOT: REMOVED — <agent names or none>; UNINSTALLED <n>"
     "CLOSEBOT: NONE"                     no agent and no source had this account
     "CLOSEBOT: STUCK — <why>"            */

type Svc = SupabaseClient;
const now = () => new Date().toISOString();
const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });

export const CB_OFF_PREFIX = "pool:";
export const CB_OFF_KEY = "closebot_off";
export const cbOffConvId = (locationId: string) => `${CB_OFF_PREFIX}${locationId}:${CB_OFF_KEY}`;
export function parseCbOffConvId(conversationId: string | null | undefined): { locationId: string } | null {
  if (!conversationId?.startsWith(CB_OFF_PREFIX)) return null;
  const [, locationId, key] = conversationId.split(":");
  return locationId && key === CB_OFF_KEY ? { locationId } : null;
}

/* Run in the agent page with its Sources panel open. Returns only names
   and counts — the source objects also hold access tokens, never print them. */
export function cbOffProbe(locationId: string): string {
  return `(() => { const loc = ${JSON.stringify(locationId)}; for (const el of document.querySelectorAll('span')) { const k = Object.keys(el).find((x) => x.startsWith('__reactFiber')); if (!k) continue; let f = el[k]; for (let i = 0; i < 20 && f; i++, f = f.return) { const s = f.memoizedProps && f.memoizedProps.addedSources; if (Array.isArray(s)) return JSON.stringify({ total: s.length, match: s.filter((x) => x.key === loc).map((x) => x.name) }); } } return 'panel not open'; })()`;
}

/* Run on app.closebot.com/settings/sources after typing a name in the search
   box. Reads the rows on screen from the table's React props (both fiber
   twins) and returns the ones whose GoHighLevel location id is THIS account. */
export function cbSourceProbe(locationId: string): string {
  return `(() => { const loc = ${JSON.stringify(locationId)}; const trs = [...document.querySelectorAll('table tbody tr')]; if (!trs.length) return JSON.stringify({ rows: 0, match: [] }); const fk = Object.keys(trs[0]).find((k) => k.startsWith('__reactFiber')); let f = fk && trs[0][fk]; for (let i = 0; i < 15 && f; i++, f = f.return) { for (const n of [f, f.alternate]) { const d = n && n.memoizedProps && n.memoizedProps.data; if (Array.isArray(d) && d.length && d[0] && 'key' in d[0]) return JSON.stringify({ rows: d.length, match: d.filter((x) => x.key === loc).map((x) => ({ id: x.sourceId, name: x.name })) }); } } return JSON.stringify({ rows: trs.length, match: [], note: 'no data found' }); })()`;
}

export function cbOffPlan(locationId: string, poolName: string, oldNames: string[]): string[] {
  const names = [...new Set(oldNames.map((n) => n.trim()).filter(Boolean))];
  const named = names.length ? ` CloseBot may still call it by the old name: ${names.map((n) => `"${n}"`).join(" or ")}.` : "";
  return [
    `First open https://app.gohighlevel.com/v2/location/${locationId}/dashboard and read the sub-account name at the top left. If it is NOT "${poolName}" (a new client already took this account), change nothing anywhere and end with "CLOSEBOT: STUCK — account now named <name>, in use".`,
    `This account (${poolName}, GoHighLevel location ${locationId}) was cleaned and no longer belongs to a client. Take it out of CloseBot: remove it from every CloseBot agent it is attached to and publish, then uninstall its source (steps below). Change nothing else — no other source, no agent prompt, no settings.${named} ${CLOSEBOT_SIGN_IN}`,
    `Open https://app.closebot.com/bots and note every agent listed (also inside folders). For EACH agent: open it, wait for the canvas to load, click the rocket icon in the right toolbar (the Sources panel), then run this with browser_evaluate:\n${cbOffProbe(locationId)}\nIt returns {"total": N, "match": [names]}. "match" lists the sources of THIS account in that agent (matched by location id, not by name). If "match" is empty, this agent is fine — go to the next one.`,
    `Shared agents can hold someone else's unfinished work (owner 12/21/2026: never publish another person's draft — a sales-wording test runs on the main agent). BEFORE you remove anything from an agent where "match" has a name, look at the green button at the top right. If it reads "Publish <version>" before you changed anything (a draft is already waiting), change NOTHING on that agent — no ×, no Publish — and end with "CLOSEBOT: STUCK — <agent name> has an unpublished draft from someone else". Go on only when that agent has no waiting draft.`,
    `When "match" has a name: type that exact name in the panel's "Filter sources..." box, click the × at the end of that row, then click the red "Really?" that appears (the row disappears). Run the same browser_evaluate again: "match" must now be empty and "total" one lower. Only then click the green "Publish" button at the top right once and wait until it says "Published". Screenshot the panel ("after-1.png", "after-2.png", … one per agent changed).`,
    `If a probe returns "panel not open", open the rocket icon again and retry once. If "match" still lists the name after removing, or Publish fails, stop and end with "CLOSEBOT: STUCK — <what happened>". Never click × on a row whose name is not in "match".`,
    `Now remove the source itself (owner 11/30/2026: otherwise the next client on this account inherits the old name). Open https://app.closebot.com/settings/sources. For each name above (and "${poolName}"): click the search box at the top left of the table, clear it, type the name, wait 2 seconds (the box must show your text and the list must be filtered — if not, click the box and type again), then run with browser_evaluate:\n${cbSourceProbe(locationId)}\nIt returns {"rows": N, "match": [{id, name}]} — only sources of THIS account (matched by location id). Collect every match.`,
    `For each match: open https://app.closebot.com/settings/sources?sourceId=<id>&tab=settings, check the header shows that name, click "Uninstall Source" at the bottom left, then "Continue with Uninstall" in the "Remove Source" box. Wait until you are back on the Sources list. Search the name again and run the probe: "match" must no longer list that id. Screenshot ("uninstalled-1.png", …). Never uninstall a source that was not in "match".`,
    `ALWAYS end your report — also when everything was already clean and you changed nothing — with exactly one last line, on its own and with no bullet in front: "CLOSEBOT: REMOVED — <the agents you changed, or none>; UNINSTALLED <number of sources uninstalled>", or "CLOSEBOT: NONE" if no agent and no source had this account.`,
  ];
}

export type QueueResult = { taskId: string; reused: boolean } | { skipped: string };

export async function queueCloseBotOff(svc: Svc, args: { locationId: string; poolName: string; oldNames: string[]; by: string; minDaysSinceLast?: number }): Promise<QueueResult> {
  const conversationId = cbOffConvId(args.locationId);
  // Only an unclaimed pool account: once a setup takes it, its CloseBot source is the new client's.
  const { data: pool } = await svc.from("pool_accounts").select("status").eq("location_id", args.locationId).maybeSingle();
  if ((pool as { status?: string } | null)?.status !== "available") return { skipped: "not an unclaimed pool account" };
  const { data: open } = await svc.from("agent_proposals").select("id")
    .eq("conversation_id", conversationId).in("status", ["queued_browser", "running"]).limit(1).maybeSingle();
  if (open) return { taskId: (open as { id: string }).id, reused: true };
  const { data: prior } = await svc.from("agent_proposals").select("id, created_at")
    .eq("conversation_id", conversationId).order("created_at", { ascending: false });
  const rows = (prior ?? []) as Array<{ id: string; created_at: string }>;
  if (args.minDaysSinceLast && rows[0] && Date.now() - Date.parse(rows[0].created_at) < args.minDaysSinceLast * 86400_000) {
    return { skipped: `last tried ${usDate(rows[0].created_at)}` };
  }
  // The last daily check knows the source names of this location (by id) — search by those.
  const { data: snapRow } = await svc.from("app_settings").select("value").eq("key", "closebot_sources").maybeSingle();
  const snapNames = (((snapRow?.value as { sources?: Array<{ k?: string; n?: string }> } | null)?.sources) ?? [])
    .filter((x) => x.k === args.locationId && x.n).map((x) => String(x.n));
  const oldNames = [...snapNames, ...args.oldNames];
  const { data: ins, error } = await svc.from("agent_proposals").insert({
    conversation_id: conversationId,
    message_id: `${CB_OFF_KEY}#${rows.length + 1}`,
    contact_id: null,
    contact_name: args.poolName,
    channel: null,
    client_message: `Clean-account pool: turn the CloseBot AI off for ${args.poolName} (${args.locationId}). A cleaned account keeps its old CloseBot source on the agents with the AI on; the next client on this account would get the old setup. Queued by ${args.by} on ${usDate(now())}.`,
    summary: `Pool: CloseBot off on ${args.poolName} (remove its source from every agent + publish, then uninstall the source)`.slice(0, 500),
    action_type: "account_change",
    proposed_reply: null,
    action_detail: `In CloseBot, remove the source of location ${args.locationId} from every agent it is attached to and publish each changed agent, then uninstall that source (Sources → Uninstall Source) so the next client gets a fresh one with the right name. Match by location id only. Change nothing else.`.slice(0, 1500),
    action_plan: cbOffPlan(args.locationId, args.poolName, oldNames).map((what) => ({ type: "manual", what })),
    location_id: args.locationId,
    status: "queued_browser",
    decided_by: `${args.by} (CloseBot off)`,
    decided_at: now(),
    executed_at: now(),
    result: "⏳ Waiting for the AI Agent (CloseBot off)",
  }).select("id").maybeSingle();
  if (error || !ins) throw new Error(`could not queue the CloseBot-off task: ${error?.message ?? "insert failed"}`);
  return { taskId: (ins as { id: string }).id, reused: false };
}

/* ── Never quiet (owner 12/21/2026) ──────────────────────────────────────────
   187, 188 and 198 were cleaned on 12/19. Their CloseBot-off task ran on
   12/20 while the Mac Mini was out of usage credits, failed, and nothing said
   so: the daily check only retries every 3 days, so CloseBot stayed ON for a
   cleaned account. Now a CloseBot-off task that does not end in REMOVED / NONE
   is tried again at once (up to 3 tries in all), and after that, or for a
   reason a retry cannot fix (an unpublished draft, the account was taken),
   it files a red Alerts box. The box closes when a later task removes it. */
export const CB_OFF_MAX_TRIES = 3;
const cbAlertKey = (locationId: string) => `cleanup-closebot:${locationId}`;

export function cbOffOutcome(status: string, result: string | null | undefined): { ok: boolean; why: string; final: boolean } {
  const t = String(result ?? "");
  // 12/21/2026: the Mini writes its report as "• …" bullets, so the last line came as
  // "• CLOSEBOT: REMOVED …" — strip bullets/marks before matching.
  const line = t.split("\n").map((l) => l.replace(/^[\s•*\-–—✓✗⚠️]+/u, "").trim()).filter((l) => /^CLOSEBOT:/i.test(l)).pop() ?? "";
  if (status === "done" && /^CLOSEBOT:\s*(REMOVED|NONE)\b/i.test(line)) return { ok: true, why: "", final: true };
  // A re-run that found nothing left ("✓ Already done / Already clean … nothing was changed") is success too.
  if (status === "done" && !line && /^\s*✓\s*Already (done|clean)\b/i.test(t) && /nothing (was changed|to remove)/i.test(t)) return { ok: true, why: "", final: true };
  const stuck = line.match(/^CLOSEBOT:\s*STUCK\s*[—-]\s*(.+)$/i)?.[1]?.trim();
  const why = (stuck || t.replace(/^[✗⚠\s]+/, "").split("\n")[0] || `the AI Agent ended "${status}"`).slice(0, 240);
  // A retry can not fix these — a person has to look.
  const final = /unpublished draft|account now named|in use/i.test(why);
  return { ok: false, why, final };
}

export async function onCloseBotOffClosed(svc: Svc, p: { id: string; conversation_id: string; status: string; result?: string | null }): Promise<void> {
  const ref = parseCbOffConvId(p.conversation_id);
  if (!ref) return;
  const { locationId } = ref;
  const out = cbOffOutcome(p.status, p.result);
  const { data: open } = await svc.from("alerts").select("id")
    .eq("type", "cleanup_closebot").eq("source_key", cbAlertKey(locationId)).eq("status", "open");
  if (out.ok) {
    const ids = ((open ?? []) as Array<{ id: string }>).map((a) => a.id);
    if (ids.length) await svc.from("alerts").update({ status: "resolved", resolved_by: "system (CloseBot off done)", resolved_at: now() }).in("id", ids);
    return;
  }
  const { data: pool } = await svc.from("pool_accounts").select("pool_name, status").eq("location_id", locationId).maybeSingle();
  const poolName = (pool as { pool_name?: string } | null)?.pool_name ?? locationId;
  const { count } = await svc.from("agent_proposals").select("id", { count: "exact", head: true }).eq("conversation_id", p.conversation_id);
  if (!out.final && (count ?? 0) < CB_OFF_MAX_TRIES && (pool as { status?: string } | null)?.status === "available") {
    try {
      const q = await queueCloseBotOff(svc, { locationId, poolName, oldNames: [], by: `retry after: ${out.why}`.slice(0, 120) });
      if (!("skipped" in q)) return;
    } catch { /* fall through to the box */ }
  }
  await fileAlert(svc, {
    type: "cleanup_closebot",
    severity: "high",
    title: `Cleanup: CloseBot is still connected to ${poolName} — ${out.why}`.slice(0, 300),
    detail: [
      `This account was cleaned, but the AI Agent could not take it out of CloseBot (${count ?? 0} tries).`,
      `Why: ${out.why}`,
      `Until it is removed, the old CloseBot source can answer leads that reach this account.`,
      `Fix: in CloseBot, remove this account's source from each agent and publish (only if that agent has no one else's draft), then uninstall the source. This box closes by itself after the next successful try.`,
    ].join("\n"),
    source_key: cbAlertKey(locationId),
    meta: { location_id: locationId, name: poolName },
    resurfaceAfterDays: 1,
  });
}
