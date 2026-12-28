import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { DO_KEY, STOP_LABELS, g2Due, firstSendDay } from "@/lib/daily-outreach";

/* Sales tab: every outreach automation that leads to a Quick Start call
   (owner order #282, 12/27/2026). VIEW ONLY: this file reads GHL, it never
   changes a text, a list, a date or an automation, and sends nothing.

   - The texts are a copy of each GHL automation, read in GHL on 12/27/2026.
     GHL's public API cannot read automation steps, so on every load we compare
     the automation's live version number with the one we copied. If someone
     edits the automation in GHL, the card says so ("texts changed in GHL").
   - Every number is read live from GHL on each load: the labels each
     automation puts on a person (start / done), the person's chat (did she
     reply after our first text?) and the "quick start booked" label.
   - The 763 old-leads series is left out (the owner parked it). */

const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
const BOOKED = "quick start booked";

export type Msg = { day: string; ch: "text" | "email"; text: string; subject?: string };
export type Group = { who: string; when: string; count?: number | null; note?: string };
type Def = {
  key: string;
  name: string;
  workflowIds: string[];
  version: Record<string, number>;
  state: "running" | "waiting" | "paused" | "finished" | "stopped" | "off";
  stateNote: string;
  startLabel?: string;
  doneLabel?: string;
  /** Words from her first text, to find it in her chat. */
  firstTextMatch: RegExp[];
  /** Pipeline stages that start it (for the after-demo + no-show series). */
  stages?: { id: string; name: string }[];
  stageSince?: string;
  seriesDays?: number;
  messages: Msg[];
  branchNote?: string;
};

/* Copied from GHL 12/27/2026 (read only). Days = days after she enters. */
export const AUTOMATIONS: Def[] = [
  {
    key: "t148",
    name: "\"10 spots\" pay-per-appointment outreach",
    workflowIds: ["c5e7d2dd-953d-4526-b244-bdb154bbff55", "4f9e9412-86b0-48e0-bcbe-233905779640"],
    // v5 = the same steps, switched to draft on 12/28 (owner #293: new words first).
    version: { "c5e7d2dd-953d-4526-b244-bdb154bbff55": 5, "4f9e9412-86b0-48e0-bcbe-233905779640": 3 },
    state: "paused",
    stateNote: "Paused 12/28 by the owner: he will give new words. Nothing goes out until he OKs new texts.",
    startLabel: "t148 text 1 sent",
    doneLabel: "t148 done",
    firstTextMatch: [/testing something new for the month/i],
    messages: [
      { day: "Day 1 · 12 PM her time (Mon–Fri)", ch: "text", text: "Hey {first name}, I'm testing something new for the month of {month}: a pay-per-appointment program for PMU artists with our new AI system. We'll book clients on your calendar with a deposit already paid. To keep it exclusive, we are only opening it to the next 10 PMU artists who reply. If you want info, just let me know in the next 24 hours. No pressure either way 💪" },
      { day: "Day 2 · 22 hours later (10 AM–5 PM)", ch: "text", text: "Hey {first name}, there are only 2 hours left for our new pay-per-appointment program, so I just wanted to check in ⏰ If you want more info, just reply to this and I'm happy to send it your way." },
      { day: "3 days later · 10–11 AM (Mon–Fri)", ch: "text", text: "Good news 🎉 We decided to extend the new pay-per-appointment program through {today}. As I mentioned, to keep it exclusive, we are only opening it to the next 10 PMU artists who reply. We're closing this round after {today}. Want more info?" },
      { day: "Same day · about 4 PM", ch: "text", text: "Out of respect, this is the last message I'll send about this. I just don't want you to miss out. If you want more info, just let me know soon. Thanks 🙏" },
    ],
  },
  {
    key: "after-demo",
    name: "After-demo series (demo didn't close)",
    workflowIds: ["f0d3cad7-311e-4119-a145-f724b1774170", "3531d462-83cf-493b-80b5-6374f803d908"],
    version: { "f0d3cad7-311e-4119-a145-f724b1774170": 14, "3531d462-83cf-493b-80b5-6374f803d908": 7 },
    state: "running",
    stateNote: "Starts by itself when a demo artist is moved into one of the 3 boxes below. Stops when she replies or books; after day 21 she goes to Long Term Nurture.",
    firstTextMatch: [/thanks for your time on our call\. we have something new/i],
    stages: [
      { id: "ae05d626-007a-4ded-b182-ac90f42422f1", name: "Showed - Didn't Close" },
      { id: "e26203fa-7aad-4819-b776-779b31c15108", name: "Didn't Close Follow-Up Messages" },
      { id: "e19ce25a-56e3-494e-aac7-850bb9d69ba2", name: "Don't have money" },
    ],
    stageSince: "2026-12-24T11:00:00Z",
    seriesDays: 23,
    messages: [
      { day: "Day 1", ch: "text", text: "{first name}, it's {sender}. Thanks for your time on our call. We have something new for {month}: we book appointments on your calendar with a deposit, and you only pay us after you get paid. We're looking for 3 PMU artists in {place}. Want me to send you the details?" },
      { day: "Day 1 · 1 hour later", ch: "email", subject: "{first name}, something new for {month}", text: "{first name}, thanks for your time on our call. We have something new for {month}: we book appointments on your calendar with a deposit, and you only pay us after you get paid. We're looking for 3 PMU artists in {place}. If you'd like the details, just reply to this email. {sender}" },
      { day: "Day 3", ch: "text", text: "Hey {first name}, just checking back to see if you saw my last text?" },
      { day: "Day 5", ch: "text", text: "{first name}, is getting more PMU clients still on your list for {month}?" },
      { day: "Day 7", ch: "email", subject: "Quick question", text: "{first name}, quick question: what do you charge for a first eyebrow treatment today? {sender}" },
      { day: "Day 9", ch: "text", text: "{first name}, where should we go from here?" },
      { day: "Day 9 · 1 hour later", ch: "email", subject: "Where should we go from here?", text: "{first name}, where should we go from here? {sender}" },
      { day: "Day 12", ch: "text", text: "{first name}, we still have a spot open in {place} for {month}. You only pay us after you get paid with this new program. Should I keep the spot for you?" },
      { day: "Day 16", ch: "email", subject: "Your spot in {place}", text: "{first name}, I'm closing the list for {place} this week. We book appointments on your calendar and you only pay us after you get paid. We handle the whole conversation with the client, collect the deposit, and let you know once the client is confirmed. If you want one of the 3 spots, just reply to this email and I'll send you the details. {sender}" },
      { day: "Day 21", ch: "text", text: "{first name}, I'm about to give the last spot in {place} to another artist. Do you want it before I do?" },
    ],
    branchNote: "Same 10 messages since 12/25 in the original after-demo automation; 12/24–12/25 they ran in a copy that takes no new people.",
  },
  {
    key: "qs-noshow",
    name: "Quick Start no-show → rebook",
    workflowIds: ["48e64b10-dc81-4a83-96c3-9328188e7112"],
    version: { "48e64b10-dc81-4a83-96c3-9328188e7112": 4 },
    state: "running",
    stateNote: "Starts by itself when a coach moves her to Quick Start No Show. The AI offers new times when she replies.",
    startLabel: "noshow qs ai",
    firstTextMatch: [/sorry we missed each other for your setup call/i],
    stages: [{ id: "7ca9012d-8905-4488-87b1-52880be7c605", name: "Quick Start No Show (Client Journey)" }],
    messages: [
      { day: "1 hour after", ch: "text", text: "Hi {first name}, it's {coach} from PMU Bookings On Demand. Sorry we missed each other for your setup call! I can still get your ads and bookings started this week. Want me to send you a few new times?" },
      { day: "Day 2", ch: "text", text: "Hi {first name}, just checking in. Your spot to start getting new PMU clients is still open. Reply here and I'll find a time that works for you." },
      { day: "Day 5", ch: "text", text: "Hi {first name}, last check from me for now. Whenever you're ready to start, just text me here and we'll set up your call. {coach}" },
    ],
  },
  {
    key: "t135",
    name: "Demo didn't sign → pay per appointment (12/23 group)",
    workflowIds: ["7183c0b1-14da-49e7-aa8e-9d396fa801a4", "e93a6ea2-5023-4de8-9392-2e0e8103ef17"],
    version: { "7183c0b1-14da-49e7-aa8e-9d396fa801a4": 4, "e93a6ea2-5023-4de8-9392-2e0e8103ef17": 3 },
    state: "stopped",
    stateNote: "Text 1 went out 12/23. Text 2 was cancelled by the owner on 12/24. These artists get the \"10 spots\" texts on 01/04 instead.",
    startLabel: "t135 text 1 sent",
    doneLabel: "t135 done",
    firstTextMatch: [/monthly plan wasn't the right fit, we now have a pay-per-appointment/i],
    messages: [
      { day: "Day 1", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings On Demand 👋 Since the monthly plan wasn't the right fit, we now have a pay-per-appointment option: $0 upfront, no monthly fee, and you only pay after a new client shows up. Quick question first: what do you charge for PMU eyebrows right now?" },
      { day: "Day 3 (cancelled 12/24)", ch: "text", text: "Hey {first name}, just checking back to see if you saw my last text?" },
    ],
  },
  {
    key: "t124",
    name: "Demo artists $400 or less → pay per appointment (12/21 group)",
    workflowIds: ["7deb7d59-c464-4ec5-bde7-8acaa5215a59"],
    version: { "7deb7d59-c464-4ec5-bde7-8acaa5215a59": 4 },
    state: "stopped",
    stateNote: "Text 1 went out 12/21. Those still waiting for text 2 were moved to the \"10 spots\" texts on 01/04 (owner 12/24).",
    startLabel: "t124 text 1 sent",
    doneLabel: "t124 done",
    firstTextMatch: [/we now work pay per appointment/i],
    messages: [
      { day: "Day 1", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings On Demand! We now work pay per appointment: $0 upfront, and you only pay after a new client shows up. Want me to send you a few times for a quick setup call?" },
      { day: "Day 4 (10 AM–6 PM, Mon–Sat)", ch: "text", text: "Hi {first name}, quick follow-up on pay per appointment: you only pay when a new client shows up. Should I send you a few times to set up?" },
    ],
  },
  {
    key: "ppa-nr",
    name: "Pay per appointment to old artists (12/17 group)",
    workflowIds: ["cb8477e1-c2c8-44a3-80e1-9404ea140dcc"],
    version: { "cb8477e1-c2c8-44a3-80e1-9404ea140dcc": 9 },
    state: "stopped",
    stateNote: "Owner put this group on hold 12/24 (no more texts until he rebuilds it). The AI still answers if one writes.",
    startLabel: "ppa nr text 1 sent",
    doneLabel: "ppa nr done",
    firstTextMatch: [/it's nicolas from pmu bookings 🙂/i],
    messages: [
      { day: "Day 1 (price known)", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings 🙂 It's been a while! We changed how we work: no monthly fee anymore, you only pay when a new client shows up. Are you taking new brow clients in January?" },
      { day: "Day 1 (price not known)", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings 🙂 Are you taking new brow clients in January? We bring them to you and book them on your calendar, with no monthly fee. What do you charge for brows right now?" },
      { day: "Day 4", ch: "text", text: "Hey {first name}, Nicolas here. We still have a few spots open in {area} for January. Want me to send you how it works?" },
      { day: "Day 9 (last)", ch: "text", text: "Last one from me, {first name} 🙌 If you ever want new brow clients without a monthly fee, just reply here and I'll set it up. – Nicolas" },
    ],
    branchNote: "Two first texts: which one she gets depends on whether we know her price.",
  },
];

/** Built but has no start, so nobody gets it (listed so nothing is hidden). */
export const OFF_AUTOMATIONS = [
  { name: "PPA AI: didn't close → pay per appointment", note: "Named \"OFF until approved\" in GHL; has no start, nobody enters it." },
];

/** The last message she got from us (any automation or person), read in her GHL chat. */
export type LastMsg = { at: string; ch: "text" | "email" | "other"; text: string; status: string; ok: "delivered" | "failed" | "sent" };
export type Person = { id: string; name: string; last: LastMsg | null; replied: boolean | null; booked: boolean; note?: string };
export type ListKey = "inNow" | "waiting" | "started" | "finished" | "replied" | "booked";

export type Card = {
  key: string; name: string; state: Def["state"]; stateNote: string; messages: Msg[]; branchNote?: string;
  versionOk: boolean | null; ghlStatus: string[];
  groups: Group[];
  inNow: number | null; inNowNote?: string; waiting: number | null; waitingNote?: string;
  started: number | null; finished: number | null; replied: number | null; booked: number | null; notFound: number;
  /** The names behind each number (owner order #292). */
  lists: Partial<Record<ListKey, Person[]>>;
  /** "10 spots" ready list: these names load on click (too many to read every time). */
  waitingMore?: number;
};
export type QsOutreach = { checkedAt: string; cards: Card[]; off: typeof OFF_AUTOMATIONS; errors: string[] };

type Contact = { id: string; tags?: string[]; dnd?: boolean; dndSettings?: Record<string, { status?: string } | undefined>; firstName?: string; lastName?: string; contactName?: string; email?: string; name?: string };
const nameOf = (c: Contact) => ([c.firstName, c.lastName].filter(Boolean).join(" ") || c.name || c.contactName || c.email || "(no name)").trim();

async function ghl<T>(tok: string, path: string, init?: RequestInit): Promise<T | null> {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" }, cache: "no-store" });
      if (r.ok) return (await r.json().catch(() => null)) as T;
      if ([400, 401, 403, 404, 422].includes(r.status)) return null;
      await new Promise((res) => setTimeout(res, (r.status === 429 ? 3000 : 700) * (i + 1)));
    } catch { await new Promise((res) => setTimeout(res, 700 * (i + 1))); }
  }
  return null;
}

async function byLabel(tok: string, label: string): Promise<Contact[]> {
  const out: Contact[] = [];
  for (let page = 1; page <= 30; page++) {
    const r = await ghl<{ contacts?: Contact[] }>(tok, "/contacts/search", { method: "POST", body: JSON.stringify({ locationId: LOC, page, pageLimit: 100, filters: [{ field: "tags", operator: "contains", value: label }] }) });
    const cs = r?.contacts ?? [];
    out.push(...cs);
    if (cs.length < 100) break;
  }
  return out;
}

/** Opted out: all channels off, or texts turned off (she wrote STOP). */
const optedOut = (c: Contact) => !!c.dnd || Object.values(c.dndSettings ?? {}).some((x) => !!x?.status && x.status !== "inactive");
const low = (c: Contact) => (c.tags ?? []).map((t) => t.toLowerCase());

type RawMsg = { direction?: string; dateAdded: string; body?: string; messageType?: string; status?: string };
type Chats = Map<string, Promise<RawMsg[] | null>>;
/** Her whole GHL chat (newest 100), read once per load even if she is in two automations. */
function chatOf(tok: string, chats: Chats, contactId: string): Promise<RawMsg[] | null> {
  let p = chats.get(contactId);
  if (!p) {
    p = (async () => {
      const s = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${LOC}&contactId=${contactId}`);
      const cv = s?.conversations?.[0];
      if (!cv) return null;
      const m = await ghl<{ messages?: { messages?: RawMsg[] } }>(tok, `/conversations/${cv.id}/messages?limit=100`);
      return m?.messages?.messages ?? [];
    })();
    chats.set(contactId, p);
  }
  return p;
}

/** Did she reply after our first text? null = our first text not found in her chat. */
function repliedIn(msgs: RawMsg[] | null, match: RegExp[], since?: string): boolean | null {
  if (!msgs) return null;
  const ours = msgs.filter((x) => x.direction === "outbound" && match.some((re) => re.test(x.body ?? "")) && (!since || x.dateAdded >= since)).map((x) => x.dateAdded).sort();
  if (!ours.length) return null;
  return msgs.some((x) => x.direction === "inbound" && x.dateAdded > ours[0]);
}

const FAILED = ["failed", "undelivered", "bounced", "rejected", "error"];
const DELIVERED = ["delivered", "read", "opened", "clicked", "replied"];
function lastOut(msgs: RawMsg[] | null): LastMsg | null {
  const out = (msgs ?? []).filter((x) => x.direction === "outbound" && x.messageType && x.messageType !== "TYPE_CALL" && !x.messageType.includes("ACTIVITY"))
    .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded))[0];
  if (!out) return null;
  const st = (out.status ?? "").toLowerCase();
  const text = (out.body ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return {
    at: out.dateAdded,
    ch: out.messageType === "TYPE_SMS" ? "text" : out.messageType === "TYPE_EMAIL" ? "email" : "other",
    text: text.length > 160 ? text.slice(0, 157) + "…" : text,
    status: st || "unknown",
    ok: FAILED.includes(st) ? "failed" : DELIVERED.includes(st) ? "delivered" : "sent",
  };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

async function toPeople(tok: string, chats: Chats, cs: Contact[], match: RegExp[], since: string | undefined, booked: Set<string>): Promise<Person[]> {
  return pool(cs, 8, async (c) => {
    const msgs = await chatOf(tok, chats, c.id);
    return { id: c.id, name: nameOf(c), last: lastOut(msgs), replied: repliedIn(msgs, match, since), booked: booked.has(c.id) || low(c).includes(BOOKED), note: optedOut(c) ? "opted out (texts off)" : undefined };
  });
}

type Opp = { contactId?: string; contact?: { id?: string; tags?: string[]; name?: string }; lastStageChangeAt?: string; createdAt?: string; pipelineStageId?: string };
/** When she came into the box (made right in the box = no stage change date). */
const movedAt = (o: Opp) => o.lastStageChangeAt ?? o.createdAt ?? "";
async function oppsInStage(tok: string, stageId: string): Promise<Opp[]> {
  const out: Opp[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await ghl<{ opportunities?: Opp[] }>(tok, `/opportunities/search?location_id=${LOC}&pipeline_stage_id=${stageId}&limit=100&page=${page}`);
    const os = r?.opportunities ?? [];
    out.push(...os);
    if (os.length < 100) break;
  }
  return out;
}

export async function loadQsOutreach(svc: SupabaseClient, now = Date.now()): Promise<QsOutreach> {
  const errors: string[] = [];
  const { token, error } = await getAppLocationToken(LOC, true);
  if (!token) throw new Error(error ?? "no GHL token");

  // Live automation versions + on/off (public API: names, status, version only).
  const wl = await ghl<{ workflows?: { id: string; status?: string; version?: number }[] }>(token, `/workflows/?locationId=${LOC}`);
  const live = new Map((wl?.workflows ?? []).map((w) => [w.id, w]));
  if (!wl) errors.push("Could not read the automation list from GHL.");

  // The daily outreach state + its picked groups (who waits for the "10 spots" texts).
  const [{ data: doRow }, { data: qsRow }] = await Promise.all([
    svc.from("app_settings").select("value").eq("key", DO_KEY).maybeSingle(),
    svc.from("app_settings").select("value").eq("key", "qs_picture").maybeSingle(),
  ]);
  const sent = ((doRow?.value as { sent?: Record<string, unknown> } | null)?.sent) ?? {};
  const g2raw = ((qsRow?.value as { groups?: { g2?: string[]; g2Back?: { id: string; from: string }[]; at?: string } } | null)?.groups) ?? {};
  // ready list + the ones back after 30 days on the first send day (owner 12/28/2026)
  const g2 = { at: g2raw.at, g2: g2Due({ g2: g2raw.g2 ?? [], g2Back: g2raw.g2Back }, firstSendDay(now)) };

  const labels = new Map<string, Contact[]>();
  const need = new Set<string>([BOOKED]);
  for (const a of AUTOMATIONS) { if (a.startLabel) need.add(a.startLabel); if (a.doneLabel) need.add(a.doneLabel); }
  await pool([...need], 4, async (l) => { labels.set(l, await byLabel(token, l)); });
  const bookedIds = new Set((labels.get(BOOKED) ?? []).map((c) => c.id));

  const cards: Card[] = [];
  const chats: Chats = new Map();
  const byKey: Record<string, Person[]> = {};
  for (const a of AUTOMATIONS) {
    const versionOk = wl ? a.workflowIds.every((id) => live.get(id)?.version === a.version[id]) : null;
    const ghlStatus = a.workflowIds.map((id) => live.get(id)?.status ?? "not found");
    const card: Card = { key: a.key, name: a.name, state: a.state, stateNote: a.stateNote, messages: a.messages, branchNote: a.branchNote, versionOk, ghlStatus, groups: [], inNow: null, waiting: null, started: null, finished: null, replied: null, booked: null, notFound: 0, lists: {} };

    let people: Contact[] = [];
    let doneIds = new Set<string>();
    let inNowIds: Set<string> | null = null;
    if (a.startLabel) {
      people = labels.get(a.startLabel) ?? [];
      doneIds = new Set((labels.get(a.doneLabel ?? "") ?? []).map((c) => c.id));
      if (a.doneLabel) inNowIds = new Set(people.filter((c) => !doneIds.has(c.id)).map((c) => c.id));
    } else if (a.stages) {
      // Started = moved into a start box since the series began; "in it" = moved in the last N days.
      const since = a.stageSince ?? "2026-12-24T00:00:00Z";
      const opps = (await pool(a.stages, 3, (s) => oppsInStage(token, s.id))).flat();
      const started = opps.filter((o) => movedAt(o) >= since);
      const cutoff = new Date(now - (a.seriesDays ?? 23) * 86_400_000).toISOString();
      people = started.map((o) => ({ id: o.contactId ?? o.contact?.id ?? "", tags: o.contact?.tags, name: o.contact?.name })).filter((c) => c.id);
      inNowIds = new Set(started.filter((o) => movedAt(o) >= cutoff).map((o) => o.contactId ?? o.contact?.id ?? ""));
      doneIds = new Set(people.filter((c) => !inNowIds!.has(c.id)).map((c) => c.id));
      card.inNowNote = `moved into a start box in the last ${a.seriesDays} days and still there`;
    }

    let extra: Contact[] = [];
    if (a.key === "qs-noshow") {
      // No "done" label: still in the no-show box = in it now.
      const opps = await oppsInStage(token, a.stages![0].id);
      extra = opps.map((o) => ({ id: o.contactId ?? o.contact?.id ?? "", tags: o.contact?.tags, name: o.contact?.name })).filter((c) => c.id && !people.some((p) => p.id === c.id));
      inNowIds = new Set(opps.map((o) => o.contactId ?? o.contact?.id ?? "").filter(Boolean));
      card.inNowNote = "still in the Quick Start No Show box";
    }

    const ps = await toPeople(token, chats, people, a.firstTextMatch, a.stages ? a.stageSince : undefined, bookedIds);
    const extraPs = await toPeople(token, chats, extra, a.firstTextMatch, undefined, bookedIds);
    // No-show artists all had a Quick Start booked before they missed it, so the label says nothing there.
    if (a.key === "qs-noshow") for (const p of [...ps, ...extraPs]) p.booked = false;
    byKey[a.key] = ps;
    const stopped = a.state === "stopped";
    const L = card.lists;
    L.started = ps;
    // Stopped by the owner: nobody gets another text from it, so nobody is "in it".
    L.inNow = stopped ? [] : inNowIds ? [...ps, ...extraPs].filter((p) => inNowIds!.has(p.id)) : undefined;
    L.finished = stopped ? ps : a.key === "qs-noshow" ? undefined : (a.doneLabel || a.stages) ? ps.filter((p) => doneIds.has(p.id)) : undefined;
    L.replied = ps.filter((p) => p.replied === true);
    L.booked = a.key === "qs-noshow" ? undefined : ps.filter((p) => p.booked);

    card.started = ps.length;
    card.inNow = L.inNow ? L.inNow.length : null;
    card.finished = L.finished ? L.finished.length : null;
    card.replied = L.replied.length;
    card.booked = L.booked ? L.booked.length : null;
    card.notFound = ps.filter((p) => p.replied === null).length;

    // Who gets it + when + waiting.
    fillGroups(a, card);
    cards.push(card);
  }
  {
    const card = cards.find((c) => c.key === "t148")!;
    const byId = new Map((labels.get("t135 text 1 sent") ?? []).concat(labels.get("t124 text 1 sent") ?? []).map((c) => [c.id, c]));
    const ok = (p: Person) => { const c = byId.get(p.id)!; return !sent[p.id] && !c.dnd && !STOP_LABELS.some((t) => low(c).includes(t)) && !bookedIds.has(p.id) && p.replied !== true; };
    const r1 = (byKey["t135"] ?? []).filter(ok).map((p) => ({ ...p, note: [p.note, "round 1 (texted 12/23)"].filter(Boolean).join(" · ") }));
    const t124Done = new Set((labels.get("t124 done") ?? []).map((c) => c.id));
    const hold = (byKey["t124"] ?? []).filter((p) => !t124Done.has(p.id) && ok(p)).map((p) => ({ ...p, note: [p.note, "hold step (texted 12/21)"].filter(Boolean).join(" · ") }));
    const g2Left = (g2.g2 ?? []).filter((id) => !sent[id]).length;
    card.groups = [
      { who: "Demo artists who didn't sign, texted 12/23 (round 1)", when: "Mon 01/04, 12 PM her time", count: r1.length, note: "not counting the ones who replied, booked or said stop" },
      { who: "Demo artists $400 or less from 12/21 (waiting in the hold step)", when: "Mon 01/04, 12 PM her time", count: hold.length, note: "did not reply or book" },
      { who: "Other demo artists who didn't sign (ready list)", when: "From Tue 01/05, up to 120 a day, Mon–Fri", count: g2Left, note: g2.at ? `list refreshed ${new Date(g2.at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" })}` : undefined },
    ];
    card.lists.waiting = [...r1, ...hold];
    card.waitingMore = g2Left;
    card.waiting = r1.length + hold.length + g2Left;
    card.waitingNote = "each person is checked again on the day she is added";
  }
  return { checkedAt: new Date(now).toISOString(), cards, off: OFF_AUTOMATIONS, errors };
}

function fillGroups(a: Def, card: Card) {
    if (a.key === "after-demo") {
      card.groups = [{ who: "Demo artists moved into: " + a.stages!.map((s) => s.name).join(", "), when: "The moment she is moved (live since 12/24)" }];
      card.waiting = null; card.waitingNote = "nobody waits: it starts when she is moved";
    } else if (a.key === "qs-noshow") {
      card.groups = [{ who: "Artists who missed their Quick Start call", when: "When the coach moves her to Quick Start No Show" }];
      card.waiting = null; card.waitingNote = "nobody waits: it starts when she is moved";
    } else if (a.key === "t135") {
      card.groups = [{ who: "100 demo artists who didn't sign", when: "Text 1 sent 12/23" }];
      card.waiting = 0; card.waitingNote = "no more texts from this one";
      card.inNowNote = "0, because no more texts go out from this one; these artists get the \"10 spots\" texts on 01/04 instead";
    } else if (a.key === "t124") {
      card.groups = [{ who: "Demo artists with a price of $400 or less", when: "Text 1 sent 12/21" }];
      card.waiting = 0; card.waitingNote = "the rest moved to the \"10 spots\" texts";
      card.inNowNote = "0, because no more texts go out from this one; the ones who did not reply wait for the \"10 spots\" texts on 01/04";
    } else if (a.key === "ppa-nr") {
      card.groups = [{ who: "Old artists who never replied before", when: "Text 1 sent 12/17–12/18" }];
      card.waiting = 0; card.waitingNote = "on hold by the owner";
      card.inNowNote = "0, because the owner put it on hold";
    }
}

/** The "10 spots" ready list by name (loads on click: ~300 chats). View only. */
export async function loadReadyList(svc: SupabaseClient): Promise<Person[]> {
  const { token, error } = await getAppLocationToken(LOC, true);
  if (!token) throw new Error(error ?? "no GHL token");
  const [{ data: doRow }, { data: qsRow }] = await Promise.all([
    svc.from("app_settings").select("value").eq("key", DO_KEY).maybeSingle(),
    svc.from("app_settings").select("value").eq("key", "qs_picture").maybeSingle(),
  ]);
  const sent = ((doRow?.value as { sent?: Record<string, unknown> } | null)?.sent) ?? {};
  const gr = (qsRow?.value as { groups?: { g2?: string[]; g2Back?: { id: string; from: string }[] } } | null)?.groups;
  const ids = g2Due({ g2: gr?.g2 ?? [], g2Back: gr?.g2Back }, firstSendDay()).filter((id) => !sent[id]);
  const chats: Chats = new Map();
  return pool(ids, 8, async (id) => {
    const r = await ghl<{ contact?: Contact }>(token, `/contacts/${id}`);
    const c: Contact = r?.contact ?? { id };
    const msgs = await chatOf(token, chats, id);
    const stop = optedOut(c) ? "opted out (will be skipped)" : STOP_LABELS.some((t) => low(c).includes(t)) ? "has a stop label (will be skipped)" : undefined;
    return { id, name: r?.contact ? nameOf(c) : "(not found in GHL)", last: lastOut(msgs), replied: null, booked: low(c).includes(BOOKED), note: stop ?? "ready list" };
  });
}
