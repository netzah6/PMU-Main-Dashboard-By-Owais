import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { ptLocalMs } from "@/lib/ghl-local-time";
import { pathStep, type Msg } from "@/lib/qs-picture";
import type { QsBlastsState } from "@/lib/qs-blasts";

/* Sales tab "Sales board in order" (owner 12/22/2026, INBOX #77 + #83 + #84).
   The whole agency sales board, from first contact to signed client: per stage
   the goal, the total and 3 parts that add up to it (waiting / in a follow-up /
   no follow-up). A click on a number lists the people. Running offers (#124,
   #107, Stephanie, Quick Start no-show texts) show where their people stand.
   READ ONLY: reads GHL, sends nothing, moves nobody, changes nothing.
   Saved in app_settings "board_flow" by /api/cron/board-flow every 30 min.

   Same rules for every stage:
     waiting      = she has a sales call booked that is still coming
                    (discovery call, demo, Quick Start, strategy, launch calendars)
     in follow-up = no call coming, and an automatic text or email went out to
                    her in the last 14 days (or she is in the 90-day missed-call
                    texts: label "noshow outreach start" without "done")
     no follow-up = everything else
   "Next" = the next message her stage's follow-up should send, worked out from
   the day she entered the stage and that follow-up's days (read from the live
   GHL automations 12/22/2026). Marked "expected": GHL does not show it. */

type Svc = SupabaseClient;
const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
const SALES = "YA9eFBz6BVKNN8381dbx";
const JOURNEY = "rWQUdNLRfQj4g79s5sVH";
const QS_CAL = "AMoGjbDqJENonYdUnJuL";
const PPA_DEMO_CAL = "0t39pSQHCKKGUtVYLEnr"; // 🎥 Free Demo Call: the same call, booked on our /ppa page
export const BOARD_KEY = "board_flow";
const DAY = 86_400_000;
const CALS = ["sM5ENt37b5MGwKDOSOrl", "FCh30J8vxsFdVKQsBEMH", "ttbEAT20nqZNUzQbTQUA", "8N5925C8NxX7E0Cbw1oF", "RP7VFqOadCAfpKAfwM9F", QS_CAL, PPA_DEMO_CAL, "fuMZ70vIoDxAid9KEGrl", "9klo32r1Vj08Oq4AtmAV", "cxvzMMBnJvcp0LK6CYsy"];

/* ── stages ── */
export type StageKey = "new" | "hot" | "short" | "req" | "conf" | "dconv" | "dns" | "dcan" | "demo" | "mns" | "mcan" | "sdc" | "dcfu" | "money" | "strat" | "qs" | "paid" | "closed" | "ltn" | "dq";
const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
export function stageKey(name: string): StageKey | null {
  const n = norm(name);
  const R: [RegExp, StageKey][] = [[/^new leads/, "new"], [/^hot leads/, "hot"], [/short term nurture/, "short"], [/discovery call requested/, "req"], [/discovery call confirmed/, "conf"],
    [/didn t convert/, "dconv"], [/discovery no show/, "dns"], [/discovery cancelled/, "dcan"], [/demo booked/, "demo"], [/demo no show/, "mns"], [/demo cancelled/, "mcan"],
    [/showed didn t close/, "sdc"], [/didn t close follow up/, "dcfu"], [/don t have money/, "money"], [/strategy booked/, "strat"], [/quick start booked/, "qs"], [/paid deposit/, "paid"],
    [/closed paying client|closed custom price|pay per appointment closed/, "closed"], [/long term nurture/, "ltn"], [/disqualified/, "dq"]];
  for (const [re, k] of R) if (re.test(n)) return k;
  return null;
}

/* Each stage's follow-up: days after she enters the stage, whether it stops when she
   replies, and the short tag shown on the board. Read from the live GHL automations
   on 12/22/2026 (workflows 11, 12, 13, 21, 22, 23, Didn't Close, Demo Didn't close). */
const LTN = [4, 8, 12, 16, 20, 24, 31, 38, 45, 52, 59, 66, 73, 80, 87, 94, 101]; // "13 Long Term Nurture" emails
const plus = (base: number, a: number[]) => a.map((d) => base + d);
export const FOLLOW: Record<StageKey, { days: number[]; stopOnReply: boolean }> = {
  new: { days: [0, 1], stopOnReply: false },
  hot: { days: [], stopOnReply: false },
  short: { days: [0, 1, 2, 3, 4, ...plus(4, LTN)], stopOnReply: false },
  req: { days: [], stopOnReply: false },
  conf: { days: [], stopOnReply: false },
  dconv: { days: [0, 1, 2, 3, 4, ...plus(4, LTN)], stopOnReply: true },
  dns: { days: [0, 1, 3, 5, ...plus(5, LTN)], stopOnReply: true },
  dcan: { days: [0, 1, 3, 5, ...plus(5, LTN)], stopOnReply: true },
  demo: { days: [], stopOnReply: false },
  mns: { days: [0, 1, 3, 5, ...plus(5, LTN)], stopOnReply: true },
  mcan: { days: [0, 1, 3, 5, ...plus(5, LTN)], stopOnReply: true },
  sdc: { days: [1, 3, 6, 9, 13, 16, 21, 24, 28, 33], stopOnReply: true },
  dcfu: { days: [...new Set([1, 3, 6, 9, 13, 14, 16, 19, 21, 24, 28, 29, 33, 43, ...plus(43, LTN)])].sort((a, b) => a - b), stopOnReply: true },
  money: { days: LTN, stopOnReply: false },
  strat: { days: [], stopOnReply: false },
  qs: { days: [], stopOnReply: false },
  paid: { days: [], stopOnReply: false },
  closed: { days: [], stopOnReply: false },
  ltn: { days: LTN, stopOnReply: false },
  dq: { days: [], stopOnReply: false },
};

/* ── one person (pure: tested) ── */
export type Kind = "w" | "f" | "n";
const REMIND = /your (demo |discovery )?call is in|did you get the zoom|reply .?confirm|call.s booked|appointment is confirmed|one more day until|friendly reminder|starts in 1 hour/i;
const WRITTEN = new Set(["TYPE_SMS", "SMS", "TYPE_EMAIL", "Email", "TYPE_FACEBOOK", "TYPE_INSTAGRAM", "TYPE_WHATSAPP"]);
export type RawMsg = Msg & { app?: string };
/** The parts of her chat the board needs. */
export function readChat(msgs: RawMsg[]) {
  const s = [...msgs].filter((m) => m.at).sort((a, b) => a.at.localeCompare(b.at));
  const auto = s.filter((m) => m.d !== "inbound" && WRITTEN.has(m.t ?? "") && (m.src === "workflow" || m.src === "bulk_actions" || /closebot/i.test(m.app ?? "")) && !REMIND.test(m.b ?? ""));
  const out = s.filter((m) => m.d !== "inbound" && WRITTEN.has(m.t ?? ""));
  const ins = s.filter((m) => m.d === "inbound" && WRITTEN.has(m.t ?? "") && (m.b ?? "").trim());
  const li = ins[ins.length - 1];
  return { la: auto[auto.length - 1]?.at ?? "", lo: out[out.length - 1]?.at ?? "", li: li?.at ?? "", lb: cut((li?.b ?? "").replace(/\s+/g, " ").trim(), 90) };
}
export function kindOf(p: { callAt?: string; la?: string; tags?: string[] }, now: number): Kind {
  if (p.callAt && Date.parse(p.callAt) > now) return "w";
  const t = (p.tags ?? []).map((x) => x.toLowerCase());
  if ((p.la && now - Date.parse(p.la) <= 14 * DAY) || (t.includes("noshow outreach start") && !t.includes("noshow outreach done"))) return "f";
  return "n";
}
/** The next message her stage's follow-up should send (expected), or null = nothing. */
export function nextStep(stage: StageKey, movedAt: string | undefined, lastIn: string | undefined, now: number): string | null {
  const f = FOLLOW[stage]; const t0 = Date.parse(movedAt ?? "");
  if (!f.days.length || !t0) return null;
  if (f.stopOnReply && lastIn && lastIn > (movedAt ?? "")) return null;
  const d = f.days.find((x) => t0 + x * DAY > now);
  return d == null ? null : new Date(t0 + d * DAY).toISOString();
}
/** Quick Start no-show texts (3 texts: day 0, 1, 4; stop when she replies or rebooks). */
export function qsnsStep(msgs: RawMsg[], movedAt: string, booked: boolean): string {
  if (booked) return "booked";
  const from = new Date((Date.parse(movedAt) || 0) - 60_000).toISOString(); // the first text goes out the moment she enters the stage
  const s = msgs.filter((m) => m.at >= from);
  if (s.some((m) => m.d === "inbound" && WRITTEN.has(m.t ?? "") && (m.b ?? "").trim())) return "answered";
  const n = s.filter((m) => m.d !== "inbound" && (m.t === "TYPE_SMS" || m.t === "SMS") && m.src === "workflow").length;
  return n >= 3 ? "last" : n === 2 ? "wait2" : n === 1 ? "wait1" : "none";
}

/* Each running offer's planned texts: the words that mark each text, and how many days
   after the one before it the next goes out. Read live in the GHL automations on
   12/22/2026: "#124 Demo artists PPA 400 or less" (wait 4 days), "PPA no-reply
   follow-up (Nicolas)" (3 then 5 days), "PPA no-reply follow-ups (day 2, 5, 10)"
   (2, 3, 5 days, Mon–Fri 9–5) after Stephanie's offer, "Quick Start no-show → 3 texts"
   (day 0, 1, 4). All stop when she replies or books. */
export const OFFER_PLAN: Record<OfferKey, { texts: { re: RegExp; gap: number }[]; weekdays?: boolean }> = {
  t124: { texts: [{ re: /we now work pay per appointment/i, gap: 0 }, { re: /quick follow-up on pay per appointment/i, gap: 4 }] },
  nr: { texts: [{ re: /taking new brow clients in january/i, gap: 0 }, { re: /still have a few spots open/i, gap: 3 }, { re: /last one from me.{0,30}if you ever want/i, gap: 5 }] },
  aiOffer: { weekdays: true, texts: [{ re: /monthly plan wasn'?t the right fit/i, gap: 0 }, { re: /we just opened a new program/i, gap: 2 }, { re: /quick reminder: we fill your calendar/i, gap: 3 }, { re: /once the 10 spots are taken/i, gap: 5 }] },
  qsns: { texts: [{ re: /./, gap: 0 }, { re: /./, gap: 1 }, { re: /./, gap: 3 }] },
};
const STOPPED = new Set(["talking", "quiet", "no", "stop", "booked", "answered"]);
const nextWeekday = (ms: number) => { const d = new Date(ms); const wd = new Date(d.toLocaleString("en-US", { timeZone: "America/Los_Angeles" })).getDay(); return ms + (wd === 6 ? 2 : wd === 0 ? 1 : 0) * DAY; };
/** Her running offer's next planned text: { n: text number, at: expected date } or null (offer done, or she replied / booked / stopped). */
export function offerNext(o: OfferKey, msgs: RawMsg[], step: string, movedAt?: string, now = Date.now()): { n: number; at: string } | null {
  if (STOPPED.has(step)) return null;
  const plan = OFFER_PLAN[o];
  const ours = msgs.filter((m) => m.d !== "inbound" && (m.t === "TYPE_SMS" || m.t === "SMS")).sort((a, b) => a.at.localeCompare(b.at));
  let lastIdx = -1, lastAt = "";
  if (o === "qsns") {
    const from = new Date((Date.parse(movedAt ?? "") || 0) - 60_000).toISOString();
    const sent = ours.filter((m) => m.src === "workflow" && m.at >= from);
    lastIdx = Math.min(sent.length, plan.texts.length) - 1; lastAt = sent[lastIdx]?.at ?? "";
  } else {
    plan.texts.forEach((t, i) => { const hit = ours.filter((m) => t.re.test(m.b ?? "")).pop(); if (hit) { lastIdx = i; lastAt = hit.at; } });
  }
  if (lastIdx < 0 || lastIdx + 1 >= plan.texts.length || !lastAt) return null;
  let at = Date.parse(lastAt) + plan.texts[lastIdx + 1].gap * DAY;
  if (plan.weekdays) at = nextWeekday(at);
  // More than 2 days late = she has left that automation (checked live 12/22: all 19 such people had
  // finished it or were never in it). Show nothing rather than a wrong date.
  if (at < now - 2 * DAY) return null;
  return { n: lastIdx + 2, at: new Date(at).toISOString() };
}

/* ── saved state ── */
import { OFFER_NAMES, type OfferKey } from "@/lib/board-flow-names";
export { OFFER_NAMES, STEP_NAMES, type OfferKey } from "@/lib/board-flow-names";
export type Person = { n: string; s: StageKey | "off"; k: Kind; mv?: string; call?: string; lo?: string; li?: string; lb?: string; nx?: string | null; of?: { o: OfferKey; st: string; nx?: { n: number; at: string } | null }[] };
type CacheRow = { at: number; seen: number; la: string; lo: string; li: string; lb: string; tags: string[]; name: string; steps?: Partial<Record<OfferKey, string>>; onx?: Partial<Record<OfferKey, { n: number; at: string } | null>> };
export type BoardFlow = {
  checkedAt: string;
  stages: Record<StageKey, { total: number; w: number; f: number; n: number; unread: number }>;
  offers: Record<OfferKey, { total: number; offBoard: number; byStage: Partial<Record<StageKey, number>>; steps: Record<string, number>; unread: number }>;
  progress: { read: number; total: number };
  error?: string | null;
};
type Saved = BoardFlow & { people?: Record<string, Person>; cache?: Record<string, CacheRow> };

async function ghl<T>(tok: string, path: string, version = "2021-07-28"): Promise<T | null> {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}`, Version: version }, cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      if ([400, 404, 422].includes(r.status)) return null;
      await new Promise((res) => setTimeout(res, (r.status === 429 ? 3000 : 700) * (i + 1)));
    } catch { await new Promise((res) => setTimeout(res, 700 * (i + 1))); }
  }
  throw new Error(`GHL ${path.split("?")[0]} failed`);
}
type RawOpp = { id: string; contactId: string; pipelineStageId: string; lastStageChangeAt?: string; updatedAt?: string; name?: string; contact?: { name?: string; tags?: string[] } };
async function openDeals(tok: string, pipeline: string) {
  const out: RawOpp[] = []; let after = "";
  for (let page = 0; page < 150; page++) {
    const d = await ghl<{ opportunities: RawOpp[]; meta?: { startAfter?: number; startAfterId?: string } }>(tok, `/opportunities/search?location_id=${LOC}&pipeline_id=${pipeline}&status=open&limit=100${after}`);
    const list = d?.opportunities ?? []; out.push(...list);
    if (list.length < 100 || !d?.meta?.startAfterId) break;
    after = `&startAfter=${d.meta.startAfter}&startAfterId=${d.meta.startAfterId}`;
  }
  return out;
}

/** Cut text to n characters without breaking an emoji; drops broken halves and NUL (the database refuses the whole save on them). */
export function cut(s: string, n: number): string {
  return Array.from(s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|\u0000/g, "")).slice(0, n).join("");
}

export async function runBoardFlow(svc: Svc, opts: { now?: number; dry?: boolean; budgetMs?: number; withPeople?: boolean } = {}): Promise<BoardFlow & { people?: Record<string, Person> }> {
  const now = opts.now ?? Date.now();
  const deadline = Date.now() + (opts.budgetMs ?? 230_000);
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error ?? "no GHL token");
  const { data: prevRow } = await svc.from("app_settings").select("value").eq("key", BOARD_KEY).maybeSingle();
  const prev = (prevRow?.value as Saved | null) ?? null;
  const cache: Record<string, CacheRow> = { ...(prev?.cache ?? {}) };

  // 1. open deals on the sales board (counted per deal, like the GHL board; a person with 2 deals shows in both stages)
  const pl = await ghl<{ pipelines: { id: string; stages: { id: string; name: string }[] }[] }>(token, `/opportunities/pipelines?locationId=${LOC}`);
  const stName = new Map((pl?.pipelines ?? []).flatMap((p) => p.stages.map((s) => [s.id, s.name] as const)));
  type D = { s: StageKey; mv: string; name: string; tags: string[] };
  const dealsOf = new Map<string, D[]>();
  for (const o of await openDeals(token, SALES)) {
    const s = stageKey(stName.get(o.pipelineStageId) ?? ""); if (!s) continue;
    const mv = o.lastStageChangeAt ?? o.updatedAt ?? "";
    dealsOf.set(o.contactId, [...(dealsOf.get(o.contactId) ?? []), { s, mv, name: o.contact?.name ?? o.name ?? "", tags: o.contact?.tags ?? [] }]);
  }
  // Quick Start no-show texts: Client Journey deals in "Quick Start No Show"
  const qsns = new Map<string, string>();
  for (const o of await openDeals(token, JOURNEY)) if (/quick start no show/.test(norm(stName.get(o.pipelineStageId) ?? ""))) qsns.set(o.contactId, o.lastStageChangeAt ?? o.updatedAt ?? "");

  // 2. calls still coming (earliest per person)
  const callAt = new Map<string, string>(); const qsBooked = new Map<string, string>();
  for (const c of CALS) for (let t = now - DAY; t < now + 120 * DAY; t += 30 * DAY) {
    const r = await ghl<{ events?: { contactId?: string; startTime?: string; appointmentStatus?: string; deleted?: boolean; dateAdded?: string }[] }>(token, `/calendars/events?locationId=${LOC}&calendarId=${c}&startTime=${t}&endTime=${t + 30 * DAY}`, "2021-04-15");
    for (const e of r?.events ?? []) {
      if (!e.contactId || e.deleted || ["cancelled", "noshow", "invalid"].includes(e.appointmentStatus ?? "")) continue;
      const at = new Date(ptLocalMs(e.startTime ?? "")).toISOString();
      if ((c === QS_CAL || c === PPA_DEMO_CAL) && e.dateAdded) qsBooked.set(e.contactId, e.dateAdded);
      if (Date.parse(at) > now && (!callAt.has(e.contactId) || at < callAt.get(e.contactId)!)) callAt.set(e.contactId, at);
    }
  }

  // 3. running offers
  const { data: disc } = await svc.from("app_settings").select("value").eq("key", "sales_disc_calendar").maybeSingle();
  const rows = ((disc?.value as { qsBlasts?: QsBlastsState } | null)?.qsBlasts?.rows) ?? {};
  const offerOf = new Map<string, OfferKey[]>();
  const add = (id: string, o: OfferKey) => offerOf.set(id, [...new Set([...(offerOf.get(id) ?? []), o])]);
  for (const k of ["aiOffer", "nr"] as const) for (const m of rows[k]?.members ?? []) add(m.id, k);
  for (let page = 1; page <= 3; page++) {
    const r = await fetch(`${BASE}/contacts/search`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", "Content-Type": "application/json" }, body: JSON.stringify({ locationId: LOC, page, pageLimit: 100, filters: [{ field: "tags", operator: "contains", value: "t124 text 1 sent" }] }), cache: "no-store" });
    const d = r.ok ? ((await r.json()) as { contacts?: { id: string }[] }) : {};
    for (const c of d.contacts ?? []) add(c.id, "t124");
    if ((d.contacts ?? []).length < 100) break;
  }
  for (const id of qsns.keys()) add(id, "qsns");

  // 4. who changed since the last run: chats with a new message
  const since = prev?.checkedAt ? Date.parse(prev.checkedAt) - 15 * 60_000 : 0;
  const touched = new Set<string>();
  if (since) {
    let after = "";
    for (let page = 0; page < 30; page++) {
      const r = await ghl<{ conversations?: { contactId?: string; lastMessageDate?: number }[] }>(token, `/conversations/search?locationId=${LOC}&limit=100&sortBy=last_message_date&sort=desc${after}`, "2021-04-15");
      const cs = r?.conversations ?? []; let last = 0;
      for (const c of cs) { last = Number(c.lastMessageDate ?? 0); if (last >= since && c.contactId) touched.add(c.contactId); }
      if (cs.length < 100 || !last || last < since) break;
      after = `&startAfterDate=${last}`;
    }
  }

  // 5. read people: new or changed first, then the oldest reads (older than 1 day)
  const deal = { get: (id: string) => dealsOf.get(id)?.[0], has: (id: string) => dealsOf.has(id) };
  const ids = [...new Set([...dealsOf.keys(), ...offerOf.keys()])];
  const need = ids.filter((id) => !cache[id] || touched.has(id) || now - cache[id].at > DAY || (offerOf.has(id) && now - cache[id].at > 6 * 3600_000))
    .sort((a, b) => (cache[a]?.at ?? 0) - (cache[b]?.at ?? 0));
  let next = 0;
  const worker = async () => {
    while (next < need.length && Date.now() < deadline) {
      const id = need[next++];
      try {
        const conv = await ghl<{ conversations?: { id: string }[] }>(token, `/conversations/search?locationId=${LOC}&contactId=${id}`);
        const msgs: RawMsg[] = [];
        for (const cv of conv?.conversations ?? []) {
          const r = await ghl<{ messages?: { messages?: { direction?: string; messageType?: string; dateAdded: string; body?: string; source?: string; meta?: { marketplace?: { appName?: string } } }[] } }>(token, `/conversations/${cv.id}/messages?limit=100`);
          for (const m of r?.messages?.messages ?? []) msgs.push({ d: m.direction, t: m.messageType, at: m.dateAdded, b: cut(m.body ?? "", 300), src: m.source, app: m.meta?.marketplace?.appName });
        }
        const c = await ghl<{ contact?: { firstName?: string; lastName?: string; tags?: string[]; dnd?: boolean } }>(token, `/contacts/${id}`);
        const ch = readChat(msgs);
        const row: CacheRow = { at: now, seen: now, ...ch, tags: c?.contact?.tags ?? deal.get(id)?.tags ?? [], name: `${c?.contact?.firstName ?? ""} ${c?.contact?.lastName ?? ""}`.trim() || deal.get(id)?.name || "" };
        const offs = offerOf.get(id) ?? [];
        if (offs.length) {
          row.steps = {}; row.onx = {};
          for (const o of offs) {
            if (o === "qsns") { row.steps.qsns = qsnsStep(msgs, qsns.get(id) ?? "", (qsBooked.get(id) ?? "") > (qsns.get(id) ?? "9")); row.onx.qsns = offerNext("qsns", msgs, row.steps.qsns, qsns.get(id), now); }
            else {
              const ap = await ghl<{ events?: { calendarId?: string; appointmentStatus?: string; dateAdded?: string; deleted?: boolean }[] }>(token, `/contacts/${id}/appointments`);
              row.steps[o] = pathStep(o, msgs, (ap?.events ?? []).map((e) => ({ cal: e.calendarId, st: e.appointmentStatus, add: e.dateAdded, del: e.deleted })), !!c?.contact?.dnd, now).step;
              row.onx[o] = offerNext(o, msgs, row.steps[o]!, undefined, now);
            }
          }
        }
        cache[id] = row;
      } catch { /* next run */ }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));

  // 6. count + people lists
  const blank = () => ({ total: 0, w: 0, f: 0, n: 0, unread: 0 });
  const stages = Object.fromEntries((Object.keys(FOLLOW) as StageKey[]).map((k) => [k, blank()])) as BoardFlow["stages"];
  const people: Record<string, Person> = {};
  for (const id of ids) {
    const ds: (D | undefined)[] = dealsOf.get(id) ?? [undefined], c = cache[id];
    ds.forEach((d, i) => {
      if (d) stages[d.s].total++;
      if (!c) { if (d) stages[d.s].unread++; return; }
      const k = kindOf({ callAt: callAt.get(id), la: c.la, tags: c.tags }, now);
      if (d) stages[d.s][k]++;
      const nx = d ? nextStep(d.s, d.mv, c.li, now) : null;
      people[i ? `${id}~${i}` : id] = { n: c.name, s: d?.s ?? "off", k, ...(d?.mv ? { mv: d.mv } : {}), ...(callAt.get(id) ? { call: callAt.get(id) } : {}), ...(c.lo ? { lo: c.lo } : {}), ...(c.li ? { li: c.li, lb: c.lb } : {}), nx,
        ...(c.steps ? { of: Object.entries(c.steps).map(([o, st]) => ({ o: o as OfferKey, st: st as string, nx: c.onx?.[o as OfferKey] ?? null })) } : {}) };
    });
  }
  const offers = Object.fromEntries((Object.keys(OFFER_NAMES) as OfferKey[]).map((o) => [o, { total: 0, offBoard: 0, byStage: {}, steps: {}, unread: 0 }])) as BoardFlow["offers"];
  for (const [id, os] of offerOf) for (const o of os) {
    const x = offers[o]; x.total++;
    const ds = dealsOf.get(id); if (ds) for (const s of new Set(ds.map((d) => d.s))) x.byStage[s] = (x.byStage[s] ?? 0) + 1; else x.offBoard++;
    const st = cache[id]?.steps?.[o]; if (st) x.steps[st] = (x.steps[st] ?? 0) + 1; else x.unread++;
  }
  for (const id of Object.keys(cache)) if (!deal.has(id) && !offerOf.has(id)) delete cache[id];
  const pic: BoardFlow = { checkedAt: new Date(now).toISOString(), stages, offers, progress: { read: ids.filter((id) => cache[id]).length, total: ids.length }, error: null };
  if (!opts.dry) {
    const { error: saveErr } = await svc.from("app_settings").upsert({ key: BOARD_KEY, value: { ...pic, people, cache }, updated_at: new Date().toISOString() });
    if (saveErr) throw new Error(`board save refused: ${saveErr.message}`);
  }
  return opts.withPeople ? { ...pic, people } : pic;
}

export async function loadBoardFlow(svc: Svc): Promise<BoardFlow | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", BOARD_KEY).maybeSingle();
  if (!data?.value) return null;
  const { people: _p, cache: _c, ...pic } = data.value as Saved; // eslint-disable-line @typescript-eslint/no-unused-vars
  return pic;
}

/** The people behind one number on the board. */
export async function boardPeople(svc: Svc, q: { stage?: string; kind?: string; offer?: string; step?: string }) {
  const { data } = await svc.from("app_settings").select("value").eq("key", BOARD_KEY).maybeSingle();
  const people = ((data?.value as Saved | null)?.people) ?? {};
  return Object.entries(people)
    .filter(([, p]) => (!q.stage || p.s === q.stage) && (!q.kind || q.kind === "all" || p.k === q.kind)
      && (!q.offer || (p.of ?? []).some((x) => x.o === q.offer && (!q.step || x.st === q.step))))
    .map(([id, p]) => ({ id: id.split("~")[0], ...p }))
    .sort((a, b) => (b.li ?? b.lo ?? "").localeCompare(a.li ?? a.lo ?? ""));
}
