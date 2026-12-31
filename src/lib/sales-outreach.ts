import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { SET_ASIDE } from "@/lib/qs-picture";
import {
  STOP_WORDS, addReply, applyMessages, mayGoNow, nextDue, statusOf,
  type Audience, type Busy, type Draft, type LeftKey, type Msg, type Run, type RunPerson, type StageOpt, type Step,
} from "@/lib/sales-outreach-track";
import { dbStore, type Store } from "@/lib/sales-outreach-store";

/* Sales tab "Send texts" (owner orders 297 + 298, 12/28/2026): "I will decide who to
   send, which group ... I will manage it from there" / "Yes, add it".
   The owner picks the group (stages or single people) and the texts, can change
   every word, approves the words, and presses Start. Nothing goes out before that.
   Always left out: clients / closed / signed, stop or do-not-contact, no US or Canada
   phone, test names. No "already got an offer" rule (owner dropped it, 297).
   Texts go out from our agency account, Mon–Fri 10 AM–6 PM in her own time zone.
   A text after the first one goes only if she has not replied, booked or stopped.
   Waits in minutes or days, and tracking per person and per text (owner 432, 12/31/2026):
   the pure rules live in sales-outreach-track.ts, the saving in sales-outreach-store.ts. */

export const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
const SALES = "YA9eFBz6BVKNN8381dbx";
export const QS_NOSHOW_STAGE = "7ca9012d-8905-4488-87b1-52880be7c605"; // Client Journey · Quick Start No Show
const CLIENT_STAGE_NAMES = ["closed paying client", "pay per appointment closed", "closed custom price"];
export const STOP_LABELS = ["ppa opt out", "do not contact", "stop", "opted out"];
export const CLIENT_LABELS = ["client match", "signed"];
/** At most this many NEW starts and day-later texts in 10 minutes. Texts that follow within minutes are not held back. */
export const PER_10_MIN = 40;

export const LEFT_NAMES: Record<LeftKey, string> = {
  client: "Clients, closed or signed",
  stop: "Asked to stop / do not contact",
  notInterested: "Only said \"not interested\" (add one back by name if you want)",
  noPhone: "No US or Canada phone",
  dq: "Disqualified (in another stage)",
  test: "Test names",
};

/* ── pure rules (tested) ── */
const low = (a?: string[]) => (a ?? []).map((t) => t.toLowerCase().trim());
export const phone10 = (s?: string | null) => { const x = (s ?? "").replace(/\D/g, ""); return x.length >= 10 ? x.slice(-10) : ""; };
export type Contact = { id: string; firstName?: string; lastName?: string; contactName?: string; phone?: string; email?: string; tags?: string[]; dnd?: boolean; dndSettings?: Record<string, { status?: string } | undefined>; timezone?: string };
export type ClientSets = { ids: Set<string>; phones: Set<string>; emails: Set<string>; dq: Set<string> };

export function leftOut(c: Contact, cl: ClientSets, pickedDq: boolean): LeftKey | null {
  const t = low(c.tags);
  const name = `${c.firstName ?? ""} ${c.lastName ?? ""} ${c.contactName ?? ""}`;
  if (/\btest\b/i.test(name)) return "test";
  const ph = phone10(c.phone), em = (c.email ?? "").toLowerCase().trim();
  if (cl.ids.has(c.id) || (ph && cl.phones.has(ph)) || (em && cl.emails.has(em)) || CLIENT_LABELS.some((l) => t.includes(l))) return "client";
  if (c.dnd || Object.values(c.dndSettings ?? {}).some((v) => ["active", "permanent"].includes((v?.status ?? "").toLowerCase())) || STOP_LABELS.some((l) => t.includes(l))) return "stop";
  if (!/^\+1\d{10}$/.test(c.phone ?? "")) return "noPhone";
  if (!pickedDq && cl.dq.has(c.id)) return "dq";
  return null;
}

/** Her own written replies (owner 304): "stop" words → never texted; only "not interested" → left out unless added back by name. */
const WRITTEN = /SMS|EMAIL|Email|FACEBOOK|INSTAGRAM|WHATSAPP/;
export type ChatMsg = { direction?: string; messageType?: string; body?: string };
export function saidInChat(msgs: ChatMsg[]): "stop" | "notInterested" | null {
  const ins = msgs.filter((m) => m.direction === "inbound" && WRITTEN.test(m.messageType ?? "") && (m.body ?? "").trim());
  if (ins.some((m) => STOP_WORDS.test(m.body ?? ""))) return "stop";
  if (ins.some((m) => /not interested/i.test(m.body ?? ""))) return "notInterested";
  return null;
}
type FullMsg = ChatMsg & { id: string; status?: string; dateAdded: string; error?: string };
/** Her newest messages, live. null = could not be read (then nobody texts her this round). */
async function readChat(tok: string, id: string): Promise<FullMsg[] | null> {
  const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${LOC}&contactId=${id}`);
  if (!conv) return null;
  const out: FullMsg[] = [];
  for (const cv of conv.conversations ?? []) {
    const m = await ghl<{ messages?: { messages?: FullMsg[] } }>(tok, `/conversations/${cv.id}/messages?limit=100`);
    if (!m) return null;
    out.push(...(m.messages?.messages ?? []));
  }
  return out;
}
async function chatSays(tok: string, id: string): Promise<"stop" | "notInterested" | null> {
  const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${LOC}&contactId=${id}`);
  const msgs: ChatMsg[] = [];
  for (const cv of conv?.conversations ?? []) {
    const m = await ghl<{ messages?: { messages?: ChatMsg[] } }>(tok, `/conversations/${cv.id}/messages?limit=100`);
    msgs.push(...(m?.messages?.messages ?? []));
  }
  return saidInChat(msgs);
}

export const firstNameOf = (c: Contact) => {
  const f = (c.firstName ?? "").trim().split(/\s+/)[0] ?? "";
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "";
};
export const nameOf = (c: Contact) => `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || c.contactName || "(no name)";

/** Words we can fill in. Anything else in { } blocks the start. */
export const FILLS = ["{first name}", "{month}"];
export function render(text: string, first: string, now: number, tz = "America/Los_Angeles"): string {
  const month = new Date(now).toLocaleDateString("en-US", { month: "long", timeZone: tz });
  return text.replaceAll("{first name}", first || "there").replaceAll("{month}", month).replace(/\s+([,.!?])/g, "$1");
}
export const unknownFills = (text: string) => (text.match(/\{[^}]*\}/g) ?? []).filter((f) => !FILLS.includes(f));
export const wordsKey = (steps: Step[]) => JSON.stringify(steps.map((s) => [s.afterMin ? `${s.afterMin}m` : s.afterDays, s.text.trim()]));
export const isApproved = (d: Draft) => !!d.approved && d.approved.key === wordsKey(d.steps);

/* ── GHL ── */
async function ghl<T>(tok: string, path: string, init?: RequestInit, version = "2021-07-28"): Promise<T | null> {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${tok}`, Version: version, "Content-Type": "application/json", Accept: "application/json" }, cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      if ([400, 401, 403, 404, 422].includes(r.status)) return null;
      await new Promise((res) => setTimeout(res, (r.status === 429 ? 3000 : 700) * (i + 1)));
    } catch { await new Promise((res) => setTimeout(res, 700 * (i + 1))); }
  }
  return null;
}
async function token() { const { token, error } = await getAppLocationToken(LOC, true); if (!token) throw new Error(error ?? "no GHL token"); return token; }

type D = { contactId: string; pipelineStageId: string; status?: string };
async function dealsIn(tok: string, stageId: string, status = "open"): Promise<D[]> {
  const out: D[] = []; let after = "";
  for (let pg = 0; pg < 80; pg++) {
    const d = await ghl<{ opportunities?: D[]; meta?: { startAfter?: number; startAfterId?: string } }>(tok, `/opportunities/search?location_id=${LOC}&pipeline_stage_id=${stageId}&status=${status}&limit=100${after}`);
    const l = d?.opportunities ?? []; out.push(...l);
    if (l.length < 100 || !d?.meta?.startAfterId) break;
    after = `&startAfter=${d.meta.startAfter}&startAfterId=${d.meta.startAfterId}`;
  }
  return out;
}
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function stageOptions(tok?: string): Promise<StageOpt[]> {
  const t = tok ?? (await token());
  const pl = await ghl<{ pipelines?: { id: string; stages: { id: string; name: string }[] }[] }>(t, `/opportunities/pipelines?locationId=${LOC}`);
  const st = pl?.pipelines?.find((p) => p.id === SALES)?.stages ?? [];
  const clean = (s: string) => s.replace(/[^\p{L}\p{N} '\-]/gu, "").replace(/\s+/g, " ").trim();
  return [...st.map((s) => ({ id: s.id, name: clean(s.name) })), { id: QS_NOSHOW_STAGE, name: "Quick Start No Show" }];
}

async function clientSets(svc: SupabaseClient, tok: string, stages: StageOpt[]): Promise<ClientSets> {
  const cl: ClientSets = { ids: new Set(), phones: new Set(), emails: new Set(), dq: new Set() };
  for (const id of SET_ASIDE.client) cl.ids.add(id); // clients the team set aside by hand (same list as the Quick Start picture)
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  const clientStages = stages.filter((s) => CLIENT_STAGE_NAMES.includes(norm(s.name)));
  const dqStage = stages.find((s) => norm(s.name) === "disqualified");
  const [cs, won, dq] = await Promise.all([
    Promise.all(clientStages.map((s) => dealsIn(tok, s.id, "all"))),
    Promise.all(stages.filter((s) => s.id !== QS_NOSHOW_STAGE).map((s) => dealsIn(tok, s.id, "won"))),
    dqStage ? dealsIn(tok, dqStage.id) : Promise.resolve([] as D[]),
  ]);
  for (const d of [...cs.flat(), ...won.flat()]) cl.ids.add(d.contactId);
  for (const d of dq) cl.dq.add(d.contactId);
  for (let from = 0; ; from += 1000) {
    const { data } = await svc.from("clients_master").select("data").range(from, from + 999);
    for (const r of data ?? []) {
      const x = r.data as Record<string, unknown>;
      if (x["Contact ID"]) cl.ids.add(String(x["Contact ID"]));
      const ph = phone10(String(x.Phone ?? "")); if (ph) cl.phones.add(ph);
      const em = String(x.Email ?? "").toLowerCase().trim(); if (em) cl.emails.add(em);
    }
    if ((data ?? []).length < 1000) break;
  }
  const { data: onb } = await svc.from("ppa_onboarding").select("contact_id, phone, email, is_test");
  for (const o of onb ?? []) if (!o.is_test) {
    if (o.contact_id) cl.ids.add(o.contact_id);
    const ph = phone10(o.phone); if (ph) cl.phones.add(ph);
    const em = String(o.email ?? "").toLowerCase().trim(); if (em) cl.emails.add(em);
  }
  return cl;
}

/** Who would get the texts, read live from GHL. Changes nothing. */
export async function buildAudience(svc: SupabaseClient, pick: { stageIds: string[]; contactIds: string[] }): Promise<Audience & { contacts: Map<string, Contact> }> {
  const tok = await token();
  const stages = await stageOptions(tok);
  const stageName = new Map(stages.map((s) => [s.id, s.name]));
  const picked = pick.stageIds.filter((id) => stageName.has(id));
  const pickedDq = picked.some((id) => /disqualified/i.test(stageName.get(id) ?? ""));
  const [cl, lists] = await Promise.all([clientSets(svc, tok, stages), Promise.all(picked.map((id) => dealsIn(tok, id)))]);
  const where = new Map<string, string>();
  picked.forEach((id, i) => { for (const d of lists[i]) if (!where.has(d.contactId)) where.set(d.contactId, stageName.get(id)!); });
  for (const id of pick.contactIds) if (!where.has(id)) where.set(id, "Picked by name");
  const ids = [...where.keys()];
  const contacts = new Map<string, Contact>();
  let unread = 0;
  await pool(ids, 10, async (id) => { const c = (await ghl<{ contact?: Contact }>(tok, `/contacts/${id}`))?.contact; if (c) contacts.set(id, { ...c, id }); else unread++; });
  const out: Audience = { checkedAt: new Date().toISOString(), send: [], left: { client: [], stop: [], notInterested: [], noPhone: [], dq: [], test: [] }, unread };
  // read the chats of everyone not already left out: stop words / only "not interested" (owner 304)
  const said = new Map<string, "stop" | "notInterested" | null>();
  await pool(ids.filter((id) => contacts.has(id) && !leftOut(contacts.get(id)!, cl, pickedDq)), 10, async (id) => { said.set(id, await chatSays(tok, id)); });
  const byName = new Set(pick.contactIds);
  for (const id of ids) {
    const c = contacts.get(id); if (!c) continue;
    const sd = said.get(id);
    const k = leftOut(c, cl, pickedDq) ?? (sd === "stop" ? "stop" : sd === "notInterested" && !byName.has(id) ? "notInterested" : null);
    if (k) out.left[k].push({ id, name: nameOf(c) }); else out.send.push({ id, name: nameOf(c), stage: where.get(id)! });
  }
  out.busy = await busyPeople(svc, out.send);
  return { ...out, contacts };
}

/** Which of these people already get other texts now, or are planned for them (rebook / "10 spots"). Reads only. */
async function busyPeople(svc: SupabaseClient, send: { id: string; name: string }[]): Promise<Busy> {
  const { loadQsOutreach } = await import("@/lib/qs-outreach");
  const [{ data: pic }, { data: dor }, runs, qs] = await Promise.all([
    svc.from("app_settings").select("value").eq("key", "qs_picture").maybeSingle(),
    svc.from("app_settings").select("value").eq("key", "daily_outreach").maybeSingle(),
    dbStore(svc).runs("sending"),
    loadQsOutreach(svc).catch(() => null),
  ]);
  const p = (pic?.value ?? {}) as { cache?: Record<string, { ns?: { kind?: string }; path?: unknown }>; groups?: Record<string, string[] | undefined> };
  const sent = ((dor?.value ?? {}) as { sent?: Record<string, unknown> }).sent ?? {};
  const nowWhy = new Map<string, string>(), planWhy = new Map<string, string>();
  for (const [id, c] of Object.entries(p.cache ?? {})) {
    if (c.ns?.kind === "inNow") nowWhy.set(id, "missed-call / missed-demo texts");
    else if (c.path) nowWhy.set(id, "pay-per-appointment offer texts");
  }
  for (const id of Object.keys(sent)) if (!nowWhy.has(id)) nowWhy.set(id, "rebook / \"10 spots\" texts already started");
  const ad = qs?.cards.find((c) => c.key === "after-demo");
  for (const x of ad?.lists.inNow ?? []) if (!nowWhy.has(x.id)) nowWhy.set(x.id, "after-demo texts");
  for (const r of runs) if (r.status === "sending") for (const x of r.people) if (!x.done && !nowWhy.has(x.id)) nowWhy.set(x.id, "another Send texts group");
  const plan: [string, string][] = [["disc", "rebook texts (old missed calls) from 01/05"], ["demo", "rebook texts (old missed demos) from 01/05"], ["g2", "\"10 spots\" texts (paused)"]];
  for (const [g, why] of plan) for (const id of p.groups?.[g] ?? []) if (!sent[id] && !planWhy.has(id)) planWhy.set(id, why);
  const ten = qs?.cards.find((c) => c.key === "t148");
  for (const x of ten?.lists.waiting ?? []) if (!planWhy.has(x.id)) planWhy.set(x.id, "\"10 spots\" texts (paused)");
  const busy: Busy = { now: [], planned: [] };
  for (const x of send) {
    if (nowWhy.has(x.id)) busy.now.push({ id: x.id, name: x.name, why: nowWhy.get(x.id)! });
    else if (planWhy.has(x.id)) busy.planned.push({ id: x.id, name: x.name, why: planWhy.get(x.id)! });
  }
  return busy;
}

/** Find people by name for "add one person". */
export async function findPeople(q: string): Promise<{ id: string; name: string; phone: string }[]> {
  const tok = await token();
  const d = await ghl<{ contacts?: Contact[] }>(tok, `/contacts/search`, { method: "POST", body: JSON.stringify({ locationId: LOC, query: q, pageLimit: 10 }) });
  return (d?.contacts ?? []).map((c) => ({ id: c.id, name: nameOf(c), phone: c.phone ?? "" }));
}

/* ── sending ── */
export type Sender = (tok: string, contactId: string, message: string) => Promise<{ ok: boolean; id?: string; error?: string }>;
export const ghlSend: Sender = async (tok, contactId, message) => {
  const r = await fetch(`${BASE}/conversations/messages`, { method: "POST", headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ type: "SMS", contactId, message }) });
  if (!r.ok) return { ok: false, error: `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}` };
  const j = (await r.json().catch(() => ({}))) as { messageId?: string };
  return { ok: true, id: j.messageId };
};

export function newRun(steps: Step[], people: Pick<RunPerson, "id" | "name" | "first" | "tz">[], by: string, now = Date.now()): Run {
  const at = new Date(now).toISOString();
  return { id: `r${now}`, startedAt: at, startedBy: by, steps, status: "sending", lastSendAt: at, trackedAt: at, people: people.map((p) => ({ ...p, log: [] })) };
}

type Opts = { now?: number; send?: Sender; dry?: boolean; testOnly?: boolean; store?: Store };
const LOCK_MS = 6 * 60_000, SEND_MS = 220_000, CHUNK = 5;

/** Every minute: send the texts that are due, then (every 10 minutes) read delivery and replies.
    testOnly (team tests): sends ONLY to contacts named "Test Ignore", ignores the clock window. */
export async function runOutreach(svc: SupabaseClient, opts: Opts = {}) {
  const store = opts.store ?? dbStore(svc);
  const now = opts.now ?? Date.now();
  const live = (await store.runs("sending")).filter((r) => r.status === "sending");
  const ready = (r: Run) => r.people.filter((p) => !!p.claim || (opts.testOnly || r.test ? nextDue(p, r.steps, now) : mayGoNow(p, r.steps, now)));
  const toSend = live.some((r) => ready(r).length > 0);
  const toTrack = !opts.dry && (await store.runs(trackWindow(now))).length > 0;
  // a run that Stop ended, or where everyone is finished, gets its last status saved
  const toClose = !opts.dry && (await store.runs("sending")).some((r) => r.status === "stopped" || r.people.every((p) => p.done));
  if (!toSend && !toTrack && !toClose) return { sent: 0, note: live.length ? "nobody due now" : "nothing started" };
  if (opts.dry) return sendDue(svc, store, opts, now);
  if (!(await store.lock(LOCK_MS))) return { sent: 0, note: "another run is busy" };
  try {
    const out = toSend || toClose ? await sendDue(svc, store, opts, now) : { sent: 0 };
    const tracked = toTrack ? await trackRuns(store, now) : undefined;
    return { ...out, tracked };
  } finally { await store.unlock(); }
}

async function sendDue(svc: SupabaseClient, store: Store, opts: Opts, now: number) {
  const t0 = Date.now(), clock = () => (opts.now === undefined ? Date.now() : now);
  const send = opts.send ?? ghlSend;
  let sent = 0, checked = 0;
  const log: string[] = [];
  const runs = await store.runs("sending"); // read again: we hold the lock now
  const isQuick = (r: Run, i: number) => i > 0 && !!r.steps[i].afterMin;
  let room = PER_10_MIN - (await store.runs("recent")).flatMap((r) => r.people.flatMap((p) => p.log.filter((s) => !isQuick(r, s.step) && Date.parse(s.at) > now - 10 * 60_000))).length;
  let tok = "", cl: ClientSets | null = null;
  for (const run of runs) {
    if (run.status === "sending") {
      const testRun = !!opts.testOnly || !!run.test;
      const quick = (p: RunPerson) => (isQuick(run, p.log.length) ? 0 : 1);
      const queue = run.people.filter((p) => !!p.claim || (testRun ? nextDue(p, run.steps, now) : mayGoNow(p, run.steps, now))).sort((a, b) => quick(a) - quick(b));
      if (queue.length && !cl) { tok = await token(); cl = await clientSets(svc, tok, await stageOptions(tok)); }
      for (let q = 0; q < queue.length && Date.now() - t0 < SEND_MS; ) {
        // people who must wait for room are skipped, the quick follow-ups still go
        const batch: RunPerson[] = [];
        let r = room;
        while (q < queue.length && batch.length < CHUNK) { const p = queue[q++]; if (p.claim || isQuick(run, p.log.length)) batch.push(p); else if (r > 0) { r--; batch.push(p); } }
        if (!batch.length) break;
        checked += batch.length;
        const go = (await pool(batch, CHUNK, async (p) => ((await check(tok, cl!, run, p, clock(), testRun)) ? p : null))).filter((p): p is RunPerson => !!p);
        if (opts.dry) { for (const p of go) { log.push(`${p.name}: text ${p.log.length + 1}`); sent++; if (!isQuick(run, p.log.length)) room--; } continue; }
        const stop = await store.stopped(run.id);
        if (stop) { Object.assign(run, { status: "stopped", stoppedAt: stop.at, stoppedBy: stop.by }); break; }
        for (const p of go) p.claim = { step: p.log.length, at: new Date(clock()).toISOString() };
        await store.saveRun(run); // saved BEFORE sending
        for (const p of go) {
          const i = p.log.length, at = clock();
          const r2 = await send(tok, p.id, render(run.steps[i].text, p.first, at, p.tz)).catch((e: unknown) => ({ ok: false, id: undefined, error: e instanceof Error ? e.message : "failed", unsure: true }));
          if ("unsure" in r2) continue; // no answer from GHL: the claim stays, next round looks in her chat
          const iso = new Date(at).toISOString();
          delete p.claim;
          p.log.push({ step: i, at: iso, status: r2.ok ? "sent" : "failed", ...(r2.id ? { msgId: r2.id } : {}), ...(r2.error ? { err: r2.error } : {}) });
          run.lastSendAt = iso;
          if (!isQuick(run, i)) room--;
          if (r2.ok) sent++;
          if (!r2.ok) { p.done = "failed"; p.err = r2.error; } else if (p.log.length >= run.steps.length) p.done = "finished";
          if (!opts.send) await new Promise((res) => setTimeout(res, 400));
        }
        await store.saveRun(run);
      }
    }
    if (opts.dry) continue;
    if (run.status === "sending" && run.people.every((p) => p.done)) run.status = "done";
    run.lastRunAt = new Date(now).toISOString();
    await store.saveRun(run);
  }
  return opts.dry ? { sent, checked, note: "dry run: nothing sent or saved", log } : { sent, checked };
}

/** Live check of one person right before a text. true = send it. Marks why not on the person. */
async function check(tok: string, cl: ClientSets, run: Run, p: RunPerson, now: number, testOnly: boolean): Promise<boolean> {
  const c = (await ghl<{ contact?: Contact }>(tok, `/contacts/${p.id}`))?.contact;
  if (!c) return false;
  const isTest = /test ignore/i.test(`${c.firstName ?? ""} ${c.lastName ?? ""}`);
  if (testOnly && !isTest) return false; // a test never texts a real person
  const chat = await readChat(tok, p.id);
  if (!chat) return false;
  if (p.claim) {
    // the last round broke while sending this one: did it go out?
    const { step, at } = p.claim, from = Date.parse(at) - 10_000;
    const want = render(run.steps[step].text, p.first, Date.parse(at), p.tz).trim();
    const hit = chat.find((m) => m.direction === "outbound" && Date.parse(m.dateAdded) >= from && (m.body ?? "").trim() === want);
    delete p.claim;
    if (hit) {
      p.log.push({ step, at: hit.dateAdded, msgId: hit.id, status: statusOf(hit.status) });
      if (p.log.length >= run.steps.length) p.done = "finished";
      return false;
    }
  }
  const k = testOnly ? leftOut({ ...c, id: p.id, firstName: "", lastName: "", contactName: "" }, cl, true) : leftOut({ ...c, id: p.id }, cl, true);
  if (k) { p.done = k === "client" ? "client" : "stop"; return false; }
  if (p.log.length) {
    const ins = chat.filter((m) => m.direction === "inbound" && !/ACTIVITY/.test(m.messageType ?? "") && Date.parse(m.dateAdded) > Date.parse(run.startedAt));
    for (const m of ins) if (WRITTEN.test(m.messageType ?? "")) addReply(p, m.dateAdded, m.body ?? "");
    if (saidInChat(chat) === "stop") { p.done = "stop"; return false; }
    if (ins.length) { p.done = "replied"; return false; }
    // the text before did not arrive: no point in sending the next one
    const last = p.log[p.log.length - 1], m = chat.find((x) => x.id === last.msgId);
    if (m) { last.status = statusOf(m.status); if (m.error) last.err = m.error.slice(0, 160); }
    if (last.status === "failed") { p.done = "failed"; p.err = last.err; return false; }
    const ap = await ghl<{ events?: { appointmentStatus?: string; dateAdded?: string; deleted?: boolean }[] }>(tok, `/contacts/${p.id}/appointments`);
    if (!ap) return false;
    if ((ap.events ?? []).some((e) => !e.deleted && e.appointmentStatus !== "cancelled" && Date.parse(e.dateAdded ?? "") > Date.parse(run.startedAt))) { p.done = "booked"; return false; }
  } else if (saidInChat(chat) === "stop") { p.done = "stop"; return false; }
  p.tz = c.timezone || p.tz;
  return testOnly ? nextDue(p, run.steps, now) : mayGoNow(p, run.steps, now);
}

/* ── tracking: delivered / failed / replied, read from GHL ── */
const TRACK_DAYS = 14;
const trackWindow = (now: number) => ({ trackDue: new Date(now - 9.5 * 60_000).toISOString(), sentAfter: new Date(now - TRACK_DAYS * 86_400_000).toISOString() });

/** All text messages of our account since `from`. null = could not read them all. */
export async function readTexts(from: number): Promise<Msg[] | null> {
  const tok = await token();
  const out: Msg[] = []; let cur = "";
  for (let pg = 0; pg < 80; pg++) {
    const j = await ghl<{ messages?: Msg[]; nextCursor?: string }>(tok, `/conversations/messages/export?locationId=${LOC}&channel=SMS&limit=500&sortBy=createdAt&sortOrder=desc&startDate=${new Date(from).toISOString()}${cur ? `&cursor=${encodeURIComponent(cur)}` : ""}`, undefined, "2021-04-15");
    if (!j) return null;
    out.push(...(j.messages ?? []));
    if (!j.nextCursor) return out;
    cur = j.nextCursor;
  }
  return null;
}

/** Needs the lock. Looks back a day more than the last look, because "delivered" can come late. */
async function trackRuns(store: Store, now: number, only?: string) {
  const runs = only ? [await store.run(only)].filter((r): r is Run => !!r) : await store.runs(trackWindow(now));
  if (!runs.length) return { runs: 0 };
  const from = Math.min(...runs.map((r) => Math.max(Date.parse(r.startedAt), Date.parse(r.trackedAt) - 86_400_000))) - 60_000;
  const msgs = await readTexts(from);
  if (!msgs) return { runs: 0, error: "could not read the messages in GHL" };
  for (const r of runs) {
    applyMessages(r, msgs, (p, step, at) => render(r.steps[step].text, p.first, at, p.tz));
    r.trackedAt = new Date(now).toISOString();
    await store.saveRun(r);
  }
  return { runs: runs.length, texts: msgs.length };
}
/** The "Read again" button. */
export async function trackNow(svc: SupabaseClient, id: string, store: Store = dbStore(svc)): Promise<{ run: Run | null; note?: string }> {
  if (!(await store.lock(LOCK_MS))) return { run: await store.run(id), note: "Texts are going out right now. Try again in a minute." };
  try {
    const r = await trackRuns(store, Date.now(), id);
    return { run: await store.run(id), note: "error" in r ? "Could not read the messages in GHL. Try again." : undefined };
  } finally { await store.unlock(); }
}
