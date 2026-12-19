import type { SupabaseClient } from "@supabase/supabase-js";
import { loadNormalRules } from "@/lib/alert-rules";
import { bizKey, depRow, leadPaid, onePerPerson, type DepRow, type PaidLead } from "@/lib/ad-breakdown";

/* 📉 Low deposit studios (owner 12/15/2026, task #76): V3 studios whose
   booking-page leads pay much less than the rest, with the cause we found,
   the fix, who does it and its status. READ ONLY toward the studios: this
   list never changes a studio's account and never sends anything.

   Who is on it (decided by the numbers, every time the page opens):
   - Live V3 studios on the booking page. Left out: Alluring + Yeni
     (protected), paused / not Live, V1, V2.3, form-only, free booking,
     demo/test, b2b.
   - Leads = booking page leads 10–45 days old (old enough to pay; 9 in 10
     pay within a week), one per phone.
   - Paid = the same rule as the Performance tab's ads panel
     (src/lib/ad-breakdown.ts): the page's paid stamp, or a deposit in our
     deposits list at her business with her email or name.
   - JOINS at 40+ leads and under 3 paid per 100. Stays (once we wrote a
     note) until 4 or more per 100, so a studio does not jump in and out
     around one line. Fleet V3 is ~5–6 per 100; the goal is 10.

   Our notes (cause / fix / who / status) live in app_settings, one row per
   studio (key "lowdep:<slug>"), no new table. Until an admin saves a note,
   the 12/15 findings below (Bella's weak-studio report + Dana's recount)
   show as the starting note. "Before → after" shows only when a fix is
   marked done with its date: before = the number on that day, after = only
   leads that came AFTER the fix day (and are 10+ days old). */

export const LOWDEP_PREFIX = "lowdep:";
export const LOWDEP_RULE = { minLeads: 40, minAgeDays: 10, maxAgeDays: 45, joinBelow: 3, leaveAt: 4, afterMinLeads: 20 } as const;
/* 📉 Big drop (owner 12/19/2026, Task 143): studios that were good and fell sharply.
   "now" = leads 3–17 days old (3 days so the newest women had time to pay; 9 in 10 pay within a week),
   "before" = the 28 days before that. Joins when now ≤ half of before, before ≥ 8 per 100,
   20+ leads in each, and the studio had leads 6+ weeks ago (no new studios). A studio whose ads were off
   ($0 a day) at any time in the two periods is left out: that is a pause, not a drop. Paused, Grace and
   not-Live studios are already left out (Live V3 only). A studio on the Low now list shows there only. */
export const DROP_RULE = { lagDays: 3, nowDays: 14, beforeDays: 28, minBefore: 8, maxShare: 0.5, minLeads: 20, liveDays: 42 } as const;
export type DropRow = { slug: string; name: string; before: Count; now: Count };
export const LOWDEP_STATUSES = ["open", "waiting", "done"] as const;
export type LowDepStatus = (typeof LOWDEP_STATUSES)[number];

export type LowDepNote = {
  short: string;          // one line under the name
  cause: string;          // what we found
  fix: string;
  who: string;
  status: LowDepStatus;   // open = we work on it; waiting = needs Netzah's yes; done = fixed
  fixedAt?: string | null; // YYYY-MM-DD, set when marked done
  before?: number | null;  // paid per 100 on the day it was marked done
  updated_by?: string;
  updated_at?: string;
  seeded?: boolean;       // true = starting note from the 12/15 reports, not saved yet
};

export type Count = { leads: number; paid: number; per100: number | null };
export type LowDepRow = { slug: string; name: string; now: Count; after: (Count & { since: string }) | null; note: LowDepNote | null };
export type LowDepList = { rule: typeof LOWDEP_RULE; fleet: Count; studios: number; low: LowDepRow[]; fixed: LowDepRow[]; drop: DropRow[]; dropRule: typeof DROP_RULE; dropWindow: { before: string; from: string; to: string }; countedAt: string; window: { from: string; to: string } };

const PROTECTED = /alluring|\byeni\b/i;
const DAY = 86400_000;
const per100 = (paid: number, leads: number) => (leads > 0 ? Math.round((paid * 1000) / leads) / 10 : null);

/* Starting notes from the 12/15/2026 reports (team/reports/weak-studios-fix-list-12-15.md). */
const SEED: Record<string, Omit<LowDepNote, "status"> & { status?: LowDepStatus }> = {
  "annie-eyelash-permanent-make-up-salon-inc": { short: "Artist takes over by hand", cause: "The artist texts and calls leads herself within minutes and offers a free consult. The AI never gets to ask for the $50.", fix: "Coach call: after her phone talk, she sends our pay link.", who: "Coach" },
  "alina-beauty-pmu": { short: "AI price not the page price", cause: "The AI said $347 in Nov; the page says $297 now. Most leads never reply.", fix: "Make the AI price match the page price.", who: "AI chat person" },
  "basic-beige-brows": { short: "Sends leads to her own website", cause: "Artist says “book through my website” and quotes $650 (page $597). Deposits there are not counted.", fix: "Coach call: use our pay link and one price.", who: "Coach" },
  "helena-brows-and-lips": { short: "AI can’t answer a simple question", cause: "To “do you fix old brows?” the AI said “I don’t have that information”. Artist texts late by hand.", fix: "Add “yes, we do corrections” to her AI info.", who: "AI chat person" },
  "the-aesthetic-couture": { short: "“Out of my price range”", cause: "Many leads say they can’t afford it. Price ($347) matches the page.", fix: "Make sure the AI says payment plans are available.", who: "AI chat person" },
  "blm-cosmetic-artistry-llc": { short: "Booked with no deposit", cause: "Artist answers by hand, quotes $400 + $100 (page $397) and booked a lead for Jan 14 with no deposit.", fix: "Coach call: every booking needs the deposit. Check the AI is on.", who: "Coach + AI chat person" },
  "house-of-elegance-salon": { short: "Calendar closed", cause: "No open times in the next 14 days (checked live 12/15).", fix: "Coach asks the artist to open times.", who: "Coach" },
  "kim-o-kelly-brows": { short: "Artist calls and texts by hand", cause: "The artist calls and texts leads herself, so the AI stays mostly silent. Her pay link was fixed 12/08 and opens fine (checked live 12/15).", fix: "Coach call: let the AI answer and ask for the deposit first.", who: "Coach" },
  "brows-beauty-beyond": { short: "Day-2 photo text fails", cause: "The day-2 text with a photo failed in 6 of 9 chats.", fix: "Remove the photo from her day-2 text.", who: "GHL person" },
  "it-s-preeddy-beauty-services": { short: "Ad problem open since 12/07", cause: "“It’s expensive, I only have $200”. Ad problem alert still open.", fix: "Fix the ad problem.", who: "Ads person" },
  "beauty-techniques-inc": { short: "Sends leads to her own cell", cause: "Artist says “text me at my cell”. A lead asked “when can I book?” and got no answer.", fix: "Coach call: answer hot leads, stop sending them to her cell.", who: "Coach" },
  "body-soul-beautiful": { short: "Ad problem + AI breaks a rule", cause: "Ad problem alert open since 12/13. AI said “I’ve asked the studio”.", fix: "Fix the ad problem first, then the AI words.", who: "Ads person + AI chat person" },
  "malaroy-pmu": { short: "AI gives two prices", cause: "AI said $399 once and $397 once (page $397). Most leads never reply.", fix: "One price, and price first.", who: "AI chat person" },
  "vy-tatlock-beauty-studio": { short: "Daily text limit hit", cause: "Text limit hit 12/11. A lead did not want to pay a deposit online.", fix: "Raise or watch the text limit.", who: "Team" },
};

async function allRows<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

type Studio = { slug: string; name: string; keys: Set<string>; freeBooking: boolean };

export async function listLowDepStudios(svc: SupabaseClient): Promise<Studio[]> {
  const { data, error } = await svc.from("onebox_clients").select("slug, client_name, config, extras").eq("status", "live");
  if (error) throw new Error(error.message);
  const rules = await loadNormalRules(svc);
  const out: Studio[] = [];
  for (const r of (data ?? []) as Array<{ slug: string; client_name: string | null; config: Record<string, unknown> | null; extras: Record<string, unknown> | null }>) {
    const name = r.client_name || r.slug;
    const x = r.extras ?? {};
    if (x.b2b || x.template === "b2b") continue;
    if (/\b(demo|test)\b/i.test(`${name} ${r.slug}`) || PROTECTED.test(`${name} ${r.slug}`)) continue;
    if (x.formOnly === true || x.formOnly === "true") continue;
    if (x.freeBooking) continue;
    const p = rules.program(name);
    if (!p || !/^live$/i.test(p.status.trim()) || !/\bv3\b/i.test(p.version)) continue;
    out.push({ slug: r.slug, name, keys: new Set([name, r.config?.biz].map(bizKey).filter(Boolean)), freeBooking: false });
  }
  return out;
}

export async function readNotes(svc: SupabaseClient): Promise<Map<string, LowDepNote>> {
  const { data, error } = await svc.from("app_settings").select("key, value").like("key", `${LOWDEP_PREFIX}%`);
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as { key: string; value: LowDepNote }[]).map((r) => [r.key.slice(LOWDEP_PREFIX.length), r.value]));
}

export function seedNote(slug: string): LowDepNote | null {
  const s = SEED[slug];
  return s ? { status: "waiting", ...s, seeded: true } : null;
}

function count(leads: (PaidLead & { slug: string })[], deps: DepRow[], st: Studio, from: number, to: number): Count {
  const mine = onePerPerson(leads.filter((l) => l.slug === st.slug && Date.parse(l.created_at) >= from && Date.parse(l.created_at) < to));
  const paid = mine.filter((l) => leadPaid(l, deps, st.freeBooking)).length;
  return { leads: mine.length, paid, per100: per100(paid, mine.length) };
}

export async function lowDepositList(svc: SupabaseClient, now = Date.now()): Promise<LowDepList> {
  const R = LOWDEP_RULE;
  const [studios, notes] = await Promise.all([listLowDepStudios(svc), readNotes(svc)]);
  const to = now - R.minAgeDays * DAY;
  const from = now - R.maxAgeDays * DAY;
  // A done fix may be older than 45 days: read leads from its day on too.
  const fixDays = [...notes.values()].filter((n) => n.status === "done" && n.fixedAt).map((n) => Date.parse(`${n.fixedAt}T00:00:00Z`)).filter(Number.isFinite);
  const D = DROP_RULE;
  const dropTo = now - D.lagDays * DAY, dropFrom = dropTo - D.nowDays * DAY, dropBefore = dropFrom - D.beforeDays * DAY;
  const liveBy = now - D.liveDays * DAY;
  const readFrom = Math.min(from, dropBefore, ...fixDays);
  const slugs = studios.map((s) => s.slug);

  const leads = slugs.length ? await allRows<PaidLead & { slug: string }>((a, b) => svc.from("onebox_leads")
    .select("id, slug, phone, created_at, full_name, answers, paid_at")
    .in("slug", slugs).gte("created_at", new Date(readFrom).toISOString()).lt("created_at", new Date(Math.max(to, dropTo)).toISOString())
    .order("id").range(a, b)) : [];
  const depAll = (await allRows<{ data: Record<string, unknown> }>((a, b) => svc.from("deposits")
    .select("data").gte("synced_at", new Date(readFrom - DAY).toISOString()).order("id").range(a, b))).map((r) => r.data ?? {});

  const fleet = { leads: 0, paid: 0 };
  const low: LowDepRow[] = [];
  const fixed: LowDepRow[] = [];
  const dropAll: DropRow[] = [];
  /* Ads off ($0 a day) at any time in the two periods = a pause, not a drop (Naples 12/02–12/12, Task 143 check). */
  const { data: budgetRows } = await svc.from("funnel_versions").select("slug, changes").in("slug", slugs)
    .gte("saved_at", new Date(dropBefore).toISOString()).lt("saved_at", new Date(dropTo).toISOString());
  const adsOff = new Set(((budgetRows ?? []) as { slug: string; changes: unknown }[])
    .filter((v) => Array.isArray(v.changes) && v.changes.some((c: { key?: string; to?: string; from?: string }) => c?.key === "budget" && (/^\$0\b/.test(c.to ?? "") || /^\$0\b/.test(c.from ?? ""))))
    .map((v) => v.slug));
  const firstLead = new Map<string, number>();
  for (const l of leads) { const t = Date.parse(l.created_at); if (t < (firstLead.get(l.slug) ?? Infinity)) firstLead.set(l.slug, t); }
  for (const st of studios) {
    const deps = depAll.filter((d) => st.keys.has(bizKey(d["Business Name"]))).map(depRow);
    const c = count(leads, deps, st, from, to);
    if ((firstLead.get(st.slug) ?? Infinity) <= liveBy && !adsOff.has(st.slug)) {
      const before = count(leads, deps, st, dropBefore, dropFrom), nowC = count(leads, deps, st, dropFrom, dropTo);
      if (isBigDrop(before, nowC)) dropAll.push({ slug: st.slug, name: st.name, before, now: nowC });
    }
    if (c.leads >= R.minLeads) { fleet.leads += c.leads; fleet.paid += c.paid; }
    const saved = notes.get(st.slug) ?? null;
    if (saved?.status === "done") {
      const since = saved.fixedAt ? Date.parse(`${saved.fixedAt}T00:00:00Z`) : NaN;
      const after = Number.isFinite(since) ? { ...count(leads, deps, st, since, to), since: saved.fixedAt! } : null;
      fixed.push({ slug: st.slug, name: st.name, now: c, after, note: saved });
      continue;
    }
    const isLow = c.leads >= R.minLeads && c.per100 != null && (c.per100 < R.joinBelow || (!!saved && c.per100 < R.leaveAt));
    if (isLow) low.push({ slug: st.slug, name: st.name, now: c, after: null, note: saved ?? seedNote(st.slug) });
  }
  const onLow = new Set(low.map((r) => r.slug));
  const drop = dropAll.filter((r) => !onLow.has(r.slug)).sort((a, b) => ((b.before.per100 ?? 0) - (b.now.per100 ?? 0)) - ((a.before.per100 ?? 0) - (a.now.per100 ?? 0)));
  low.sort((a, b) => (a.now.per100 ?? 0) - (b.now.per100 ?? 0) || b.now.leads - a.now.leads);
  fixed.sort((a, b) => String(b.note?.fixedAt ?? "").localeCompare(String(a.note?.fixedAt ?? "")));
  return {
    rule: R, studios: studios.length, low, fixed, drop, dropRule: D,
    dropWindow: { before: ymd(dropBefore), from: ymd(dropFrom), to: ymd(dropTo) }, countedAt: new Date(now).toISOString(),
    fleet: { ...fleet, per100: per100(fleet.paid, fleet.leads) },
    window: { from: new Date(from).toISOString().slice(0, 10), to: new Date(to).toISOString().slice(0, 10) },
  };
}

const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
export function isBigDrop(before: Count, now: Count, D = DROP_RULE): boolean {
  return before.leads >= D.minLeads && now.leads >= D.minLeads && before.per100 != null && now.per100 != null
    && before.per100 >= D.minBefore && now.per100 <= before.per100 * D.maxShare;
}

export async function saveNote(svc: SupabaseClient, slug: string, note: LowDepNote, by: string): Promise<void> {
  const now = new Date().toISOString();
  const value: LowDepNote = { ...note, seeded: undefined, updated_by: by, updated_at: now };
  delete value.seeded;
  const { error } = await svc.from("app_settings").upsert({ key: `${LOWDEP_PREFIX}${slug}`, value, updated_by: by, updated_at: now });
  if (error) throw new Error(error.message);
}
