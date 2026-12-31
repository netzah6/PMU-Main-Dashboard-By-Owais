"use client";
import { TeamChip, TeamName } from "@/components/ui/TeamChip";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import StuckAfterCall from "@/components/sales/StuckAfterCall";
import { Loader2, Copy, Check, RefreshCw } from "lucide-react";
import { cn, userColor } from "@/lib/utils";
import type { SalesBoard as Board, SetterStats, CloserStats, Todo, Win } from "@/lib/sales-board";
import { TARGETS, WINDOWS, FORMER } from "@/lib/sales-board";
import { CloserPayments } from "@/components/sales/CloserPayments";
import { viewAsHeaders, setViewAsName, VIEW_AS_EVENT } from "@/lib/view-as";
import type { DiscCalendarState, DiscStats } from "@/lib/disc-calendar-stats";

import type { OutreachNames } from "@/lib/outreach-box";
import { QuickStartTracker } from "@/components/sales/QuickStartTracker";
import { QsPicture } from "@/components/sales/QsPicture";
import { StageBox } from "@/components/sales/StageBox";
import { BoardViews } from "@/components/sales/BoardViews";
import { AiAgents } from "@/components/sales/AiAgents";
import type { BoardFlow as BFlow } from "@/lib/board-flow";
import type { QsPicture as QsPic } from "@/lib/qs-picture";
import type { DailyOutreachLine } from "@/lib/daily-outreach";

/* Sales tab clean-up (owner 12/21/2026: "seems a bit messy, clean it up"): few
   boxes, big numbers on top, everything else one click away. Nothing removed. */
function Fold({ title, children, tone = "plain" }: { title: ReactNode; children: ReactNode; tone?: "plain" | "red" }) {
  return (
    <details className={cn("group rounded-lg border px-3 py-1.5", tone === "red" ? "border-[#f5c2cf] bg-[#fde8ee]" : "border-[#e4ebf2] bg-white")}>
      <summary className={cn("cursor-pointer list-none text-[12px] font-semibold", tone === "red" ? "text-[#be123c]" : "text-[#34568a]")}>
        <span className="inline-block transition-transform group-open:rotate-90">▸</span> {title}
      </summary>
      <div className="mt-1.5">{children}</div>
    </details>
  );
}
type DiscCal = Omit<DiscCalendarState, "talkCache"> | null | undefined;

/* The Sales tab: two seats — the appointment setter (discovery calls) and the
   closer (demo calls). For each: the KPIs the trackers print, graded against
   the same targets, and a to-do list of the people slipping through (no-shows,
   cancellations, didn't-book, missing status) with their follow-up count. */

const GHL_CONTACTS = "https://app.gohighlevel.com/v2/location/SfpNMJ5YU9lBkxss47lK/contacts/smart_list/All";

const KIND: Record<Todo["kind"], { label: string; icon: string; cls: string; hint: string }> = {
  booked:       { label: "Booked a demo",      icon: "📆", cls: "bg-sky-50 text-sky-700 border-sky-200", hint: "Discovery done and a demo booked — the demo's outcome is shown next to it." },
  no_show:      { label: "Discovery no-show", icon: "❌", cls: "bg-rose-50 text-rose-700 border-rose-200", hint: "Booked a discovery call and didn't show — call, text, rebook." },
  cancelled:    { label: "Cancelled",          icon: "⛔", cls: "bg-amber-50 text-amber-800 border-amber-200", hint: "Cancelled the discovery — find out why and rebook." },
  didnt_book:   { label: "Didn't book a demo", icon: "📵", cls: "bg-orange-50 text-orange-700 border-orange-200", hint: "Showed to the discovery, no demo booked — follow up." },
  no_status:    { label: "Missing status",     icon: "❓", cls: "bg-slate-100 text-slate-700 border-slate-300", hint: "The call time has passed and the sheet has no status — update it." },
  demo_no_show: { label: "Demo no-show",       icon: "❌", cls: "bg-rose-50 text-rose-700 border-rose-200", hint: "Booked a demo and didn't show — call, text, rebook." },
  didnt_close:  { label: "Didn't close",       icon: "💬", cls: "bg-orange-50 text-orange-700 border-orange-200", hint: "Had the demo, didn't buy — follow up." },
  upcoming:     { label: "Upcoming demo",      icon: "📅", cls: "bg-teal-50 text-teal-700 border-teal-200", hint: "Coming up — confirm and prepare." },
  closed:       { label: "Closed",             icon: "✅", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", hint: "Won — upfront collected as logged in the sheet." },
};

// Short seat names so the whole filter row fits one line.
const SEAT_SHORT: Record<string, string> = { setter: "📞 Setter", closer: "🤝 Closer", team: "👥 Team" };

const fmtWhen = (iso: string | null) => iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
const grade = (v: number | null, target: number) => v == null ? "gray" : v >= target ? "green" : v >= target * 0.8 ? "yellow" : "red";
const TONE: Record<string, string> = {
  green: "bg-[#e6f7ee] text-[#15803d] border-[#86efac]", yellow: "bg-[#fff7ec] text-[#d97706] border-[#fcd9a8]",
  red: "bg-[#fde8ee] text-[#be123c] border-[#f5c2cf]", gray: "bg-[#f1f5f9] text-[#64748b] border-[#e2e8f0]",
};

function Kpi({ label, value, sub, tone = "gray", hint }: { label: string; value: string; sub?: string; tone?: string; hint?: string }) {
  return (
    <div className={cn("rounded-lg border px-2 py-1.5 min-w-0", TONE[tone])} title={hint ? `${hint}${sub ? `\n${sub}` : ""}` : sub}>
      <div className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wide opacity-80 truncate">{label}</div>
      <div className="text-base sm:text-lg font-extrabold leading-tight">{value}</div>
      {sub && <div className="text-[9px] sm:text-[10px] opacity-80 leading-tight line-clamp-2">{sub}</div>}
    </div>
  );
}

function CopyName({ name }: { name: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button onClick={() => { navigator.clipboard.writeText(name).then(() => { setOk(true); setTimeout(() => setOk(false), 1200); }); }}
      className="text-[#8595a8] hover:text-[#0e8f88]" title="Copy the name (then search it in GHL)">
      {ok ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

/* Tooltip on the dots: every follow-up the call log shows, newest last. */
function fuTitle(t: Todo): string {
  if (t.fuSource !== "ghl") return t.lastFollowUp ? `From the sheet — last follow-up: ${t.lastFollowUp}` : "Not synced from GHL yet (sheet shows none) — press Refresh follow-ups";
  if (!t.fuEvents?.length) return "GHL call log: no follow-up yet (a call over 30 s, or 2 call attempts + a text)";
  return "GHL call log:\n" + t.fuEvents.map((e) => `${new Date(e.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} — ${e.detail}`).join("\n");
}

function TodoList({ todos, who, kinds, win }: { todos: Todo[]; who: string; kinds: Todo["kind"][]; win: Win }) {
  const [kind, setKind] = useState<Todo["kind"] | "all">("all");
  const mine = todos.filter((t) => (who === "ALL" || t.who === who) && kinds.includes(t.kind) && (t.kind === "upcoming" || t.ageDays <= win));
  const shown = mine.filter((t) => kind === "all" || t.kind === kind);
  const counts = Object.fromEntries(kinds.map((k) => [k, mine.filter((t) => t.kind === k).length]));
  return (
    <div className="rounded-xl border border-[#e4ebf2] bg-white">
      <div className="px-3 py-2 border-b border-[#eef3f8] flex items-center gap-2 flex-nowrap overflow-x-auto [&>*]:shrink-0 [&_button]:whitespace-nowrap">
        <span className="text-sm font-bold text-[#1f3559] whitespace-nowrap">Last {win} days</span>
        <span className="text-[11px] text-[#697a91] whitespace-nowrap">{mine.filter((t) => t.urgent).length} need attention</span>
        <div className="ml-auto flex gap-1 flex-nowrap">
          <button onClick={() => setKind("all")} className={cn("px-2 py-0.5 rounded text-[11px] font-semibold border", kind === "all" ? "bg-[#1f3559] text-white border-[#1f3559]" : "bg-white text-[#34568a] border-[#d7e0ea]")}>All ({mine.length})</button>
          {kinds.map((k) => (
            <button key={k} onClick={() => setKind(k)} className={cn("px-2 py-0.5 rounded text-[11px] font-semibold border", kind === k ? "bg-[#1f3559] text-white border-[#1f3559]" : KIND[k].cls)}>
              {KIND[k].icon} {KIND[k].label} ({counts[k]})
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="px-3 py-4 text-sm text-[#8595a8]">Nothing here — everyone in this list has been handled. 🎉</p>
      ) : (
        <ul className="divide-y divide-[#eef3f8] max-h-[60vh] overflow-y-auto">
          {shown.map((t, i) => (
            <li key={i} className={cn("px-3 py-2 flex items-center gap-2 flex-wrap text-[12px]", t.urgent && "bg-[#fffaf5]")}>
              <span className={cn("px-1.5 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap", KIND[t.kind].cls)} title={KIND[t.kind].hint}>{KIND[t.kind].icon} {KIND[t.kind].label}</span>
              <a href={GHL_CONTACTS} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#1f3559] hover:underline" title="Open GHL contacts (name copied with the button)">{t.name}</a>
              <CopyName name={t.name} />
              {(who === "ALL" || t.who === FORMER) && <span className="text-[#697a91]">· {t.who === FORMER ? `sheet says ${t.sheetWho}` : <TeamName name={t.who} />}</span>}
              <span className="text-[#697a91] whitespace-nowrap">· {fmtWhen(t.when)}{t.kind !== "upcoming" && t.ageDays > 0 ? ` · ${t.ageDays}d ago` : ""}</span>
              {t.kind === "booked" && t.demo && (() => {
                const o = t.demo.outcome;
                const M: Record<typeof o, { txt: string; cls: string }> = {
                  showed: { txt: "✅ Demo showed", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
                  no_show: { txt: "❌ Demo NO-SHOW", cls: "bg-rose-50 text-rose-700 border-rose-200" },
                  cancelled: { txt: "⛔ Demo cancelled", cls: "bg-amber-50 text-amber-800 border-amber-200" },
                  upcoming: { txt: "📅 Demo coming up", cls: "bg-teal-50 text-teal-700 border-teal-200" },
                  pending: { txt: "❓ Demo happened, no status yet", cls: "bg-slate-100 text-slate-700 border-slate-300" },
                  missing: { txt: "❓ Not in the demos sheet", cls: "bg-slate-100 text-slate-700 border-slate-300" },
                };
                return <span className={cn("px-1.5 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap", M[o].cls)} title={t.demo.when ? `Demo ${fmtWhen(t.demo.when)}` : undefined}>{M[o].txt}{t.demo.when ? ` · ${fmtWhen(t.demo.when)}` : ""}</span>;
              })()}
              {t.kind === "closed" && <span className="font-bold text-[#15803d]">{t.amount ? `$${t.amount.toLocaleString()}` : "no upfront logged"}</span>}
              {t.kind !== "upcoming" && t.kind !== "no_status" && t.kind !== "closed" && (t.kind !== "booked" || t.demo?.outcome === "no_show") && (
                <span className="inline-flex items-center gap-0.5 ml-1" title={fuTitle(t)}>
                  {[0, 1, 2].map((n) => <span key={n} className={cn("w-2.5 h-2.5 rounded-full border", n < t.followUps ? "bg-[#15B7AE] border-[#15B7AE]" : "bg-white border-[#c3cdd9]")} />)}
                  <span className="ml-1 text-[10px] text-[#697a91]">{t.followUps > 3 ? `${t.followUps} follow-ups` : `${t.followUps}/3 follow-ups`}{t.fuSource === "sheet" ? " (sheet)" : ""}</span>
                  {t.fuSource === "ghl" && t.lastFollowUp && <span className="ml-1 text-[10px] text-[#8595a8]">· last {t.lastFollowUp}</span>}
                </span>
              )}
              {t.urgent && <span className="text-[10px] font-bold text-[#be123c]">← {t.followUps === 0 && t.kind !== "no_status" ? "no follow-up yet" : t.kind === "no_status" ? "update the sheet" : "next follow-up due"}</span>}
              {t.notes && <span className="w-full text-[11px] text-[#8595a8] italic pl-1">“{t.notes}”</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* Discovery calls from the 2 discovery calendars (owner 12/17/2026). One
   booking = one call, counted on its call date. "Not marked" = the call time
   passed, nobody set Showed / No-show, and no real talk is in the call log. */
function DiscCalendarRow({ cal, who, win }: { cal: DiscCal; who: string; win: Win }) {
  if (!cal) return <div className="text-[11px] text-[#8595a8]">Discovery calendar numbers are loading (first run in up to 30 min).</div>;
  const seat = who === "ALL" ? "ALL" : cal.seats.find((n) => n.toLowerCase() === who.toLowerCase().split(/\s+/)[0]);
  const s: DiscStats | undefined = seat ? cal.stats[seat]?.[win] : undefined;
  if (!s) return <div className="text-[11px] text-[#8595a8]">No discovery calendar calls for {who} in the last {win} days.</div>;
  const p = (v: number | null) => v == null ? "—" : `${v}%`;
  const ago = Math.round((Date.now() - Date.parse(cal.checkedAt)) / 60000);
  const na = cal.noAnswer ?? [];
  const since = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  return (
    <div className="space-y-1">
      {na.length > 0 && (
        <Fold tone="red" title={<>💬 Replied, no answer yet: {na.length}</>}>
          <div className="text-[10px] text-[#be123c] opacity-80 mb-1">Missed-call artists whose last text is theirs (30 min+). Answer them in GHL — the AI left these to the team.</div>
          <ul className="space-y-0.5">
            {na.slice(0, 15).map((x) => (
              <li key={x.contactId} className="text-[11px] text-[#1f3559] truncate">
                <a href={`https://app.gohighlevel.com/v2/location/SfpNMJ5YU9lBkxss47lK/contacts/detail/${x.contactId}`} target="_blank" rel="noreferrer" className="font-semibold underline">{x.name}</a>
                <span className="text-[#8595a8]"> · {since(x.at)} · </span>&ldquo;{x.text}&rdquo;
              </li>
            ))}
          </ul>
        </Fold>
      )}
      <div className="text-[10px] font-bold uppercase tracking-wide text-[#697a91]">Discovery calls · updated {ago < 1 ? "now" : `${ago} min ago`}</div>
      <div className="grid grid-cols-4 gap-1.5">
        <Kpi label="Booked" value={String(s.booked)} sub={`${s.people} people`} hint="Discovery bookings whose call time is in the window (cancelled included). Same person booked twice = 2 calls." />
        <Kpi label="Showed" value={String(s.held)} sub={`${s.heldMarked} marked · ${s.heldTalk} by call`} tone="green" hint="Showed up = marked Showed, OR not marked but the call log shows a real talk (picked up, 60 s+) around the call time." />
        <Kpi label="Show rate" value={p(s.showUp)} sub={`target ${TARGETS.discShowUp}%`} tone={grade(s.showUp, TARGETS.discShowUp)} hint="showed up ÷ (calls booked − cancelled). Not-marked calls count as not showed up." />
        <Kpi label="→ Demo" value={String(s.heldToDemo)} sub={`of ${s.held} showed up`} hint="Calls where the artist showed up, followed by a demo booking on the demo calendar." />
      </div>
      <Fold title={<>More discovery numbers · missed {s.missed} · not marked {s.notMarked}</>}>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
        <Kpi label="Missed" value={String(s.missed)} sub={`${s.missedPeople} people`} tone={s.missed > 0 ? "red" : "gray"} hint="Marked No-show on the calendar." />
        <Kpi label="Not marked" value={String(s.notMarked)} sub="mark Showed / No-show" tone={s.notMarked > 0 ? "red" : "gray"} hint="Call time passed, still 'confirmed', and no real talk in the call log. Not counted as showed up or missed — please mark them on the calendar." />
        <Kpi label="Cancelled" value={String(s.cancelled)} hint="Cancelled (or invalid) on the calendar." />
        <Kpi label="Missed → new call" value={String(s.rebooked)} sub={`of ${s.missed} missed`} hint="Missed calls where the person booked another discovery call later (not cancelled)." />
        <Kpi label="Showed on new call" value={String(s.showedOnNew)} sub={`of ${s.rebooked} rebooked`} tone={s.showedOnNew > 0 ? "green" : "gray"} hint="Of those new calls, how many the artist showed up to." />
      </div>
      </Fold>
      <OutreachPlan cal={cal} />
    </div>
  );
}

/* Outreach plan (Task 132, owner "Yes, build it" 12/18): ONE line per artist group —
   who is left to reach, texts the timers will send in the next 7 days, and what came
   back. A click on a line opens its rule in plain words and the day-by-day plan.
   Read only: nothing here sends. Live from GHL every 30 min. */
export function OutreachPlan({ cal }: { cal: NonNullable<DiscCal> }) {
  // The Quick Start group has its own tracker at the top (owner 12/21), so it is not repeated here.
  const groups = (cal.outreach ?? []).filter((o) => !o.tracker);
  const pools = cal.pools ?? [];
  if (!groups.length && !pools.length) return null;
  const d = (n: number | undefined) => (n == null ? "—" : String(n));
  const week = (o: (typeof groups)[number]) => (o.plan ? String(o.plan.slice(0, 7).reduce((a, x) => a + x.n, 0)) : "—");
  const head = "grid grid-cols-[minmax(0,2.2fr)_repeat(7,minmax(0,1fr))] gap-1 items-center";
  return (
    <Fold title={<>📣 Other outreach groups · {groups.length + pools.length}</>}>
      <div className="text-[10px] text-[#8595a8] mb-1">Live from GHL every 30 min. Click a line for its rule, the day plan and the names. &ldquo;7 d&rdquo; = texts planned in the next 7 days. Nothing here sends.</div>
      <div className={`${head} text-[9px] font-bold uppercase text-[#697a91] border-b border-[#dbe4ef] pb-0.5`}>
        <span>Group</span><span title="Not reached yet and not stopped">Left</span><span title="Texts the timer will send in the next 7 days">7 d</span><span title="Reached">Reach</span><span title="Replied">Reply</span><span title="Booked">Book</span><span title="Showed">Show</span><span title="Stops">Stop</span>
      </div>
      {groups.map((o) => (
        <details key={o.key} className="border-b border-[#eef2f7]">
          <summary className={`${head} cursor-pointer text-[11px] text-[#1f3559] py-0.5 list-none`}>
            <span className="truncate font-semibold">{o.name}</span><span>{o.waiting}</span><span>{week(o)}</span><span className="text-[#15803d]">{o.reached}</span><span>{o.replied}</span><span>{o.booked}</span><span>{o.showed}</span><span className={o.stops ? "text-[#be123c]" : ""}>{o.stops}</span>
          </summary>
          <div className="text-[10px] text-[#495a72] pl-2 pb-1 space-y-0.5">
            {o.rule && <div>{o.rule}</div>}
            <div>In group {o.inGroup}{o.texted != null ? ` · texted ${o.texted}` : ""}{o.takenOut ? ` (${o.takenOut} taken out before their text)` : ""} · label &ldquo;{o.tag}&rdquo; from {new Date(o.start).toLocaleDateString("en-US", { timeZone: "UTC" })}{o.bookedCancelled ? ` · ${o.bookedCancelled} booked, then cancelled (not counted)` : ""}</div>
            {o.names && <OutreachNameLists names={o.names} />}
            {o.plan ? (
              <div>Planned texts (about, Pacific days): {o.plan.filter((x) => x.n > 0).map((x) => `${x.day}: ${x.n}`).join(" · ") || "none in the next 14 days"}</div>
            ) : (
              <div>{o.planNote ?? "No batch planned."}</div>
            )}
          </div>
        </details>
      ))}
      {pools.map((o) => (
        <details key={o.key} className="border-b border-[#eef2f7]">
          <summary className={`${head} cursor-pointer text-[11px] text-[#1f3559] py-0.5 list-none`}>
            <span className="truncate font-semibold">{o.name}</span><span>{o.left}</span><span title="No batch planned">—</span><span>{d(undefined)}</span><span>—</span><span>—</span><span>—</span><span>—</span>
          </summary>
          <div className="text-[10px] text-[#495a72] pl-2 pb-1 space-y-0.5"><div>{o.rule}</div><div>{o.planNote} Not reached yet, so there is nothing to count back.</div></div>
        </details>
      ))}
    </Fold>
  );
}

/* Names behind each number (owner yes 12/21): one small click per number, A–Z. */
function OutreachNameLists({ names }: { names: OutreachNames }) {
  const lists: Array<[string, string[]]> = [
    ["Texted", names.texted], ["Reached (delivered)", names.reached], ["Left (not reached)", names.waiting],
    ["Replied", names.replied], ["Booked", names.booked], ["Stops", names.stops],
  ];
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5">
      {lists.map(([label, list]) => (
        <details key={label} className="basis-full">
          <summary className="cursor-pointer text-[#34568a] list-none">▸ {label} · {list.length}</summary>
          <div className="pl-3 text-[#495a72]">{list.length ? list.join(", ") : "nobody"}</div>
        </details>
      ))}
    </div>
  );
}

function SetterView({ b, who, win }: { b: Board & { discCal?: DiscCal }; who: string; win: Win }) {
  const s: SetterStats | undefined = b.setterStats[who]?.[win];
  if (!s) return null;
  const p = (v: number | null) => v == null ? "—" : `${v}%`;
  return (
    <div className="space-y-3">
      <DiscCalendarRow cal={b.discCal} who={who} win={win} />
      <Fold title={<>Demos from Jennifer&apos;s tracker · {s.demoScheduled} booked · book rate {p(s.bookRate)}</>}>
      <div className="text-[10px] text-[#697a91] mb-1">By sign-up date.</div>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
        <Kpi label="Leads in tracker" value={String(s.total)} sub={`${s.noStatus} without a status`} tone={s.noStatus > 0 ? "yellow" : "gray"} hint="Rows in Jennifer's tracker signed up in the window (one row per person, latest status only)" />
        <Kpi label="Tracker show-up" value={p(s.showUp)} sub={`${s.noShow} no-show · ${s.cancelled} cancelled (latest status only)`} tone="gray" hint="Old number from the tracker: (rows − no-shows − cancelled) ÷ rows. The calendar row above is the real show-up." />
        <Kpi label="Demos booked" value={String(s.demoScheduled)} sub={`${s.didntBook} didn't book · ${s.disqualified} disqualified`} tone="gray" />
        <Kpi label="Book rate" value={p(s.bookRate)} sub={`target ${TARGETS.bookRate}% · ${p(s.bookRateExDisq)} excl. disqualified`} tone={grade(s.bookRate, TARGETS.bookRate)} hint="demos booked ÷ discoveries (the tracker's definition)" />
        <Kpi label="Demo show-up" value={p(s.demoShowUp)} sub={`target ${TARGETS.demoShowUp}%`} tone={grade(s.demoShowUp, TARGETS.demoShowUp)} hint="Of the demos this setter booked that have a status, how many actually happened" />
      </div>
      </Fold>
      <Fold title={<>📋 People to follow up</>}>
        <TodoList todos={b.setterTodos} who={who} win={win} kinds={["booked", "no_show", "cancelled", "didnt_book", "no_status"]} />
      </Fold>
    </div>
  );
}

function CloserView({ b, who, win }: { b: Board; who: string; win: Win }) {
  const s: CloserStats | undefined = b.closerStats[who]?.[win];
  if (!s) return null;
  const p = (v: number | null) => v == null ? "—" : `${v}%`;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
        <Kpi label="Demos" value={String(s.total)} sub={`${s.noStatus} without a status`} tone={s.noStatus > 0 ? "yellow" : "gray"} hint="Demos in the window (by demo date)" />
        <Kpi label="Demo show-up" value={p(s.showUp)} sub={`target ${TARGETS.demoShowUp}% · ${s.noShow} no-show`} tone={grade(s.showUp, TARGETS.demoShowUp)} hint="(demos − no-shows − cancelled) ÷ demos" />
        <Kpi label="Closed" value={String(s.closed)} sub={`${s.didntClose} didn't close`} tone="gray" />
        <Kpi label="Close rate" value={p(s.closeRate)} sub={`target ${TARGETS.closeRate}%`} tone={grade(s.closeRate, TARGETS.closeRate)} hint="closed ÷ demos that happened" />
        <Kpi label="Upfront collected" value={`$${s.upfront.toLocaleString()}`} tone={s.upfront > 0 ? "green" : "gray"} />
      </div>
      <Fold title={<>💵 Payments</>}><CloserPayments who={who} /></Fold>
      <Fold title={<>📋 People to follow up</>}>
        <TodoList todos={b.closerTodos} who={who} win={win} kinds={["closed", "upcoming", "demo_no_show", "didnt_close", "no_status"]} />
      </Fold>
    </div>
  );
}

function TeamTable({ b, win }: { b: Board; win: Win }) {
  const p = (v: number | null) => v == null ? "—" : `${v}%`;
  return (
    <div className="grid lg:grid-cols-2 gap-3">
      <div className="rounded-xl border border-[#e4ebf2] bg-white overflow-auto">
        <div className="px-3 py-2 text-sm font-bold text-[#1f3559] border-b border-[#eef3f8]">Appointment setters · last {win} days</div>
        <table className="w-full text-[12px]">
          <thead><tr className="text-left text-[10px] uppercase text-[#697a91]"><th className="px-3 py-1.5">Setter</th><th className="px-2 py-1.5 text-right">Disc.</th><th className="px-2 py-1.5 text-right">Show-up</th><th className="px-2 py-1.5 text-right">Demos</th><th className="px-2 py-1.5 text-right">Book rate</th><th className="px-2 py-1.5 text-right">No status</th></tr></thead>
          <tbody>{b.setters.map((n) => { const s = b.setterStats[n][win]; return (
            <tr key={n} className={cn("border-t border-[#eef3f8]", n === FORMER && "text-[#8595a8] italic")}><td className="px-3 py-1.5 font-semibold text-[#1f3559]">{n === FORMER ? "⚠ Former reps (sheet)" : <TeamChip name={n} />}</td><td className="px-2 py-1.5 text-right">{s.total}</td>
              <td className={cn("px-2 py-1.5 text-right font-semibold", TONE[grade(s.showUp, TARGETS.discShowUp)].split(" ")[1])}>{p(s.showUp)}</td><td className="px-2 py-1.5 text-right">{s.demoScheduled}</td>
              <td className={cn("px-2 py-1.5 text-right font-semibold", TONE[grade(s.bookRate, TARGETS.bookRate)].split(" ")[1])}>{p(s.bookRate)}</td><td className={cn("px-2 py-1.5 text-right", s.noStatus > 0 && "text-[#d97706] font-semibold")}>{s.noStatus}</td></tr>); })}</tbody>
        </table>
      </div>
      <div className="rounded-xl border border-[#e4ebf2] bg-white overflow-auto">
        <div className="px-3 py-2 text-sm font-bold text-[#1f3559] border-b border-[#eef3f8]">Closers · last {win} days</div>
        <table className="w-full text-[12px]">
          <thead><tr className="text-left text-[10px] uppercase text-[#697a91]"><th className="px-3 py-1.5">Closer</th><th className="px-2 py-1.5 text-right">Demos</th><th className="px-2 py-1.5 text-right">Show-up</th><th className="px-2 py-1.5 text-right">Closed</th><th className="px-2 py-1.5 text-right">Close rate</th><th className="px-2 py-1.5 text-right">Upfront</th></tr></thead>
          <tbody>{b.closers.map((n) => { const s = b.closerStats[n][win]; return (
            <tr key={n} className={cn("border-t border-[#eef3f8]", n === FORMER && "text-[#8595a8] italic")}><td className="px-3 py-1.5 font-semibold text-[#1f3559]">{n === FORMER ? "⚠ Former reps (sheet)" : <TeamChip name={n} />}</td><td className="px-2 py-1.5 text-right">{s.total}</td>
              <td className={cn("px-2 py-1.5 text-right font-semibold", TONE[grade(s.showUp, TARGETS.demoShowUp)].split(" ")[1])}>{p(s.showUp)}</td><td className="px-2 py-1.5 text-right">{s.closed}</td>
              <td className={cn("px-2 py-1.5 text-right font-semibold", TONE[grade(s.closeRate, TARGETS.closeRate)].split(" ")[1])}>{p(s.closeRate)}</td><td className="px-2 py-1.5 text-right font-semibold text-[#0e8f88]">${s.upfront.toLocaleString()}</td></tr>); })}</tbody>
        </table>
      </div>
    </div>
  );
}

type Scoped = Board & { discCal?: DiscCal; qsPicture?: QsPic | null; dailyOutreach?: DailyOutreachLine | null; boardFlow?: BFlow | null; scope?: { setter: boolean; closer: boolean; myName: string; previewNames?: string[] } };

export function SalesBoardView() {
  const [b, setB] = useState<Scoped | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [seat, setSeat] = useState<"setter" | "closer" | "team">("setter");
  const [win, setWin] = useState<Win>(30);
  const [who, setWho] = useState<string>("ALL");
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const load = async () => {
    setLoading(true); setErr(null);
    try { const r = await fetch("/api/sales/board", { headers: viewAsHeaders() }); const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); setB(j); }
    catch (e) { setErr(e instanceof Error ? e.message : "failed"); } finally { setLoading(false); }
  };
  // Re-read the GHL call/text log for every lead on the lists, then reload.
  const refreshFollowUps = async () => {
    setSyncing(true); setSyncMsg(null);
    try {
      const r = await fetch("/api/sales/followups", { method: "POST" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setSyncMsg(`${j.updated} leads re-checked${j.partial ? " (ran out of time — press again for the rest)" : ""}`);
      await load();
    } catch (e) { setSyncMsg(e instanceof Error ? e.message : "failed"); } finally { setSyncing(false); }
  };
  // Reload when an admin switches "View as" (or the previewed closer).
  useEffect(() => { load(); window.addEventListener(VIEW_AS_EVENT, load); return () => window.removeEventListener(VIEW_AS_EVENT, load); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A sales seat only gets its own side from the API: hide the other seat's
  // button (and the team table), and land on the side they do have.
  const scope = b?.scope;
  const seats = useMemo(() => ([
    ...(!scope || scope.setter ? [["setter", "📞 Appointment setter"] as const] : []),
    ...(!scope || scope.closer ? [["closer", "🤝 Closer"] as const] : []),
    ...(!scope ? [["team", "👥 Whole team"] as const] : []),
  ]), [scope]);
  useEffect(() => { if (scope && !seats.some(([k]) => k === seat)) setSeat(seats[0]?.[0] ?? "setter"); }, [scope, seats, seat]);
  const people = useMemo(() => !b ? [] : seat === "setter" ? b.setters : seat === "closer" ? b.closers : [], [b, seat]);
  useEffect(() => { if (who !== "ALL" && !people.includes(who)) setWho("ALL"); }, [people, who]);
  useEffect(() => { if (scope?.closer && seat === "closer" && people.length === 1) setWho(people[0]); }, [scope, seat, people]);

  if (err) return <div className="mt-4 rounded-lg border border-[#f5c2cf] bg-[#fde8ee] p-3 text-sm text-[#be123c]">{err}</div>;
  if (!b) return <div className="mt-6 flex items-center gap-2 text-sm text-[#697a91]"><Loader2 size={14} className="animate-spin" /> Loading the sales numbers…</div>;

  const qs = b.discCal?.outreach?.find((o) => o.tracker)?.tracker;
  return (
    <div className="mt-2 sm:mt-3 space-y-2 sm:space-y-3">
      {/* owner 12/28 (INBOX 312): one tab, top to bottom: Messages by stage → map (with the AI coverage check) → Offers tracker → AI agents */}
      {!b.scope && <StageBox />}
      {!b.scope && b.boardFlow && <BoardViews f={b.boardFlow} />}
      {qs && <QuickStartTracker t={qs} checkedAt={b.discCal?.checkedAt} showChat={!b.scope} blasts={b.discCal?.qsBlasts} />}
      {!b.scope && <AiAgents />}
      {!b.scope && b.qsPicture && <QsPicture p={b.qsPicture} daily={b.dailyOutreach ?? null} />}
      <StuckAfterCall />
      {/* Every filter on ONE line, scrolls sideways on a phone (owner 10/31/2026). */}
      <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto pb-0.5 [&>*]:shrink-0 [&_button]:whitespace-nowrap">
        <div className="flex gap-0.5 rounded-lg bg-[#eef2f7] p-0.5">
          {seats.map(([k, l]) => (
            <button key={k} onClick={() => setSeat(k)} className={cn("px-2 py-1 rounded-md text-xs font-semibold", seat === k ? "bg-white text-[#0e8f88] shadow-sm" : "text-[#697a91]")}>{SEAT_SHORT[k] ?? l}</button>
          ))}
        </div>
        <div className="flex gap-0.5 rounded-lg bg-[#eef2f7] p-0.5">
          {WINDOWS.map((w) => <button key={w} onClick={() => setWin(w)} className={cn("px-2 py-1 rounded-md text-xs font-semibold", win === w ? "bg-white text-[#0e8f88] shadow-sm" : "text-[#697a91]")}>{w}d</button>)}
        </div>
        {seat !== "team" && (
          <div className="flex gap-1 flex-nowrap">
            {[...(scope && people.length <= 1 ? [] : ["ALL"]), ...people].map((n) => <button key={n} onClick={() => setWho(n)} title={n === FORMER ? "Leads whose sheet row still names a rep who left — see the note below" : undefined} className={cn("px-2 py-1 rounded-lg text-xs font-semibold border", who === n ? (n === "ALL" || n === FORMER ? "bg-[#1f3559] text-white border-[#1f3559]" : "ring-2 ring-offset-1 ring-[#1f3559]") : n === FORMER ? "bg-white text-[#8595a8] border-dashed border-[#c3cdd9]" : n === "ALL" ? "bg-white text-[#34568a] border-[#d7e0ea] hover:bg-[#f6f9fc]" : "opacity-70 hover:opacity-100")}
              style={n !== "ALL" && n !== FORMER ? { background: userColor(n)!.bg, color: userColor(n)!.text, borderColor: userColor(n)!.border } : undefined}>{n === "ALL" ? "Everyone" : n === FORMER ? "⚠ Former" : n}</button>)}
          </div>
        )}
        <button onClick={refreshFollowUps} disabled={syncing || loading} className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-[#9fe0dc] bg-[#e9f9f8] text-[#0e8f88] hover:bg-[#d8f3f1] disabled:opacity-60" title="Re-read the GHL call/text log for every lead on the lists (also runs every hour)">
          {syncing ? <Loader2 size={11} className="animate-spin" /> : <span>📞</span>} {syncing ? "Reading…" : "Follow-ups"}
        </button>
        {syncMsg && <span className="text-[11px] font-semibold text-[#0e8f88]">{syncMsg}</span>}
        <button onClick={load} disabled={loading} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-[#d7e0ea] bg-white text-[#34568a] hover:bg-[#f6f9fc] disabled:opacity-60" title="The sheets sync every 15 minutes; this re-reads what's synced">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} /> Reload
        </button>
      </div>
      {scope?.previewNames && seat === "closer" && (
        <div className="flex items-center gap-2 rounded-lg border border-[#fcd9a8] bg-[#fff7ec] px-3 py-2 text-sm text-[#9a5b00]">
          👁 Previewing the Sales tab exactly as this closer sees it:
          <select value={scope.myName} onChange={(e) => setViewAsName(e.target.value)} className="rounded border border-[#fcd9a8] bg-white px-2 py-1 text-sm text-[#1f3559]">
            {scope.previewNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      )}
      {seat === "setter" && <SetterView b={b} who={who} win={win} />}
      {seat === "closer" && scope?.closer && b.closers.length === 0 && (
        <div className="rounded-lg border border-[#fcd9a8] bg-[#fff7ec] px-3 py-2 text-sm text-[#9a5b00]">
          {scope.myName
            ? <>No demos found under the name <b>{scope.myName}</b> in the last 90 days.</>
            : <>Your login isn&apos;t linked to a name in the sales sheet yet — ask an admin to set it in Settings.</>}
        </div>
      )}
      {seat === "closer" && <CloserView b={b} who={who} win={win} />}
      {seat === "team" && <TeamTable b={b} win={win} />}
      {/* Notes at the bottom (owner 10/29/2026: keep the numbers up top; 12/21: behind a click). */}
      <Fold title={<>ℹ️ Notes</>}>
      <div className="text-[11px] text-[#697a91]">
        Follow-ups come from the GHL call log: <b>a call over 30 seconds</b>, or <b>2 call attempts + a text</b> = 1 follow-up.
        {b.followUpsSyncedAt ? ` Last read ${new Date(b.followUpsSyncedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.` : " Not read yet — press Refresh follow-ups."}
      </div>
      {seat !== "team" && (() => {
        const former = seat === "setter" ? b.formerSetters : b.formerClosers;
        const names = Object.entries(former).sort((a, c) => c[1] - a[1]);
        if (!names.length) return null;
        return (
          <div className="rounded-lg border border-[#fcd9a8] bg-[#fff7ec] px-3 py-2 text-[11px] text-[#9a5b00]">
            ⚠ <b>{names.reduce((t, [, n]) => t + n, 0)} {seat === "setter" ? "leads" : "demos"} in the last 90 days</b> are marked in the sheet with someone who is not on the team any more
            ({names.map(([n, c]) => `${n} ${c}`).join(", ")}). Either the rep left, or a returning lead was written into their old row, which still carries the old rep&apos;s name (in GHL those leads are assigned to the current setter).
            They are pooled under <b>Former reps</b> and counted in Everyone; fix the name in the Sales Calls Stats sheet and they move to the right person.
          </div>
        );
      })()}
      </Fold>
    </div>
  );
}
