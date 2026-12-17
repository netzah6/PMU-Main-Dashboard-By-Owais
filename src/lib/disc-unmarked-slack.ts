import type { SupabaseClient } from "@supabase/supabase-js";
import { runDiscCalendarStats, type UnmarkedCall } from "@/lib/disc-calendar-stats";

/* Morning Slack list: yesterday's discovery calls nobody marked Showed /
   No-show (owner 12/17/2026: Jennifer must mark the same day; Diego + Jennifer
   get the list). Built OFF: it posts only when app_settings
   disc_unmarked_slack = { enabled: true, channel: "<Slack channel or DM id>" }
   — the owner approves the words and the place first. */

type Svc = SupabaseClient;
export const SLACK_KEY = "disc_unmarked_slack";
export type SlackSettings = { enabled: boolean; channel: string | null };
const PT = "America/Los_Angeles";

const ptDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: PT });
const ptTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: PT, hour: "numeric", minute: "2-digit" });

/** Yesterday (Pacific) calls only. */
export function yesterdays(list: UnmarkedCall[], now: number): UnmarkedCall[] {
  const y = ptDay(now - 86400_000);
  return list.filter((u) => ptDay(Date.parse(u.at)) === y).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function buildText(calls: UnmarkedCall[], now: number): string | null {
  if (!calls.length) return null;
  const day = new Date(now - 86400_000).toLocaleDateString("en-US", { timeZone: PT, weekday: "long", month: "2-digit", day: "2-digit" });
  const lines = calls.map((c) => `• ${c.name} – ${ptTime(c.at)} PT – ${c.talked ? "the call log shows a talk → mark Showed" : "no call found → mark No-show (or Showed if you talked another way)"}`);
  return [
    `Good morning Jennifer and Diego 👋 ${calls.length === 1 ? "1 discovery call" : `${calls.length} discovery calls`} from ${day} ${calls.length === 1 ? "is" : "are"} not marked yet on the calendar:`,
    ...lines,
    "Please mark each one Showed or No-show today, so the Sales tab numbers are right. Thank you!",
  ].join("\n");
}

export async function runUnmarkedSlack(svc: Svc, opts: { now?: number; dry?: boolean } = {}): Promise<{ sent: boolean; text: string | null; reason?: string }> {
  const now = opts.now ?? Date.now();
  const { data } = await svc.from("app_settings").select("value").eq("key", SLACK_KEY).maybeSingle();
  const cfg = (data?.value ?? { enabled: false, channel: null }) as SlackSettings;
  const state = await runDiscCalendarStats(svc, { now, dry: true }); // fresh read, saves nothing
  const text = buildText(yesterdays(state.unmarked, now), now);
  if (!text) return { sent: false, text, reason: "nothing unmarked" };
  if (opts.dry || !cfg.enabled || !cfg.channel) return { sent: false, text, reason: opts.dry ? "dry" : "off" };
  const tok = process.env.SLACK_BOT_TOKEN;
  if (!tok) return { sent: false, text, reason: "no Slack token" };
  const r = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel: cfg.channel, text, unfurl_links: false }),
  });
  const j = (await r.json()) as { ok?: boolean; error?: string };
  return j.ok ? { sent: true, text } : { sent: false, text, reason: j.error ?? "slack failed" };
}
