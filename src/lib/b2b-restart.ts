import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { H, editTag, getJson, hasTag, messageTimes, readContact } from "@/lib/repeat-restart";
import { saveQuickLink } from "@/lib/quick-link";

/* Artist page (owner 01/02/2027, INBOX 475). After the contact is saved:
   1. her own Quick Start link is filled, or emptied (lib/quick-link);
   2. an artist who comes back and answers again gets the messages again.
      "1.1 New Hot Leads" starts on the survey label, and she already has it
      from her first visit, so it started for 0 of 9 returning artists. She is
      taken out of 1.1 / 1.2 / 1.3, the label comes off and goes back on.
   Left alone (restartStop): clients, a booked call ahead, asked us to stop,
   texts off, anyone who wrote to us in the last 24 hours, and anyone still
   inside another series (no-show, cancelled, Quick Start no-show, "Didn't
   Close"): she is already followed up, two series at once would be too much. */

const GHL = "https://services.leadconnectorhq.com";
const GAP_MS = 24 * 3600_000;
const STOP_TAGS = ["closed", "signed", "csm", "client match", "ai off", "ppa opt out", "disqualified"];
const STOP_STAGES = /paid deposit|closed paying|closed - custom|per appointment closed|no messages|disqualified/i;
const LEAVE = /^\s*1\.[123]\s/;
/* GHL does not say which automations a contact is in, so it is read from what
   starts each one: the card's stage and the day it got there. Days = the
   length of the series plus a day or more of room. All four stop by themselves when she replies. */
const SERIES: { name: string; stage: RegExp; days: number }[] = [
  { name: "no-show texts", stage: /(discovery|demo) - no show/i, days: 9 },
  { name: "cancelled texts", stage: /(discovery|demo) - cancelled/i, days: 9 },
  { name: "didn't close messages", stage: /didn.t close \(follow/i, days: 48 },
  { name: "Quick Start no-show texts", stage: /quick start no.?show/i, days: 7 },
];
/* She cannot invest $20 a day (owner 01/02/2027, INBOX 495): she is saved with
   this label only. The survey label is what starts the messages, so none start. */
export const NO_BUDGET_TAG = "no budget";
export const pushTag = (surveyTag: string, budget?: string) => (budget === "no" ? NO_BUDGET_TAG : surveyTag);
const DAY_MS = 24 * 3600_000;
const DEAD_APPT = new Set(["cancelled", "canceled", "invalid", "noshow", "no_show"]);

export interface RestartFacts {
  tags: string[];
  dnd: boolean;
  appts: { startTime?: string; appointmentStatus?: string | null; deleted?: boolean }[];
  deals: { status?: string; stage: string; since?: string | null }[];
  newestIn: number;
}

/** Why she must be left alone; null = the messages may start again. */
export function restartStop(f: RestartFacts, now: number): string | null {
  const tags = f.tags.map((t) => t.toLowerCase());
  const tag = STOP_TAGS.find((t) => tags.includes(t));
  if (tag) return `label ${tag}`;
  if (f.dnd) return "texts off";
  if (f.deals.some((d) => d.status === "won" || (d.status !== "lost" && STOP_STAGES.test(d.stage)))) return "client deal";
  /* GHL gives the studio's wall clock without a zone ("2026-12-09 09:00:00").
     Read as UTC it is up to 12 hours early, so that much is added: a call
     later today always counts as ahead. */
  const ahead = f.appts.some((a) => {
    if (a.deleted || DEAD_APPT.has(String(a.appointmentStatus ?? "").toLowerCase())) return false;
    const t = Date.parse(`${String(a.startTime ?? "").slice(0, 19).replace(" ", "T")}Z`);
    return !t || t + 12 * 3600_000 > now;
  });
  if (ahead) return "booked call";
  if (f.newestIn && now - f.newestIn < GAP_MS) return "in a chat";
  const series = activeSeries(f, now);
  if (series) return `still in ${series}`;
  return null;
}

/** The other series she is still inside, or null. */
export function activeSeries(f: RestartFacts, now: number): string | null {
  for (const d of f.deals) {
    if (d.status && d.status !== "open") continue;
    const s = SERIES.find((x) => x.stage.test(d.stage));
    const since = Date.parse(String(d.since ?? ""));
    if (s && since && now - since < s.days * DAY_MS && f.newestIn < since) return s.name;
  }
  return null;
}

async function restart(svc: SupabaseClient, inp: { locationId: string; contactId: string; newLeadId: number; surveyTag: string }): Promise<string> {
  const now = Date.now();
  const { data, error } = await svc.from("onebox_leads").select("created_at").eq("location_id", inp.locationId)
    .eq("ghl_contact_id", inp.contactId).lt("id", inp.newLeadId).order("created_at", { ascending: false }).limit(50);
  if (error) return `failed: ${error.message}`;
  const earlier = (data ?? []).map((r) => now - Date.parse(r.created_at as string));
  if (earlier.some((ms) => ms < GAP_MS)) return "skipped: same visit";

  const tk = await getAppLocationToken(inp.locationId);
  if (!tk.token) return "failed: no token";
  const tok = tk.token;
  const u = encodeURIComponent(inp.contactId), loc = encodeURIComponent(inp.locationId);
  const [c, times] = await Promise.all([readContact(tok, inp.contactId), messageTimes(tok, inp.locationId, inp.contactId)]);
  if (!c || !times) return "failed: contact unreadable";
  // No earlier form saved: an old label plus an old message from us shows the earlier visit.
  if (!earlier.length && !(hasTag(c, inp.surveyTag) && times.oldestOut > 0 && now - times.oldestOut >= GAP_MS)) return "first visit";

  const [appts, deals, pipes, wfs] = await Promise.all([
    getJson<{ events?: RestartFacts["appts"] }>(`${GHL}/contacts/${u}/appointments`, H(tok)),
    getJson<{ opportunities?: { status?: string; pipelineStageId?: string; lastStageChangeAt?: string | null }[] }>(`${GHL}/opportunities/search?location_id=${loc}&contact_id=${u}`, H(tok)),
    getJson<{ pipelines?: { stages?: { id: string; name: string }[] }[] }>(`${GHL}/opportunities/pipelines?locationId=${loc}`, H(tok)),
    getJson<{ workflows?: { id: string; name: string; status?: string }[] }>(`${GHL}/workflows/?locationId=${loc}`, H(tok)),
  ]);
  // Not sure she is free to message = do nothing.
  if (!appts || !deals || !pipes || !wfs) return "failed: calls, deals or automations unreadable";
  const stageName = new Map((pipes.pipelines ?? []).flatMap((p) => p.stages ?? []).map((s) => [s.id, s.name]));
  const sms = String(c.dndSettings?.SMS?.status ?? "").toLowerCase();
  const stop = restartStop({
    tags: c.tags ?? [], dnd: c.dnd === true || Boolean(sms && sms !== "inactive"), appts: appts.events ?? [],
    deals: (deals.opportunities ?? []).map((o) => ({ status: o.status, stage: stageName.get(String(o.pipelineStageId)) ?? "", since: o.lastStageChangeAt })),
    newestIn: times.newestIn,
  }, now);
  if (stop) return `skipped: ${stop}`;

  // Out first: GHL skips a start while she is still inside.
  for (const w of (wfs.workflows ?? []).filter((x) => x.status === "published" && LEAVE.test(x.name))) {
    await fetch(`${GHL}/contacts/${u}/workflow/${encodeURIComponent(w.id)}`, { method: "DELETE", headers: H(tok), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  }
  await editTag(tok, inp.contactId, "DELETE", inp.surveyTag);
  await new Promise((r) => setTimeout(r, 1500));
  for (let i = 1; i <= 3; i++) {
    await editTag(tok, inp.contactId, "POST", inp.surveyTag);
    await new Promise((r) => setTimeout(r, 1000 * i));
    if (hasTag(await readContact(tok, inp.contactId), inp.surveyTag)) return "restarted";
  }
  return "failed: label not back";
}

/** Runs after the reply to the page. newLeadId null = phone step or an old lead: only the link. Never throws. */
export async function runB2bAfterPush(svc: SupabaseClient, inp: { locationId: string; contactId: string; slug: string; path: string; surveyTag: string; budget?: string; newLeadId: number | null }): Promise<void> {
  try {
    await saveQuickLink(inp);
    if (!inp.newLeadId || inp.budget === "no") return;
    // She said no before and yes now.
    if (inp.budget === "yes") {
      const tk = await getAppLocationToken(inp.locationId);
      if (tk.token) await editTag(tk.token, inp.contactId, "DELETE", NO_BUDGET_TAG);
    }
    const result = await restart(svc, { ...inp, newLeadId: inp.newLeadId });
    if (result === "first visit") return;
    console[result.startsWith("failed") ? "error" : "info"]("[b2b-restart]", inp.contactId, result);
    const { data } = await svc.from("onebox_leads").select("answers").eq("id", inp.newLeadId).maybeSingle();
    await svc.from("onebox_leads").update({ answers: { ...((data?.answers as Record<string, unknown> | null) ?? {}), repeatRestart: `${result}|${new Date().toISOString()}` } }).eq("id", inp.newLeadId);
  } catch (e) {
    console.error("[b2b-restart] failed:", inp.contactId, e instanceof Error ? e.message : e);
  }
}
