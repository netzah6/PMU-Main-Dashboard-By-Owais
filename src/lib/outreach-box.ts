import { ptLocalMs } from "@/lib/ghl-local-time";

/* Sales tab "Outreach" box (Max / owner 12/17/2026): for each outreach group
   we started, how many people are in it, how many our texts reached, how many
   are still waiting, replied, booked a call, showed up, and said stop.

   A group = everyone with one GHL label, counted from the day the group
   started. Read live from GHL by the 30-min discovery job.

     reached  — our FIRST outreach text (found by its own words) shows "delivered".
                Other texts (reminders, AI replies) do not count.
     waiting  — not reached yet and not stopped
     replied  — wrote us (text, email, Facebook, Instagram) since the start
     in group — people with the label, minus the ones taken out before their
                text (blocked from texts and never reached, or on takenOut)
     booked   — a discovery or demo call created since the start that is still
                on (not cancelled / invalid); cancelled ones are shown apart
     showed   — one of those bookings is marked Showed
     stops    — blocked from texts (STOP or set by hand), or wrote a stop
                line since the start, among the people in the group. */

export type OutreachGroup = {
  key: string; name: string; tag: string; start: string; firstText: string;
  takenOut?: string[]; // contact ids we pulled out by hand before their text
  // firstText: words only our first outreach text has
  rule?: string; // plain words shown behind the click (Task 132)
  schedule?: number[]; // days after the first text when the timer sends the next texts
  stopTags?: string[]; // labels that stop the timer before every send
  calendars?: string[]; // extra calendars that count as "booked" for this group
  planNote?: string; // shown instead of a day plan when nothing is on a timer
  /* Quick Start tracker (owner yes 12/21): this group gets its own box at the top of
     Sales. followTexts = how many no-reply texts the follow-up sends (then it ends);
     trackerCalendars = the calendars that count as "booked a Quick Start Call". */
  tracker?: { followTexts: number; calendars: string[] };
};

// Add a line here when a new outreach group starts.
export const OUTREACH_GROUPS: OutreachGroup[] = [
  {
    key: "disc-noshow-1217", name: "Missed discovery call · long follow-up (owner yes 12/17)", tag: "noshow outreach start", start: "2026-12-17T00:00:00Z", firstText: "never got to have our call", takenOut: ["ucRVjlR70bI8HnULzWCv"], // 12/17: 1 waiting for our answer; 2 more were text-blocked (found automatically)
    rule: "Artists who missed their discovery call and got our first text from 12/17 on. The GHL follow-up sends 8 more texts on day 4, 11, 16, 25, 37, 51, 67 and 90 after the first one (Mon–Sat, 10 AM–6 PM her time). It stops for good when she replies, calls us, books a sales call, gets a stop label, is a client, or her deal leaves the No-show stage.",
    schedule: [4, 11, 16, 25, 37, 51, 67, 90],
    stopTags: ["sales call booked", "client match", "noshow hold", "noshow left stage", "noshow called in", "noshow outreach done"],
  },
  {
    key: "qs-ppa-1216", name: "Quick Start · pay per appointment (batches 1–2)", tag: "ppa nr text 1 sent", start: "2026-12-16T00:00:00Z", firstText: "taking new brow clients in January",
    rule: "Artists Chloe picked by hand for the pay-per-appointment offer and texted \"Are you taking new brow clients in January?\" (batch 1 and 2, about 50 each). The AI answers replies; a Quick Start Call booking counts as booked.",
    calendars: ["AMoGjbDqJENonYdUnJuL", "0t39pSQHCKKGUtVYLEnr"], // ⚡ Quick Start Call, 🎥 Free Demo Call (/ppa page)
    planNote: "No batch planned — the next batch is picked by hand.",
    // "PPA no-reply follow-up (Nicolas)": text 1, text 2 four days later, text 3 five days after that.
    tracker: { followTexts: 3, calendars: ["AMoGjbDqJENonYdUnJuL", "0t39pSQHCKKGUtVYLEnr"] },
  },
];

export type OutreachMsg = { direction?: string; messageType?: string; status?: string; dateAdded: string; body?: string };
export type OutreachBooking = { dateAdded?: string; appointmentStatus?: string; calendarId?: string; deleted?: boolean };
export type OutreachPerson = { contactId: string; blocked: boolean; msgs: OutreachMsg[]; bookings: OutreachBooking[]; tags?: string[]; name?: string; convId?: string };
export type PlanDay = { day: string; n: number }; // day = MM/DD (Pacific), n = texts the timer will send that day
/** Names behind a click (owner yes 12/21): who is behind each number, A–Z. */
export type OutreachNames = { texted: string[]; reached: string[]; waiting: string[]; replied: string[]; booked: string[]; stops: string[] };
/* Quick Start tracker (owner yes 12/21/2026): one box, big numbers, names behind each.
   Mood of a reply, in this order (shown on screen as the rule). 12/21 night (Max/owner): a yes
   must be CLEAR interest; a bare question or a polite line is unsure, not yes.
     booked a Quick Start Call → positive
     said stop / blocked texts, or her LAST reply says no → negative
     any reply says yes / ok / let's try / interested / how does it work / how much / more info /
       call me / schedule → positive (a price alone, "turn them off", "not yet" → unsure)
     anything else → unsure (shown, never hidden). */
export type Mood = "positive" | "negative" | "unsure";
export const NO_LINE = /(^|\b)(no|nope|stop|unsubscribe|remove me|take me off|off (your|the) list|not (interested|at the moment|right now|now|taking|for me|a fit|please)|no thanks?|don'?t bother|bother me|leave me alone|i'?m good|all set|(i'?ll|i will) pass|too (much|expensive)|(run|do) (the )?ads? (by )?myself|my own ads|(keep )?doing (it )?myself|i don'?t do brows)(\b|$)|🚫/i;
// A line that STARTS with a no is a no, even if "ok" comes later ("No thank you! Everything has been going ok").
const NO_START = /^\W*(no\b|nope|stop\b|not (now|at the moment|interested|please)|no thank)/i;
// A clear no anywhere in the line wins over a polite "ok" ("Ok I think I will pass at this time").
const STRONG_NO = /\b((i'?ll|i will|i think i will|i'?d) pass|not interested|take me off|too (much|expensive)|rather (run|do)|discontinu\w*|cancel\w*)\b/i;
// Polite lines that sound like "ok" but are not interest in the offer → never a yes.
const NOT_YES = /\bturn (them|it|the ads?) off\b|\bnot (even )?close\b|\bnot just yet\b|\bmake sure\b|\bads? stop\b|\bthink (it )?over\b|\blet me think\b|^\W*ok(ay)?\W*(gracias|thanks?|thx|ty)\W*$/i;
const isNo = (r: string) => NO_START.test(r) || STRONG_NO.test(r);
export const YES_LINE = /\b(yes|yeah|yep|yess+|sure|of ?course|ofcouse|sounds (good|great|like a (great )?plan)|interested|ok(ay)?(?![\s,.!]*(thank|thx|ty\b))|let'?s (try|do|go|talk|set|start|schedule)|let try|count me in|how (much|does (it|this) work|do(es)? (i|we|this) (start|work)|it works|this works)|what is your fee|tell me more|more (info|information|details)|send (me )?(the )?(info|details|link|times)|call me|(pls|please|can you|can we) schedule|schedule (a|the) call|set up a call|i can work with)\b|^\W*how\W*$|\bi'?m in\W*$/i;
/** Her mood + the reply that decided it (shown on screen, so the line matches the mood). */
export function replyMoodLine(replies: string[], stopped: boolean, booked: boolean): { mood: Mood; line: string } {
  const last = replies[replies.length - 1] ?? "";
  const lastYes = [...replies].reverse().find((r) => YES_LINE.test(r) && !isNo(r) && !NOT_YES.test(r));
  if (booked) return { mood: "positive", line: lastYes ?? last };
  if (stopped) return { mood: "negative", line: [...replies].reverse().find((r) => /^\s*stop\b/i.test(r)) ?? last };
  if (NOT_YES.test(last) && !isNo(last)) return { mood: "unsure", line: last }; // e.g. "make sure the ads stop": about her account, not the offer
  if (isNo(last) || (NO_LINE.test(last) && !YES_LINE.test(last.replace(NO_LINE, "")))) return { mood: "negative", line: last };
  if (lastYes) return { mood: "positive", line: lastYes };
  if (NO_LINE.test(last)) return { mood: "negative", line: last };
  return { mood: "unsure", line: last };
}
export function replyMood(replies: string[], stopped: boolean, booked: boolean): Mood {
  return replyMoodLine(replies, stopped, booked).mood;
}
export type TrackerPerson = { name: string; id: string; reply?: string; mood?: Mood; convId?: string; note?: string };
export type QsTracker = {
  pool: number; replied: number; positive: number; negative: number; unsure: number; booked: number;
  fuBefore: number;   // no reply yet, follow-up texts still coming
  fuDone: number;     // no reply after the last follow-up text
  fuAfter: number;    // replied (not no, not booked), the AI still follows up
  repliedIdle: number; // replied (not no, not booked), AI off: nobody follows up
  stoppedSilent: number; // blocked texts without ever replying
  followTexts: number;
  people: Record<"pool" | "replied" | "positive" | "negative" | "unsure" | "booked" | "fuBefore" | "fuDone" | "fuAfter" | "repliedIdle" | "stoppedSilent", TrackerPerson[]>;
};

export function qsTracker(g: OutreachGroup, people: OutreachPerson[]): QsTracker | undefined {
  if (!g.tracker) return undefined;
  const startMs = Date.parse(g.start);
  const cals = new Set(g.tracker.calendars);
  const L: QsTracker["people"] = { pool: [], replied: [], positive: [], negative: [], unsure: [], booked: [], fuBefore: [], fuDone: [], fuAfter: [], repliedIdle: [], stoppedSilent: [] };
  for (const p of people) {
    if ((g.takenOut ?? []).includes(p.contactId)) continue;
    const o = personOutcome(p, startMs, cals, g.firstText);
    if (o.firstAt == null) continue; // pool = everyone who got text 1
    const after = p.msgs.filter((m) => isoMs(m.dateAdded) >= startMs).sort((a, b) => isoMs(a.dateAdded) - isoMs(b.dateAdded));
    const replies = after.filter((m) => m.direction === "inbound" && WRITTEN.has(m.messageType ?? "") && (m.body ?? "").trim()).map((m) => (m.body ?? "").trim());
    const me: TrackerPerson = { name: p.name?.trim() || "(no name)", id: p.contactId, ...(p.convId ? { convId: p.convId } : {}) };
    L.pool.push(me);
    if (o.booked) L.booked.push(me);
    if (replies.length) {
      const { mood, line } = replyMoodLine(replies, o.stopped, o.booked);
      const x = { ...me, reply: line.slice(0, 140), mood };
      L.replied.push(x);
      L[mood].push(x);
      if (!o.booked && mood !== "negative") {
        const aiOn = (p.tags ?? []).some((t) => t.toLowerCase() === "ppa ai on") && !(p.tags ?? []).some((t) => t.toLowerCase() === "ai off");
        (aiOn ? L.fuAfter : L.repliedIdle).push(x);
      }
    } else if (o.booked) {
      // booked without writing (e.g. from the link): counted as positive
      L.positive.push({ ...me, mood: "positive" });
    } else if (o.stopped) {
      L.stoppedSilent.push(me);
    } else {
      const ours = after.filter((m) => m.direction === "outbound" && TEXT.has(m.messageType ?? "")).length;
      (ours < g.tracker.followTexts ? L.fuBefore : L.fuDone).push(me);
    }
  }
  for (const k of Object.keys(L) as (keyof typeof L)[]) L[k].sort((a, b) => a.name.localeCompare(b.name));
  return {
    pool: L.pool.length, replied: L.replied.length, positive: L.positive.length, negative: L.negative.length, unsure: L.unsure.length, booked: L.booked.length,
    fuBefore: L.fuBefore.length, fuDone: L.fuDone.length, fuAfter: L.fuAfter.length, repliedIdle: L.repliedIdle.length, stoppedSilent: L.stoppedSilent.length,
    followTexts: g.tracker.followTexts, people: L,
  };
}

export type OutreachRow = { key: string; name: string; tag: string; start: string; inGroup: number; takenOut: number; bookedCancelled: number; texted?: number; reached: number; waiting: number; replied: number; booked: number; showed: number; stops: number; names?: OutreachNames; rule?: string; plan?: PlanDay[]; planNote?: string; tracker?: QsTracker };

const TEXT = new Set(["TYPE_SMS", "SMS"]);
const WRITTEN = new Set(["TYPE_SMS", "SMS", "TYPE_EMAIL", "Email", "TYPE_FACEBOOK", "TYPE_INSTAGRAM", "TYPE_WHATSAPP"]);
export const STOP_LINE = /\b(stop|unsubscribe|remove me|take me off|don'?t (text|contact|message) me|wrong number)\b/i;

const isoMs = (s: string | undefined) => (s ? Date.parse(s) : NaN);

export function personOutcome(p: OutreachPerson, startMs: number, calendars: Set<string>, firstText: string) {
  const after = p.msgs.filter((m) => isoMs(m.dateAdded) >= startMs);
  const inbound = after.filter((m) => m.direction === "inbound" && WRITTEN.has(m.messageType ?? "") && (m.body ?? "").trim());
  const first = after.filter((m) => m.direction === "outbound" && TEXT.has(m.messageType ?? "") && (m.body ?? "").toLowerCase().includes(firstText.toLowerCase())).map((m) => isoMs(m.dateAdded)).sort((a, b) => a - b)[0];
  const reached = after.some((m) => m.direction === "outbound" && TEXT.has(m.messageType ?? "") && (m.body ?? "").toLowerCase().includes(firstText.toLowerCase()) && ["delivered", "read"].includes((m.status ?? "").toLowerCase()));
  const stopped = p.blocked || inbound.some((m) => STOP_LINE.test(m.body ?? ""));
  const made = p.bookings.filter((b) => !b.deleted && calendars.has(b.calendarId ?? "") && ptLocalMs(b.dateAdded) >= startMs);
  const off = (b: OutreachBooking) => ["cancelled", "invalid"].includes((b.appointmentStatus ?? "").toLowerCase());
  const mine = made.filter((b) => !off(b));
  return {
    firstAt: first ?? null,
    reached,
    stopped,
    replied: inbound.length > 0,
    booked: mine.length > 0,
    bookedCancelled: mine.length === 0 && made.some((b) => (b.appointmentStatus ?? "").toLowerCase() === "cancelled"),
    showed: mine.some((b) => (b.appointmentStatus ?? "").toLowerCase() === "showed"),
  };
}

const DAY_MS = 86400_000;
const ptDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit" });
const ptWeekday = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short" });

/** Texts the timer will still send, per Pacific day, for the next `days` days.
    A person counts only if nothing has stopped her: no stop (block or stop line),
    no reply, no booking, no stop label. A send that lands on a Sunday moves to Monday
    (the follow-up sends Mon–Sat). It is a forecast: the GHL timer may shift by hours. */
export function planDays(g: OutreachGroup, people: (OutreachPerson & { firstAt: number | null; stopped: boolean; replied: boolean; booked: boolean })[], now: number, days = 14): PlanDay[] {
  if (!g.schedule?.length) return [];
  const stopTags = new Set((g.stopTags ?? []).map((t) => t.toLowerCase()));
  const today = ptDay(now);
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (let i = 0; i < days; i++) { const d = ptDay(now + i * DAY_MS); if (!order.includes(d)) order.push(d); counts.set(d, 0); }
  for (const p of people) {
    if (p.firstAt == null || p.stopped || p.replied || p.booked) continue;
    if ((p.tags ?? []).some((t) => stopTags.has(t.toLowerCase()))) continue;
    for (const d of g.schedule) {
      let at = p.firstAt + d * DAY_MS;
      if (ptWeekday(at) === "Sun") at += DAY_MS;
      const day = ptDay(at);
      if (at < now && day !== today) continue; // already sent
      if (counts.has(day)) counts.set(day, (counts.get(day) ?? 0) + 1);
    }
  }
  return order.map((day) => ({ day, n: counts.get(day) ?? 0 }));
}

export function outreachRow(g: OutreachGroup, people: OutreachPerson[], calendars: Set<string>, now = Date.now()): OutreachRow {
  const startMs = Date.parse(g.start);
  const cals = g.calendars?.length ? new Set([...calendars, ...g.calendars]) : calendars;
  const all = people.map((p) => ({ id: p.contactId, who: p.name?.trim() || "(no name)", ...personOutcome(p, startMs, cals, g.firstText) }));
  const out = (x: (typeof all)[number]) => (g.takenOut ?? []).includes(x.id) || (x.stopped && !x.reached && !x.replied);
  const o = all.filter((x) => !out(x));
  const n = (f: (x: (typeof o)[number]) => boolean) => o.filter(f).length;
  const who = (f: (x: (typeof o)[number]) => boolean) => o.filter(f).map((x) => x.who).sort((a, b) => a.localeCompare(b));
  const texted = (x: (typeof o)[number]) => x.firstAt != null;
  const waiting = (x: (typeof o)[number]) => !x.reached && !x.stopped;
  return {
    key: g.key, name: g.name, tag: g.tag, start: g.start,
    inGroup: o.length,
    takenOut: all.length - o.length,
    bookedCancelled: n((x) => x.bookedCancelled),
    texted: n(texted),
    reached: n((x) => x.reached),
    waiting: n(waiting),
    replied: n((x) => x.replied),
    booked: n((x) => x.booked),
    showed: n((x) => x.showed),
    stops: n((x) => x.stopped),
    names: { texted: who(texted), reached: who((x) => x.reached), waiting: who(waiting), replied: who((x) => x.replied), booked: who((x) => x.booked), stops: who((x) => x.stopped) },
    ...(g.rule ? { rule: g.rule } : {}),
    ...(g.schedule?.length ? { plan: planDays(g, people.map((p, i) => ({ ...p, ...all[i] })).filter((x) => !out(x)), now) } : {}),
    ...(g.planNote ? { planNote: g.planNote } : {}),
    ...(g.tracker ? { tracker: qsTracker(g, people) } : {}),
  };
}

type Contact = { id: string; tags?: string[]; firstName?: string; lastName?: string; contactName?: string; dnd?: boolean; dndSettings?: Record<string, { status?: string } | undefined> };
/** "karen craver" → "Karen Craver" (GHL keeps some names in lower case). */
export const niceName = (s: string) => s.replace(/\s+/g, " ").trim().replace(/(^|[\s-])(\p{Ll})/gu, (_m, p: string, ch: string) => p + ch.toUpperCase());
export const isBlocked = (c: Contact) => !!c.dnd || Object.values(c.dndSettings ?? {}).some((v) => ["active", "permanent"].includes((v?.status ?? "").toLowerCase()));

/** Reads every group live from GHL. `ghl` is the caller's GET helper. */
export async function buildOutreachRows(
  tok: string,
  loc: string,
  base: string,
  ghl: <T>(tok: string, path: string, version?: string) => Promise<T>,
  calendars: Set<string>,
): Promise<OutreachRow[]> {
  const rows: OutreachRow[] = [];
  for (const g of OUTREACH_GROUPS) {
    const contacts: Contact[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await fetch(`${base}/contacts/search`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: loc, page, pageLimit: 100, filters: [{ field: "tags", operator: "contains", value: g.tag }] }),
        cache: "no-store",
      });
      if (!r.ok) throw new Error(`GHL contact search failed (${r.status})`);
      const d = (await r.json()) as { contacts?: Contact[]; total?: number };
      contacts.push(...(d.contacts ?? []));
      if ((d.contacts ?? []).length < 100) break;
    }
    // 5 people at a time (the GHL helper waits and retries on "too many requests").
    const people: OutreachPerson[] = new Array(contacts.length);
    let next = 0;
    const worker = async () => {
      while (next < contacts.length) {
        const i = next++;
        const c = contacts[i];
        const msgs: OutreachMsg[] = [];
        const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${loc}&contactId=${c.id}`);
        for (const cv of conv.conversations ?? []) {
          const r = await ghl<{ messages?: { messages?: OutreachMsg[] } }>(tok, `/conversations/${cv.id}/messages?limit=60`);
          msgs.push(...(r.messages?.messages ?? []));
        }
        const ap = await ghl<{ events?: OutreachBooking[] }>(tok, `/contacts/${c.id}/appointments`);
        people[i] = { contactId: c.id, blocked: isBlocked(c), msgs, bookings: ap.events ?? [], convId: conv.conversations?.[0]?.id, tags: c.tags ?? [], name: niceName(`${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || c.contactName || "") };
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    rows.push(outreachRow(g, people, calendars));
  }
  return rows;
}

/* ── Pools not reached yet (Task 132, owner "Yes, build it" 12/18) ──────────────
   Artists we could still reach, counted live from the sales pipeline deals
   (open deals only). Nothing here sends; these groups go out in hand-picked
   batches, so the box shows "no batch planned" until a batch is set. */
export type PoolDef = { key: string; name: string; rule: string; stages: string[]; skipTags: string[] };
export type PoolRow = { key: string; name: string; rule: string; left: number; planNote: string };

const SALES_PIPELINE = "YA9eFBz6BVKNN8381dbx";
const ALWAYS_SKIP = ["client match", "ppa opt out", "noshow hold", "do not contact"];
export const PLAN_POOLS: PoolDef[] = [
  {
    key: "pool-disc-old", name: "Older missed discovery calls",
    rule: "Open deals in \"Discovery - No show\" that are NOT in the long follow-up yet. Minus clients, opt-outs and held people; only US/Canada (+1) numbers. Text blocks are checked again when we send.",
    stages: ["8506cce7-b841-492a-8a0f-9d62d784f846"], skipTags: ["noshow outreach start"],
  },
  {
    key: "pool-demo-noshow", name: "Missed demo",
    rule: "Open deals in \"Demo - No Show\". Minus clients, opt-outs and held people; only US/Canada (+1) numbers. Text blocks are checked again when we send.",
    stages: ["ef0fb503-12b5-4ee3-8207-d965e9df7910"], skipTags: [],
  },
  {
    key: "pool-demo-nosign", name: "Had a demo, did not sign",
    rule: "Open deals in \"Showed - Didn't Close\" and \"Didn't Close (Follow-Up Messages)\" that did not get the Quick Start text yet and have no pay-per-appointment AI on. Minus clients, opt-outs and held people; only US/Canada (+1) numbers.",
    stages: ["ae05d626-007a-4ded-b182-ac90f42422f1", "e26203fa-7aad-4819-b776-779b31c15108"], skipTags: ["ppa nr text 1 sent", "ppa ai on"],
  },
];

type Opp = { contactId?: string; contact?: { phone?: string | null; tags?: string[] } };

/** Who in a pool is still to reach (one count per person). */
export function poolLeft(def: PoolDef, opps: Opp[]): number {
  const skip = new Set([...ALWAYS_SKIP, ...def.skipTags].map((t) => t.toLowerCase()));
  const ids = new Set<string>();
  for (const o of opps) {
    if (!o.contactId) continue;
    if (!/^\+1\d{10}$/.test(o.contact?.phone ?? "")) continue;
    if ((o.contact?.tags ?? []).some((t) => skip.has(t.toLowerCase()))) continue;
    ids.add(o.contactId);
  }
  return ids.size;
}

export async function buildPoolRows(tok: string, loc: string, base: string): Promise<PoolRow[]> {
  const rows: PoolRow[] = [];
  for (const def of PLAN_POOLS) {
    const opps: Opp[] = [];
    for (const stage of def.stages) {
      let after = "";
      for (let page = 0; page < 30; page++) {
        const r = await fetch(`${base}/opportunities/search?location_id=${loc}&pipeline_id=${SALES_PIPELINE}&pipeline_stage_id=${stage}&status=open&limit=100${after}`, {
          headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28" }, cache: "no-store",
        });
        if (!r.ok) throw new Error(`GHL deal search failed (${r.status})`);
        const d = (await r.json()) as { opportunities?: Opp[]; meta?: { startAfter?: number; startAfterId?: string } };
        opps.push(...(d.opportunities ?? []));
        if ((d.opportunities ?? []).length < 100 || !d.meta?.startAfterId) break;
        after = `&startAfter=${d.meta.startAfter}&startAfterId=${d.meta.startAfterId}`;
      }
    }
    rows.push({ key: def.key, name: def.name, rule: def.rule, left: poolLeft(def, opps), planNote: "No batch planned." });
  }
  return rows;
}
