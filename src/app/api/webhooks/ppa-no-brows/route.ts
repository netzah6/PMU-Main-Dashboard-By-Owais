import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { agencyHeaders, MAIN_LOC } from "@/lib/first-cycle";
import { SLACK_KEY, type SlackSettings } from "@/lib/disc-unmarked-slack";

export const maxDuration = 60;

/* Task 127b (owner 12/18/2026, "Yes, use it"): the pay-per-appointment AI meets an
   artist who already had a demo and does NO eyebrows. It sends one soft line, adds
   the label "ppa no brows - standard" and goes quiet. The agency workflow
   "PPA no brows -> demo person (Ben 12/18, Task 127b)" then calls this route with
   { contact_id }. Here we:
     1. find who ran her LAST demo (the demo booking's person, not the deal owner:
        they differ about 1 in 3 times). Diego -> Diego; anyone else or none -> Jennifer;
     2. make a GHL task for that person;
     3. post a note in that person's private Slack updates channel (the channels in
        app_settings disc_unmarked_slack), with her name and her reply link.
   Nothing is ever sent to the artist.
   Switch: app_settings "ppa_nobrows_handoff" { enabled: true }. While OFF, only
   contacts named "Test Ignore" are handled, and the Slack note starts with TEST.
   Each contact is handled once: the label "ppa no brows handed" marks it done.
   No secret (same as the other GHL workflow routes): the contact must exist and
   carry the label, and the caller gets back only a short status. */

const GHL = "https://services.leadconnectorhq.com";
const LABEL = "ppa no brows - standard";
const DONE_LABEL = "ppa no brows handed";
const SWITCH_KEY = "ppa_nobrows_handoff";
const DEMO_CALENDARS = ["8N5925C8NxX7E0Cbw1oF", "RP7VFqOadCAfpKAfwM9F"]; // Demo, Reschedule-Demo
const LINE = "Had a demo, does no eyebrows, asked 'where should we go from here?'. Please follow up to close the standard program.";

type Appt = { calendarId?: string; assignedUserId?: string; appointmentStatus?: string; startTime?: string };
type User = { id: string; firstName?: string; name?: string };

const when = (s?: string) => Date.parse(String(s ?? "").replace(" ", "T")) || 0;

/** Who ran her last demo: Diego, or Jennifer for anyone else / nobody. */
function pickPerson(appts: Appt[], users: User[], now = Date.now()): "Diego" | "Jennifer" {
  const demos = appts
    .filter((a) => DEMO_CALENDARS.includes(a.calendarId ?? "") && a.appointmentStatus !== "cancelled" && when(a.startTime) <= now)
    .sort((a, b) => when(b.startTime) - when(a.startTime));
  const last = demos.find((a) => a.appointmentStatus === "showed") ?? demos[0];
  const u = users.find((x) => x.id === last?.assignedUserId);
  return (u?.firstName ?? u?.name ?? "").trim().toLowerCase().startsWith("diego") ? "Diego" : "Jennifer";
}

async function slackPost(channel: string, text: string): Promise<string | null> {
  if (!process.env.SLACK_BOT_TOKEN) return "no Slack token";
  const r = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel, text, unfurl_links: false }),
  }).catch(() => null);
  const j = (await r?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  return j?.ok ? null : `Slack: ${j?.error ?? "no answer"}`;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const contactId = String(body.contact_id ?? "").trim();
  if (!/^[A-Za-z0-9]{8,40}$/.test(contactId)) return NextResponse.json({ error: "contact_id missing" }, { status: 400 });

  const a = await agencyHeaders();
  if ("error" in a) return NextResponse.json({ error: "GHL unavailable" }, { status: 502 });
  const get = (p: string) => fetch(GHL + p, { headers: a.H }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  const c = (await get(`/contacts/${contactId}`))?.contact as { firstName?: string; lastName?: string; contactName?: string; tags?: string[] } | undefined;
  if (!c) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const tags = (c.tags ?? []).map((t) => t.toLowerCase());
  if (!tags.includes(LABEL)) return NextResponse.json({ ok: true, skipped: "no label" });
  if (tags.includes(DONE_LABEL)) return NextResponse.json({ ok: true, skipped: "already handed" });

  const name = (c.contactName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "Artist").trim();
  const svc = createServiceClient();
  const { data: sw } = await svc.from("app_settings").select("value").eq("key", SWITCH_KEY).maybeSingle();
  const on = (sw?.value as { enabled?: boolean } | null)?.enabled === true;
  const isTest = /test ignore/i.test(name);
  if (!on && !isTest) return NextResponse.json({ ok: true, skipped: "switched off" });

  const [appts, users, convs] = await Promise.all([
    get(`/contacts/${contactId}/appointments`).then((j) => (j?.events ?? []) as Appt[]),
    get(`/users/?locationId=${MAIN_LOC}`).then((j) => (j?.users ?? []) as User[]),
    get(`/conversations/search?locationId=${MAIN_LOC}&contactId=${contactId}`).then((j) => (j?.conversations ?? []) as { id: string }[]),
  ]);
  const person = pickPerson(appts, users);
  const userId = users.find((u) => (u.firstName ?? u.name ?? "").trim().toLowerCase().startsWith(person.toLowerCase()))?.id;
  const link = convs[0]
    ? `https://app.gohighlevel.com/v2/location/${MAIN_LOC}/conversations/conversations/${convs[0].id}`
    : `https://app.gohighlevel.com/v2/location/${MAIN_LOC}/contacts/detail/${contactId}`;
  const problems: string[] = [];

  const task = await fetch(`${GHL}/contacts/${contactId}/tasks`, {
    method: "POST",
    headers: a.H,
    body: JSON.stringify({
      title: `${isTest ? "TEST - " : ""}Follow up: ${name} (no eyebrows, standard program)`,
      body: `${LINE}\nHer reply: ${link}`,
      dueDate: new Date(Date.now() + 2 * 3600_000).toISOString(),
      completed: false,
      ...(userId ? { assignedTo: userId } : {}),
    }),
  }).catch(() => null);
  if (!task?.ok) problems.push(`task HTTP ${task?.status ?? "failed"}`);
  if (!userId) problems.push(`no GHL user named ${person}`);

  const { data: s } = await svc.from("app_settings").select("value").eq("key", SLACK_KEY).maybeSingle();
  const cfg = (s?.value ?? {}) as SlackSettings;
  const channel = cfg.channels?.[person];
  const member = cfg.slackIds?.[person];
  if (!channel) problems.push(`no Slack channel for ${person}`);
  else {
    const text = `${isTest ? "TEST from the dashboard, nothing to do: " : ""}${member && !isTest ? `<@${member}> ` : ""}*${name}* – ${LINE}\nHer reply: ${link}`;
    const e = await slackPost(channel, text);
    if (e) problems.push(e);
  }

  if (!problems.length) {
    await fetch(`${GHL}/contacts/${contactId}/tags`, { method: "POST", headers: a.H, body: JSON.stringify({ tags: [DONE_LABEL] }) }).catch(() => null);
  }
  return NextResponse.json({ ok: problems.length === 0, person, test: isTest, problems });
}
