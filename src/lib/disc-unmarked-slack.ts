import type { SupabaseClient } from "@supabase/supabase-js";
import { runDiscCalendarStats, type UnmarkedCall } from "@/lib/disc-calendar-stats";

/* Morning Slack message: yesterday's discovery calls AND demos nobody marked Showed /
   No-show. Owner 12/17/2026: ONE PRIVATE message per person (Jennifer, Diego),
   greeted by name, with only THEIR OWN calls (the booking's assigned person on
   the discovery calendar); nobody with zero calls gets a message.
   Built OFF: sends only when app_settings disc_unmarked_slack.enabled = true.
   The Slack person is found by first name among the workspace members
   (or set by hand in disc_unmarked_slack.slackIds: { Jennifer: "U…" }).
   Owner 12/17 (later): he wants to SEE them too. Each message goes into a small
   group chat of the app + the owner + that person (Slack "group direct
   message"). If Slack refuses to open it (the app lacks the right), it falls
   back to the person's private chat with the app and says why in "note".
   Owner 12/17 (final way): he makes one private channel per person (him +
   that person) and adds the app; its code goes in disc_unmarked_slack.channels.
   When a person has a channel, her message goes ONLY there, and starts by
   tagging her (<@member id>) so Slack notifies her. */

type Svc = SupabaseClient;
export const SLACK_KEY = "disc_unmarked_slack";
export const PEOPLE = ["Jennifer", "Diego"];
export type SlackSettings = { enabled: boolean; slackIds?: Record<string, string>; ownerId?: string; noOwnerCopy?: boolean; channels?: Record<string, string> }; // channels: { Jennifer: "C…" } private channel made by the owner
const PT = "America/Los_Angeles";

const ptDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: PT });
const ptTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: PT, hour: "numeric", minute: "2-digit" });

/** Yesterday (Pacific) calls only. */
export function yesterdays(list: UnmarkedCall[], now: number): UnmarkedCall[] {
  const y = ptDay(now - 86400_000);
  return list.filter((u) => ptDay(Date.parse(u.at)) === y).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const callLine = (c: UnmarkedCall) => `• ${c.name} – ${ptTime(c.at)} PT – ${c.talked ? "the call log shows a talk → mark Showed" : "no call found → mark No-show (or Showed if you talked another way)"}`;
const demoLine = (c: UnmarkedCall) => `• ${c.name} – ${ptTime(c.at)} PT → mark Showed or No-show`;
const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Demo bookings have kind "demo"; anything else (older saved rows) is a discovery call. */
export function buildText(person: string, calls: UnmarkedCall[], now: number): string | null {
  if (!calls.length) return null;
  const day = new Date(now - 86400_000).toLocaleDateString("en-US", { timeZone: PT, weekday: "long", month: "2-digit", day: "2-digit" });
  const disc = calls.filter((c) => c.kind !== "demo");
  const demo = calls.filter((c) => c.kind === "demo");
  const what = [disc.length ? plural(disc.length, "discovery call", "discovery calls") : "", demo.length ? plural(demo.length, "demo", "demos") : ""].filter(Boolean).join(" and ");
  const out = [`Good morning ${person} 👋 ${what} of yours from ${day} ${calls.length === 1 ? "is" : "are"} not marked yet on the calendar:`];
  if (disc.length && demo.length) out.push("Discovery calls:");
  out.push(...disc.map(callLine));
  if (disc.length && demo.length) out.push("Demos:");
  out.push(...demo.map(demoLine));
  out.push("Please mark each one Showed or No-show today, so the Sales tab numbers are right. Thank you!");
  return out.join("\n");
}

/** One message per person, only their own calls; people with none are left out. */
export function buildMessages(list: UnmarkedCall[], now: number): { person: string; calls: number; text: string }[] {
  const y = yesterdays(list, now);
  return PEOPLE.flatMap((p) => {
    const mine = y.filter((u) => u.who.toLowerCase() === p.toLowerCase());
    const text = buildText(p, mine, now);
    return text ? [{ person: p, calls: mine.length, text }] : [];
  });
}

async function slack<T>(method: string, body: Record<string, unknown>): Promise<T & { ok?: boolean; error?: string }> {
  const r = await fetch(`https://slack.com/api/${method}`, {
    method: "POST", headers: { Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  return (await r.json()) as T & { ok?: boolean; error?: string };
}

/** Slack member id per person: by hand first, else the only active member whose first name matches. */
async function slackIdsFor(cfg: SlackSettings): Promise<{ ids: Record<string, string>; note: string[] }> {
  const ids: Record<string, string> = { ...(cfg.slackIds ?? {}) };
  const note: string[] = [];
  const missing = PEOPLE.filter((p) => !ids[p]);
  if (!missing.length) return { ids, note };
  const r = await slack<{ members?: { id: string; deleted?: boolean; is_bot?: boolean; real_name?: string; profile?: { first_name?: string; real_name?: string; display_name?: string } }[] }>("users.list", { limit: 500 });
  if (!r.ok) { note.push(`Slack member list: ${r.error}`); return { ids, note }; }
  for (const p of missing) {
    const hits = (r.members ?? []).filter((m) => !m.deleted && !m.is_bot && [m.profile?.first_name, (m.real_name ?? m.profile?.real_name ?? "").split(/\s+/)[0], m.profile?.display_name]
      .some((n) => (n ?? "").toLowerCase() === p.toLowerCase()));
    if (hits.length === 1) { ids[p] = hits[0].id; note.push(`${p} → ${hits[0].real_name ?? hits[0].id}`); }
    else note.push(`${p}: ${hits.length} Slack members match — set slackIds by hand`);
  }
  return { ids, note };
}

/** Where one person's message goes: the group chat with the owner, else her private chat. */
async function targetFor(person: string, memberId: string, cfg: SlackSettings, note: string[]): Promise<{ channel: string; where: "owner's channel" | "group with owner" | "private" }> {
  const ch = cfg.channels?.[person];
  if (ch) return { channel: ch, where: "owner's channel" };
  const owner = cfg.ownerId || process.env.SLACK_OWNER_USER_ID;
  if (owner && !cfg.noOwnerCopy && owner !== memberId) {
    const r = await slack<{ channel?: { id: string } }>("conversations.open", { users: `${owner},${memberId}` });
    if (r.ok && r.channel?.id) return { channel: r.channel.id, where: "group with owner" };
    note.push(`${person}: group chat with the owner not opened (${r.error ?? "no channel"}) — sent to the private chat instead`);
  } else if (!owner) note.push("owner's Slack member id not set — private chats only");
  return { channel: memberId, where: "private" };
}

/** In a shared channel the message starts with the person's tag (Slack notifies her). */
export const withTag = (memberId: string, text: string) => `<@${memberId}> ${text}`;

export const TEST_PREFIX = "TEST from the dashboard, nothing to do:";
/** Owner 12/17: one marked test message per person, even when switched off. */
export function testText(person: string, real: string | undefined): string {
  return `${TEST_PREFIX}\n${real ?? `Good morning ${person} 👋 You had no unmarked meetings yesterday, so tomorrow you would get no message.`}`;
}

/** test = send ONE marked test message to each person (owner-asked check), whatever "enabled" says. */
export async function runUnmarkedSlack(svc: Svc, opts: { now?: number; dry?: boolean; test?: boolean } = {}) {
  const now = opts.now ?? Date.now();
  const { data } = await svc.from("app_settings").select("value").eq("key", SLACK_KEY).maybeSingle();
  const cfg = (data?.value ?? { enabled: false }) as SlackSettings;
  const state = await runDiscCalendarStats(svc, { now, dry: true }); // fresh read, saves nothing
  const messages = buildMessages(state.unmarked, now);
  const { ids, note } = process.env.SLACK_BOT_TOKEN ? await slackIdsFor(cfg) : { ids: {}, note: ["no Slack token"] };
  const sent: string[] = [];
  if (opts.test && !opts.dry) {
    const delivered: { person: string; slackId: string; channel?: string; ts?: string; where: string }[] = [];
    for (const p of PEOPLE) {
      const id = ids[p];
      if (!id) { note.push(`${p}: no Slack member — test not sent`); continue; }
      const t = await targetFor(p, id, cfg, note);
      const body = testText(p, messages.find((m) => m.person === p)?.text);
      const r = await slack<{ channel?: string; ts?: string }>("chat.postMessage", { channel: t.channel, text: t.where === "private" ? body : withTag(id, body), unfurl_links: false });
      if (r.ok) { sent.push(p); delivered.push({ person: p, slackId: id, channel: r.channel, ts: r.ts, where: t.where }); } else note.push(`${p}: ${r.error}`);
    }
    return { enabled: !!cfg.enabled, dry: false, test: true, messages, slackFound: Object.keys(ids), note, sent, delivered };
  }
  if (!opts.dry && cfg.enabled) {
    for (const m of messages) {
      const id = ids[m.person];
      if (!id) { note.push(`${m.person}: no Slack member — not sent`); continue; }
      const t = await targetFor(m.person, id, cfg, note);
      const r = await slack("chat.postMessage", { channel: t.channel, text: t.where === "private" ? m.text : withTag(id, m.text), unfurl_links: false });
      if (r.ok) sent.push(m.person); else note.push(`${m.person}: ${r.error}`);
    }
  }
  return { enabled: !!cfg.enabled, dry: !!opts.dry, messages, slackFound: Object.keys(ids), note, sent };
}
