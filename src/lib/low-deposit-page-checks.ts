import type { SupabaseClient } from "@supabase/supabase-js";
import { computeFunnelStats } from "@/lib/onebox-insights";
import type { Check, CheckColor } from "@/lib/low-deposit-checks";

/* 📉 Low deposits → "why is she low?" — her BOOKING PAGE row (owner yes
   12/16/2026, task #91). The 7 page checks the dashboard can already count
   today. Same rules as the lead checks (#87): red / orange / green, grey when
   there is not enough data — never green on a guess.

   Read only: it reads what the booking page already reports (visitors, form
   answers, what each visitor's browser drew, our reads of her Instagram).
   Nothing changes on any page, nothing is sent, no alert is filed.

   Rules kept: a few reviews means "ask happy clients for reviews" — never
   hide reviews. A mark never proposes new page words (copy freeze while
   tests run) and never a higher first price.

   Form fill, pick-a-time and "wrong people" use FIXED red lines (Max
   review 12/16, second read: lines relative to the other studios always
   paint about a quarter of studios red). Chosen from the live V3 studios on
   12/16/2026 (14 days): red = about the worst 1 in 10, orange = about the
   worst 1 in 4. Only her own numbers are counted (no fleet count per load),
   and any failed read throws → grey. Left out: the 6 page checks that need
   more work and any "slow answer at night" mark (owner: no).

   Max review 12/16/2026 — grey, never a guess, when: a read failed; too
   few reviews/feed reports (counted on the reports that EXPECTED the box);
   the Google count is older than 30 days; the Instagram post count did not
   go up (a failed read copies the old count forward, so "same" can be a
   copy); a cut line is 0. Broken pictures count only pictures the page
   still shows, failing for 2+ visitors (same rule as the 🩺 widget check). */

const DAYS = 14;
const RENDER_DAYS = 7;
const MIN_VISITORS = 200; // form fill needs this many visitors
const MIN_LEADS = 30; // pick-a-time needs this many leads
const MIN_DQ_LEADS = 30; // "wrong people" needs this many asked leads
/* Fixed lines. V3 studios 12/16/2026, 14 days:
   form fill (200+ visitors, 61 studios): worst 10% 7.0%, worst 25% 7.9%, middle 9.3%
   pick a time (30+ leads, 43 studios): worst 10% 48.6%, worst 25% 55.7%, middle 60.4%
   turned away: top 10% about 15.6%; red only well above that. */
export const LINES = {
  fill: { red: 0.07, orange: 0.08 },
  pick: { red: 0.48, orange: 0.55 },
  dq: { red: 0.2, orange: 0.15 },
} as const;
const MIN_RENDERS = 10; // page reports needed to say "no box" / visitors for pictures
const MIN_EXPECTED = 5; // reports that expected the reviews box / the feed
const G_MAX_AGE_DAYS = 30; // Google stars/count older than this are not shown

export type PageInput = {
  visitors: number; leads: number; picked: number;
  dqKnown: number; dqTrue: number; dqAsked: boolean;
  statsOk: boolean; rendersOk: boolean; extrasOk: boolean; postsOk: boolean;
  renders: number; renderVisitors: number;
  revExpected: number; revEmpty: number;
  gridExpected: number; gridEmpty: number;
  /* served pictures that failed for 2+ visitors, and how many visitors */
  brokenPics: number; brokenVisitors: number;
  gReviews: { count?: number; rating?: number; at?: string } | null;
  gWidgetOff: boolean; igWidgetOff: boolean;
  posts: { now: number | null; nowWeek: string | null; then: number | null; thenWeek: string | null };
};

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
const usDay = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-"); return `${m}/${d}/${y}`; };

const grey = (key: string, label: string, how: string, value = "Not enough data"): Check => ({ key, label, color: "grey", value, how, group: "page" });
const mk = (key: string, label: string, color: CheckColor, value: string, how: string): Check => ({ key, label, color, value, how, group: "page" });
const READ_FAIL = "The numbers could not be read just now.";

/* Pure: the 7 page checks for one studio. */
export function pageChecks(p: PageInput, now = Date.now()): Check[] {
  const out: Check[] = [];

  /* 1. Visitors who fill the form. */
  const L1 = "Visitors fill the form";
  if (!p.statsOk) out.push(grey("pfill", L1, READ_FAIL, "Not checked"));
  else if (p.visitors < MIN_VISITORS) out.push(grey("pfill", L1, `Only ${p.visitors} visitors in ${DAYS} days (needs ${MIN_VISITORS}).`));
  else {
    const r = p.leads / p.visitors;
    const color: CheckColor = r < LINES.fill.red ? "red" : r < LINES.fill.orange ? "orange" : "green";
    out.push(mk("pfill", L1, color, pct(r), `${p.leads} of ${p.visitors} visitors asked (${DAYS} days). Red under ${pct(LINES.fill.red)}, orange under ${pct(LINES.fill.orange)}.`));
  }

  /* 2. Leads who pick a time. */
  const L2 = "Leads pick a time";
  if (!p.statsOk) out.push(grey("ppick", L2, READ_FAIL, "Not checked"));
  else if (p.leads < MIN_LEADS) out.push(grey("ppick", L2, `Only ${p.leads} leads in ${DAYS} days (needs ${MIN_LEADS}).`));
  else {
    const r = p.picked / p.leads;
    const color: CheckColor = r < LINES.pick.red ? "red" : r < LINES.pick.orange ? "orange" : "green";
    out.push(mk("ppick", L2, color, pct(r), `${p.picked} of ${p.leads} leads picked a time (${DAYS} days). Red under ${pct(LINES.pick.red)}, orange under ${pct(LINES.pick.orange)}.`));
  }

  /* 3. The ad brings the wrong people — share the form turns away. Our own
     form answers only (no ad account is opened). */
  const L3 = "Ad brings the right people";
  if (!p.statsOk) out.push(grey("pdq", L3, READ_FAIL, "Not checked"));
  else if (!p.dqAsked) out.push(grey("pdq", L3, "Her form does not ask the questions that turn people away, so this can't be counted."));
  else if (p.dqKnown < MIN_DQ_LEADS) out.push(grey("pdq", L3, `Only ${p.dqKnown} asked leads in ${DAYS} days (needs ${MIN_DQ_LEADS}).`));
  else {
    const r = p.dqTrue / p.dqKnown;
    const color: CheckColor = r >= LINES.dq.red ? "red" : r >= LINES.dq.orange ? "orange" : "green";
    out.push(mk("pdq", L3, color, `${pct(r)} turned away`, `The form turned away ${p.dqTrue} of ${p.dqKnown} people (${DAYS} days). Red at ${pct(LINES.dq.red)}+, orange at ${pct(LINES.dq.orange)}+. From our own form answers only.`));
  }

  /* 4. Google reviews showing (+ stars and count). Never hide reviews. */
  const L4 = "Google reviews show";
  const g = p.gReviews;
  const gFresh = !!g?.at && g.count != null && now - Date.parse(g.at) <= G_MAX_AGE_DAYS * 86400_000;
  const gInfo = gFresh ? ` Google: ${g!.rating ?? "?"} stars, ${g!.count} reviews (read ${usDay(g!.at!)}).` : "";
  if (!p.rendersOk || !p.extrasOk) out.push(grey("prev", L4, READ_FAIL, "Not checked"));
  else if (p.gWidgetOff) out.push(grey("prev", L4, "The reviews box is turned off on her page on purpose.", "Turned off"));
  else if (p.revExpected === 0) {
    if (p.renders < MIN_RENDERS) out.push(grey("prev", L4, `Only ${p.renders} page reports in ${RENDER_DAYS} days (needs ${MIN_RENDERS}).`));
    else out.push(mk("prev", L4, "orange", "No box", `Her page showed no Google reviews box to ${p.renders} visitors (${RENDER_DAYS} days).${gInfo}`));
  } else if (p.revExpected < MIN_EXPECTED) out.push(grey("prev", L4, `Only ${p.revExpected} visitors reached the reviews box in ${RENDER_DAYS} days (needs ${MIN_EXPECTED}).`));
  else {
    const empty = p.revEmpty / p.revExpected;
    if (empty >= 0.5) out.push(mk("prev", L4, "red", "Empty", `The reviews box was empty for ${p.revEmpty} of ${p.revExpected} visitors (${RENDER_DAYS} days).${gInfo}`));
    else if (empty >= 0.2) out.push(mk("prev", L4, "orange", "Sometimes empty", `The reviews box was empty for ${p.revEmpty} of ${p.revExpected} visitors (${RENDER_DAYS} days).${gInfo}`));
    else if (gFresh && g!.count! < 10) out.push(mk("prev", L4, "orange", `${g!.count} reviews`, `Reviews show, but only ${g!.count} (${g!.rating ?? "?"} stars). Ask happy clients for reviews — never hide them.`));
    else out.push(mk("prev", L4, "green", gFresh ? `${g!.rating ?? "?"}★ · ${g!.count}` : "Shows", `Reviews showed for ${p.revExpected - p.revEmpty} of ${p.revExpected} visitors (${RENDER_DAYS} days).${gInfo}`));
  }

  /* 5. Instagram feed showing (a feed with under 3 pictures counts as not
     shown — same as the 🩺 widget check). */
  const L5 = "Instagram feed shows";
  if (!p.rendersOk || !p.extrasOk) out.push(grey("pig", L5, READ_FAIL, "Not checked"));
  else if (p.igWidgetOff) out.push(grey("pig", L5, "The Instagram feed is turned off on her page on purpose.", "Turned off"));
  else if (p.gridExpected === 0) {
    if (p.renders < MIN_RENDERS) out.push(grey("pig", L5, `Only ${p.renders} page reports in ${RENDER_DAYS} days (needs ${MIN_RENDERS}).`));
    else out.push(mk("pig", L5, "orange", "No feed", `Her page showed no Instagram feed to ${p.renders} visitors (${RENDER_DAYS} days).`));
  } else if (p.gridExpected < MIN_EXPECTED) out.push(grey("pig", L5, `Only ${p.gridExpected} visitors reached the feed in ${RENDER_DAYS} days (needs ${MIN_EXPECTED}).`));
  else {
    const empty = p.gridEmpty / p.gridExpected;
    if (empty >= 0.5) out.push(mk("pig", L5, "red", "Empty", `The feed did not show for ${p.gridEmpty} of ${p.gridExpected} visitors (${RENDER_DAYS} days).`));
    else if (empty >= 0.2) out.push(mk("pig", L5, "orange", "Sometimes empty", `The feed did not show for ${p.gridEmpty} of ${p.gridExpected} visitors (${RENDER_DAYS} days).`));
    else out.push(mk("pig", L5, "green", "Shows", `The feed showed for ${p.gridExpected - p.gridEmpty} of ${p.gridExpected} visitors (${RENDER_DAYS} days).`));
  }

  /* 6. New Instagram posts — from our reads of her Instagram. Only a count
     that went UP is real proof: when a read gets no count, the old count is
     copied forward, so "same as before" may be a copy → grey, never orange. */
  const L6 = "New Instagram posts";
  const ps = p.posts;
  if (!p.postsOk) out.push(grey("pposts", L6, READ_FAIL, "Not checked"));
  else if (p.igWidgetOff) out.push(grey("pposts", L6, "Her feed is turned off on her page.", "Turned off"));
  else if (!ps.now || !ps.then || !ps.nowWeek || !ps.thenWeek) out.push(grey("pposts", L6, "No recent Instagram reads 4+ weeks apart yet."));
  else if (ps.now > ps.then) out.push(mk("pposts", L6, "green", `+${ps.now - ps.then}`, `Her Instagram went from ${ps.then} posts (${usDay(ps.thenWeek)}) to ${ps.now} (${usDay(ps.nowWeek)}).`));
  else out.push(grey("pposts", L6, `Same count (${ps.now}) on ${usDay(ps.thenWeek)} and ${usDay(ps.nowWeek)} — it may be an old count copied forward, so not known.`));

  /* 7. Instagram pictures load — only pictures the page still shows, failing
     for 2+ visitors. Visitors' browsers report broken pictures ONLY for the
     Instagram grid and its profile picture (public/onebox.js), so this says
     nothing about the top photo, result photos or review photos (Max 12/16:
     no green "OK" for pictures it did not check). */
  const L7 = "Instagram pictures load";
  const NOT_COVERED = " Only her Instagram pictures are checked; her top photo, result photos and review photos are not checked yet.";
  if (!p.rendersOk || !p.extrasOk) out.push(grey("pimg", L7, READ_FAIL, "Not checked"));
  else if (p.renderVisitors < MIN_RENDERS) out.push(grey("pimg", L7, `Only ${p.renderVisitors} visitors reported in ${RENDER_DAYS} days (needs ${MIN_RENDERS}).`));
  else if (p.brokenPics > 0) out.push(mk("pimg", L7, "red", "Broken", `${p.brokenPics} Instagram picture(s) on her page did not load for ${p.brokenVisitors} visitors (${RENDER_DAYS} days).${NOT_COVERED}`));
  else out.push(mk("pimg", L7, "green", "Instagram OK", `No Instagram picture on her page failed for 2+ of ${p.renderVisitors} visitors (${RENDER_DAYS} days).${NOT_COVERED}`));
  return out;
}

type RenderRow = { slug: string; visitor_id: string; kind: string; grid_expected: boolean | null; grid_tiles: number | null; rev_expected: boolean | null; rev_cards: number | null; url: string | null };
type Res<T> = { data: T[]; ok: boolean };
async function readAll<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<Res<T>> {
  const data: T[] = [];
  try {
    for (let from = 0; ; from += 1000) {
      const { data: d, error } = await q(from, from + 999);
      if (error) return { data, ok: false };
      data.push(...((d ?? []) as T[]));
      if (!d || d.length < 1000) return { data, ok: true };
    }
  } catch { return { data, ok: false }; }
}

/* Turn-away share per studio. Pure, exported for tests.
   The page turns a lead away when she says she can't travel there
   (commutable "No") or is not serious (seriousness "0-2") — see
   api/onebox/submit. Only "true" is saved, so count only leads who were
   ASKED one of those two questions; a form that asks neither stays grey,
   never a green 0%. A person counts ONCE (same phone, else same browser):
   her newest answer wins. Test names are skipped (Max 12/16). Rows must be
   oldest first. */
export type TurnAwayRow = { id?: number; slug: string; full_name?: string | null; phone?: string | null; visitor_id?: string | null; dq: boolean | null; ser: string | null; com: string | null };
export function turnAwayCounts(rows: TurnAwayRow[]): Map<string, { known: number; yes: number; asked: boolean }> {
  const newest = new Map<string, TurnAwayRow>();
  rows.forEach((r, i) => {
    if (/test/i.test(r.full_name ?? "")) return;
    const p10 = String(r.phone ?? "").replace(/\D/g, "").slice(-10);
    const who = p10.length === 10 ? `p:${p10}` : r.visitor_id ? `v:${r.visitor_id}` : `id:${r.id ?? i}`;
    newest.set(`${r.slug}|${who}`, r);
  });
  const dq = new Map<string, { known: number; yes: number; asked: boolean }>();
  for (const r of newest.values()) {
    const d = dq.get(r.slug) ?? { known: 0, yes: 0, asked: false };
    dq.set(r.slug, d);
    if (r.ser == null && r.com == null && r.dq !== true) continue;
    d.known++; d.asked = true;
    if (r.dq === true) d.yes++;
  }
  return dq;
}

/* Her own visitors / leads / picked (same journey count as Performance)
   + turn-away answers, 14 days. strict: any failed read throws → grey. */
async function ownRows(svc: SupabaseClient, slugs: string[], now: number): Promise<Map<string, { visitors: number; leads: number; picked: number; dqKnown: number; dqTrue: number; dqAsked: boolean }>> {
  const since = new Date(now - DAYS * 86400_000).toISOString();
  const [stats, dqRows] = await Promise.all([
    computeFunnelStats(svc, DAYS, { strict: true, onlySlugs: slugs }),
    readAll<TurnAwayRow>((a, b) => svc.from("onebox_leads").select("id, slug, full_name, phone, visitor_id, dq:answers->disqualified, ser:answers->>seriousness, com:answers->>commutable").in("slug", slugs).gte("created_at", since).order("id").range(a, b)),
  ]);
  if (!dqRows.ok) throw new Error("turn-away answers could not be read");
  const dq = turnAwayCounts(dqRows.data);
  return new Map(stats.map((s) => {
    const d = dq.get(s.slug);
    return [s.slug, { visitors: s.visitors, leads: s.leads, picked: s.picked, dqKnown: d?.known ?? 0, dqTrue: d?.yes ?? 0, dqAsked: !!d?.asked }];
  }));
}

/* Data read for the studios on the list (their own numbers only). */
export async function lowDepositPageChecks(svc: SupabaseClient, slugs: string[], now = Date.now()): Promise<Map<string, Check[]>> {
  const out = new Map<string, Check[]>();
  if (!slugs.length) return out;
  const sinceR = new Date(now - RENDER_DAYS * 86400_000).toISOString();
  const since70d = new Date(now - 70 * 86400_000).toISOString().slice(0, 10);

  const [fleet, renders, clients, hist] = await Promise.all([
    ownRows(svc, slugs, now).catch(() => null),
    readAll<RenderRow>((a, b) => svc.from("onebox_render_reports").select("slug, visitor_id, kind, grid_expected, grid_tiles, rev_expected, rev_cards, url").in("slug", slugs).gte("created_at", sinceR).order("id").range(a, b)),
    readAll<{ slug: string; extras: Record<string, unknown> | null }>((a, b) => svc.from("onebox_clients").select("slug, extras").in("slug", slugs).order("slug").range(a, b)),
    readAll<{ slug: string; taken_at: string; posts_count: number | null }>((a, b) => svc.from("ig_snapshots").select("slug, taken_at, posts_count").in("slug", slugs).gte("taken_at", since70d).order("id").range(a, b)),
  ]);

  const statBy = fleet ?? new Map();
  const extras = new Map(clients.data.map((c) => [c.slug, c.extras ?? {}]));
  const snaps = new Map<string, Array<{ taken_at: string; posts_count: number | null }>>();
  for (const h of hist.data) { const w = snaps.get(h.slug) ?? []; w.push(h); snaps.set(h.slug, w); }

  for (const slug of slugs) {
    const s = statBy.get(slug);
    const rs = renders.data.filter((r) => r.slug === slug);
    const rr = rs.filter((r) => r.kind === "render");
    const ex = extras.get(slug) ?? {};
    const feed = (ex.igFeed ?? {}) as { imgs?: string[]; posts?: Array<{ img?: string }>; profile?: { pic?: string } };
    // A frozen feed shows its saved copies instead (onebox-page igFrozenImgs).
    const frozen = ex.igFrozen ? ((ex.igSnapshot ?? {}) as { imgs?: string[] }).imgs ?? [] : [];
    const g = (ex.gReviews ?? null) as { count?: number; rating?: number; at?: string; reviews?: Array<{ pic?: string }> } | null;
    /* Instagram pictures the page still shows (her feed or its frozen copy,
       and its profile picture) — the only ones browsers report. A failed
       old URL is not her page's problem. */
    const served = new Set([...frozen, ...(feed.imgs ?? []), ...(feed.posts ?? []).map((x) => x.img ?? ""), feed.profile?.pic ?? ""].filter(Boolean));
    const errBy = new Map<string, Set<string>>();
    for (const r of rs) if (r.kind === "imgerr" && r.url && served.has(r.url)) errBy.set(r.url, (errBy.get(r.url) ?? new Set()).add(r.visitor_id));
    const broken = [...errBy.values()].filter((v) => v.size >= 2);
    /* Instagram post count from our own feed reads of her profile (every ~2
       weeks): newest read (≤ 21 days old) vs the newest read 4+ weeks before
       it. NOT ig_feed_history: that weekly count comes from Elfsight, which
       stopped returning post counts in 10/2026, so it stays flat (Alina:
       362 every week while Instagram went 362 → 379). */
    const w = (snaps.get(slug) ?? []).filter((x) => (x.posts_count ?? 0) > 0).sort((a, b) => b.taken_at.localeCompare(a.taken_at));
    const newest = w[0] && now - Date.parse(w[0].taken_at) <= 21 * 86400_000 ? w[0] : null;
    const back = newest ? w.find((x) => Date.parse(newest.taken_at) - Date.parse(x.taken_at) >= 28 * 86400_000) ?? null : null;
    out.set(slug, pageChecks({
      visitors: s?.visitors ?? 0, leads: s?.leads ?? 0, picked: s?.picked ?? 0,
      dqKnown: s?.dqKnown ?? 0, dqTrue: s?.dqTrue ?? 0, dqAsked: !!s?.dqAsked,
      statsOk: !!fleet && !!s, rendersOk: renders.ok, extrasOk: clients.ok, postsOk: hist.ok,
      renders: rr.length, renderVisitors: new Set(rr.map((r) => r.visitor_id)).size,
      revExpected: rr.filter((r) => r.rev_expected).length, revEmpty: rr.filter((r) => r.rev_expected && (r.rev_cards ?? 0) === 0).length,
      gridExpected: rr.filter((r) => r.grid_expected).length, gridEmpty: rr.filter((r) => r.grid_expected && (r.grid_tiles ?? 0) < 3).length,
      brokenPics: broken.length, brokenVisitors: new Set(broken.flatMap((v) => [...v])).size,
      gReviews: g, gWidgetOff: !!ex.gWidgetOff, igWidgetOff: !!ex.igWidgetOff,
      posts: { now: newest?.posts_count ?? null, nowWeek: newest?.taken_at ?? null, then: back?.posts_count ?? null, thenWeek: back?.taken_at ?? null },
    }, now));
  }
  return out;
}
