import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { fetchWithBackoff } from "@/lib/ghl-conversations";
import { loadDaily } from "@/lib/funnel-timeline";
import { addDays, budgetWords, pacificDay, sumDays, type DayCounts } from "@/lib/funnel-timeline-view";

/** 14 days before a change vs. up to 14 days after it (shorter when the change is recent). */
function changeWindows(days: Record<string, DayCounts>, changeDay: string, today: string): { before: DayCounts; after: DayCounts; afterDays: number } | null {
  const afterEnd = [addDays(changeDay, 14), addDays(today, -1)].sort()[0];
  const afterDays = Math.round((Date.parse(`${afterEnd}T00:00:00Z`) - Date.parse(`${changeDay}T00:00:00Z`)) / 86_400_000);
  if (afterDays < 1) return null;
  return { before: sumDays(days, addDays(changeDay, -14), addDays(changeDay, -1)), after: sumDays(days, addDays(changeDay, 1), afterEnd), afterDays };
}
import {
  attachWho, calState, diffAi, diffCalendars, diffFlows, flowState, hashOf, norm, pageMark, weekly,
  type AiState, type CalState, type FlowState, type Item, type Mark, type PageChange,
} from "@/lib/account-changes-core";

/* Task 133 (owner 12/18/2026): "type the name of the client ... show me any
   changes that we did on her account ... clean and simple ... in what date and
   time". Team dashboard only (Funnels → Timeline), never the client app.

   Sources, all REAL records (no guessed marks):
     - booking page versions (funnel_versions, every 6 h since 11/05/2026)
     - who saved the page from the dashboard (account_changes 'page_edit', from this build)
     - ads on/off + budget from the dashboard (fb_campaign_switch_log, since 12/15/2026)
     - pause dates (campaign_pauses, since 12/16/2026)
     - team notes on the funnel (funnel_notes)
     - once a day from this build: her AI (CloseBot check), calendars, automations */

type Svc = SupabaseClient;
const GHL = "https://services.leadconnectorhq.com";

/* ── Who saved a page (called by the dashboard's save actions) ─────────────── */
export async function recordPageEdit(svc: Svc, p: { slug: string; locationId: string | null; who: string | null; title: string; items?: Item[] }): Promise<void> {
  try {
    await svc.from("account_changes").insert({
      slug: p.slug, location_id: p.locationId, kind: "page_edit", at: new Date().toISOString(), at_from: null,
      title: p.title.slice(0, 200), items: (p.items ?? []).slice(0, 40), who: p.who,
    });
  } catch { /* bookkeeping never blocks a save */ }
}

/* ── Daily: AI, calendars, automations ─────────────────────────────────────── */
async function ghlJson<T>(url: string, token: string, version: string): Promise<T | null> {
  const r = await fetchWithBackoff(url, { headers: { Authorization: `Bearer ${token}`, Version: version, Accept: "application/json" } }).catch(() => null);
  if (!r || !r.ok) return null;
  return (await r.json().catch(() => null)) as T | null;
}

type Snap = { hash: string; state: unknown; taken_at: string };
export type SnapshotRun = { studios: number; checked: number; changes: number; baselines: number; failed: string[] };

/** One pass over every live studio. The first time a studio/kind is seen it
 *  is only stored (where recording starts); after that each difference
 *  becomes one change row with the window it happened in. */
export async function runSnapshots(svc: Svc, opts: { dry?: boolean; only?: string } = {}): Promise<SnapshotRun> {
  const out: SnapshotRun = { studios: 0, checked: 0, changes: 0, baselines: 0, failed: [] };
  const { data: funnels, error } = await svc.from("onebox_clients").select("slug, location_id, status").eq("status", "live");
  if (error) throw new Error(error.message);
  const byLoc = new Map<string, string>();
  for (const f of (funnels ?? []) as Array<{ slug: string; location_id: string | null }>) if (f.location_id && !byLoc.has(f.location_id)) byLoc.set(f.location_id, f.slug);
  if (opts.only) for (const k of [...byLoc.keys()]) if (k !== opts.only && byLoc.get(k) !== opts.only) byLoc.delete(k);
  out.studios = byLoc.size;

  const { data: snaps } = await svc.from("account_snapshots").select("location_id, kind, hash, state, taken_at").in("location_id", [...byLoc.keys()]);
  const prev = new Map<string, Snap>();
  for (const s of (snaps ?? []) as Array<Snap & { location_id: string; kind: string }>) prev.set(`${s.location_id}|${s.kind}`, s);

  const { data: cb } = await svc.from("app_settings").select("value").eq("key", "closebot_clients").maybeSingle();
  const cbVal = (cb?.value ?? null) as { at?: string; clients?: Array<{ loc: string | null; s: string; a: string[] }> } | null;
  const aiByLoc = new Map<string, AiState>();
  for (const c of cbVal?.clients ?? []) if (c.loc) aiByLoc.set(c.loc, { s: c.s, a: [...(c.a ?? [])].sort() });
  const aiAt = cbVal?.at ?? new Date().toISOString();

  const now = new Date().toISOString();
  const save = async (loc: string, slug: string, kind: "ai" | "calendar" | "automation", state: unknown, diff: (p: unknown) => { items: Item[]; at?: string | null }, seenAt = now) => {
    out.checked++;
    const h = hashOf(state);
    const p = prev.get(`${loc}|${kind}`);
    if (p && p.hash === h) return;
    if (p) {
      const d = diff(p.state);
      if (d.items.length) {
        out.changes++;
        const exact = d.at && d.at > p.taken_at && d.at <= seenAt ? d.at : null;
        const title = kind === "ai" ? "AI changed" : kind === "calendar" ? "Calendar changed" : "Automations changed";
        if (!opts.dry) await svc.from("account_changes").insert({ location_id: loc, slug, kind, at: exact ?? seenAt, at_from: exact ? null : p.taken_at, title, items: d.items.slice(0, 40), who: null });
      }
    } else out.baselines++;
    if (!opts.dry) await svc.from("account_snapshots").upsert({ location_id: loc, kind, hash: h, state, taken_at: seenAt }, { onConflict: "location_id,kind" });
  };

  const locs = [...byLoc.entries()];
  let i = 0;
  const worker = async () => {
    while (i < locs.length) {
      const [loc, slug] = locs[i++];
      try {
        const ai = aiByLoc.get(loc);
        if (ai) await save(loc, slug, "ai", ai, (p) => ({ items: diffAi(p as AiState, ai) }), aiAt);
        const tok = await getAppLocationToken(loc);
        if (!tok.token) { out.failed.push(`${slug}: no token`); continue; }
        const cj = await ghlJson<{ calendars?: Record<string, unknown>[] }>(`${GHL}/calendars/?locationId=${encodeURIComponent(loc)}`, tok.token, "2021-04-15");
        if (cj) { const st = calState((cj.calendars ?? []) as Parameters<typeof calState>[0]); await save(loc, slug, "calendar", st, (p) => ({ items: diffCalendars(p as CalState, st) })); }
        else out.failed.push(`${slug}: calendars not read`);
        const wj = await ghlJson<{ workflows?: Array<Record<string, unknown>> }>(`${GHL}/workflows/?locationId=${encodeURIComponent(loc)}`, tok.token, "2021-07-28");
        if (wj) { const st = flowState((wj.workflows ?? []) as Parameters<typeof flowState>[0]); await save(loc, slug, "automation", st, (p) => { const d = diffFlows(p as FlowState, st); return { items: d.items, at: d.latest }; }); }
        else out.failed.push(`${slug}: automations not read`);
      } catch (e) { out.failed.push(`${slug}: ${e instanceof Error ? e.message : String(e)}`); }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

/* ── The studio timeline (Funnels → Timeline) ──────────────────────────────── */
export type StudioTimeline = {
  slug: string; business: string; status: string;
  weeks: Array<{ week: string; l: number; d: number; rate: number | null }>;
  total: { l: number; d: number; since: string };
  marks: Array<Mark & { after: { before: DayCounts; after: DayCounts; afterDays: number } | null }>;
  recording: Array<{ what: string; since: string | null }>;
};

export async function studioList(svc: Svc): Promise<Array<{ slug: string; business: string; status: string }>> {
  const { data } = await svc.from("onebox_clients").select("slug, status, config").in("status", ["live", "paused", "draft"]);
  return ((data ?? []) as Array<{ slug: string; status: string; config: Record<string, string> | null }>)
    .map((r) => ({ slug: r.slug, status: r.status, business: String(r.config?.biz ?? r.config?.businessName ?? r.slug) }))
    .sort((a, b) => a.business.localeCompare(b.business));
}

export async function loadStudioTimeline(svc: Svc, slug: string, weeksBack = 12): Promise<StudioTimeline | null> {
  const { data: row } = await svc.from("onebox_clients").select("slug, status, location_id, config").eq("slug", slug).maybeSingle();
  if (!row) return null;
  const cfg = (row.config ?? {}) as Record<string, string>;
  const business = String(cfg.biz ?? cfg.businessName ?? slug);
  const loc = (row.location_id as string | null) ?? null;
  const today = pacificDay(new Date());
  const from = addDays(today, -7 * weeksBack);

  const [versions, edits, notes, switches, pauses, acct, minSaved] = await Promise.all([
    svc.from("funnel_versions").select("id, saved_at, changes").eq("slug", slug).order("saved_at", { ascending: true }).limit(2000),
    svc.from("account_changes").select("at, who").eq("slug", slug).eq("kind", "page_edit"),
    svc.from("funnel_notes").select("id, at, note, by, slug").or(`slug.eq.${slug},slug.is.null`).order("at", { ascending: true }).limit(500),
    svc.from("fb_campaign_switch_log").select("id, kind, created_at, who, who_role, client, campaign_name, ad_id, ad_name, from_status, to_status, result").order("created_at", { ascending: true }).limit(2000),
    svc.from("campaign_pauses").select("id, client, campaign_name, off_on, back_on, status, off_at, on_at, set_by, created_at"),
    loc ? svc.from("account_changes").select("id, kind, at, at_from, title, items, who").eq("location_id", loc).neq("kind", "page_edit").order("at") : Promise.resolve({ data: [] }),
    svc.from("account_snapshots").select("kind, first_at").eq("location_id", loc ?? "-"),
  ]);
  if (versions.error) throw new Error(versions.error.message);

  const marks: Mark[] = [];
  const vs = (versions.data ?? []) as Array<{ id: number; saved_at: string; changes: PageChange[] }>;
  vs.forEach((v, i) => { const m = pageMark(v, i ? vs[i - 1].saved_at : null); if (m) marks.push(m); });
  attachWho(marks, ((edits.data ?? []) as Array<{ at: string; who: string | null }>));

  for (const n of (notes.data ?? []) as Array<{ id: number; at: string; note: string; by: string | null; slug: string | null }>) {
    marks.push({ id: `n${n.id}`, kind: n.slug ? "note" : "site", at: n.at, from: null, title: n.slug ? "Team note" : "Team note (all pages)", items: [{ label: "Note", to: n.note }], who: n.by, hidden: !n.slug });
  }
  const me = norm(business);
  const mine = (client: string | null) => { const c = norm(client); return !!c && (c === me || (c.length >= 6 && (me.startsWith(c) || c.startsWith(me)))); };
  type Sw = { id: number; kind: string; created_at: string; who: string | null; client: string | null; campaign_name: string | null; ad_id: string | null; ad_name: string | null; from_status: string | null; to_status: string | null; result: string | null };
  const sws = ((switches.data ?? []) as Sw[]).filter((s) => mine(s.client) && s.result === "done");
  /* Small ad pictures from our own nightly ad read (meta_ad_status.thumb_url). */
  const adIds = [...new Set(sws.map((s) => s.ad_id).filter((x): x is string => !!x))];
  const thumbs = new Map<string, string>();
  if (adIds.length) {
    const { data: t } = await svc.from("meta_ad_status").select("ad_id, thumb_url").in("ad_id", adIds);
    for (const r of (t ?? []) as Array<{ ad_id: string; thumb_url: string | null }>) if (r.thumb_url) thumbs.set(String(r.ad_id), r.thumb_url);
  }
  /* Same studio, same kind of switch, same minute → ONE mark listing every ad. */
  const groups = new Map<string, Sw[]>();
  for (const s of sws) {
    const k = `${s.kind}|${String(s.to_status ?? "").toLowerCase()}|${s.created_at.slice(0, 16)}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  for (const g of groups.values()) {
    const s = g[0];
    const on = String(s.to_status ?? "").toLowerCase() === "active";
    const names = (x: Sw) => x.ad_name || x.campaign_name || "name not saved";
    let title: string;
    let items: Item[];
    if (s.kind === "budget") {
      title = budgetWords(s.from_status, s.to_status);
      items = g.map((x) => ({ label: "Campaign", to: x.campaign_name ?? "name not saved" }));
    } else if (s.kind === "ad") {
      title = `${g.length === 1 ? "Ad" : `${g.length} ads`} turned ${on ? "on" : "off"}: ${g.map(names).join(", ")}`;
      items = g.map((x) => {
        const img = x.ad_id ? thumbs.get(String(x.ad_id)) : undefined;
        return { label: img ? "Ad" : "Ad (no picture saved)", to: `${names(x)}${x.campaign_name ? ` · campaign ${x.campaign_name}` : ""}`, img };
      });
    } else {
      title = `${on ? "Ads back on" : "Ads off (our campaign not running)"}: ${g.map(names).join(", ")}`;
      items = g.map((x) => ({ label: "Campaign", to: names(x) }));
    }
    marks.push({ id: `s${g.map((x) => x.id).join("-")}`, kind: "ads", at: s.created_at, from: null, title, items, who: s.who, hidden: false });
  }
  for (const p of (pauses.data ?? []) as Array<{ id: number; client: string | null; campaign_name: string | null; off_on: string; back_on: string; status: string; off_at: string | null; on_at: string | null; set_by: string | null; created_at: string }>) {
    if (!mine(p.client)) continue;
    marks.push({ id: `q${p.id}`, kind: "pause", at: p.created_at, from: null, title: `Pause set: ${p.off_on} → back ${p.back_on}`, items: [{ label: "Status", to: p.status }, ...(p.campaign_name ? [{ label: "Campaign", to: p.campaign_name }] : [])], who: p.set_by, hidden: false });
    if (p.off_at) marks.push({ id: `q${p.id}off`, kind: "pause", at: p.off_at, from: null, title: "Ads off (pause started)", items: [], who: "automatic (pause dates)", hidden: false });
    if (p.on_at) marks.push({ id: `q${p.id}on`, kind: "pause", at: p.on_at, from: null, title: "Ads back on (pause ended)", items: [], who: "automatic (pause dates)", hidden: false });
  }
  for (const a of (acct.data ?? []) as Array<{ id: number; kind: Mark["kind"]; at: string; at_from: string | null; title: string; items: Item[]; who: string | null }>) {
    marks.push({ id: `a${a.id}`, kind: a.kind, at: a.at, from: a.at_from, title: a.title, items: a.items ?? [], who: a.who, hidden: false });
  }

  let days: Record<string, DayCounts> = {};
  try { days = (await loadDaily(svc, addDays(from, -28))).find((d) => d.slug === slug)?.days ?? {}; } catch { /* chart shows no dots */ }
  const simple: Record<string, { l: number; d: number }> = {};
  for (const [k, c] of Object.entries(days)) simple[k] = { l: c.l, d: c.d };
  const wk = weekly(simple, from, today);
  const total = Object.entries(simple).filter(([k]) => k >= from).reduce((t, [, c]) => ({ l: t.l + c.l, d: t.d + c.d }), { l: 0, d: 0 });

  const fromIso = `${from}T00:00:00Z`;
  const inRange = marks.filter((m) => m.at >= fromIso).sort((a, b) => a.at.localeCompare(b.at));
  const snapsSince = (kind: string) => ((minSaved.data ?? []) as Array<{ kind: string; first_at: string }>).find((s) => s.kind === kind)?.first_at ?? null;
  return {
    slug, business, status: String(row.status),
    weeks: wk, total: { ...total, since: from },
    marks: inRange.map((m) => ({ ...m, after: m.kind === "site" ? null : changeWindows(days, pacificDay(new Date(m.at)), today) })),
    recording: [
      { what: "Booking page", since: vs[0]?.saved_at ?? null },
      { what: "Ads switch + budget (dashboard)", since: "2026-12-15T20:00:00Z" },
      { what: "Pause dates", since: "2026-12-16T20:00:00Z" },
      { what: "Who saved the page", since: "2026-12-19T20:00:00Z" },
      { what: "AI", since: snapsSince("ai") },
      { what: "Calendar", since: snapsSince("calendar") },
      { what: "Automations", since: snapsSince("automation") },
    ],
  };
}
