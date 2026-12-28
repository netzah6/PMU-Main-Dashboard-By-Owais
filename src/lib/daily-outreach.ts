import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";

/* Daily artist outreach (owner 12/23/2026, typed in Ben's chat: "build the daily
   outreach to start Monday 01/04: 120 a day, Monday to Friday, with the #148
   texts"). Every weekday morning this adds artists to ready-made GHL automations.
   The automations hold each text until her own 12 PM (Mon–Fri) and stop when she
   replies, books, opts out or closes; they send the words, this file only picks.

   Mon 01/04 = round 1: the 12/23 "#135" artists (label "t135 text 1 sent"),
   minus anyone who replied, booked or said stop (owner INBOX #150).
   From Tue 01/05: up to 120 a day, in the owner's order (INBOX #142/#146):
     1. had a demo, did not sign, ready        → #148 offer (4 texts)
     2. missed the demo, follow-up ended/never → rebook demo (3 texts)
     3. missed the first call, ended/never     → rebook call (3 texts)
   Past clients and the long series are NOT picked here yet (hand list, owner's call).
   Nobody is picked twice in 60 days. Each person is re-read live before adding. */

type Svc = SupabaseClient;
const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
export const DO_KEY = "daily_outreach";
export const START = "2027-01-04";
export const PER_DAY = 120;
export const REST_DAYS = 60;
export type Group = "round1" | "g2" | "demo" | "disc";
export const WORKFLOW: Record<Group, string> = {
  round1: "c5e7d2dd-953d-4526-b244-bdb154bbff55", // #148 PPA 10-spots round (Nicolas)
  g2: "c5e7d2dd-953d-4526-b244-bdb154bbff55",
  demo: "f304ccd0-60b8-439c-8587-cdc7a7c9a8bc", // Outreach rebook: missed demo
  disc: "534ffc67-80b5-4de3-9be4-1875d4b0b66e", // Outreach rebook: missed discovery call
};
const ROUND1_LABEL = "t135 text 1 sent";
const ROUND1_SENT_AT = "2026-12-23T20:30:00Z";
/** Labels that mean: do not add her. */
export const STOP_LABELS = ["quick start booked", "ppa opt out", "do not contact", "client match", "noshow demo ai", "noshow disc ai", "resched demo ai", "t148 text 1 sent", "rb demo text 1 sent", "rb disc text 1 sent"];

export type DayLog = { added: number; byGroup: Partial<Record<Group, number>>; skipped: number; failed: number; at: string };
export type DoState = { sent: Record<string, { d: string; g: Group }>; days: Record<string, DayLog>; paused?: boolean; lastRun?: string; lastNote?: string };
/** g2Back: offered before, but the last offer is more than 30 days old on the send day
    (owner 12/28/2026, INBOX 296): she comes back from day `from` (Pacific date). */
export type DoGroups = { at: string; g2: string[]; demo: string[]; disc: string[]; g2Back?: { id: string; from: string }[] };
/** Everyone the "10 spots" texts may go to on `today`: the ready list + the ones back after 30 days. */
/** The first day the "10 spots" texts can go out: today, or the start day if that is later (Pacific). */
export const firstSendDay = (now = Date.now()) => { const t = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }); return t > START ? t : START; };
export const g2Due = (groups: Pick<DoGroups, "g2" | "g2Back">, today: string): string[] => [...groups.g2, ...(groups.g2Back ?? []).filter((b) => b.from <= today).map((b) => b.id)];

/** Pacific calendar day + weekday (0 = Sun). Pure: tested. */
export function ptDay(now: number): { date: string; dow: number } {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(new Date(now));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday")) };
}

/** Why today is not a send day (null = send). Pure: tested. */
export function dayBlock(today: { date: string; dow: number }, st: DoState): string | null {
  if (st.paused) return "paused";
  if (today.date < START) return `starts ${START}`;
  if (today.dow === 0 || today.dow === 6) return "weekend";
  return null;
}

/** Who to try today, in order, nobody twice in 60 days. Pure: tested. */
export function candidates(groups: DoGroups, st: DoState, today: string): { id: string; g: Group }[] {
  const restFrom = new Date(Date.parse(today + "T12:00:00Z") - REST_DAYS * 86_400_000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const out: { id: string; g: Group }[] = [];
  for (const g of ["g2", "demo", "disc"] as const)
    for (const id of g === "g2" ? g2Due(groups, today) : groups[g]) {
      if (seen.has(id)) continue;
      seen.add(id);
      const s = st.sent[id];
      if (s && s.d > restFrom) continue;
      out.push({ id, g });
    }
  return out;
}

type Contact = { firstName?: string; lastName?: string; phone?: string; tags?: string[]; dnd?: boolean; dndSettings?: Record<string, { status?: string } | undefined> };
/** Can she get a text from us now? Pure: tested. */
export function okToAdd(c: Contact, g: Group): boolean {
  const tags = (c.tags ?? []).map((t) => t.toLowerCase());
  if (c.dnd || Object.values(c.dndSettings ?? {}).some((v) => ["active", "permanent"].includes((v?.status ?? "").toLowerCase()))) return false;
  if (/\btest\b/i.test(`${c.firstName ?? ""} ${c.lastName ?? ""}`)) return false;
  if (!/^\+1\d{10}$/.test(c.phone ?? "")) return false;
  if (STOP_LABELS.some((t) => tags.includes(t))) return false;
  if (g !== "round1" && (tags.includes("ppa ai on") || tags.includes(ROUND1_LABEL))) return false;
  return true;
}

async function ghl<T>(tok: string, path: string, init?: RequestInit): Promise<{ ok: boolean; data: T | null }> {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" }, cache: "no-store" });
      if (r.ok) return { ok: true, data: (await r.json().catch(() => null)) as T };
      if ([400, 401, 403, 404, 422].includes(r.status)) return { ok: false, data: null };
      await new Promise((res) => setTimeout(res, (r.status === 429 ? 3000 : 700) * (i + 1)));
    } catch { await new Promise((res) => setTimeout(res, 700 * (i + 1))); }
  }
  return { ok: false, data: null };
}

async function loadState(svc: Svc): Promise<DoState> {
  const { data } = await svc.from("app_settings").select("value").eq("key", DO_KEY).maybeSingle();
  const v = (data?.value ?? {}) as Partial<DoState>;
  return { sent: v.sent ?? {}, days: v.days ?? {}, paused: v.paused, lastRun: v.lastRun, lastNote: v.lastNote };
}

export async function runDailyOutreach(svc: Svc, opts: { now?: number; dry?: boolean; budgetMs?: number } = {}) {
  const now = opts.now ?? Date.now();
  const deadline = Date.now() + (opts.budgetMs ?? 240_000);
  const st = await loadState(svc);
  const today = ptDay(now);
  const block = dayBlock(today, st);
  const save = async (note: string) => { st.lastRun = new Date(now).toISOString(); st.lastNote = note; if (!opts.dry) await svc.from("app_settings").upsert({ key: DO_KEY, value: st, updated_at: new Date().toISOString() }); };
  if (block) { await save(`no send: ${block}`); return { today: today.date, sent: 0, note: block }; }
  const day: DayLog = st.days[today.date] ?? { added: 0, byGroup: {}, skipped: 0, failed: 0, at: "" };
  const round1 = today.date === START;
  const target = round1 ? 500 : PER_DAY;
  if (day.added >= target) return { today: today.date, sent: 0, note: "already done today" };

  const { token, error } = await getAppLocationToken(LOC, true);
  if (!token) throw new Error(error ?? "no GHL token");

  // Safety (owner #293, 12/28): only add people to an automation that is published in GHL.
  // A paused (draft) one keeps its people for later: they are not marked as used.
  const wl = await ghl<{ workflows?: { id: string; status?: string }[] }>(token, `/workflows/?locationId=${LOC}`);
  if (!wl.ok) { await save("no send: could not read the automations in GHL"); return { today: today.date, sent: 0, note: "automations not read" }; }
  const live = new Set((wl.data?.workflows ?? []).filter((w) => w.status === "published").map((w) => w.id));
  const off = (g: Group) => !live.has(WORKFLOW[g]);
  if (round1 && off("round1")) { await save("no send: the 10 spots automation is not published"); return { today: today.date, sent: 0, note: "10 spots paused" }; }

  let list: { id: string; g: Group }[] = [];
  if (round1) {
    for (let page = 1; page <= 5; page++) {
      const r = await ghl<{ contacts?: { id: string }[] }>(token, "/contacts/search", { method: "POST", body: JSON.stringify({ locationId: LOC, page, pageLimit: 100, filters: [{ field: "tags", operator: "contains", value: ROUND1_LABEL }] }) });
      for (const c of r.data?.contacts ?? []) if (!st.sent[c.id]) list.push({ id: c.id, g: "round1" });
      if ((r.data?.contacts ?? []).length < 100) break;
    }
  } else {
    const { data } = await svc.from("app_settings").select("value").eq("key", "qs_picture").maybeSingle();
    const groups = (data?.value as { groups?: DoGroups } | null)?.groups;
    if (!groups) { await save("no groups yet (Quick Start picture not run)"); return { today: today.date, sent: 0, note: "no groups" }; }
    list = candidates(groups, st, today.date).filter((p) => !off(p.g));
  }

  const picked: { id: string; g: Group }[] = [];
  for (const p of list) {
    if (day.added + picked.length >= target || Date.now() > deadline) break;
    const c = (await ghl<{ contact?: Contact }>(token, `/contacts/${p.id}`)).data?.contact;
    if (!c || !okToAdd(c, p.g)) { day.skipped++; continue; }
    if (p.g === "round1") {
      // she replied since 12/23, or booked: not in round 1
      const conv = await ghl<{ conversations?: { id: string }[] }>(token, `/conversations/search?locationId=${LOC}&contactId=${p.id}`);
      let replied = false;
      for (const cv of conv.data?.conversations ?? []) {
        const m = await ghl<{ messages?: { messages?: { direction?: string; dateAdded: string }[] } }>(token, `/conversations/${cv.id}/messages?limit=50`);
        if ((m.data?.messages?.messages ?? []).some((x) => x.direction === "inbound" && x.dateAdded > ROUND1_SENT_AT)) replied = true;
      }
      if (replied) { day.skipped++; continue; }
    }
    picked.push(p);
  }
  if (opts.dry) return { today: today.date, sent: 0, note: `dry: would add ${picked.length}`, byGroup: picked.reduce((a, p) => ({ ...a, [p.g]: (a[p.g] ?? 0) + 1 }), {} as Record<string, number>) };

  for (const p of picked) {
    const r = await ghl<unknown>(token, `/contacts/${p.id}/workflow/${WORKFLOW[p.g]}`, { method: "POST", body: "{}" });
    if (!r.ok) { day.failed++; continue; }
    st.sent[p.id] = { d: today.date, g: p.g };
    day.added++;
    day.byGroup[p.g] = (day.byGroup[p.g] ?? 0) + 1;
  }
  day.at = new Date(now).toISOString();
  st.days[today.date] = day;
  await save(`added ${day.added}`);
  return { today: today.date, sent: day.added, note: `added ${day.added}`, byGroup: day.byGroup };
}

export type DailyOutreachLine = { start: string; perDay: number; paused: boolean; today: string; todayAdded: number; total: number; byGroup: Partial<Record<Group, number>>; lastRun?: string; lastNote?: string };
export async function loadDailyOutreach(svc: Svc, now = Date.now()): Promise<DailyOutreachLine> {
  const st = await loadState(svc);
  const today = ptDay(now).date;
  const byGroup: Partial<Record<Group, number>> = {};
  for (const s of Object.values(st.sent)) byGroup[s.g] = (byGroup[s.g] ?? 0) + 1;
  return { start: START, perDay: PER_DAY, paused: !!st.paused, today, todayAdded: st.days[today]?.added ?? 0, total: Object.keys(st.sent).length, byGroup, lastRun: st.lastRun, lastNote: st.lastNote };
}
