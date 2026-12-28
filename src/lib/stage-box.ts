import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { AUTOMATIONS, loadQsOutreach, type Msg } from "@/lib/qs-outreach";
import { DO_KEY, g2Due, firstSendDay } from "@/lib/daily-outreach";
import { STATE_KEY as PIC_KEY, type QsPicture } from "@/lib/qs-picture";

/* Sales tab "Messages by stage" box (owner order #295, 12/28/2026: "Let's start from
   the basics. I need to see the stages, how many of them we have in each stage, and
   then to which workflow of messages … and the messages … so I can approve them").
   VIEW ONLY: reads GHL, changes nothing, sends nothing.

   Which stage starts which messages was read in GHL on 12/28/2026: the start rules
   of every published automation, plus the daily outreach job. The words were copied
   from the automations the same day. "Approved" = the owner OKed these exact words
   (team/INBOX.md); everything else says NOT approved. */

const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
const SALES = "YA9eFBz6BVKNN8381dbx";
const QS_NOSHOW_STAGE = "7ca9012d-8905-4488-87b1-52880be7c605"; // Client Journey · Quick Start No Show

export type Series = { key: string; name: string; approved: boolean; status: string; messages: Msg[] };

const NOSHOW_OLD: Msg[] = [
  { day: "5 minutes after", ch: "text", text: "{first name} we had a call scheduled in for earlier but you didn't join, did something come up?" },
  { day: "Right after", ch: "text", text: "Let me know everything's okay, hoping you just got busy." },
  { day: "Day 1", ch: "text", text: "{first name}, want me to find you a new time for our call?" },
  { day: "Day 3", ch: "text", text: "{first name}, is getting more PMU clients still on your list for {month}?" },
  { day: "Day 6", ch: "text", text: "{first name}, we have something new for {month}: we book PMU clients on your calendar with a deposit, and you only pay us after you get paid. We're looking for 3 PMU artists in {place}. Want me to send you the details?" },
  { day: "Day 9", ch: "text", text: "{first name}, should I keep one of the 3 spots in {place} for you?" },
];
const card = (k: string) => AUTOMATIONS.find((a) => a.key === k)!;

export const SERIES: Record<string, Series> = {
  afterDemo: { key: "afterDemo", name: "After-demo texts", approved: true, status: "On", messages: card("after-demo").messages },
  tenSpots: { key: "tenSpots", name: "\"10 spots\" texts", approved: false, status: "Paused", messages: card("t148").messages },
  noShowCall: { key: "noShowCall", name: "Missed-call texts", approved: false, status: "On", messages: NOSHOW_OLD },
  noShowDemo: { key: "noShowDemo", name: "Missed-demo texts", approved: false, status: "On", messages: NOSHOW_OLD },
  rebookCall: { key: "rebookCall", name: "Rebook texts (old missed calls)", approved: true, status: "Starts 01/05", messages: [
    { day: "Day 1", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings On Demand. We missed you on our call a while back. Are you still looking for more PMU clients? Want me to send you a few times for a quick call?" },
    { day: "Day 4", ch: "text", text: "Hey {first name}, just checking back to see if you saw my last text?" },
    { day: "Day 8", ch: "text", text: "Hi {first name}, last one from me. Still want more PMU clients this month? Reply YES and I'll send you a few times for a quick call." },
  ] },
  rebookDemo: { key: "rebookDemo", name: "Rebook texts (old missed demos)", approved: true, status: "Starts 01/05", messages: [
    { day: "Day 1", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings On Demand. We missed you on your demo call a while back. Still looking to get more PMU clients? Want me to send you a few times to rebook it?" },
    { day: "Day 4", ch: "text", text: "Hey {first name}, just checking back to see if you saw my last text?" },
    { day: "Day 8", ch: "text", text: "Hi {first name}, should I save you a spot on our demo calendar this month? Just reply YES and I'll send you a few times." },
  ] },
  qsNoShow: { key: "qsNoShow", name: "Quick Start no-show texts", approved: false, status: "On", messages: card("qs-noshow").messages },
};

/** One part of a row: one message series and its numbers. null = we can't count it. */
export type Part = { series: string; inNow: number | null; waiting: number | null; signed: number | null; notSigned: number | null };
export type Row = { stage: string; people: number; parts: Part[] };
export type StageBox = { checkedAt: string; rows: Row[]; other: { stage: string; people: number }[]; series: Record<string, Series> };

async function ghl<T>(tok: string, path: string): Promise<T | null> {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28" }, cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      if ([400, 401, 403, 404, 422].includes(r.status)) return null;
      await new Promise((res) => setTimeout(res, (r.status === 429 ? 3000 : 700) * (i + 1)));
    } catch { await new Promise((res) => setTimeout(res, 700 * (i + 1))); }
  }
  return null;
}

type D = { contactId: string; pipelineStageId: string; lastStageChangeAt?: string; createdAt?: string };
async function deals(tok: string, stageId: string, pipe = SALES): Promise<D[]> {
  const out: D[] = []; let after = "";
  for (let pg = 0; pg < 80; pg++) {
    const d = await ghl<{ opportunities?: D[]; meta?: { startAfter?: number; startAfterId?: string } }>(tok, `/opportunities/search?location_id=${LOC}${pipe ? `&pipeline_id=${pipe}` : ""}&pipeline_stage_id=${stageId}&status=open&limit=100${after}`);
    const l = d?.opportunities ?? []; out.push(...l);
    if (l.length < 100 || !d?.meta?.startAfterId) break;
    after = `&startAfter=${d.meta.startAfter}&startAfterId=${d.meta.startAfterId}`;
  }
  return out;
}
async function countIn(tok: string, stageId: string): Promise<number> {
  const d = await ghl<{ meta?: { total?: number } }>(tok, `/opportunities/search?location_id=${LOC}&pipeline_id=${SALES}&pipeline_stage_id=${stageId}&status=open&limit=1`);
  return d?.meta?.total ?? 0;
}

const clean = (s: string) => s.replace(/[^\p{L}\p{N} '\-]/gu, "").replace(/\s+/g, " ").trim();
const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();

export async function loadStageBox(svc: SupabaseClient, now = Date.now()): Promise<StageBox> {
  const { token, error } = await getAppLocationToken(LOC, true);
  if (!token) throw new Error(error ?? "no GHL token");
  const pl = await ghl<{ pipelines?: { id: string; stages: { id: string; name: string }[] }[] }>(token, `/opportunities/pipelines?locationId=${LOC}`);
  const stages = pl?.pipelines?.find((p) => p.id === SALES)?.stages ?? [];
  if (!stages.length) throw new Error("Could not read the sales stages from GHL.");
  const byName = (n: string) => stages.find((s) => norm(s.name) === n);

  const [counts, qs, { data: picRow }, { data: doRow }] = await Promise.all([
    Promise.all(stages.map((s) => countIn(token, s.id))),
    loadQsOutreach(svc, now),
    svc.from("app_settings").select("value").eq("key", PIC_KEY).maybeSingle(),
    svc.from("app_settings").select("value").eq("key", DO_KEY).maybeSingle(),
  ]);
  const people = new Map(stages.map((s, i) => [s.id, counts[i]]));
  const pic = picRow?.value as (QsPicture & { groups?: { g2?: string[]; g2Back?: { id: string; from: string }[]; demo?: string[]; disc?: string[] } }) | null;
  const sent = ((doRow?.value as { sent?: Record<string, unknown> } | null)?.sent) ?? {};

  // after the demo: who is in which box, who came in since the new texts started (12/24)
  const BOX = ["showed didn t close", "didn t close follow up messages", "don t have money"].map(byName).filter(Boolean) as { id: string; name: string }[];
  const boxDeals = (await Promise.all(BOX.map((b) => deals(token, b.id)))).flat();
  const stageOf = new Map<string, string>();
  for (const d of boxDeals) if (!stageOf.has(d.contactId)) stageOf.set(d.contactId, d.pipelineStageId);
  const ad = qs.cards.find((c) => c.key === "after-demo")!;
  const started = new Set((ad.lists.started ?? []).map((p) => p.id));
  const inNowAd = new Set((ad.lists.inNow ?? []).map((p) => p.id));
  const signedAd = new Set((ad.lists.booked ?? []).map((p) => p.id));
  const ten = qs.cards.find((c) => c.key === "t148")!;
  const waitIds = new Set([...(ten.lists.waiting ?? []).map((p) => p.id), ...g2Due({ g2: pic?.groups?.g2 ?? [], g2Back: pic?.groups?.g2Back }, firstSendDay(now)).filter((id) => !sent[id])]);

  const rows: Row[] = [];
  const used = new Set<string>();
  const add = (s: { id: string; name: string } | undefined, parts: Part[]) => { if (!s) return; used.add(s.id); rows.push({ stage: clean(s.name), people: people.get(s.id) ?? 0, parts }); };

  // missed calls / demos: the old GHL texts start on the move; the rebook texts (daily job) from 01/05
  const ns = pic?.noshow;
  const nsWait = (k: "demo" | "disc") => (pic?.groups?.[k] ?? []).filter((id) => !sent[id]).length;
  add(byName("discovery no show"), [
    { series: "noShowCall", inNow: ns?.disc.inNow ?? null, waiting: null, signed: null, notSigned: null },
    { series: "rebookCall", inNow: 0, waiting: nsWait("disc"), signed: null, notSigned: null },
  ]);
  add(byName("demo no show"), [
    { series: "noShowDemo", inNow: ns?.demo.inNow ?? null, waiting: null, signed: null, notSigned: null },
    { series: "rebookDemo", inNow: 0, waiting: nsWait("demo"), signed: null, notSigned: null },
  ]);
  for (const b of BOX) {
    const here = (set: Set<string>) => [...set].filter((id) => stageOf.get(id) === b.id).length;
    const startedHere = [...started].filter((id) => stageOf.get(id) === b.id);
    add(b, [
      { series: "afterDemo", inNow: here(inNowAd), waiting: 0, signed: startedHere.filter((id) => signedAd.has(id)).length, notSigned: startedHere.filter((id) => !inNowAd.has(id) && !signedAd.has(id)).length },
      { series: "tenSpots", inNow: 0, waiting: here(waitIds), signed: null, notSigned: null },
    ]);
  }
  add(byName("quick start booked"), []);
  const qsn = await deals(token, QS_NOSHOW_STAGE, "");
  rows.push({ stage: "Quick Start No Show", people: qsn.length, parts: [{ series: "qsNoShow", inNow: qsn.length, waiting: 0, signed: null, notSigned: null }] });

  const other = stages.filter((s) => !used.has(s.id)).map((s) => ({ stage: clean(s.name), people: people.get(s.id) ?? 0 }));
  return { checkedAt: new Date(now).toISOString(), rows, other, series: SERIES };
}
