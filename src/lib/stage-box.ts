import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { AUTOMATIONS, loadQsOutreach, type Msg } from "@/lib/qs-outreach";
import { DO_KEY } from "@/lib/daily-outreach";
import { STATE_KEY as PIC_KEY, type QsPicture, type CacheRow } from "@/lib/qs-picture";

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

// Same words as GHL since 12/28/2026 (owner INBOX 318: only text 1 uses her name).
const NOSHOW_OLD: Msg[] = [
  { day: "5 minutes after", ch: "text", text: "Hi {first name}, we had a call scheduled earlier but you didn't join. Did something come up?" },
  { day: "Right after", ch: "text", text: "Let me know everything's okay, hoping you just got busy." },
  { day: "Day 1", ch: "text", text: "Want me to find you a new time for our call?" },
  { day: "Day 3", ch: "text", text: "Is getting more PMU clients still on your list for {month}?" },
  { day: "Day 6", ch: "text", text: "Something new for {month}: we book PMU clients on your calendar with a deposit, and you only pay us after you get paid. We're looking for 3 PMU artists in {place}. Want me to send you the details?" },
  { day: "Day 9", ch: "text", text: "Should I keep one of the 3 spots in {place} for you?" },
];
const card = (k: string) => AUTOMATIONS.find((a) => a.key === k)!;

export const SERIES: Record<string, Series> = {
  afterDemo: { key: "afterDemo", name: "After-demo texts", approved: true, status: "On", messages: card("after-demo").messages },
  tenSpots: { key: "tenSpots", name: "\"10 spots\" texts", approved: false, status: "Paused", messages: card("t148").messages },
  noShowCall: { key: "noShowCall", name: "Missed-call texts", approved: true, /* owner 12/28/2026 (INBOX 301) */ status: "On", messages: NOSHOW_OLD },
  noShowDemo: { key: "noShowDemo", name: "Missed-demo texts", approved: true, /* owner 12/28/2026 (INBOX 317) */ status: "On", messages: NOSHOW_OLD },
  rebookCall: { key: "rebookCall", name: "Rebook texts (old missed calls)", approved: true, status: "On" /* 150 started 12/28 (owner yes); the rest from 01/07 */, messages: [
    { day: "Day 1", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings On Demand. We missed you on our call a while back. Are you still looking for more PMU clients? Want me to send you a few times for a quick call?" },
    { day: "Day 4", ch: "text", text: "Hey {first name}, just checking back to see if you saw my last text?" },
    { day: "Day 8", ch: "text", text: "Hi {first name}, do you want more PMU clients this month? Just reply YES and I'll send you a few times for a quick call." }, // new words, owner 12/28 (INBOX 302)
  ] },
  rebookDemo: { key: "rebookDemo", name: "Rebook texts (old missed demos)", approved: true, status: "Starts 01/05", messages: [
    { day: "Day 1", ch: "text", text: "Hi {first name}, it's Nicolas from PMU Bookings On Demand. We missed you on your demo call a while back. Still looking to get more PMU clients? Want me to send you a few times to rebook it?" },
    { day: "Day 4", ch: "text", text: "Hey {first name}, just checking back to see if you saw my last text?" },
    { day: "Day 8", ch: "text", text: "Hi {first name}, should I save you a spot on our demo calendar this month? Just reply YES and I'll send you a few times." },
  ] },
  qsNoShow: { key: "qsNoShow", name: "Quick Start no-show texts", approved: true, /* owner 12/29/2026 (INBOX 365) */ status: "On", messages: card("qs-noshow").messages },
};

/** One part of a row: one message series and its numbers. null = we can't count it. */
export type Part = { series: string; inNow: number | null; waiting: number | null; signed: number | null; notSigned: number | null; next?: string };

/* When the next text goes out, in Pacific time (owner 312). Read from each GHL series'
   own wait rules 12/28; per-person exact times are not read (GHL keeps them inside each run). */
const pacDay = (d: string) => new Date(d + "T20:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "2-digit", day: "2-digit", timeZone: "America/Los_Angeles" });
/** Rebook row: who already started (by day) + when the rest start. Pure: tested. */
export function rebookNext(k: "disc" | "demo", sent: Record<string, unknown>, now = Date.now()): string {
  const days = new Map<string, number>();
  for (const v of Object.values(sent)) { const x = v as { d?: string; g?: string }; if (x?.g === k && x.d) days.set(x.d, (days.get(x.d) ?? 0) + 1); }
  const done = [...days.entries()].sort().map(([d, n]) => `${n} started ${pacDay(d)}`).join(", ");
  const rest = nextLine(k === "disc" ? "rebookCall" : "rebookDemo", now)!.replace(/^Next: text 1 starts/, "the rest start");
  return done ? `Next: ${done} (text 1 at 12 PM her time = 9 AM–1 PM Pacific); ${rest}` : nextLine(k === "disc" ? "rebookCall" : "rebookDemo", now)!;
}
export function nextLine(series: string, now = Date.now()): string | undefined {
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const first = (d: string) => (today < d ? pacDay(d) : "next weekday");
  switch (series) {
    case "noShowCall": case "noShowDemo": return "Next: each artist on her own day (1–3 days apart), 6 AM–8:30 PM Pacific (9 AM–8:30 PM her time)";
    case "rebookDemo": return `Next: text 1 starts ${first("2027-01-05")}, 9 AM–1 PM Pacific (12 PM her time, Mon–Fri)`;
    case "rebookCall": return `Next: text 1 starts ${first("2027-01-07")}, 9 AM–1 PM Pacific (12 PM her time, Mon–Fri)`;
    case "tenSpots": return "Next: none, these texts are paused";
    case "qsNoShow": return "Next: time not checked yet";
    case "afterDemo": return "Next: each artist on her own day (1–5 days apart), any hour: this series has no time window";
    default: return undefined;
  }
}
/** Everyone in the stage who is neither getting messages now nor waiting, by reason (owner 303). */
export type Left = { total: number; reasons: { why: string; n: number; names: string[] }[] };
export type Row = { stage: string; people: number; parts: Part[]; left?: Left };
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

// owner 304: two different groups. Stop people are never texted; "not interested" people get nothing until he says so.
const STOP_WHY = "Asked to stop: stop / remove me / wrong number, opted out, do not contact, or texts turned off";
const NOTINT_WHY = "Only said \"not interested\" (no new texts until you decide)";
/** One stage: each deal's person counted once (now / wait / a reason); extra deals of the same person shown as their own reason. */
function splitRow(ds: D[], cls: (id: string) => string, nameOf: (id: string) => string): { now: number; now2: number; wait: number; left: Left } {
  const seen = new Set<string>(); let now = 0, now2 = 0, wait = 0, dup = 0;
  const why = new Map<string, string[]>();
  for (const d of ds) {
    if (seen.has(d.contactId)) { dup++; continue; }
    seen.add(d.contactId);
    const c = cls(d.contactId);
    if (c === "now") now++; else if (c === "now2") now2++; else if (c === "wait") wait++; else why.set(c, [...(why.get(c) ?? []), nameOf(d.contactId) || "(no name)"]);
  }
  const reasons = [...why.entries()].map(([w, names]) => ({ why: w, n: names.length, names: names.slice(0, 100) })).sort((a, b) => b.n - a.n);
  if (dup) reasons.push({ why: "Second deal of the same person (counted once)", n: dup, names: [] });
  return { now, now2, wait, left: { total: reasons.reduce((a, r) => a + r.n, 0), reasons } };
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
  const pic = picRow?.value as (QsPicture & { groups?: { g2?: string[]; demo?: string[]; disc?: string[] }; cache?: Record<string, CacheRow> }) | null;
  const cache = pic?.cache ?? {};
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
  const waitIds = new Set([...(ten.lists.waiting ?? []).map((p) => p.id), ...(pic?.groups?.g2 ?? []).filter((id) => !sent[id])]);

  const rows: Row[] = [];
  const used = new Set<string>();

  // missed calls / demos: the old GHL texts start on the move; the rebook texts (daily job) from 01/05
  // Each person is counted once: getting messages now, waiting, or left out with a reason (owner 303).
  const NS_WHY: Record<string, string> = { stop: STOP_WHY, notInterested: NOTINT_WHY, client: "Client", test: "Test contact", rebooked: "New call already booked" };
  for (const [name, k, s1, s2] of [["discovery no show", "disc", "noShowCall", "rebookCall"], ["demo no show", "demo", "noShowDemo", "rebookDemo"]] as const) {
    const st = byName(name); if (!st) continue;
    const ds = await deals(token, st.id);
    const list = new Set(pic?.groups?.[k] ?? []);
    const split = splitRow(ds, (id) => {
      const kind = cache[id]?.ns?.kind;
      // added by the daily job (or the owner's early start) = in the REBOOK texts, not the old missed-call texts
      if ((sent[id] as { g?: string } | undefined)?.g === k) return "now2";
      if (sent[id] || kind === "inNow") return "now";
      if (list.has(id)) return "wait";
      if (!kind) return "Not read yet (checked on the next refresh)";
      if (kind === "ended" || kind === "never") return "Client (set aside by hand)";
      return NS_WHY[kind] ?? kind;
    }, (id) => cache[id]?.name ?? "");
    used.add(st.id);
    rows.push({ stage: clean(st.name), people: people.get(st.id) ?? ds.length, left: split.left, parts: [
      { series: s1, inNow: split.now, waiting: null, signed: null, notSigned: null },
      { series: s2, inNow: split.now2, waiting: split.wait, signed: null, notSigned: null, next: rebookNext(k, sent, now) },
    ] });
  }
  const G2_WHY: Record<string, string> = {
    client: "Client", pastClient: "Past client", saidStop: STOP_WHY, notInterested: NOTINT_WHY,
    handNo: "Said no (marked by hand)", offered: "Got a pay-per-appointment offer before", handOffered: "Got a pay-per-appointment offer before",
    noUs: "No US or Canada phone", ready: "On the ready list but already added before",
  };
  for (const b of BOX) {
    const ds = boxDeals.filter((d) => d.pipelineStageId === b.id);
    const startedHere = [...started].filter((id) => stageOf.get(id) === b.id);
    const split = splitRow(ds, (id) => {
      if (inNowAd.has(id)) return "now";
      if (waitIds.has(id)) return "wait";
      const g = cache[id]?.g2k;
      if (!g) return "Not read yet (checked on the next refresh)";
      if (g === "stop") { const t = (cache[id]?.tags ?? []).map((x) => x.toLowerCase()); return cache[id]?.blocked || t.includes("ppa opt out") || t.includes("do not contact") ? STOP_WHY : "Disqualified (another deal)"; }
      return G2_WHY[g] ?? g;
    }, (id) => cache[id]?.name ?? "");
    used.add(b.id);
    rows.push({ stage: clean(b.name), people: people.get(b.id) ?? ds.length, left: split.left, parts: [
      { series: "afterDemo", inNow: split.now, waiting: 0, signed: startedHere.filter((id) => signedAd.has(id)).length, notSigned: startedHere.filter((id) => !inNowAd.has(id) && !signedAd.has(id)).length },
      { series: "tenSpots", inNow: 0, waiting: split.wait, signed: null, notSigned: null },
    ] });
  }
  const qsb = byName("quick start booked");
  if (qsb) {
    const ds = await deals(token, qsb.id);
    const split = splitRow(ds, () => "Quick Start call booked: no messages in this stage", (id) => cache[id]?.name ?? "");
    used.add(qsb.id);
    rows.push({ stage: clean(qsb.name), people: people.get(qsb.id) ?? ds.length, parts: [], left: split.left });
  }
  const qsn = await deals(token, QS_NOSHOW_STAGE, "");
  const qsSplit = splitRow(qsn, () => "now", () => "");
  rows.push({ stage: "Quick Start No Show", people: qsn.length, left: qsSplit.left, parts: [{ series: "qsNoShow", inNow: qsSplit.now, waiting: 0, signed: null, notSigned: null }] });

  const other = stages.filter((s) => !used.has(s.id)).map((s) => ({ stage: clean(s.name), people: people.get(s.id) ?? 0 }));
  for (const r of rows) for (const p of r.parts) p.next ??= nextLine(p.series, now);
  return { checkedAt: new Date(now).toISOString(), rows, other, series: SERIES };
}
