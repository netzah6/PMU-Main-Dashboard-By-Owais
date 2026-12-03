import { createServiceClient } from "@/lib/supabase/server";
import {
  blastClients, fetchAudience, livePipelineIds, locationTimezone, renderTemplate,
  DEFAULT_TEMPLATE, MAX_BLAST_CONTACTS,
} from "@/lib/blast";

/* AI-agent text blast (owner, 12/03/2026): a client texts "can you send a
   mass text to everyone…" → the card's Approve schedules a blast from OUR
   Blast tab, the same way the team does it by hand:
     • the default message (no AI wording),
     • the team's usual lead stages (Very Hot-Lead, 2nd/3rd Attempt,
       Reactivation, Call Later, Text — read from the last month of blasts),
     • skip anyone texted in the last 10 days, max 250 people,
     • sent during the client's daytime (10 AM–6 PM their time), else the
       next 11 AM.
   The Approve click is the human OK; nothing goes out without it. */

const STANDARD_STAGE = /^(very hot.?lead|2nd attempt|3rd attempt|reactivation|call later)|^text$/i;
const cleanStage = (n: string) => n.replace(/[^\p{L}\p{N} ()-]/gu, "").replace(/\s+/g, " ").trim();

export type AgentBlast = { jobId: string; total: number; sendAt: string; timezone: string | null; stages: string[]; reused?: boolean };

/** Local hour + a UTC ISO for "<date> 11:00" in a time zone. */
function localParts(tz: string, d: Date) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}
function zonedIso(tz: string, y: number, m: number, d: number, h: number): string {
  // Guess UTC, then correct by the zone's offset at that moment.
  const guess = Date.UTC(y, m - 1, d, h, 0);
  const lp = localParts(tz, new Date(guess));
  const offset = Date.UTC(lp.y, lp.m - 1, lp.d, lp.h, lp.min) - guess;
  return new Date(guess - offset).toISOString();
}
export function daytimeSendAt(tz: string | null, now = new Date()): string {
  if (!tz) return now.toISOString();
  try {
    const lp = localParts(tz, now);
    if (lp.h >= 10 && lp.h < 18) return now.toISOString();
    const next = lp.h >= 18 ? new Date(Date.UTC(lp.y, lp.m - 1, lp.d + 1)) : new Date(Date.UTC(lp.y, lp.m - 1, lp.d));
    return zonedIso(tz, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 11);
  } catch { return now.toISOString(); }
}

export async function scheduleAgentBlast(opts: { locationId: string; approvedBy: string; max?: number }): Promise<AgentBlast> {
  const svc = createServiceClient();
  const { locationId } = opts;

  // One blast at a time per client: an open one (scheduled or sending) is the answer.
  const { data: open } = await svc.from("blast_jobs").select("id, total, send_at, timezone, stage_names")
    .eq("location_id", locationId).in("status", ["scheduled", "sending"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (open) {
    const o = open as { id: string; total: number; send_at: string; timezone: string | null; stage_names: string[] | null };
    return { jobId: o.id, total: o.total, sendAt: o.send_at, timezone: o.timezone, stages: o.stage_names ?? [], reused: true };
  }

  const client = (await blastClients()).find((c) => c.locationId === locationId);
  if (!client) throw new Error("This client is not in the Blast tab list (no synced account) — send it from the Blast tab by hand");
  if (!client.senderFirstName) throw new Error("No owner first name on file for the message — send it from the Blast tab by hand");

  const { data: stageRows } = await svc.from("ghl_stage_map").select("pipeline_id,stage_id,stage_name,position").eq("location_id", locationId).order("position");
  const live = await livePipelineIds(locationId);
  const rows = ((stageRows ?? []) as Array<{ pipeline_id: string; stage_id: string; stage_name: string }>)
    .filter((s) => !live || live.has(String(s.pipeline_id)))
    .filter((s) => STANDARD_STAGE.test(cleanStage(s.stage_name)));
  // The pipeline holding most of the usual stages (accounts have one lead pipeline).
  const byPipe = new Map<string, typeof rows>();
  for (const r of rows) byPipe.set(r.pipeline_id, [...(byPipe.get(r.pipeline_id) ?? []), r]);
  const best = [...byPipe.values()].sort((a, b) => b.length - a.length)[0];
  if (!best?.length) throw new Error("Could not find the usual lead stages in this account — send it from the Blast tab by hand");

  const max = Math.min(MAX_BLAST_CONTACTS, opts.max ?? MAX_BLAST_CONTACTS);
  const audience = await fetchAudience(locationId, best[0].pipeline_id, best.map((s) => s.stage_id), 10, max, MAX_BLAST_CONTACTS);
  if (audience.error) throw new Error(`Could not read the leads: ${audience.error}`);
  if (!audience.recipients.length) throw new Error("Nobody to text — every lead was texted in the last 10 days or has no phone");

  const timezone = await locationTimezone(locationId).catch(() => null);
  const sendAt = daytimeSendAt(timezone);
  const stageNames = best.map((s) => s.stage_name);
  const { data: job, error } = await svc.from("blast_jobs").insert({
    location_id: locationId, owner_key: client.ownerKey, client_label: client.label,
    sender_name: client.senderFirstName, service_word: client.serviceWord,
    stage_ids: best.map((s) => s.stage_id), stage_names: stageNames,
    message_template: DEFAULT_TEMPLATE, send_at: sendAt, timezone,
    status: "scheduled", total: audience.recipients.length,
    created_by: `AI agent (approved by ${opts.approvedBy || "team"})`,
  }).select("id").single();
  if (error || !job) throw new Error(error?.message ?? "could not save the blast");

  const recips = audience.recipients.map((r) => ({
    job_id: job.id, contact_id: r.contactId, name: r.name, phone: r.phone,
    rendered_message: renderTemplate(DEFAULT_TEMPLATE, { firstName: r.firstName, senderName: client.senderFirstName, service: client.serviceWord }),
  }));
  const { error: rerr } = await svc.from("blast_recipients").insert(recips);
  if (rerr) {
    await svc.from("blast_jobs").update({ status: "error", error: rerr.message }).eq("id", job.id);
    throw new Error(`could not save the people to text: ${rerr.message}`);
  }
  return { jobId: job.id, total: recips.length, sendAt, timezone, stages: stageNames };
}

/** "today 2:15 PM" style line in the client's zone, for the card. */
export function blastWhen(sendAt: string, tz: string | null): string {
  const d = new Date(sendAt);
  if (d.getTime() <= Date.now() + 90_000) return "now";
  try {
    return d.toLocaleString("en-US", { timeZone: tz ?? undefined, month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" }) + (tz ? " their time" : "");
  } catch { return d.toISOString(); }
}
