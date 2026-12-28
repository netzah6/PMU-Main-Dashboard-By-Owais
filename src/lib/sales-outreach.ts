import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { SET_ASIDE } from "@/lib/qs-picture";

/* Sales tab "Send texts" (owner orders 297 + 298, 12/28/2026): "I will decide who to
   send, which group ... I will manage it from there" / "Yes, add it".
   The owner picks the group (stages or single people) and the texts, can change
   every word, approves the words, and presses Start. Nothing goes out before that.
   Always left out: clients / closed / signed, stop or do-not-contact, no US or Canada
   phone, test names. No "already got an offer" rule (owner dropped it, 297).
   Texts go out from our agency account, Mon–Fri 10 AM–6 PM in her own time zone.
   A text after the first one goes only if she has not replied, booked or stopped. */

export const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
export const STATE_KEY = "sales_outreach";
const SALES = "YA9eFBz6BVKNN8381dbx";
export const QS_NOSHOW_STAGE = "7ca9012d-8905-4488-87b1-52880be7c605"; // Client Journey · Quick Start No Show
const CLIENT_STAGE_NAMES = ["closed paying client", "pay per appointment closed", "closed custom price"];
export const STOP_LABELS = ["ppa opt out", "do not contact", "stop", "opted out"];
export const CLIENT_LABELS = ["client match", "signed"];
export const PER_RUN = 40;

export type Step = { afterDays: number; text: string };
export type Draft = { stageIds: string[]; contactIds: string[]; names?: Record<string, string>; from?: string; steps: Step[]; approved?: { by: string; at: string; key: string } | null; savedAt?: string };
export type Done = "replied" | "booked" | "stop" | "client" | "failed" | "finished" | "stopped";
export type RunPerson = { id: string; name: string; first: string; tz?: string; sent: number; lastAt?: string; done?: Done; err?: string };
export type Run = { id: string; startedAt: string; startedBy: string; steps: Step[]; people: RunPerson[]; status: "sending" | "stopped" | "done"; stoppedAt?: string; stoppedBy?: string; lastRunAt?: string; lastNote?: string };
export type State = { draft: Draft; runs: Run[]; lockUntil?: number };
export type LeftKey = "client" | "stop" | "notInterested" | "noPhone" | "test" | "dq";
/** busy: people in "send" who already get other texts now, or are planned for other texts (owner decides; left out by default). */
export type Busy = { now: { id: string; name: string; why: string }[]; planned: { id: string; name: string; why: string }[] };
export type Audience = { checkedAt: string; send: { id: string; name: string; stage: string }[]; left: Record<LeftKey, { id: string; name: string }[]>; unread: number; busy?: Busy };
/** Who really gets it: everyone in send, minus the busy people when "leave them out" is ticked. */
export function finalSend(a: Pick<Audience, "send" | "busy">, skipBusy: boolean) {
  if (!skipBusy || !a.busy) return a.send;
  const out = new Set([...a.busy.now, ...a.busy.planned].map((p) => p.id));
  return a.send.filter((p) => !out.has(p.id));
}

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
const STOP_WORDS = /\b(stop|unsubscribe|remove me|wrong number|take me off)\b/i;
const WRITTEN = /SMS|EMAIL|Email|FACEBOOK|INSTAGRAM|WHATSAPP/;
export type ChatMsg = { direction?: string; messageType?: string; body?: string };
export function saidInChat(msgs: ChatMsg[]): "stop" | "notInterested" | null {
  const ins = msgs.filter((m) => m.direction === "inbound" && WRITTEN.test(m.messageType ?? "") && (m.body ?? "").trim());
  if (ins.some((m) => STOP_WORDS.test(m.body ?? ""))) return "stop";
  if (ins.some((m) => /not interested/i.test(m.body ?? ""))) return "notInterested";
  return null;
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
export const wordsKey = (steps: Step[]) => JSON.stringify(steps.map((s) => [s.afterDays, s.text.trim()]));
export const isApproved = (d: Draft) => !!d.approved && d.approved.key === wordsKey(d.steps);

/** Mon–Fri, 10 AM to 6 PM in her own time zone (unknown zone: Central). */
export function inWindow(now: number, tz?: string): boolean {
  let zone = tz || "America/Chicago";
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { zone = "America/Chicago"; }
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", hour12: false }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const h = Number(p.hour) % 24;
  return !["Sat", "Sun"].includes(p.weekday) && h >= 10 && h < 18;
}

/** Is her next text due? (does not look at the clock window) */
export function nextDue(p: RunPerson, steps: Step[], now: number): boolean {
  if (p.done || p.sent >= steps.length) return false;
  if (p.sent === 0) return true;
  return now >= Date.parse(p.lastAt ?? "") + steps[p.sent].afterDays * 86_400_000;
}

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

export type StageOpt = { id: string; name: string };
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
  const [{ data: pic }, { data: dor }, st, qs] = await Promise.all([
    svc.from("app_settings").select("value").eq("key", "qs_picture").maybeSingle(),
    svc.from("app_settings").select("value").eq("key", "daily_outreach").maybeSingle(),
    loadState(svc),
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
  for (const r of st.runs) if (r.status === "sending") for (const x of r.people) if (!x.done && !nowWhy.has(x.id)) nowWhy.set(x.id, "another Send texts group");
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

/* ── state ── */
export async function loadState(svc: SupabaseClient): Promise<State> {
  const { data } = await svc.from("app_settings").select("value").eq("key", STATE_KEY).maybeSingle();
  const v = (data?.value as State | null) ?? null;
  return { draft: v?.draft ?? { stageIds: [], contactIds: [], steps: [] }, runs: v?.runs ?? [], lockUntil: v?.lockUntil };
}
export async function saveState(svc: SupabaseClient, st: State) {
  const { error } = await svc.from("app_settings").upsert({ key: STATE_KEY, value: st, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

export type Sender = (tok: string, contactId: string, message: string) => Promise<{ ok: boolean; error?: string }>;
export const ghlSend: Sender = async (tok, contactId, message) => {
  const r = await fetch(`${BASE}/conversations/messages`, { method: "POST", headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ type: "SMS", contactId, message }) });
  return r.ok ? { ok: true } : { ok: false, error: `HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}` };
};

/** Every 10 minutes: send the texts that are due. Re-checks each person live right before. */
/** testOnly (team tests): sends ONLY to contacts named "Test Ignore", ignores the clock window. */
export async function runOutreach(svc: SupabaseClient, opts: { now?: number; send?: Sender; dry?: boolean; testOnly?: boolean } = {}) {
  const now = opts.now ?? Date.now();
  const st = await loadState(svc);
  const live = st.runs.filter((r) => r.status === "sending");
  if (!live.length) return { sent: 0, note: "nothing started" };
  if (!opts.dry && st.lockUntil && st.lockUntil > now) return { sent: 0, note: "another run is busy" };
  if (!opts.dry) { st.lockUntil = now + 8 * 60_000; await saveState(svc, st); }
  const tok = await token();
  const send = opts.send ?? ghlSend;
  const stages = await stageOptions(tok);
  const cl = await clientSets(svc, tok, stages);
  let sent = 0, checked = 0;
  const log: string[] = [];
  for (const run of live) {
    for (const p of run.people) {
      if (sent >= PER_RUN || Date.now() - now > 240_000) break;
      if (!nextDue(p, run.steps, now) || (!opts.testOnly && !inWindow(now, p.tz))) continue;
      checked++;
      const c = (await ghl<{ contact?: Contact }>(tok, `/contacts/${p.id}`))?.contact;
      if (!c) continue;
      const isTest = /test ignore/i.test(`${c.firstName ?? ""} ${c.lastName ?? ""}`);
      if (opts.testOnly && !isTest) continue; // a test never texts a real person
      const k = opts.testOnly ? leftOut({ ...c, id: p.id, firstName: "", lastName: "", contactName: "" }, cl, true) : leftOut({ ...c, id: p.id }, cl, true);
      if (k === "client") { p.done = "client"; continue; }
      if (k) { p.done = "stop"; continue; }
      if ((await chatSays(tok, p.id)) === "stop") { p.done = "stop"; continue; }
      p.tz = c.timezone || p.tz;
      if (!opts.testOnly && !inWindow(now, p.tz)) continue;
      if (p.sent > 0) {
        const since = Date.parse(run.startedAt);
        const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${LOC}&contactId=${p.id}`);
        let replied = false;
        for (const cv of conv?.conversations ?? []) {
          const m = await ghl<{ messages?: { messages?: { direction?: string; dateAdded: string; messageType?: string }[] } }>(tok, `/conversations/${cv.id}/messages?limit=50`);
          if ((m?.messages?.messages ?? []).some((x) => x.direction === "inbound" && Date.parse(x.dateAdded) > since && !/ACTIVITY/.test(x.messageType ?? ""))) replied = true;
        }
        if (replied) { p.done = "replied"; continue; }
        const ap = await ghl<{ events?: { appointmentStatus?: string; dateAdded?: string; deleted?: boolean }[] }>(tok, `/contacts/${p.id}/appointments`);
        if ((ap?.events ?? []).some((e) => !e.deleted && e.appointmentStatus !== "cancelled" && Date.parse(e.dateAdded ?? "") > since)) { p.done = "booked"; continue; }
      }
      const text = render(run.steps[p.sent].text, p.first, now, p.tz);
      if (opts.dry) { log.push(`${p.name}: text ${p.sent + 1}`); sent++; continue; }
      const r = await send(tok, p.id, text);
      if (r.ok) { p.sent++; p.lastAt = new Date(now).toISOString(); sent++; if (p.sent >= run.steps.length) p.done = "finished"; }
      else { p.done = "failed"; p.err = r.error; }
      await new Promise((res) => setTimeout(res, 400));
    }
    if (run.people.every((p) => p.done)) run.status = "done";
    run.lastRunAt = new Date(now).toISOString();
    run.lastNote = `${sent} sent this round`;
  }
  if (opts.dry) return { sent, checked, note: "dry run: nothing sent or saved", log };
  st.lockUntil = 0;
  // keep edits made while we were sending (stop button): re-read and merge only people progress
  const fresh = await loadState(svc);
  for (const run of live) {
    const f = fresh.runs.find((r) => r.id === run.id);
    if (!f) continue;
    f.people = run.people;
    f.lastRunAt = run.lastRunAt; f.lastNote = run.lastNote;
    if (f.status === "sending" && run.status === "done") f.status = "done";
  }
  fresh.lockUntil = 0;
  await saveState(svc, fresh);
  return { sent, checked };
}
