import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { ptLocalMs } from "@/lib/ghl-local-time";
import type { QsBlastsState } from "@/lib/qs-blasts";
import type { DoGroups } from "@/lib/daily-outreach";

/* Sales tab "Quick Start picture" (owner 12/22/2026, INBOX #74: "Yes", put the
   3-panel picture on the Sales tab as a live page). Reads GHL, sends nothing,
   moves nobody. Saved in app_settings "qs_picture" by /api/cron/qs-picture.

   Panel 1 · who we can invite
     Group 1 (past clients): HAND-CHECKED numbers (each chat read by hand on
       12/22/2026) — shown with that date, never as live.
     Group 2 (had a demo, did not sign): LIVE = open deals in the 3 "after the
       demo" stages, one per person, then in this order:
       client now (client deal, "client match" label, or phone/email on the
       client sheet as Live/Paused/Onboarding/Grace, or the pay-per-appointment
       setup list) → past client (on the client sheet as Offboarded: counted in
       Group 1) → stop (texts blocked, opt-out / do-not-contact label, or a
       DISQUALIFIED deal) → offered (on one of our offer lists, or an offer
       label) → no US phone → ready.
       "In an offer now" = offered AND in one of the 3 offers running now.
       Plus the 58 found by hand in the "maybe had a demo" pile (12/22/2026).
   Panel 2 · the path: the 3 running offers, each person read live (texts,
     replies, Quick Start bookings).
   Panel 3 · not Quick Start: the 231 "maybe had a demo" (hand check), and the
     two no-show columns, each person read live (refreshed a slice per run). */

type Svc = SupabaseClient;
const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
const SALES_PIPELINE = "YA9eFBz6BVKNN8381dbx";
const QS_CAL = "AMoGjbDqJENonYdUnJuL";
export const STATE_KEY = "qs_picture";
const DAY = 86_400_000;

export const HAND = {
  date: "12/22/2026",
  g1: { total: 304, ready: 47, notNow: 257 },
  maybe: { total: 231, had: 58, hadReady: 57, missed: 29, cantTell: 144 },
};

/* Set aside BY HAND on 12/22/2026 (chats read one by one; owner wants nobody
   offered twice). The rules can't see these, so they are stored here. */
export const SET_ASIDE = {
  date: "12/22/2026",
  offeredInTypedText: ["gbxwxNtbdlzEiqaWXVb9", "PtGmsf5NqkiVXej3DRM4", "mwn3BXwlLhmd4H6PR2tN"], // Group 2: got a pay-per-appointment offer typed by hand, no label
  saidNo: ["w3RVGUryYlUtfMtk301H", "l1WhvYajQXM8GuMhm2sA"], // Group 2: answered an old offer with a no
  pathNo: ["mgmI4JuAuvTw3mQAYBcU", "81my8nia4rfcCfKEzHo6"], // running offer: reply read as a no by hand
  client: ["8SkcOd86PYV27TInNn8o"], // client whose phone/email differ from the client sheet
};
const HAND_OFFERED = new Set(SET_ASIDE.offeredInTypedText), HAND_NO = new Set(SET_ASIDE.saidNo), HAND_PATH_NO = new Set(SET_ASIDE.pathNo), HAND_CLIENT = new Set(SET_ASIDE.client);

/* ── stage names (matched by words, emojis ignored) ── */
const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
export const AFTER_DEMO = ["showed didn t close", "didn t close follow up messages", "don t have money"];
const DEMO_NS = "demo no show";
const DISC_NS = "discovery no show";
const CLIENT_STAGES = ["closed paying client", "pay per appointment closed", "closed custom price"];
const DQ = "disqualified";

export type Opp = { id: string; contactId: string; stage: string; status: string; phone?: string | null; email?: string | null; tags?: string[]; name?: string; movedAt?: string };
export type ClientRec = { phone: string; email: string; contactId: string; current: boolean };

export const phone10 = (s?: string | null) => { const x = (s ?? "").replace(/\D/g, ""); return x.length >= 10 ? x.slice(-10) : ""; };
const lower = (a?: string[]) => (a ?? []).map((t) => t.toLowerCase());

/* ── Panel 1 · Group 2 (pure: tested) ── */
export type G2Kind = "client" | "pastClient" | "stop" | "offered" | "noUs" | "ready";
export type G2Input = { contactId: string; opps: Opp[]; tags: string[]; phone: string; email: string; blocked: boolean; offeredIds: Set<string>; runningIds: Set<string>; clients: ClientRec[]; pastIds?: Set<string> };
export function g2Kind(p: G2Input): { kind: G2Kind; running: boolean } {
  const st = p.opps.map((o) => norm(o.stage));
  const tags = lower(p.tags);
  const ph = phone10(p.phone), em = p.email.toLowerCase().trim();
  const hit = (c: ClientRec) => c.contactId === p.contactId || (!!ph && c.phone === ph) || (!!em && c.email === em);
  if (st.some((s) => CLIENT_STAGES.includes(s)) || p.opps.some((o) => o.status === "won") || tags.includes("client match") || p.clients.some((c) => c.current && hit(c))) return { kind: "client", running: false };
  if (p.pastIds?.has(p.contactId) || p.clients.some((c) => !c.current && hit(c))) return { kind: "pastClient", running: false };
  if (p.blocked || tags.includes("ppa opt out") || tags.includes("do not contact") || st.includes(DQ)) return { kind: "stop", running: false };
  if (p.offeredIds.has(p.contactId) || ["ppa nr text 1 sent", "ppa ai on", "t124 text 1 sent", "quick start booked"].some((t) => tags.includes(t))) return { kind: "offered", running: p.runningIds.has(p.contactId) };
  if (!/^\+1\d{10}$/.test(p.phone)) return { kind: "noUs", running: false };
  return { kind: "ready", running: false };
}

/* Owner 12/28/2026 (INBOX 296): an artist whose LAST pay-per-appointment offer is more
   than 30 days old comes back into the "10 spots" list, counted from the day her text
   would go out. Closed / signed / clients stay out (g2Kind says "client" first). Pure: tested. */
export const OFFER_REST_DAYS = 30;
const ptDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
/** The first Pacific day she may get the texts again, or null = stays out (no offer date known, or signed / QS booked). */
/* Offers known only by a label (no date in our offer lists): the day text 1 went out. */
export const LABEL_OFFER_AT: Record<string, string> = { "ppa nr text 1 sent": "2026-12-18T20:00:00Z", "t124 text 1 sent": "2026-12-21T20:00:00Z", "t135 text 1 sent": "2026-12-23T20:30:00Z" };
export function backFrom(listOfferMs: number | undefined, tags: string[], byHand: boolean): string | null {
  const t = lower(tags);
  const lastOfferMs = Math.max(listOfferMs ?? 0, ...Object.entries(LABEL_OFFER_AT).filter(([l]) => t.includes(l)).map(([, at]) => Date.parse(at))) || undefined;
  // "ppa ai on": the daily job never adds her to the "10 spots" texts (okToAdd), so she is not counted as back
  if (!lastOfferMs || byHand || ["signed", "quick start booked", "ppa ai on"].some((x) => t.includes(x))) return null;
  const d = Date.parse(ptDay(lastOfferMs) + "T12:00:00Z") + (OFFER_REST_DAYS + 1) * 86_400_000;
  return new Date(d).toISOString().slice(0, 10);
}

/* ── Panel 2 · one person in a running offer (pure: tested) ── */
export type Msg = { d?: string; t?: string; at: string; b?: string; src?: string };
export type Appt = { cal?: string; st?: string; add?: string; del?: boolean };
export type Offer = "t124" | "nr" | "aiOffer";
export const OFFERS: Record<Offer, { from: string; texts: RegExp[]; finalAt: number }> = {
  t124: { from: "2026-12-21", texts: [/we now work pay per appointment/i, /quick follow-up on pay per appointment/i], finalAt: 2 },
  nr: { from: "2026-12-16", texts: [/taking new brow clients in january/i, /still have a few spots open/i], finalAt: 3 },
  aiOffer: { from: "2026-12-06", texts: [/monthly plan wasn'?t the right fit/i], finalAt: 1 },
};
export type PathStep = "wait1" | "wait2" | "last" | "talking" | "quiet" | "no" | "stop" | "booked";
const WRITTEN = new Set(["TYPE_SMS", "SMS", "TYPE_EMAIL", "Email", "TYPE_FACEBOOK", "TYPE_INSTAGRAM", "TYPE_WHATSAPP"]);
const SMS = new Set(["TYPE_SMS", "SMS"]);
const NO = /^\W*(no\b|nope|stop\b|not (now|interested|at the moment|right now)|no thank)|\b(i'?ll pass|i will pass|not interested|take me off|too expensive|rather run|run ads? (by )?myself|i don'?t do (eye)?brows)\b/i;
const STOP = /\b(stop|unsubscribe|remove me|wrong number|take me off)\b/i;
export function pathStep(offer: Offer, msgs: Msg[], appts: Appt[], blocked: boolean, now: number): { step: PathStep; aiCheckIns: boolean } {
  const def = OFFERS[offer];
  const ms = msgs.filter((m) => m.at && m.at.slice(0, 10) >= def.from).sort((a, b) => a.at.localeCompare(b.at));
  const ins = ms.filter((m) => m.d === "inbound" && WRITTEN.has(m.t ?? "") && (m.b ?? "").trim());
  const booked = appts.some((a) => a.cal === QS_CAL && !a.del && (a.st ?? "") !== "cancelled" && ptLocalMs(a.add ?? "") >= Date.parse(def.from + "T00:00:00Z"));
  if (booked) return { step: "booked", aiCheckIns: false };
  if (blocked || ins.some((m) => STOP.test(m.b ?? ""))) return { step: "stop", aiCheckIns: false };
  if (ins.length) {
    const last = ins[ins.length - 1];
    if (NO.test(last.b ?? "")) return { step: "no", aiCheckIns: false };
    const after = ms.filter((m) => m.d === "outbound" && m.at > last.at);
    const quiet = after.length > 0 && now - Date.parse(last.at) >= 2 * DAY;
    return { step: quiet ? "quiet" : "talking", aiCheckIns: quiet && after.some((m) => m.src !== "workflow" && SMS.has(m.t ?? "") && Date.parse(m.at) - Date.parse(last.at) >= 20 * 3600_000) }; // a check-in = a new text a day later, not the answer in the same chat
  }
  const ours = ms.filter((m) => m.d === "outbound" && SMS.has(m.t ?? "") && m.src === "workflow");
  const hits = ours.filter((m) => def.texts.some((re) => re.test(m.b ?? "")));
  const sent = def.texts.filter((re) => hits.some((m) => re.test(m.b ?? ""))).length;
  // a later planned text with words we don't know yet (e.g. #107 text 3) = one more text
  const lastHit = hits[hits.length - 1]?.at ?? "9";
  const total = sent + (sent >= def.texts.length && ours.some((m) => m.at > lastHit && !def.texts.some((re) => re.test(m.b ?? ""))) ? 1 : 0);
  if (total >= def.finalAt) return { step: "last", aiCheckIns: false };
  return { step: total >= 2 ? "wait2" : "wait1", aiCheckIns: false };
}

/* ── Panel 3 · one person on a no-show column (pure: tested) ── */
export type NsKind = "test" | "client" | "rebooked" | "stop" | "inNow" | "ended" | "never";
const REMIND = /your (demo |discovery )?call is in|did you get the zoom|reply .?confirm|call.s booked|appointment is confirmed|one more day until|friendly reminder|starts in 1 hour/i;
export function nsKind(p: { name: string; tags: string[]; phone: string; email: string; blocked: boolean; msgs: Msg[]; movedAt: string; clients: ClientRec[]; contactId: string; futureBooked?: boolean }, now: number): { kind: NsKind; lastAuto?: string } {
  const tags = lower(p.tags);
  const ph = phone10(p.phone), em = p.email.toLowerCase().trim();
  if (/\btest\b/i.test(p.name)) return { kind: "test" };
  if (tags.includes("client match") || p.clients.some((c) => c.contactId === p.contactId || (!!ph && c.phone === ph) || (!!em && c.email === em))) return { kind: "client" };
  if (p.futureBooked) return { kind: "rebooked" };
  const ins = p.msgs.filter((m) => m.d === "inbound" && WRITTEN.has(m.t ?? "") && (m.b ?? "").trim());
  if (p.blocked || ins.some((m) => STOP.test(m.b ?? "") || /not interested/i.test(m.b ?? ""))) return { kind: "stop" };
  const auto = p.msgs.filter((m) => m.at.slice(0, 19) > p.movedAt.slice(0, 19) && m.src === "workflow" && m.d !== "inbound" && !REMIND.test(m.b ?? "")).map((m) => m.at).sort();
  const lastAuto = auto[auto.length - 1];
  if ((lastAuto && now - Date.parse(lastAuto) <= 14 * DAY) || (tags.includes("noshow outreach start") && !tags.includes("noshow outreach done"))) return { kind: "inNow", lastAuto };
  return { kind: lastAuto ? "ended" : "never", lastAuto };
}

/* ── saved state ── */
export type CacheRow = { at: number; tags: string[]; phone: string; email: string; blocked: boolean; name: string;
  ns?: { kind: NsKind; movedAt: string }; path?: { offer: Offer; step: PathStep; ai: boolean } };
export type QsPicture = {
  checkedAt: string; hand: typeof HAND;
  g2: { live: number; ready: number; running: number; offeredBefore: number; stop: number; client: number; pastClient: number; noUs: number; unread: number; byHand: number };
  path: { wait1: number; wait2: number; last: number; answered: number; talking: number; quiet: number; no: number; aiCheckIns: number; bookedAll: number; unread: number };
  noshow: Record<"demo" | "disc", { total: number; inNow: number; ended: number; never: number; neverOld: number; stopOrClient: number; unread: number }>;
  progress: { read: number; total: number };
  error?: string | null;
};
type Saved = QsPicture & { cache?: Record<string, CacheRow>; groups?: DoGroups };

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

type RawOpp = { id: string; contactId: string; pipelineStageId: string; status: string; name?: string; lastStageChangeAt?: string; updatedAt?: string; contact?: { phone?: string; email?: string; tags?: string[]; name?: string } };

export async function runQsPicture(svc: Svc, opts: { now?: number; dry?: boolean; budgetMs?: number } = {}): Promise<QsPicture> {
  const now = opts.now ?? Date.now();
  const deadline = Date.now() + (opts.budgetMs ?? 230_000);
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error ?? "no GHL token");
  const { data: prevRow } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  const cache: Record<string, CacheRow> = { ...((prevRow?.value as Saved | null)?.cache ?? {}) };

  // 1. every deal on the sales board (all statuses)
  const pl = await ghl<{ pipelines: { id: string; stages: { id: string; name: string }[] }[] }>(token, `/opportunities/pipelines?locationId=${LOC}`);
  const stageName = new Map((pl?.pipelines.find((p) => p.id === SALES_PIPELINE)?.stages ?? []).map((s) => [s.id, s.name]));
  const opps: Opp[] = [];
  for (const status of ["open", "lost", "won", "abandoned"]) {
    let after = "";
    for (let page = 0; page < 150; page++) {
      const d = await ghl<{ opportunities: RawOpp[]; meta?: { startAfter?: number; startAfterId?: string } }>(token, `/opportunities/search?location_id=${LOC}&pipeline_id=${SALES_PIPELINE}&status=${status}&limit=100${after}`);
      const list = d?.opportunities ?? [];
      for (const o of list) opps.push({ id: o.id, contactId: o.contactId, stage: stageName.get(o.pipelineStageId) ?? "", status: o.status, phone: o.contact?.phone, email: o.contact?.email, tags: o.contact?.tags, name: o.contact?.name ?? o.name, movedAt: o.lastStageChangeAt ?? o.updatedAt });
      if (list.length < 100 || !d?.meta?.startAfterId) break;
      after = `&startAfter=${d.meta.startAfter}&startAfterId=${d.meta.startAfterId}`;
    }
  }
  const byContact = new Map<string, Opp[]>();
  for (const o of opps) byContact.set(o.contactId, [...(byContact.get(o.contactId) ?? []), o]);
  const openIn = (names: string[]) => [...new Set(opps.filter((o) => o.status === "open" && names.includes(norm(o.stage))).map((o) => o.contactId))];

  // 2. our offer lists + client lists
  const { data: disc } = await svc.from("app_settings").select("value").eq("key", "sales_disc_calendar").maybeSingle();
  const rows = ((disc?.value as { qsBlasts?: QsBlastsState } | null)?.qsBlasts?.rows) ?? {};
  const offeredIds = new Set(Object.values(rows).flatMap((r) => (r.members ?? []).map((m) => m.id)));
  const pastIds = new Set(((disc?.value as { qsBlasts?: QsBlastsState } | null)?.qsBlasts?.pastClients?.all ?? []).map((p) => p.id));
  const lastOffer = new Map<string, number>(); // newest offer text we sent her, from our offer lists
  for (const r of Object.values(rows)) for (const m of r.members ?? []) if (m.t0 && m.t0 > (lastOffer.get(m.id) ?? 0)) lastOffer.set(m.id, m.t0);
  const signedOrBooked = new Set(Object.values(rows).flatMap((r) => (r.members ?? []).filter((m) => m.signed || m.booked).map((m) => m.id)));
  const offerOf = new Map<string, Offer>();
  for (const k of ["aiOffer", "nr"] as const) for (const m of rows[k]?.members ?? []) offerOf.set(m.id, k);
  const clients: ClientRec[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await svc.from("clients_master").select("data").range(from, from + 999);
    for (const r of data ?? []) {
      const x = r.data as Record<string, unknown>; const st = String(x.col_1 ?? "");
      clients.push({ phone: phone10(String(x.Phone ?? "")), email: String(x.Email ?? "").toLowerCase().trim(), contactId: String(x["Contact ID"] ?? ""), current: ["Live", "Paused", "Onboarding"].includes(st) || /grace/i.test(st) });
    }
    if ((data ?? []).length < 1000) break;
  }
  const { data: onb } = await svc.from("ppa_onboarding").select("contact_id, phone, email, is_test");
  for (const o of onb ?? []) if (!o.is_test) clients.push({ phone: phone10(o.phone), email: String(o.email ?? "").toLowerCase(), contactId: o.contact_id ?? "", current: true });

  // #124 people: label "t124 text 1 sent" (live search)
  for (let page = 1; page <= 3; page++) {
    const r = await fetch(`${BASE}/contacts/search`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", "Content-Type": "application/json" }, body: JSON.stringify({ locationId: LOC, page, pageLimit: 100, filters: [{ field: "tags", operator: "contains", value: "t124 text 1 sent" }] }), cache: "no-store" });
    const d = r.ok ? ((await r.json()) as { contacts?: { id: string }[] }) : {};
    for (const c of d.contacts ?? []) { offerOf.set(c.id, "t124"); offeredIds.add(c.id); }
    if ((d.contacts ?? []).length < 100) break;
  }

  const g2Ids = openIn(AFTER_DEMO);
  const demoNs = openIn([DEMO_NS]), discNs = openIn([DISC_NS]);
  const movedAt = new Map<string, string>();
  for (const o of opps) if (o.status === "open" && [DEMO_NS, DISC_NS].includes(norm(o.stage)) && (o.movedAt ?? "") > (movedAt.get(o.contactId) ?? "")) movedAt.set(o.contactId, o.movedAt ?? "");

  // 3. read people live, oldest first; running offers every run, others when older than 12 h
  const need: { id: string; kind: "g2" | "path" | "ns" }[] = [];
  for (const id of offerOf.keys()) need.push({ id, kind: "path" });
  const stale = (id: string, ms: number) => !cache[id] || now - cache[id].at > ms;
  for (const id of [...demoNs, ...discNs]) if (stale(id, 12 * 3600_000) || cache[id]?.ns?.movedAt !== movedAt.get(id)) need.push({ id, kind: "ns" });
  for (const id of g2Ids) if (!offerOf.has(id) && stale(id, 24 * 3600_000)) need.push({ id, kind: "g2" });
  need.sort((a, b) => (a.kind === "path" ? -1 : 0) - (b.kind === "path" ? -1 : 0) || (cache[a.id]?.at ?? 0) - (cache[b.id]?.at ?? 0));
  let next = 0;
  const worker = async () => {
    while (next < need.length && Date.now() < deadline) {
      const { id, kind } = need[next++];
      try {
        const c = (await ghl<{ contact?: { firstName?: string; lastName?: string; phone?: string; email?: string; tags?: string[]; dnd?: boolean; dndSettings?: Record<string, { status?: string } | undefined> } }>(token, `/contacts/${id}`))?.contact;
        if (!c) continue;
        const row: CacheRow = { at: now, tags: c.tags ?? [], phone: c.phone ?? "", email: c.email ?? "", name: `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim(),
          blocked: !!c.dnd || Object.values(c.dndSettings ?? {}).some((v) => ["active", "permanent"].includes((v?.status ?? "").toLowerCase())) };
        if (kind !== "g2") {
          const conv = await ghl<{ conversations?: { id: string }[] }>(token, `/conversations/search?locationId=${LOC}&contactId=${id}`);
          const msgs: Msg[] = [];
          for (const cv of conv?.conversations ?? []) {
            const r = await ghl<{ messages?: { messages?: { direction?: string; messageType?: string; dateAdded: string; body?: string; source?: string }[] } }>(token, `/conversations/${cv.id}/messages?limit=100`);
            for (const m of r?.messages?.messages ?? []) msgs.push({ d: m.direction, t: m.messageType, at: m.dateAdded, b: (m.body ?? "").slice(0, 300), src: m.source });
          }
          const ap = await ghl<{ events?: { calendarId?: string; appointmentStatus?: string; dateAdded?: string; startTime?: string; deleted?: boolean }[] }>(token, `/contacts/${id}/appointments`);
          if (kind === "path") {
            const offer = offerOf.get(id)!;
            const s = pathStep(offer, msgs, (ap?.events ?? []).map((e) => ({ cal: e.calendarId, st: e.appointmentStatus, add: e.dateAdded, del: e.deleted })), row.blocked, now);
            row.path = { offer, step: s.step, ai: s.aiCheckIns };
          } else {
            const mv = movedAt.get(id) ?? "";
            const futureBooked = (ap?.events ?? []).some((e) => !e.deleted && !["cancelled", "noshow", "invalid"].includes(e.appointmentStatus ?? "") && ptLocalMs(e.startTime ?? "") > now);
            row.ns = { kind: nsKind({ name: row.name, tags: row.tags, phone: row.phone, email: row.email, blocked: row.blocked, msgs, movedAt: mv, clients, contactId: id, futureBooked }, now).kind, movedAt: mv };
          }
        }
        cache[id] = { ...cache[id], ...row };
      } catch { /* try again next run */ }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));

  // 4. count
  const g2 = { live: g2Ids.length, ready: 0, running: 0, offeredBefore: 0, stop: 0, client: 0, pastClient: 0, noUs: 0, unread: 0, byHand: 0 };
  const readyIds: string[] = []; // daily outreach picks from these (owner 12/23/2026)
  const backIds: { id: string; from: string }[] = []; // offered before, back after 30 days (owner 12/28/2026)
  for (const id of g2Ids) {
    const c = cache[id]; if (!c) { g2.unread++; continue; }
    const k = g2Kind({ contactId: id, opps: byContact.get(id) ?? [], tags: c.tags, phone: c.phone, email: c.email, blocked: c.blocked, offeredIds, runningIds: new Set(offerOf.keys()), clients, pastIds });
    if (k.kind === "ready" && HAND_OFFERED.has(id)) { g2.offeredBefore++; g2.byHand++; continue; }
    if (k.kind === "ready" && HAND_NO.has(id)) { g2.stop++; g2.byHand++; continue; }
    if (k.kind === "ready") readyIds.push(id);
    if (k.kind === "offered") {
      if (k.running) g2.running++; else g2.offeredBefore++;
      const from = backFrom(lastOffer.get(id), c.tags, HAND_OFFERED.has(id) || signedOrBooked.has(id));
      if (from && /^\+1\d{10}$/.test(c.phone)) backIds.push({ id, from });
    } else g2[k.kind]++;
  }
  const path = { wait1: 0, wait2: 0, last: 0, answered: 0, talking: 0, quiet: 0, no: 0, aiCheckIns: 0, bookedAll: 0, unread: 0 };
  const g2Set = new Set(g2Ids);
  for (const id of offerOf.keys()) {
    const p = cache[id]?.path; if (!p) { path.unread++; continue; }
    if (p.step === "booked") path.bookedAll++;
    if (!g2Set.has(id)) continue;
    const c = cache[id];
    const k = g2Kind({ contactId: id, opps: byContact.get(id) ?? [], tags: c.tags, phone: c.phone, email: c.email, blocked: c.blocked, offeredIds, runningIds: new Set(offerOf.keys()), clients, pastIds });
    if (k.kind !== "offered") continue; // client or stop: not on the path
    if (p.step === "wait1" || p.step === "wait2" || p.step === "last") path[p.step]++;
    else if (p.step === "talking" || p.step === "quiet" || p.step === "no") {
      const step = HAND_PATH_NO.has(id) ? "no" : p.step;
      path.answered++; path[step]++; if (p.ai && step === "quiet") path.aiCheckIns++;
    }
  }
  const nsCount = (ids: string[]) => {
    const o = { total: ids.length, inNow: 0, ended: 0, never: 0, neverOld: 0, stopOrClient: 0, unread: 0 };
    for (const id of ids) {
      const k = HAND_CLIENT.has(id) ? "client" : cache[id]?.ns?.kind; if (!k) { o.unread++; continue; }
      if (k === "inNow") o.inNow++; else if (k === "ended") o.ended++;
      else if (k === "never") { o.never++; if ((movedAt.get(id) ?? "") < "2024-03-01") o.neverOld++; }
      else o.stopOrClient++;
    }
    return o;
  };
  const nsPick = (ids: string[]) => ids.filter((id) => !HAND_CLIENT.has(id) && ["ended", "never"].includes(cache[id]?.ns?.kind ?? ""));
  const groups: DoGroups = { at: new Date(now).toISOString(), g2: readyIds, g2Back: backIds, demo: nsPick(demoNs), disc: nsPick(discNs) };
  const keep = new Set([...g2Ids, ...demoNs, ...discNs, ...offerOf.keys()]);
  for (const id of Object.keys(cache)) if (!keep.has(id)) delete cache[id];
  const total = keep.size, read = [...keep].filter((id) => cache[id]).length;
  const pic: QsPicture = { checkedAt: new Date(now).toISOString(), hand: HAND, g2, path, noshow: { demo: nsCount(demoNs), disc: nsCount(discNs) }, progress: { read, total }, error: null };
  if (!opts.dry) await svc.from("app_settings").upsert({ key: STATE_KEY, value: { ...pic, cache, groups }, updated_at: new Date().toISOString() });
  return pic;
}

export async function loadQsPicture(svc: Svc): Promise<QsPicture | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  if (!data?.value) return null;
  const { cache: _c, groups: _g, ...pic } = data.value as Saved; // eslint-disable-line @typescript-eslint/no-unused-vars
  return pic;
}
