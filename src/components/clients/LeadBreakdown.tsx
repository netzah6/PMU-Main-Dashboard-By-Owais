"use client";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useUser } from "@/lib/hooks/useUser";
import { cn } from "@/lib/utils";
import { Loader2, ChevronRight, Sparkles, MessageCircle } from "lucide-react";
import { KIND_LABEL, type GridPost, type GridView } from "@/lib/ig-arrange";
import { CpdBrief } from "@/components/clients/CpdBrief";

interface Lead {
  id: string;
  contact_id: string | null;
  location_id: string | null;
  contact_name: string | null;
  email: string | null;
  date_added: string | null;
  status: string;
  priority: number;
  ai_off: boolean;
  price_signal: string | null;
  activity_date: string | null;
  // Raw tag booleans from the view — let us split bookings by PATH even after
  // a lead turns "confirmed": an AI offer only ever happens in chat, so
  // booked+offer_made = booked through the AI chat, booked alone = straight
  // through the funnel.
  booked: boolean;
  offer_made: boolean;
  fanbasis: boolean;
}

// A healthy account books 35%+ of its leads — below that the funnel needs work.
const HEALTHY_BOOK_PCT = 35;

// Status config — emojis/labels match the briefing legend.
const STATUS: Record<string, { emoji: string; legend: string; short: (aiOff: boolean) => string }> = {
  confirmed:          { emoji: "✅", legend: "Confirmed deposit (fanbasis buyer)",            short: () => "confirmed + deposit" },
  ai_booked_pending:  { emoji: "🤖", legend: "AI conversation → booked, deposit pending",      short: () => "AI conv → booked, no deposit" },
  funnel_drop:        { emoji: "📋", legend: "Funnel drop → booked, deposit pending, no AI yet", short: () => "funnel → booked, no deposit" },
  offer_not_booked:   { emoji: "🔥", legend: "AI conversation, offer made, not booked",        short: (a) => a ? "AI conv, offer made, AI off" : "AI conv, offer made, not booked" },
  ai_active_no_offer: { emoji: "🟡", legend: "AI active, no offer yet",                         short: () => "AI active, no offer yet" },
  ai_off_stalled:     { emoji: "🔴", legend: "AI off, stalled",                                 short: () => "AI off, not booked" },
  v3_only:            { emoji: "⚪", legend: "V3 only, nothing started",                        short: () => "V3 only" },
};
const LEGEND_ORDER = ["confirmed", "ai_booked_pending", "funnel_drop", "offer_not_booked", "ai_active_no_offer", "ai_off_stalled", "v3_only"];

// Funnel-setup review from /api/onebox/funnel-review — config graded against
// the 2026-10-01 fleet research, ordered so the first card = change this first.
type FunnelCheck = { emoji: string; severity: "fix" | "watch" | "good"; title: string; body: string };
type FunnelReview = {
  found: boolean;
  slug?: string;
  ageDays?: number | null;
  stats?: { leads30: number; picked30: number; paid30: number; leadToPicked: number | null; pickedToPaid: number | null; fleet: { pickedToPaidMedian: number } };
  checks?: FunnelCheck[];
  igState?: { hasWidget: boolean; widgetOff: boolean; frozen: boolean; hasSnapshot: boolean; fullFreeze?: boolean };
};

// IG-feed watch (owner, 2026-10-15) from /api/onebox/ig-feed: weekly deposit
// rate next to the client's Instagram posts, with the dated post sets saved
// by the weekly snapshot sweep. "Show the best-run posts" is an explicit
// click — nothing here changes a funnel on its own.
type IgWeek = { week: string; leads: number; picked: number; deposits: number };
type IgWindow = { from: string; to: string; leads: number; deposits: number; rate: number };
type IgSnapshot = { id: number; taken_at: string; imgs: string[]; posts_count: number | null; source: string | null };
type IgFeed = {
  grid?: GridView | null; // the in-house grid the funnel shows + the owner's picks (10/26/2026)
  series: IgWeek[];
  best: IgWindow | null;
  current: IgWindow | null;
  drop: { dropped: boolean; recovered: boolean; bestRate: number | null; currentRate: number | null };
  snapshots: IgSnapshot[];
  history: { week_start: string; posts_count: number | null; followers: number | null }[];
  live: { username: string; postsCount: number; followers: number | null } | null;
  frozen: boolean;
  activeSnapshotAt: string | null;
  hasWidget: boolean;
  bestSnapshotId: number | null;
  latestSnapshotId: number | null;
};
const IG_MATURE_DAYS = 5; // mirrors MATURE_DAYS in src/lib/ig-feed-watch.ts
const igDay = (iso: string, year = false) =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
const igPct = (rate: number) => `${(rate * 100).toFixed(1)}%`;
// Windows are keyed by their Mondays; the last day of a window is its Sunday.
const igSunday = (monday: string) => new Date(Date.parse(monday) + 6 * 864e5).toISOString().slice(0, 10);

type PickAction = "hide" | "unhide" | "pin" | "unpin" | "reset" | "refresh" | "older";
const KIND_TONE: Record<string, string> = {
  split_ba: "bg-[#e6f3ea] text-[#2e7d4f]", after_closeup: "bg-[#e6f3ea] text-[#2e7d4f]", during: "bg-[#fef3c7] text-[#92400e]",
  person: "bg-[#f9e8e5] text-[#b23a2d]", flyer_text: "bg-[#f9e8e5] text-[#b23a2d]", other: "bg-[#eef2f7] text-[#56678a]",
};
const usDate = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-"); return y && m && d ? `${Number(m)}/${Number(d)}/${y}` : iso; };

/* 📸 The Instagram grid the funnel shows (owner, 10/26/2026): the six on the
   page, the ones waiting behind them, the hidden ones. Every picture is
   labeled by what it shows (looked at by the classifier) and can be put
   first or hidden; picks stick through re-fetches. */
function IgGridBody({ grid, busy, onPick, frozen, widgetOff, slug, onGrid }: { grid: GridView; busy: string | null; onPick: (action: PickAction, postUrl?: string) => void; frozen: boolean; widgetOff: boolean; slug: string; onGrid: (g: GridView) => void }) {
  const btn = "rounded-full border border-[#cbd5e1] bg-white px-1.5 py-px text-[9px] font-semibold text-[#34568a] disabled:opacity-50";
  /* Cover chooser (owner, 12/20/2026): a reel's tile = one frame from inside
     it; the owner can pick a different frame (e.g. the finished brows). */
  const [cover, setCover] = useState<{ url: string; frames: Array<{ n: number; t: number; img: string }> | null; busy: boolean } | null>(null);
  const call = async (body: Record<string, unknown>) => {
    const r = await fetch("/api/onebox/ig-widget", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || "Failed");
    return j;
  };
  const openCover = async (url: string) => {
    setCover({ url, frames: null, busy: true });
    try { const j = await call({ action: "frames", postUrl: url }); setCover({ url, frames: j.frames ?? [], busy: false }); }
    catch (e) { window.alert(e instanceof Error ? e.message : "Failed"); setCover(null); }
  };
  const chooseCover = async (img: string) => {
    if (!cover) return;
    setCover({ ...cover, busy: true });
    try { const j = await call({ action: "cover", postUrl: cover.url, frame: img }); if (j.grid) onGrid(j.grid); setCover(null); }
    catch (e) { window.alert(e instanceof Error ? e.message : "Failed"); setCover({ ...cover, busy: false }); }
  };
  const tile = (p: GridPost, where: "shown" | "pool" | "hidden" | "older") => (
    <div key={where + p.url} className="w-[92px]">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={p.img} alt="" loading="lazy" className={cn("h-[92px] w-[92px] rounded border border-[#e4ebf2] bg-[#f1f5f9] object-cover", where === "hidden" && "opacity-50")} />
        {p.video && (
          <a href={p.video} target="_blank" rel="noopener" title={p.useful === false ? "Reel — no brows/lips work in it, kept behind the pictures" : "Reel — plays when a lead taps it (click to watch)"}
            className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 py-px text-[9px] font-bold text-white">▶ reel</a>
        )}
      </div>
      <div className={cn("mt-0.5 truncate rounded px-1 text-[9px] font-semibold", KIND_TONE[p.kind ?? ""] ?? "bg-[#eef2f7] text-[#8595a8]")} title={p.kind ? KIND_LABEL[p.kind] : "Not sorted yet"}>
        {p.kind ? KIND_LABEL[p.kind] : "Not sorted yet"}{p.q ? ` · ${p.q}/5` : ""}
      </div>
      <div className="mt-0.5 flex flex-wrap gap-0.5">
        {!p.url && <span className="text-[9px] text-[#8595a8]">from the first snapshot — refresh to manage</span>}
        {p.url && where !== "hidden" && (p.pinned
          ? <button type="button" disabled={!!busy} onClick={() => onPick("unpin", p.url)} className={cn(btn, "border-[#93c5fd] bg-[#eff6ff] text-[#1d4ed8]")}>📌 Unpin</button>
          : <button type="button" disabled={!!busy} onClick={() => onPick("pin", p.url)} className={btn}>Put first</button>)}
        {p.url && where !== "hidden" && <button type="button" disabled={!!busy} onClick={() => onPick("hide", p.url)} className={btn}>Hide</button>}
        {p.url && where === "hidden" && <button type="button" disabled={!!busy} onClick={() => onPick("unhide", p.url)} className={btn}>Restore</button>}
        {p.url && p.video && where !== "hidden" && <button type="button" disabled={!!busy || !!cover?.busy} onClick={() => openCover(p.url)} className={btn} title="Choose which moment of the video shows on the tile">🖼 Cover</button>}
      </div>
    </div>
  );
  const edited = (grid.picks.hidden?.length ?? 0) + (grid.picks.pinned?.length ?? 0);
  return (
    <>
      <div className="text-[11px] text-[#34568a] leading-snug">
        <span className="font-semibold">@{grid.profile.username}</span>
        {grid.profile.followers != null && <> · {grid.profile.followers.toLocaleString("en-US")} followers</>}
        {" · "}pictures from {usDate(grid.at)}
        {" · "}{grid.classified ? "sorted by what each picture shows" : "some pictures not sorted yet (sorted within the hour)"}
        {edited > 0 && <span className="ml-1.5 inline-flex rounded-full border border-[#93c5fd] bg-[#eff6ff] px-1.5 py-px text-[10px] font-semibold text-[#1d4ed8]">{edited} manual pick{edited > 1 ? "s" : ""}</span>}
      </div>
      {(frozen || widgetOff) && (
        <div className="rounded border border-[#fde68a] bg-[#fffbeb] px-2 py-1 text-[10px] text-[#92400e]">
          {widgetOff ? "The Instagram widget is turned off on this funnel — this grid shows once it is on." : "The funnel is frozen to a saved set — unfreeze it to use this grid and your picks."}
        </div>
      )}
      <div>
        <div className="text-[10px] font-semibold text-[#56678a]">On the funnel now (first row = what a lead sees first) · changes reach the page within ~2 minutes</div>
        <div className="mt-1 flex flex-wrap gap-1.5">{grid.shown.map((p) => tile(p, "shown"))}</div>
      </div>
      {grid.pool.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-[#56678a]">Waiting behind — Put first moves one onto the funnel</div>
          <div className="mt-1 flex flex-wrap gap-1.5">{grid.pool.map((p) => tile(p, "pool"))}</div>
        </div>
      )}
      {cover && (
        <div className="rounded border border-[#93c5fd] bg-[#eff6ff] p-2">
          <div className="flex items-center gap-2 text-[10px] font-semibold text-[#1d4ed8]">
            {cover.busy && <Loader2 size={10} className="animate-spin" />}
            {cover.frames ? "Click the moment to show on the tile" : "Reading the video…"}
            <button type="button" onClick={() => setCover(null)} className={cn(btn, "ml-auto")}>Close</button>
          </div>
          {cover.frames && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {cover.frames.map((f) => (
                <button key={f.n} type="button" disabled={cover.busy} onClick={() => chooseCover(f.img)} className="w-[92px] text-left disabled:opacity-50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.img} alt="" loading="lazy" className="h-[92px] w-[92px] rounded border border-[#e4ebf2] bg-[#f1f5f9] object-cover hover:border-[#1d4ed8]" />
                  <div className="text-[9px] text-[#56678a]">at {f.t}s</div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {grid.older?.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-[#56678a]">Older posts{grid.olderAt ? ` (loaded ${usDate(grid.olderAt)})` : ""} — not on the funnel until you Put one first</div>
          <div className="mt-1 flex flex-wrap gap-1.5">{grid.older.map((p) => tile(p, "older"))}</div>
        </div>
      )}
      {grid.hidden.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold text-[#56678a]">Hidden by you</div>
          <div className="mt-1 flex flex-wrap gap-1.5">{grid.hidden.map((p) => tile(p, "hidden"))}</div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" disabled={!!busy} onClick={() => onPick("refresh")} className="inline-flex items-center gap-1 rounded-full border border-[#cbd5e1] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#34568a] disabled:opacity-50">
          {busy === "refresh" && <Loader2 size={9} className="animate-spin" />}
          Refresh from Instagram now
        </button>
        <button type="button" disabled={!!busy} onClick={() => onPick("older")} title="Pulls up to 100 of this studio's posts (about $0.15 on the Instagram reader). They show below; none goes on the funnel until you Put it first."
          className="inline-flex items-center gap-1 rounded-full border border-[#cbd5e1] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#34568a] disabled:opacity-50">
          {busy === "older" && <Loader2 size={9} className="animate-spin" />}
          {busy === "older" ? "Loading older posts (up to 2 min)…" : "Load older posts"}
        </button>
        {edited > 0 && (
          <button type="button" disabled={!!busy} onClick={() => onPick("reset")} className="inline-flex items-center gap-1 rounded-full border border-[#cbd5e1] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#34568a] disabled:opacity-50">
            {busy === "reset" && <Loader2 size={9} className="animate-spin" />}
            Back to automatic order
          </button>
        )}
      </div>
    </>
  );
}

function IgFeedBody({ feed, busy, widgetOff, onFreezeBest, onUnfreeze }: {
  feed: IgFeed;
  busy: string | null;
  widgetOff: boolean;
  onFreezeBest: (snapshotId: number) => void;
  onUnfreeze: () => void;
}) {
  const { series, best, current, drop, snapshots, live } = feed;
  const now = Date.now();
  // Same rule as the server: a week is judged once its Sunday is ≥5 days ago.
  const settled = (week: string) => Date.parse(week) + 7 * 864e5 <= now - IG_MATURE_DAYS * 864e5;
  const rates = series.map((p) => (p.leads ? (p.deposits / p.leads) * 100 : 0));
  // Scale the bars by settled weeks with real volume — one lead paying in a
  // 2-lead week would otherwise flatten every normal week to a sliver.
  const scaleRates = rates.filter((_, i) => settled(series[i].week) && series[i].leads >= 5);
  const maxRate = Math.max(0, ...(scaleRates.length ? scaleRates : rates));
  const postsByWeek = new Map(feed.history.map((h) => [h.week_start, h.posts_count]));
  const bestSnap = feed.bestSnapshotId != null ? snapshots.find((s) => s.id === feed.bestSnapshotId) ?? null : null;
  const latestSnap = feed.latestSnapshotId != null ? snapshots.find((s) => s.id === feed.latestSnapshotId) ?? null : null;
  const sameSet = !!bestSnap && !!latestSnap && bestSnap.id === latestSnap.id;
  const showingBest = !!bestSnap && feed.frozen && feed.activeSnapshotAt === bestSnap.taken_at;
  const thumbs = (s: IgSnapshot) => (
    <div className="flex flex-wrap gap-1 mt-1">
      {s.imgs.slice(0, 9).map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={i} src={src} alt="" loading="lazy" className="h-14 w-14 rounded border border-[#e4ebf2] bg-[#f1f5f9] object-cover" />
      ))}
      {!s.imgs.length && <span className="text-[11px] text-[#8595a8]">No images in this saved set.</span>}
    </div>
  );
  return (
    <>
      <div className="text-[11px] text-[#34568a] leading-snug">
        {best ? (
          <>
            <span className="font-semibold">Best run:</span> {igDay(best.from)} – {igDay(igSunday(best.to))} · {igPct(best.rate)} ({best.deposits} of {best.leads} leads)
            {current && current.leads > 0 && <> · <span className="font-semibold">Last 2 settled weeks ({igDay(current.from)} – {igDay(igSunday(current.to))}):</span> {igPct(current.rate)} ({current.deposits} of {current.leads})</>}
            {current && current.leads === 0 && <> · <span className="text-[#8595a8]">no leads in the last 2 settled weeks</span></>}
            {drop.dropped && (
              <span className="ml-1.5 inline-flex rounded-full border border-[#fca5a5] bg-[#fef2f2] px-1.5 py-px text-[10px] font-semibold text-[#b91c1c]">dropped</span>
            )}
          </>
        ) : (
          <><span className="font-semibold">Not enough data yet</span><span className="text-[#8595a8]"> — needs 30+ leads across 4 full weeks.</span></>
        )}
      </div>
      {series.length > 0 && (
        <div>
          <div className="flex h-10 items-end gap-[3px]">
            {series.map((p, i) => {
              const pct = rates[i];
              const inBest = !!best && p.week >= best.from && p.week <= best.to;
              const done = settled(p.week);
              const h = maxRate > 0 ? Math.min(36, Math.max(2, Math.round((pct / maxRate) * 36))) : 2;
              const posts = postsByWeek.get(p.week);
              const title = `${igDay(p.week)}: ${p.deposits} of ${p.leads} (${pct.toFixed(1)}%)`
                + (posts != null ? ` · ${posts.toLocaleString("en-US")} posts` : "")
                + (done ? "" : " · still settling");
              return (
                <div key={p.week} title={title} className="flex h-full flex-1 items-end">
                  <div
                    className={cn("w-full rounded-t-sm", inBest ? "bg-[#22c55e]" : "bg-[#94a3b8]", !done && "opacity-50")}
                    style={{
                      height: h,
                      ...(done ? {} : { backgroundImage: "repeating-linear-gradient(135deg, transparent 0 3px, rgba(255,255,255,.7) 3px 5px)" }),
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-0.5 flex justify-between text-[9px] text-[#8595a8]">
            <span>{igDay(series[0].week)}</span>
            <span>deposit % per week · green = best run · striped = still settling</span>
            <span>{igDay(series[series.length - 1].week)}</span>
          </div>
        </div>
      )}
      {snapshots.length === 0 ? (
        <div className="text-[11px] text-[#8595a8]">No saved posts for this client yet.</div>
      ) : (
        <div className="space-y-2">
          {bestSnap ? (
            <div>
              <div className="text-[11px] font-semibold text-[#1f3559]">
                Posts during the best run — saved {igDay(bestSnap.taken_at, true)}
                {sameSet && <span className="font-normal text-[#8595a8]"> · this is also the latest saved set</span>}
              </div>
              {thumbs(bestSnap)}
            </div>
          ) : best ? (
            <div className="text-[11px] text-[#8595a8]">No posts saved from the best run (saved sets start Oct 1, 2026)</div>
          ) : null}
          {latestSnap && !sameSet && (
            <div>
              <div className="text-[11px] font-semibold text-[#1f3559]">Latest saved posts — {igDay(latestSnap.taken_at, true)}</div>
              {thumbs(latestSnap)}
            </div>
          )}
        </div>
      )}
      {live && (
        <div className="text-[10px] text-[#8595a8]">
          Live feed now: {live.postsCount.toLocaleString("en-US")} posts
          {live.followers != null && <> · {live.followers.toLocaleString("en-US")} followers</>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => bestSnap && onFreezeBest(bestSnap.id)}
          disabled={!!busy || !bestSnap || showingBest || widgetOff}
          title={!bestSnap ? "No saved set from the best run to show" : widgetOff ? "Turn the widget back on first" : undefined}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold disabled:opacity-50",
            showingBest ? "border-[#93c5fd] bg-[#eff6ff] text-[#1d4ed8]" : "border-[#cbd5e1] bg-white text-[#34568a]",
          )}
        >
          {busy === "freeze-snapshot" && <Loader2 size={9} className="animate-spin" />}
          {showingBest ? "Showing the best-run posts ✓" : "Show the best-run posts on the funnel"}
        </button>
        {feed.frozen && (
          <button
            type="button"
            onClick={onUnfreeze}
            disabled={!!busy}
            className="inline-flex items-center gap-1 rounded-full border border-[#cbd5e1] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#34568a] disabled:opacity-50"
          >
            {busy === "unfreeze" && <Loader2 size={9} className="animate-spin" />}
            Back to the live feed
          </button>
        )}
      </div>
    </>
  );
}

type DaySlots = { slots: number; hours: number };
type AvailInfo = {
  openSlots: number; openHours: number; pctFree: number | null;
  // Thu/Fri/Sat availability — the days people actually book on — plus how
  // that capacity covers the account's actual Thu-Sat demand (1.5-2x = healthy).
  prime?: DaySlots & {
    thu: DaySlots; fri: DaySlots; sat: DaySlots;
    weeklyBooked?: number; weeklyOpen?: number; coverage?: number | null; shortHours?: number;
  };
  lookBusy?: { on: boolean; percentage: number };
};

// A real funnel: trapezoid segments that narrow with the numbers (like the
// classic purchase-funnel diagram), with the biggest leak flagged between
// stages — user request 2026-08-28 (was bars in lines before).
type FunnelStage = { emoji: string; label: string; n: number; color: string; connText?: string; healthyPct?: number };
function FunnelViz({ title, stages }: { title: string; stages: FunnelStage[] }) {
  const base = stages[0]?.n ?? 0;
  if (base <= 0) return null;
  // Segment width tracks the share of the base, but never collapses below 30%
  // so the label stays readable.
  const widths = stages.map((s) => Math.max(30, Math.round((s.n / base) * 100)));
  // Biggest leak = the transition losing the most leads.
  let leakIdx = -1, leakMax = 0;
  stages.forEach((s, i) => {
    if (i === 0) return;
    const lost = stages[i - 1].n - s.n;
    if (lost > leakMax) { leakMax = lost; leakIdx = i; }
  });
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-wide text-[#34568a] mb-1">{title}</div>
      {stages.map((s, i) => {
        const topW = widths[i];
        const botW = widths[i + 1] ?? Math.max(24, Math.round(topW * 0.72));
        const stepPct = i > 0 ? pct(s.n, stages[i - 1].n) : null;
        const lost = i > 0 ? stages[i - 1].n - s.n : 0;
        const unhealthy = i > 0 && s.healthyPct != null && stepPct != null && stepPct < s.healthyPct;
        return (
          <div key={s.label}>
            {i > 0 && (
              <div className={`flex items-center justify-center gap-1.5 py-0.5 text-[10px] flex-wrap text-center ${i === leakIdx || unhealthy ? "text-[#e11d48] font-bold" : "text-[#8595a8]"}`}>
                <span>↓ {stepPct}%{s.connText ? ` ${s.connText}` : ""}{lost > 0 ? ` · ${lost} lost` : ""}</span>
                {unhealthy && <span className="px-1.5 py-0.5 rounded bg-[#fde8ee] border border-[#f5c2cf] leading-none">🚨 below healthy ({s.healthyPct}%+)</span>}
                {i > 0 && s.healthyPct != null && stepPct != null && stepPct >= s.healthyPct && (
                  <span className="px-1.5 py-0.5 rounded bg-[#e7f6ec] border border-[#bfe3cd] text-[#15803d] font-semibold leading-none">✓ healthy</span>
                )}
                {i === leakIdx && lost > 0 && <span className="px-1.5 py-0.5 rounded bg-[#fde8ee] border border-[#f5c2cf] leading-none">⚠ biggest leak</span>}
              </div>
            )}
            {/* Label sits ABOVE the shape so the trapezoid can never clip it
                (narrow segments were cutting the text off). */}
            <div className="flex items-center justify-between gap-2 text-[11px] leading-tight mb-0.5"
              title={`${s.label}: ${s.n} (${pct(s.n, base)}% of ${stages[0].label.toLowerCase()})`}>
              <span className="font-semibold text-[#1f3559] whitespace-nowrap">{s.emoji} {s.label}</span>
              <span className="font-bold whitespace-nowrap" style={{ color: s.color }}>{s.n} · {pct(s.n, base)}%</span>
            </div>
            <div
              className="mx-auto"
              style={{
                height: 22,
                width: "100%",
                background: s.color,
                clipPath: `polygon(${(100 - topW) / 2}% 0, ${(100 + topW) / 2}% 0, ${(100 + botW) / 2}% 100%, ${(100 - botW) / 2}% 100%)`,
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

function dayMeta(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function LeadBreakdown({ ownerKey }: { ownerKey: string }) {
  const [supabase] = useState(() => createClient());
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [showLegend, setShowLegend] = useState(false);
  const [avail, setAvail] = useState<AvailInfo | null>(null);

  // Calendar availability for the next 2 weeks (open slots, hours, % free).
  useEffect(() => {
    let cancelled = false;
    setAvail(null);
    fetch(`/api/ghl/availability/${encodeURIComponent(ownerKey)}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled && j?.available) setAvail({ openSlots: j.openSlots, openHours: j.openHours, pctFree: j.pctFree, prime: j.prime, lookBusy: j.lookBusy }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ownerKey]);

  // Funnel-setup review (price / offer / services / widgets vs the fleet
  // research) — joined by the account's location_id from the lead rows.
  const [funnelReview, setFunnelReview] = useState<FunnelReview | null>(null);
  const locationId = useMemo(() => leads.find((l) => l.location_id)?.location_id ?? null, [leads]);
  useEffect(() => {
    if (!locationId) return;
    let cancelled = false;
    setFunnelReview(null);
    fetch(`/api/onebox/funnel-review?locationId=${encodeURIComponent(locationId)}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled && j?.found) setFunnelReview(j); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [locationId]);

  // IG-widget controls (hide the live feed / freeze it to the snapshot).
  // Admin+editor only server-side; the buttons report the server's answer.
  const [igBusy, setIgBusy] = useState<string | null>(null);
  // `snapshotId` (freeze only) = show THAT saved set of posts, e.g. the ones
  // live during the funnel's best run (IG-feed watch panel below).
  const igAction = async (action: "off" | "on" | "freeze" | "unfreeze", snapshotId?: number) => {
    if (!funnelReview?.slug || igBusy) return;
    const warn = action === "off"
      ? "Hide the live Instagram widget on this client's funnel?"
      : action === "freeze"
        ? snapshotId != null
          ? "Show the saved best-run posts on this client's funnel instead of the live Instagram feed? New IG posts will no longer show."
          : "Freeze the funnel's Instagram feed to the snapshotted posts? New IG posts will no longer show."
        : null;
    if (warn && !window.confirm(warn)) return;
    setIgBusy(snapshotId != null ? "freeze-snapshot" : action);
    try {
      const r = await fetch("/api/onebox/ig-widget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: funnelReview.slug, action, ...(snapshotId != null ? { snapshotId } : {}) }),
      });
      const j = await r.json();
      if (!r.ok) { window.alert(j?.error || "Failed"); return; }
      setFunnelReview((f) => f && f.igState
        ? { ...f, igState: { ...f.igState, widgetOff: j.igWidgetOff, frozen: j.igFrozen, hasSnapshot: f.igState.hasSnapshot || !!j.activeSnapshotAt } }
        : f);
      setIgFeed((f) => f ? { ...f, frozen: !!j.igFrozen, activeSnapshotAt: j.activeSnapshotAt ?? f.activeSnapshotAt } : f);
    } catch { window.alert("Network error — nothing changed."); }
    finally { setIgBusy(null); }
  };
  // Grid picks (hide / put first / reset / refresh) — same API, keyed by the post URL.
  const igPick = async (action: PickAction, postUrl?: string) => {
    if (!funnelReview?.slug || igBusy) return;
    if (action === "reset" && !window.confirm("Forget your picks and go back to the automatic order?")) return;
    setIgBusy(action);
    try {
      const r = await fetch("/api/onebox/ig-widget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: funnelReview.slug, action, ...(postUrl ? { postUrl } : {}) }),
      });
      const j = await r.json();
      if (!r.ok) { window.alert(j?.error || "Failed"); return; }
      if (action === "refresh") setIgFeedTick((t) => t + 1);
      else setIgFeed((f) => f ? { ...f, grid: j.grid ?? f.grid } : f);
      if (action === "older" && j.older) window.alert(`Instagram returned ${j.older.fetched} posts; ${j.older.added} new older ones added (${j.older.reels} videos). ${j.older.total} older posts are now in the list below.`);
    } catch { window.alert("Network error — nothing changed."); }
    finally { setIgBusy(null); }
  };

  // "📈 Posts vs deposit rate" panel — collapsed by default, fetched on open
  // (and again on "Try again"); closed when the account changes.
  const [igFeedOpen, setIgFeedOpen] = useState(false);
  const [igGridOpen, setIgGridOpen] = useState(false);
  const igPanelOpen = igFeedOpen || igGridOpen;
  const [igFeed, setIgFeed] = useState<IgFeed | null>(null);
  const [igFeedLoading, setIgFeedLoading] = useState(false);
  const [igFeedError, setIgFeedError] = useState<string | null>(null);
  const [igFeedTick, setIgFeedTick] = useState(0);
  const igSlug = funnelReview?.slug ?? null;
  useEffect(() => {
    setIgFeedOpen(false); setIgGridOpen(false); setIgFeed(null); setIgFeedError(null);
  }, [locationId]);
  useEffect(() => {
    if (!igPanelOpen || !igSlug) return;
    let cancelled = false;
    setIgFeedLoading(true); setIgFeedError(null);
    fetch(`/api/onebox/ig-feed?slug=${encodeURIComponent(igSlug)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok) throw new Error(j?.error || "load failed");
        return j as IgFeed;
      })
      .then((j) => { if (!cancelled) setIgFeed(j); })
      .catch(() => { if (!cancelled) setIgFeedError("Couldn't load the posts and deposit numbers."); })
      .finally(() => { if (!cancelled) setIgFeedLoading(false); });
    return () => { cancelled = true; };
  }, [igPanelOpen, igSlug, igFeedTick]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setLoadError(false); setOpenDay(null);
    (async () => {
      // A transient network/auth blip must not render as "no lead data" when
      // the rows are sitting in the table — retry once, then show an error.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const { data, error } = await supabase.from("ghl_lead_status").select("id,contact_id,location_id,contact_name,email,date_added,status,priority,ai_off,price_signal,activity_date,booked,offer_made,fanbasis")
            .eq("owner_key", ownerKey).order("priority").order("date_added", { ascending: false });
          if (cancelled) return;
          if (!error) { setLeads((data as Lead[]) ?? []); setLoading(false); return; }
        } catch { /* fetch rejected — treat like a query error and retry */ }
        if (cancelled) return;
        await new Promise((r) => setTimeout(r, 1200));
      }
      if (!cancelled) { setLoadError(true); setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [supabase, ownerKey, retryTick]);

  // Changes from the Activity & Changes Log — pinned on the conversion timeline.
  const [allChanges, setAllChanges] = useState<{ action_date: string; note: string; created_by_email: string | null }[]>([]);
  // Pins default to the viewer's OWN logged changes (user, 2026-09-15); a
  // toggle shows everyone's. Applies to the 📌 pins and the action verdicts.
  const { user } = useUser();
  const [pinsScope, setPinsScope] = useState<"mine" | "all">("mine");
  const changes = useMemo(() => {
    if (pinsScope === "all" || !user?.email) return allChanges;
    const me = user.email.toLowerCase();
    return allChanges.filter((c) => (c.created_by_email ?? "").toLowerCase() === me);
  }, [allChanges, pinsScope, user?.email]);
  useEffect(() => {
    let cancelled = false;
    setAllChanges([]);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 59);
    supabase.from("client_activity").select("action_date,note,created_by_email")
      .eq("client_key", ownerKey)
      // Sticky notes (pinned=true) are standing client facts, not dated
      // actions — keep them off the timeline pins and action verdicts.
      .eq("pinned", false)
      .gte("action_date", cutoff.toISOString().slice(0, 10))
      .order("action_date", { ascending: true })
      .then(({ data }) => {
        if (cancelled) return;
        // Routine payment-status notes don't belong on the Cost/Deposit
        // analysis (pins + action verdicts) — same filter as ActivityLog.
        const rows = ((data as { action_date: string; note: string; created_by_email: string | null }[]) ?? [])
          .filter((r) => !/payment\s*failed|all\s*good/i.test(r.note));
        setAllChanges(rows);
      });
    return () => { cancelled = true; };
  }, [supabase, ownerKey]);

  // Last 14 days (newest first), each with its leads (sorted by priority).
  const days = useMemo(() => {
    const out: string[] = [];
    const t = new Date();
    for (let i = 0; i < 14; i++) { const d = new Date(t); d.setDate(d.getDate() - i); out.push(d.toISOString().slice(0, 10)); }
    return out;
  }, []);
  const byDay = useMemo(() => {
    const m = new Map<string, Lead[]>();
    days.forEach((d) => m.set(d, []));
    leads.forEach((l) => {
      // Group by SIGNUP date (date_added), not last activity — so each day shows
      // who actually came in that day. Older leads sit under earlier day rows.
      const day = (l.date_added ?? "").slice(0, 10);
      const arr = m.get(day);
      if (arr) arr.push(l);
    });
    // each day's leads sorted by priority
    m.forEach((arr) => arr.sort((a, b) => a.priority - b.priority));
    return m;
  }, [leads, days]);

  // 30-day lead pool for the funnel + AI recommendation (the day-by-day list
  // below stays at 14 days) — user request 2026-08-30.
  const pool30 = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 29);
    const iso = cutoff.toISOString().slice(0, 10);
    return leads.filter((l) => (l.date_added ?? "").slice(0, 10) >= iso);
  }, [leads]);

  // ── AI recommendation, from the last-30-day status mix ────────────────────────
  const recommendations = useMemo(() => {
    const c: Record<string, number> = {};
    let total = 0;
    let priceSignals = 0;
    pool30.forEach((l) => { c[l.status] = (c[l.status] ?? 0) + 1; total++; if (l.price_signal) priceSignals++; });
    const out: { emoji: string; title: string; body: string; steps?: string[] }[] = [];
    if (total === 0) {
      out.push({ emoji: "📉", title: "No new leads in 30 days", body: "Check the campaign is live; raise budget or broaden the audience." });
      return out;
    }
    const pct = (n: number) => Math.round((n / total) * 100);
    const v3 = c.v3_only ?? 0;
    const aiOff = c.ai_off_stalled ?? 0;
    const bookedNoDep = (c.funnel_drop ?? 0) + (c.ai_booked_pending ?? 0);
    const offerNoBook = c.offer_not_booked ?? 0;
    const activeNoOffer = c.ai_active_no_offer ?? 0;
    const confirmed = c.confirmed ?? 0;

    if (pct(v3) >= 35) out.push({ emoji: "⚪", title: "Lots of leads aren't engaging", body: `${pct(v3)}% never replied. Refresh audience/creative + tighten follow-ups.` });
    if (pct(bookedNoDep) >= 25) out.push({ emoji: "📋", title: "Booking but not depositing", body: `${pct(bookedNoDep)}% booked but didn't pay. Try:`, steps: [
      "Tighter buyer-intent audience",
      "Add reviews / trust factors",
      "Fresh before-after photos",
      "Different deposit amount",
      "Add urgency to the offer",
    ] });
    if (pct(offerNoBook) >= 25) out.push({ emoji: "🔥", title: "Offers aren't converting to bookings", body: `${pct(offerNoBook)}% got an offer, didn't book. Try:`, steps: [
      "Update the offer or price",
      "Add a deadline",
      "Check audience quality",
    ] });
    if (priceSignals >= 3) out.push({ emoji: "💸", title: "Price may be too high", body: `${priceSignals} leads went quiet at the price. Test a lower deposit, or build value before showing it.` });
    if (pct(aiOff) >= 20) out.push({ emoji: "🔴", title: "AI off and stalled", body: `${pct(aiOff)}% have AI off and went quiet. Re-enable AI or follow up manually.` });
    if (pct(activeNoOffer) >= 30) out.push({ emoji: "🟡", title: "Conversations stall before the offer", body: `${pct(activeNoOffer)}% chat but never see the offer — have the AI present it sooner.` });
    if (total < 7) out.push({ emoji: "📉", title: "Low lead volume", body: `Only ${total} leads in 30 days — raise budget or broaden the audience.` });
    if (pct(confirmed) >= 15) out.push({ emoji: "✅", title: "Healthy deposit rate", body: `${pct(confirmed)}% paid — consider scaling budget while it converts.` });

    // Thu-Sat coverage: the fleet's top earners keep prime-day open slots at
    // 1.5-2x their booked prime-day demand. Below 1.5x, Thu-Sat sells out and
    // leads who only want those days bounce — the fix is on the CLIENT's side
    // (ask them to open more hours), so surface it loudly with the ask ready.
    const p = avail?.prime;
    if (p?.coverage != null && p.weeklyBooked != null && p.weeklyBooked >= 3 && p.coverage < 1.5) {
      out.unshift({
        emoji: "📅",
        title: "Not enough Thu–Sat hours — ask the client to open more",
        body: `~${p.weeklyBooked} Thu–Sat appts/week vs ~${p.weeklyOpen} open slots (${p.coverage}×; healthy 1.5–2×). Ask them to add ~${p.shortHours && p.shortHours > 0 ? p.shortHours : 1}h on Thu/Fri/Sat.`,
      });
    }

    /* The old "turn on Look Busy" card is gone (owner, 10/28/2026): the
       booking page itself shows at most 3 times a day (A/B-tested, locked
       10/26), so leads never see a wall of openings, and Look Busy on top
       only thins the choice further. Look Busy is now OFF fleet-wide. */

    // Lots of availability but few people picking a time → it's the funnel, not the calendar.
    if (avail && avail.pctFree != null && avail.pctFree >= 50) {
      const bookingish = (c.funnel_drop ?? 0) + (c.ai_booked_pending ?? 0) + (c.confirmed ?? 0);
      if (pct(bookingish) < 15) {
        out.unshift({ emoji: "📅", title: "Calendar is wide open", body: `~${avail.openHours}h free (${avail.pctFree}% of capacity) but few book. The blocker is the funnel/offer, not availability.` });
      }
    }

    if (!out.length) out.push({ emoji: "👍", title: "Balanced funnel", body: "No big leak in the last 30 days — keep the current setup." });
    return out.slice(0, 4);
  }, [pool30, avail]);

  // ── Funnel stages, last 30 days (each stage = reached at least this far) ────
  const funnel = useMemo(() => {
    const c: Record<string, number> = {};
    let total = 0;
    // Bookings split by PATH: an "offer made" tag only comes from the AI chat,
    // so booked+offer = booked through the AI conversation, booked without an
    // offer = picked a time straight in the funnel. Works for confirmed leads
    // too (the status collapses to "confirmed" but the raw tags survive).
    // Computed over ALL leads (all time), not the 14-day window — the split is
    // a property of the account, and 14 days is too little data to trust it.
    const path = {
      funnel: { booked: 0, dep: 0 },
      ai: { booked: 0, dep: 0 },
    };
    leads.forEach((l) => {
      if (l.booked) {
        const p = l.offer_made ? path.ai : path.funnel;
        p.booked++;
        if (l.fanbasis) p.dep++;
      }
    });
    // Tag combos for the two funnels (last 30 days):
    //   A (booking path):  leads → chose a date & time → paid deposit
    //   B (chat path):     didn't pay right away → engaged → got offer → paid
    // "Paid right away" = fanbasis with NO chat offer (straight through the
    // funnel); everyone else is chat-pipeline territory.
    let bookedAll = 0, paidBooked = 0, paidNoOffer = 0, offerMade = 0, paidViaChat = 0, engagedChat = 0;
    pool30.forEach((l) => {
      c[l.status] = (c[l.status] ?? 0) + 1; total++;
      if (l.booked) bookedAll++;
      if (l.fanbasis && l.booked) paidBooked++;
      if (l.fanbasis && !l.offer_made) paidNoOffer++;
      if (l.offer_made) offerMade++;
      if (l.offer_made && l.fanbasis) paidViaChat++;
      if (l.status !== "v3_only" && !(l.fanbasis && !l.offer_made)) engagedChat++;
    });
    const engaged = total - (c.v3_only ?? 0);
    const booked = (c.funnel_drop ?? 0) + (c.ai_booked_pending ?? 0) + (c.confirmed ?? 0);
    const deposit = c.confirmed ?? 0;
    const offerNoBook = c.offer_not_booked ?? 0;
    return {
      total, engaged, booked, deposit, offerNoBook, path,
      bookedAll, paidBooked, offerMade, paidViaChat, engagedChat,
      noDeposit: total - paidNoOffer,
    };
  }, [pool30, leads]);

  // ── Conversion trend, last 60 days ──────────────────────────────────────────
  // Rolling 7-day rates per day (cohorted by lead creation date).
  // Booked% = booked / leads. Deposit% = deposits / BOOKED leads — of the
  // people who picked a time, how many paid. (As a share of all leads the
  // number was so small the line read as broken.)
  const trend = useMemo(() => {
    const BOOKED = new Set(["funnel_drop", "ai_booked_pending", "confirmed"]);
    const dayISO = (offset: number) => { const d = new Date(); d.setDate(d.getDate() - offset); return d.toISOString().slice(0, 10); };
    const byDate = new Map<string, { n: number; booked: number; dep: number }>();
    leads.forEach((l) => {
      const d = (l.date_added ?? "").slice(0, 10);
      if (!d) return;
      const b = byDate.get(d) ?? { n: 0, booked: 0, dep: 0 };
      b.n++;
      if (BOOKED.has(l.status)) b.booked++;
      if (l.status === "confirmed") b.dep++;
      byDate.set(d, b);
    });
    // One number the user actually steers by: Conv% = deposits / leads
    // (rolling 7-day, cohorted by lead creation date) — the timeline exists to
    // show how each logged action moved THIS rate.
    const points: { date: string; n: number; conv: number | null }[] = [];
    for (let i = 59; i >= 0; i--) {
      let n = 0, dp = 0;
      for (let w = 0; w < 7; w++) {
        const d = byDate.get(dayISO(i + w));
        if (d) { n += d.n; dp += d.dep; }
      }
      points.push({ date: dayISO(i), n, conv: n > 0 ? (dp / n) * 100 : null });
    }
    return { points };
  }, [leads]);

  // Did each logged action HELP? conv% at the change vs ~a week later, with a
  // keep / reverse / wait verdict — shown inside the AI Recommendation box
  // (user request 2026-08-30).
  const actionImpacts = useMemo(() => {
    if (!changes.length) return [] as { date: string; note: string; at: number; after: number; delta: number }[];
    const idxOf = new Map(trend.points.map((p, i) => [p.date, i]));
    const out: { date: string; note: string; at: number; after: number; delta: number }[] = [];
    for (const c of changes) {
      const idx = idxOf.get(c.action_date);
      if (idx == null) continue;
      const at = trend.points[idx]?.conv;
      let after: number | null = null;
      for (let i = Math.min(idx + 7, trend.points.length - 1); i > idx; i--) {
        const v = trend.points[i]?.conv;
        if (v != null) { after = v; break; }
      }
      if (at == null || after == null) continue;
      out.push({ date: c.action_date, note: c.note, at, after, delta: Math.round(after) - Math.round(at) });
    }
    return out;
  }, [changes, trend]);

  const emojiSummary = (arr: Lead[]) => {
    const c: Record<string, number> = {};
    arr.forEach((l) => { c[l.status] = (c[l.status] ?? 0) + 1; });
    return LEGEND_ORDER.filter((s) => c[s]).map((s) => `${STATUS[s].emoji}${c[s]}`).join(" ");
  };

  /* The brief comes first (owner, 10/27/2026: "short and direct, then a
     recommendation"); everything below it is the detail, folded by default
     and remembered per browser. */
  const [showDetails, setShowDetails] = useState(false);
  useEffect(() => { try { setShowDetails(localStorage.getItem("cpd-details") === "1"); } catch { /* private window */ } }, []);
  const toggleDetails = () => setShowDetails((v) => { try { localStorage.setItem("cpd-details", v ? "0" : "1"); } catch { /* ignore */ } return !v; });

  const details = loading ? <div className="flex items-center gap-2 text-xs text-[#697a91] py-4"><Loader2 size={13} className="animate-spin" />Loading…</div>
  : loadError ? (
    <div className="text-xs text-[#8595a8] py-3">
      Couldn&apos;t load the leads (connection hiccup — the data is still there).{" "}
      <button onClick={() => setRetryTick((t) => t + 1)} className="text-[#2563eb] underline underline-offset-2">Retry</button>
    </div>
  )
  : !leads.length ? <div className="text-xs text-[#8595a8] py-3">No V3 lead data ingested for this client yet.</div>
  : (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4 md:items-start">
      {/* Funnel + AI recommendation (right on desktop) */}
      {/* On wide screens the three analysis boxes sit side by side */}
      <div className="min-w-0 md:order-2 flex flex-col gap-2 xl:col-span-3 xl:grid xl:grid-cols-3 xl:gap-3 xl:items-start">
      {funnel.total > 0 && (() => {
        return (
          <div className="order-2 rounded-lg border border-[#e4ebf2] bg-white p-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-[#34568a] mb-2">
              🪜 Lead funnels <span className="font-medium normal-case text-[#697a91] tracking-normal">· last 30 days</span>
            </div>
            <div className="space-y-3">
              {/* Funnel 1 — the direct booking path */}
              <FunnelViz
                title="📅 Booking path"
                stages={[
                  { emoji: "🆕", label: "New leads", n: funnel.total, color: "#7c3aed" },
                  { emoji: "📅", label: "Chose date & time", n: funnel.bookedAll, color: "#1e3a8a", connText: "picked a time", healthyPct: HEALTHY_BOOK_PCT },
                  { emoji: "💰", label: "Paid deposit", n: funnel.paidBooked, color: "#15803d", connText: "of booked paid" },
                ]}
              />
              {/* Funnel 2 — chasing everyone who didn't pay right away */}
              <FunnelViz
                title="💬 Chat path (no deposit yet)"
                stages={[
                  { emoji: "⏳", label: "No deposit right away", n: funnel.noDeposit, color: "#7c3aed" },
                  { emoji: "💬", label: "Engaged in chat", n: funnel.engagedChat, color: "#1e3a8a", connText: "engaged" },
                  { emoji: "🔥", label: "Got an offer", n: funnel.offerMade, color: "#dc2626", connText: "got an offer" },
                  { emoji: "💰", label: "Paid deposit", n: funnel.paidViaChat, color: "#15803d", connText: "of offers paid" },
                ]}
              />
            </div>
            {funnel.offerNoBook > 0 && (
              <p className="mt-1.5 text-[10px] text-[#8595a8]">🔥 {funnel.offerNoBook} more got an offer in chat but never booked a time.</p>
            )}
          </div>
        );
      })()}
      {recommendations.length > 0 && (
        <div className="order-3 rounded-lg border border-[#bfe9e5] bg-gradient-to-br from-[#f0fbfa] to-[#eef4ff] p-2.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0e8f88]">
            <Sparkles size={12} /> AI Recommendation <span className="font-medium normal-case text-[#697a91] tracking-normal">· last 30 days</span>
          </div>
          {avail && (
            <div className="text-[11px] text-[#34568a] space-y-0.5">
              {avail.prime && (
                <div>
                  🔥 <span className="font-semibold">Thu–Sat (when people book):</span> {avail.prime.slots} open slots · ~{avail.prime.hours}h
                  <span className="text-[#697a91]"> — Thu {avail.prime.thu.slots} (~{avail.prime.thu.hours}h) · Fri {avail.prime.fri.slots} (~{avail.prime.fri.hours}h) · Sat {avail.prime.sat.slots} (~{avail.prime.sat.hours}h)</span>
                  {avail.prime.coverage != null && (
                    <span className={avail.prime.coverage < 1.5 ? "ml-1 font-bold text-[#e11d48]" : "ml-1 font-semibold text-[#15803d]"}
                      title={`Open Thu–Sat slots vs booked Thu–Sat demand (~${avail.prime.weeklyBooked}/wk booked). 1.5–2× = healthy.`}>
                      · {avail.prime.coverage}× coverage
                    </span>
                  )}
                </div>
              )}
              <div>📅 <span className="font-semibold">Next 2 weeks:</span> {avail.openSlots} open slots · ~{avail.openHours}h{avail.pctFree != null ? ` · ${avail.pctFree}% free` : ""}</div>
              {/* Only the ON case gets a line (owner, 10/28/2026): the old
                  "off — leads see all open times" was wrong, the page shows
                  at most 3 times a day either way. */}
              {avail.lookBusy?.on && (
                <div className="text-[#d97706]">⚠️ &ldquo;Look Busy&rdquo; is ON ({avail.lookBusy.percentage}%) — it hides real openings before the page picks its 3 a day. Turn it off in the GHL calendar (Look Busy is off fleet-wide since 10/28).</div>
              )}
            </div>
          )}
          {funnelReview?.checks?.length ? (
            <div className="pb-2 border-b border-[#d6ece9] space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[#0e8f88]">
                🛠️ Funnel setup <span className="font-medium normal-case text-[#697a91] tracking-normal">· vs the fleet research — fix top-down</span>
              </div>
              {funnelReview.stats?.pickedToPaid != null && (
                <div className="text-[11px] text-[#34568a]">
                  📊 <span className="font-semibold">Pay-through:</span> {funnelReview.stats.pickedToPaid}% of booked leads paid (30d)
                  <span className="text-[#697a91]"> · fleet median {funnelReview.stats.fleet.pickedToPaidMedian}%</span>
                </div>
              )}
              {funnelReview.checks.map((c, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className="text-sm leading-none mt-0.5">{c.emoji}</span>
                  <div>
                    <p className={cn(
                      "text-xs font-semibold",
                      c.severity === "fix" ? "text-[#b91c1c]" : c.severity === "good" ? "text-[#15803d]" : "text-[#1f3559]",
                    )}>{c.title}</p>
                    <p className="text-[11px] text-[#56678a] leading-snug">{c.body}</p>
                  </div>
                </div>
              ))}
              {funnelReview.igState?.fullFreeze && (
                <p className="pt-1 text-[10px] text-[#1d4ed8]">🧊 This funnel is frozen, so its page keeps the pictures saved that day. Unfreeze it on the Freeze screen to change them.</p>
              )}
              {funnelReview.igState?.hasWidget && !funnelReview.igState.fullFreeze && (
                <>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[#8595a8]">IG widget:</span>
                  <button
                    onClick={() => igAction(funnelReview.igState!.widgetOff ? "on" : "off")}
                    disabled={!!igBusy}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold disabled:opacity-50",
                      funnelReview.igState.widgetOff
                        ? "border-[#fca5a5] bg-[#fef2f2] text-[#b91c1c]"
                        : "border-[#cbd5e1] bg-white text-[#34568a]",
                    )}
                  >
                    {(igBusy === "off" || igBusy === "on") && <Loader2 size={9} className="animate-spin" />}
                    {funnelReview.igState.widgetOff ? "Hidden — turn back on" : "Turn widget off"}
                  </button>
                  <button
                    onClick={() => igAction(funnelReview.igState!.frozen ? "unfreeze" : "freeze")}
                    disabled={!!igBusy || funnelReview.igState.widgetOff || (!funnelReview.igState.frozen && !funnelReview.igState.hasSnapshot)}
                    title={!funnelReview.igState.hasSnapshot && !funnelReview.igState.frozen ? "No feed snapshot stored for this client yet" : undefined}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold disabled:opacity-50",
                      funnelReview.igState.frozen
                        ? "border-[#93c5fd] bg-[#eff6ff] text-[#1d4ed8]"
                        : "border-[#cbd5e1] bg-white text-[#34568a]",
                    )}
                  >
                    {(igBusy === "freeze" || igBusy === "unfreeze") && <Loader2 size={9} className="animate-spin" />}
                    {funnelReview.igState.frozen ? "Frozen — unfreeze" : "Freeze feed (keep today's posts)"}
                  </button>
                </div>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setIgGridOpen((o) => !o)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#34568a] hover:text-[#1f3559]"
                  >
                    <ChevronRight size={12} className={cn("text-[#94a3b8] transition-transform", igGridOpen && "rotate-90")} />
                    📸 Instagram grid on the funnel
                  </button>
                  {igGridOpen && (
                    <div className="mt-1.5 space-y-2 rounded-lg border border-[#e4ebf2] bg-white p-2.5">
                      {igFeedLoading ? (
                        <div className="flex items-center gap-2 text-[11px] text-[#697a91]"><Loader2 size={12} className="animate-spin" />Loading…</div>
                      ) : igFeedError ? (
                        <div className="text-[11px] text-[#b91c1c]">{igFeedError}</div>
                      ) : igFeed?.grid ? (
                        <IgGridBody grid={igFeed.grid} busy={igBusy} onPick={igPick} frozen={!!funnelReview.igState.frozen} widgetOff={!!funnelReview.igState.widgetOff}
                          slug={funnelReview.slug ?? ""} onGrid={(g) => setIgFeed((f) => f ? { ...f, grid: g } : f)} />
                      ) : igFeed ? (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#697a91]">
                          No Instagram pictures fetched for this funnel yet.
                          <button type="button" disabled={!!igBusy} onClick={() => igPick("refresh")} className="inline-flex items-center gap-1 rounded-full border border-[#cbd5e1] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#34568a] disabled:opacity-50">
                            {igBusy === "refresh" && <Loader2 size={9} className="animate-spin" />}
                            Fetch from Instagram now
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setIgFeedOpen((o) => !o)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#34568a] hover:text-[#1f3559]"
                  >
                    <ChevronRight size={12} className={cn("text-[#94a3b8] transition-transform", igFeedOpen && "rotate-90")} />
                    📈 Posts vs deposit rate
                  </button>
                  {igFeedOpen && (
                    <div className="mt-1.5 space-y-2 rounded-lg border border-[#e4ebf2] bg-white p-2.5">
                      {igFeedLoading ? (
                        <div className="flex items-center gap-2 text-[11px] text-[#697a91]"><Loader2 size={12} className="animate-spin" />Loading…</div>
                      ) : igFeedError ? (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#b91c1c]">
                          {igFeedError}
                          <button
                            type="button"
                            onClick={() => setIgFeedTick((t) => t + 1)}
                            className="rounded-full border border-[#cbd5e1] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#34568a]"
                          >
                            Try again
                          </button>
                        </div>
                      ) : igFeed ? (
                        <IgFeedBody
                          feed={igFeed}
                          busy={igBusy}
                          widgetOff={!!funnelReview.igState.widgetOff}
                          onFreezeBest={(id) => igAction("freeze", id)}
                          onUnfreeze={() => igAction("unfreeze")}
                        />
                      ) : null}
                    </div>
                  )}
                </div>
                </>
              )}
            </div>
          ) : null}
          {recommendations.map((r, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="text-sm leading-none mt-0.5">{r.emoji}</span>
              <div>
                <p className="text-xs font-semibold text-[#1f3559]">{r.title}</p>
                <p className="text-[11px] text-[#56678a] leading-snug">{r.body}</p>
                {r.steps && (
                  <ul className="mt-1 space-y-0.5">
                    {r.steps.map((s, j) => (
                      <li key={j} className="flex gap-1.5 text-[11px] text-[#56678a] leading-snug">
                        <span className="text-[#0e8f88]">•</span>{s}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
          {actionImpacts.length > 0 && (
            <div className="pt-2 border-t border-[#d6ece9]">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[#0e8f88] mb-1">📌 Did your actions work?</div>
              <ul className="space-y-1">
                {actionImpacts.map((a) => {
                  const d = new Date(a.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
                  const verdict = a.delta >= 2
                    ? { t: "✓ working — keep it", c: "text-[#15803d]" }
                    : a.delta <= -2
                      ? { t: "✗ conv dropped — consider reversing", c: "text-[#e11d48]" }
                      : { t: "≈ no clear effect yet — give it a few more days", c: "text-[#8595a8]" };
                  return (
                    <li key={a.date + a.note} className="text-[11px] leading-snug text-[#56678a]">
                      <strong className="text-[#1f3559]">{d}</strong> — {a.note}: conv {Math.round(a.at)}% → {Math.round(a.after)}%{" "}
                      <span className={`font-semibold ${verdict.c}`}>{verdict.t}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Conversion timeline — rolling 7-day rates over the last 60 days,
          with the Activity & Changes Log entries pinned at their dates. */}
      {trend.points.some((p) => p.n > 0) && (() => {
        const W = 292, H = 52, X0 = 4, Y0 = 16;
        // Group logged changes by date and map onto timeline positions.
        const dateIdx = new Map(trend.points.map((p, i) => [p.date, i]));
        const pinGroups: { date: string; idx: number; notes: string[]; num: number }[] = [];
        for (const c of changes) {
          const idx = dateIdx.get(c.action_date);
          if (idx == null) continue;
          // Include the author so it's clear who made each change.
          const who = c.created_by_email ? c.created_by_email.split("@")[0] : "";
          const label = who ? `${c.note} (${who.charAt(0).toUpperCase() + who.slice(1)})` : c.note;
          const g = pinGroups.find((p) => p.date === c.action_date);
          if (g) g.notes.push(label);
          else pinGroups.push({ date: c.action_date, idx, notes: [label], num: pinGroups.length + 1 });
        }
        const vals = trend.points.map((p) => p.conv).filter((v): v is number => v != null);
        const yMax = Math.max(10, Math.ceil(Math.max(...vals, 0) / 10) * 10);
        const px = (i: number) => X0 + (i * W) / (trend.points.length - 1);
        const py = (v: number) => Y0 + H - (v / yMax) * H;
        const convPath = (() => {
          let d = "", pen = false;
          trend.points.forEach((p, i) => {
            if (p.conv == null) { pen = false; return; }
            d += `${pen ? "L" : "M"}${px(i).toFixed(1)},${py(p.conv).toFixed(1)}`;
            pen = true;
          });
          return d;
        })();
        let convNow: number | null = null;
        for (let i = trend.points.length - 1; i >= 0; i--) { if (trend.points[i].conv != null) { convNow = trend.points[i].conv; break; } }
        // For each pin: conv at the change vs ~a week later — did the action move it?
        const convAround = (idx: number) => {
          const at = trend.points[idx]?.conv ?? null;
          let after: number | null = null;
          for (let i = Math.min(idx + 7, trend.points.length - 1); i > idx; i--) {
            const v = trend.points[i]?.conv;
            if (v != null) { after = v; break; }
          }
          return { at, after };
        };
        const fmtD = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
        return (
          <div className="order-1 rounded-lg border border-[#e4ebf2] bg-white p-2.5">
            <div className="flex items-center gap-2 flex-wrap text-[11px] font-bold uppercase tracking-wide text-[#34568a]">
              <span>📈 Conversion timeline <span className="font-medium normal-case text-[#697a91] tracking-normal">· last 60 days · 📌 = {pinsScope === "mine" ? "my logged change" : "logged change"}</span></span>
              <span className="ml-auto inline-flex rounded-md border border-[#d7e0ea] overflow-hidden normal-case tracking-normal font-semibold">
                {(["mine", "all"] as const).map((k) => (
                  <button key={k} onClick={() => setPinsScope(k)}
                    className={cn("px-2 py-0.5 text-[10px]", pinsScope === k ? "bg-[#0e8f88] text-white" : "bg-white text-[#34568a] hover:bg-[#f6f9fc]")}>
                    {k === "mine" ? "My pins" : "Everyone"}
                  </button>
                ))}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-3 flex-wrap text-[11px]">
              <span><span className="inline-block w-2.5 h-[3px] rounded align-middle mr-1" style={{ background: "#15803d" }} />💰 Conv {convNow == null ? "—" : `${Math.round(convNow)}%`} <span className="text-[#8595a8]">leads → deposits (rolling 7-day)</span></span>
            </div>
            <svg viewBox="0 0 300 84" className="w-full mt-1" role="img" aria-label="Lead-to-deposit conversion trend, last 60 days">
              {[0, 0.5, 1].map((f) => (
                <g key={f}>
                  <line x1={X0} x2={X0 + W} y1={Y0 + H - f * H} y2={Y0 + H - f * H} stroke="#eef3f8" strokeWidth={1} />
                  <text x={X0 + W} y={Y0 + H - f * H - 2} fontSize={7} fill="#a6b3c4" textAnchor="end">{Math.round(f * yMax)}%</text>
                </g>
              ))}
              <path d={convPath} fill="none" stroke="#15803d" strokeWidth={1.8} strokeLinecap="round" />
              {pinGroups.map((g) => (
                <g key={g.date}>
                  <title>{`${fmtD(g.date)} — ${g.notes.join(" · ")}`}</title>
                  <line x1={px(g.idx)} x2={px(g.idx)} y1={Y0 - 2} y2={Y0 + H} stroke="#ea580c" strokeWidth={1} strokeDasharray="2 2" />
                  <circle cx={px(g.idx)} cy={8} r={5.5} fill="#ea580c" />
                  <text x={px(g.idx)} y={10.5} fontSize={7} fill="#ffffff" textAnchor="middle" fontWeight="bold">{g.num}</text>
                </g>
              ))}
              <text x={X0} y={80} fontSize={7.5} fill="#8595a8">{fmtD(trend.points[0].date)}</text>
              {/* Mid-way dates every ~2 weeks, so a peak can be placed on the calendar (owner, 10/26/2026). */}
              {[0.25, 0.5, 0.75].map((f) => {
                const idx = Math.round(f * (trend.points.length - 1));
                return (
                  <g key={f}>
                    <line x1={px(idx)} x2={px(idx)} y1={Y0 + H} y2={Y0 + H + 2.5} stroke="#c3cdd9" strokeWidth={1} />
                    <text x={px(idx)} y={80} fontSize={7.5} fill="#8595a8" textAnchor="middle">{fmtD(trend.points[idx].date)}</text>
                  </g>
                );
              })}
              <text x={X0 + W} y={80} fontSize={7.5} fill="#8595a8" textAnchor="end">{fmtD(trend.points[trend.points.length - 1].date)}</text>
            </svg>
            {pinGroups.length > 0 ? (
              <ul className="mt-1 space-y-0.5">
                {pinGroups.map((g) => {
                  const { at, after } = convAround(g.idx);
                  const delta = at != null && after != null ? Math.round(after) - Math.round(at) : null;
                  return (
                    <li key={g.date} className="flex items-start gap-1.5 text-[11px] leading-snug">
                      <span className="shrink-0 mt-[1px] w-4 h-4 rounded-full bg-[#ea580c] text-white text-[9px] font-bold flex items-center justify-center">{g.num}</span>
                      <span className="text-[#34568a]">
                        <strong className="text-[#1f3559]">{fmtD(g.date)}</strong> — {g.notes.join(" · ")}
                        {at != null && after != null && (
                          <span className={`ml-1 font-semibold whitespace-nowrap ${delta != null && delta > 0 ? "text-[#15803d]" : delta != null && delta < 0 ? "text-[#e11d48]" : "text-[#8595a8]"}`}>
                            · conv {Math.round(at)}% → {Math.round(after)}%{delta != null && delta !== 0 ? ` (${delta > 0 ? "+" : ""}${delta})` : ""}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-1 text-[10px] text-[#8595a8]">
                {pinsScope === "mine" && allChanges.length > 0
                  ? <>None of the {allChanges.length} logged change{allChanges.length === 1 ? "" : "s"} in this window are yours — switch to <strong>Everyone</strong> to see them.</>
                  : <>No changes logged in this window — add them in the <strong>Activity &amp; Changes Log</strong> below and they&apos;ll show as 📌 pins on the timeline.</>}
              </p>
            )}
            {(funnel.path.funnel.booked > 0 || funnel.path.ai.booked > 0) && (() => {
              // Which path books better AND which converts its bookings to
              // money — lives under the timeline (user request 2026-08-30).
              const rows = [
                { emoji: "📋", label: "Through the funnel", ...funnel.path.funnel },
                { emoji: "🤖", label: "Through the AI chat", ...funnel.path.ai },
              ].map((r) => ({ ...r, rate: r.booked > 0 ? Math.round((r.dep / r.booked) * 100) : null }));
              const best = rows[0].rate != null && rows[1].rate != null && rows[0].rate !== rows[1].rate
                ? (rows[0].rate > rows[1].rate ? 0 : 1) : -1;
              return (
                <div className="mt-2 pt-2 border-t border-[#eef3f8]">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-[#34568a] mb-1">📅 Where the bookings come from <span className="font-medium normal-case text-[#697a91] tracking-normal">· all time</span></div>
                  {rows.map((r, i) => (
                    <div key={r.label} className="flex items-center justify-between gap-2 text-[11px] text-[#1f3559] py-0.5">
                      <span className="whitespace-nowrap">{r.emoji} {r.label}</span>
                      <span className="text-[#697a91] whitespace-nowrap">
                        <strong className="text-[#1f3559]">{r.booked}</strong> booked · {r.dep} paid{r.rate != null ? ` (${r.rate}%)` : ""}
                        {best === i && <span className="ml-1 px-1 py-0.5 rounded bg-[#e7f6ec] border border-[#bfe3cd] text-[#15803d] text-[9px] font-bold">converts better</span>}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        );
      })()}
      </div>

      {/* Legend + 14-day list (left on desktop) */}
      <div className="space-y-2 min-w-0 md:order-1">
      <button onClick={() => setShowLegend((s) => !s)} className="text-[11px] font-medium text-[#0e8f88] hover:underline">
        {showLegend ? "Hide legend" : "Show legend"}
      </button>
      {showLegend && (
        <div className="rounded-lg bg-[#f7fafc] border border-[#eef3f8] p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
          {LEGEND_ORDER.map((s) => (
            <div key={s} className="flex items-center gap-1.5 text-xs text-[#34568a]"><span>{STATUS[s].emoji}</span>{STATUS[s].legend}</div>
          ))}
        </div>
      )}

      {/* 14-day accordion */}
      <ul className="rounded-lg border border-[#eef3f8] divide-y divide-[#f1f5f9] overflow-hidden">
        {days.map((d) => {
          const arr = byDay.get(d) ?? [];
          const open = openDay === d;
          return (
            <li key={d}>
              <button onClick={() => setOpenDay(open ? null : d)}
                className={`w-full flex items-center gap-2 px-3 py-2 text-left transition-colors ${open ? "bg-[#eef7f6]" : "hover:bg-[#fafcfe]"} ${arr.length ? "" : "opacity-60"}`}>
                <ChevronRight size={13} className={`text-[#94a3b8] transition-transform ${open ? "rotate-90" : ""}`} />
                <span className="text-sm font-medium text-[#1f3559] w-[120px] shrink-0">{dayMeta(d)}</span>
                <span className="text-xs text-[#697a91] shrink-0">{arr.length} {arr.length === 1 ? "lead" : "leads"}</span>
                <span className="ml-auto text-xs tracking-wide truncate">{emojiSummary(arr)}</span>
              </button>
              {open && (
                <div className="px-3 pb-2.5 pt-0.5 bg-[#fcfdfe]">
                  {arr.length === 0 ? (
                    <p className="text-xs text-[#8595a8] py-1.5">No new leads this day.</p>
                  ) : (
                    <ul className="space-y-1">
                      {arr.map((l) => {
                        const cfg = STATUS[l.status];
                        return (
                          <li key={l.id} className="flex items-center gap-2 text-sm flex-wrap">
                            <span title={cfg.legend}>{cfg.emoji}</span>
                            <span className="font-medium text-[#1f3559]">{l.contact_name || l.email || "—"}</span>
                            {l.contact_id && l.location_id && (
                              <a href={`https://app.gohighlevel.com/v2/location/${l.location_id}/conversations/conversations/${l.contact_id}`}
                                target="_blank" rel="noreferrer"
                                title="Open this lead's conversation in GoHighLevel"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border bg-white text-[#0e8f88] border-[#a7e3df] hover:bg-[#e6f7f5]">
                                <MessageCircle size={10} /> chat
                              </a>
                            )}
                            <span className="text-[#697a91]">— {cfg.short(l.ai_off)}</span>
                            {l.price_signal === "silent" && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#fff1e8] text-[#ea580c] border border-[#fed0b0]" title="Got the offer (knows the price), then stopped replying — possible price pushback">🔇 silent after offer</span>
                            )}
                            {l.price_signal === "objection" && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#fde8ee] text-[#e11d48] border border-[#f5c2cf]" title="Mentioned cost/price concern after the offer">💸 too expensive</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      </div>
    </div>
  );

  return (
    <div className="space-y-2">
      <CpdBrief ownerKey={ownerKey} />
      <button type="button" onClick={toggleDetails} className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#34568a] hover:text-[#1f3559]">
        <ChevronRight size={12} className={cn("transition-transform", showDetails && "rotate-90")} />
        {showDetails ? "Hide the details" : "Show all the details (leads, funnels, calendar, Instagram grid)"}
      </button>
      {showDetails && details}
    </div>
  );
}
