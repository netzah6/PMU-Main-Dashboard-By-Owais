import type { SupabaseClient } from "@supabase/supabase-js";
import { CLOSEBOT_SIGN_IN } from "@/lib/closebot-signin";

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
    `When "match" has a name: type that exact name in the panel's "Filter sources..." box, click the × at the end of that row, then click the red "Really?" that appears (the row disappears). Run the same browser_evaluate again: "match" must now be empty and "total" one lower. Only then click the green "Publish" button at the top right once and wait until it says "Published". Screenshot the panel ("after-1.png", "after-2.png", … one per agent changed).`,
    `If a probe returns "panel not open", open the rocket icon again and retry once. If "match" still lists the name after removing, or Publish fails, stop and end with "CLOSEBOT: STUCK — <what happened>". Never click × on a row whose name is not in "match".`,
    `Now remove the source itself (owner 11/30/2026: otherwise the next client on this account inherits the old name). Open https://app.closebot.com/settings/sources. For each name above (and "${poolName}"): click the search box at the top left of the table, clear it, type the name, wait 2 seconds (the box must show your text and the list must be filtered — if not, click the box and type again), then run with browser_evaluate:\n${cbSourceProbe(locationId)}\nIt returns {"rows": N, "match": [{id, name}]} — only sources of THIS account (matched by location id). Collect every match.`,
    `For each match: open https://app.closebot.com/settings/sources?sourceId=<id>&tab=settings, check the header shows that name, click "Uninstall Source" at the bottom left, then "Continue with Uninstall" in the "Remove Source" box. Wait until you are back on the Sources list. Search the name again and run the probe: "match" must no longer list that id. Screenshot ("uninstalled-1.png", …). Never uninstall a source that was not in "match".`,
    `End your report with exactly one line: "CLOSEBOT: REMOVED — <the agents you changed, or none>; UNINSTALLED <number of sources uninstalled>", or "CLOSEBOT: NONE" if no agent and no source had this account.`,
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
