"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import type { StudioTimeline as Data } from "@/lib/account-changes";

/* Funnels → Timeline (Task 133, owner 12/18/2026): type a studio → one big,
   clean chart of her deposit rate by week, with a numbered mark for every
   change we recorded on her account. Tap a mark = what changed, when, who.
   Only real records; our own site updates are hidden unless asked for.
   US dates, Pacific time. Team dashboard only. */

type Studio = { slug: string; business: string; status: string };
type M = Data["marks"][number];
const TZ = "America/Los_Angeles";
const COLOR: Record<M["kind"], string> = { page: "#b45309", ads: "#2563eb", pause: "#0891b2", ai: "#7c3aed", calendar: "#15803d", automation: "#be185d", note: "#475569", site: "#94a3b8" };
const KIND: Record<M["kind"], string> = { page: "Booking page", ads: "Ads", pause: "Pause", ai: "AI", calendar: "Calendar", automation: "Automations", note: "Team note", site: "Site update" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: TZ });
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const when = (m: M) => {
  if (!m.from) return `${day(m.at)} · ${time(m.at)}`;
  const same = day(m.from) === day(m.at);
  return same ? `${day(m.at)} · between ${time(m.from)} and ${time(m.at)}` : `between ${day(m.from)} ${time(m.from)} and ${day(m.at)} ${time(m.at)}`;
};
const wkLabel = (w: string) => new Date(`${w}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const pct = (d: number, l: number) => (l ? `${Math.round((1000 * d) / l) / 10}%` : "—");

function Chart({ data, marks, onPick, width }: { data: Data; marks: Array<M & { n: number }>; onPick: (m: M) => void; width: number }) {
  /* Drawn at the real screen width, so text and marks stay readable on a phone. */
  const W = Math.max(320, Math.min(760, Math.round(width || 760))), H = W < 500 ? 280 : 260, L = 34, R = 12, T = 26, B = 30;
  /* Weeks before anything was recorded and with no leads are cut off (they are empty space). */
  const firstRec = Math.min(...data.recording.map((r) => (r.since ? Date.parse(r.since) : Infinity)));
  const firstLead = data.weeks.findIndex((w) => w.l > 0);
  const cut = data.weeks.findIndex((w) => Date.parse(`${w.week}T00:00:00-08:00`) + 7 * 86_400_000 > firstRec);
  const startAt = Math.max(0, Math.min(cut < 0 ? 0 : cut, firstLead < 0 ? data.weeks.length - 1 : firstLead));
  const weeks = data.weeks.slice(Math.min(startAt, Math.max(0, data.weeks.length - 4)));
  const start = Date.parse(`${weeks[0]?.week ?? data.total.since}T00:00:00-08:00`);
  const end = Date.parse(`${weeks[weeks.length - 1]?.week ?? data.total.since}T00:00:00-08:00`) + 7 * 86_400_000;
  const x = (ms: number) => L + ((W - L - R) * (ms - start)) / Math.max(1, end - start);
  const top = Math.max(10, Math.ceil(Math.max(0, ...weeks.map((w) => w.rate ?? 0)) / 10) * 10);
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const pts = weeks.map((w) => ({ w, cx: x(Date.parse(`${w.week}T00:00:00-08:00`) + 3.5 * 86_400_000), cy: w.rate == null ? null : y(w.rate) }));
  const line = pts.filter((p) => p.cy != null).map((p) => `${p.cx},${p.cy}`).join(" ");
  const maxL = Math.max(1, ...weeks.map((w) => w.l));
  const placed: number[] = [];
  const ticks = [0, top / 2, top];
  const firstPage = data.recording.find((r) => r.what === "Booking page")?.since;
  const shade = firstPage && Date.parse(firstPage) > start ? x(Date.parse(firstPage)) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none" role="img" aria-label={`${data.business}: deposit rate by week with ${marks.length} changes`}>
      {shade && <><rect x={L} y={T} width={shade - L} height={H - T - B} fill="#f1f5f9" />{shade - L > 110 && <text x={L + 4} y={H - B - 6} fontSize="10" fill="#94a3b8">page not recorded yet</text>}</>}
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#eef3f8" /><text x={L - 6} y={y(v) + 3.5} fontSize="11" textAnchor="end" fill="#94a3b8">{v}%</text></g>)}
      {marks.filter((m) => Date.parse(m.at) >= start).map((m) => <line key={`l${m.id}`} x1={x(Date.parse(m.at))} x2={x(Date.parse(m.at))} y1={T} y2={H - B} stroke={COLOR[m.kind]} strokeDasharray="3 3" opacity="0.6" />)}
      <polyline points={line} fill="none" stroke="#0e9c9c" strokeWidth="2.5" />
      {pts.map((p) => p.cy != null && (
        <g key={p.w.week}>
          <circle cx={p.cx} cy={p.cy} r={3 + 5 * Math.sqrt(p.w.l / maxL)} fill="#0e9c9c" stroke="#fff" strokeWidth="1.5"><title>{`Week of ${wkLabel(p.w.week)}: ${p.w.d} of ${p.w.l} leads paid (${pct(p.w.d, p.w.l)})`}</title></circle>
          {p.w.l > 0 && <text x={p.cx} y={p.cy - 11} fontSize="10.5" textAnchor="middle" fill="#0b7a7a" fontWeight="700">{pct(p.w.d, p.w.l)}<title>{`${p.w.d} of ${p.w.l} leads paid`}</title></text>}
        </g>
      ))}
      {pts.map((p, i) => (weeks.length * 56 <= W || i % 2 === (weeks.length - 1) % 2) && <text key={`t${p.w.week}`} x={p.cx} y={H - B + 16} fontSize="11" textAnchor="middle" fill="#697a91">{wkLabel(p.w.week)}</text>)}
      {marks.filter((m) => Date.parse(m.at) >= start).map((m) => {
        let bx = x(Date.parse(m.at));
        while (placed.some((u) => Math.abs(u - bx) < 18)) bx += 18;
        placed.push(bx);
        return (
          <g key={`b${m.id}`} onClick={() => onPick(m)} className="cursor-pointer">
            <circle cx={bx} cy={T - 10} r="9" fill={COLOR[m.kind]} />
            <text x={bx} y={T - 6.5} fontSize="10.5" textAnchor="middle" fill="#fff" fontWeight="800">{m.n}</text>
            <title>{`${m.n}. ${m.title}`}</title>
          </g>
        );
      })}
    </svg>
  );
}

function Detail({ m, n, onClose }: { m: M; n: number; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-2">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white" style={{ background: COLOR[m.kind] }}>{n}</span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-bold text-[#1c2b3a]">{m.title}</p>
            <p className="text-xs text-[#697a91]">{KIND[m.kind]} · {when(m)}{m.from ? " (we check on a schedule, so this is the window it happened in)" : ""}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-[#697a91]"><X className="w-4 h-4" /></button>
        </div>
        {m.items.length > 0 && (
          <table className="mt-3 w-full text-sm">
            <tbody>
              {m.items.map((it, i) => (
                <tr key={i} className="border-t border-[#eef3f8] align-top">
                  <td className="py-1.5 pr-3 text-[#52627a] w-[38%]">{it.label}</td>
                  <td className="py-1.5 text-[#1c2b3a] break-words">
                    {/* eslint-disable-next-line @next/next/no-img-element -- Facebook picture link from our nightly ad read */}
                    {it.img && <img src={it.img} alt="" referrerPolicy="no-referrer" className="mb-1 h-14 w-14 rounded border border-[#e4ebf2] object-cover" onError={(e) => { e.currentTarget.replaceWith(Object.assign(document.createElement("span"), { className: "block text-[11px] text-[#697a91]", textContent: "(picture link expired)" })); }} />}
                    {it.from !== undefined && it.to !== undefined ? <>{it.from || "empty"} → {it.to || "empty"}</> : it.to ?? it.from ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 border-t border-[#eef3f8] pt-2 text-sm"><span className="text-[#52627a]">Who: </span><span className="text-[#1c2b3a]">{m.who ?? "not recorded (changed outside the dashboard, or before we recorded who)"}</span></p>
        {m.after && (
          <p className="mt-1 text-sm text-[#1c2b3a]"><span className="text-[#52627a]">Deposits: </span>
            14 days before {m.after.before.d} of {m.after.before.l} leads ({pct(m.after.before.d, m.after.before.l)}) · {m.after.afterDays} days after {m.after.after.d} of {m.after.after.l} ({pct(m.after.after.d, m.after.after.l)})
          </p>
        )}
        <p className="mt-2 text-[11px] text-[#94a3b8]">Numbers before and after only show what happened next — they don&apos;t prove this change caused it.</p>
      </div>
    </div>
  );
}

/* With a slug (the one-page Funnels timeline, owner 12/20/2026) it shows that studio's
   chart only: the page's own search picks the studio, so this search box hides. */
export function StudioTimeline({ slug: fixed }: { slug?: string } = {}) {
  const [studios, setStudios] = useState<Studio[]>([]);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [slug, setSlug] = useState<string | null>(fixed ?? null);
  const [weeks, setWeeks] = useState(12);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showSite, setShowSite] = useState(false);
  const [pick, setPick] = useState<M | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const chartBox = useRef<HTMLDivElement>(null);
  const [chartW, setChartW] = useState(760);
  useEffect(() => {
    const el = chartBox.current; if (!el) return;
    const ro = new ResizeObserver(() => setChartW(el.clientWidth));
    ro.observe(el); setChartW(el.clientWidth);
    return () => ro.disconnect();
  }, [data]);

  useEffect(() => { if (!fixed) fetch("/api/onebox/studio-timeline?list=1").then((r) => r.json()).then((j) => setStudios(j.studios ?? [])).catch(() => {}); }, [fixed]);
  useEffect(() => {
    if (fixed) return;
    const s = new URLSearchParams(window.location.search).get("studio");
    if (s) setSlug(s);
  }, [fixed]);
  useEffect(() => {
    if (!slug) return;
    setLoading(true); setError(""); setPick(null);
    fetch(`/api/onebox/studio-timeline?slug=${encodeURIComponent(slug)}&weeks=${weeks}`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Couldn't load"); setData(j as Data); setQ((j as Data).business); })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
    if (!fixed) { const u = new URL(window.location.href); u.searchParams.set("studio", slug); window.history.replaceState(null, "", u); }
  }, [slug, weeks, fixed]);

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? studios.filter((s) => s.business.toLowerCase().includes(t) || s.slug.includes(t)).slice(0, 8) : [];
  }, [q, studios]);
  const marks = useMemo(() => (data?.marks ?? []).filter((m) => showSite || !m.hidden).map((m, i) => ({ ...m, n: i + 1 })), [data, showSite]);
  const hiddenCount = (data?.marks ?? []).filter((m) => m.hidden).length;

  return (
    <div className="space-y-3">
      {!fixed && <div ref={box} className="relative max-w-xl">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          placeholder="Type a studio name…" aria-label="Studio name"
          className="w-full rounded-xl border border-[#d5dde6] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1c2b3a] outline-none focus:border-[#0e9c9c]" />
        {open && matches.length > 0 && (
          <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-[#e4ebf2] bg-white shadow-lg">
            {matches.map((s) => (
              <li key={s.slug}>
                <button type="button" onClick={() => { setSlug(s.slug); setQ(s.business); setOpen(false); }} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-[#f6f9fc]">
                  <span className="truncate text-[#1c2b3a]">{s.business}</span>
                  <span className="ml-2 shrink-0 text-[11px] text-[#697a91]">{s.status}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>}

      {!slug && <p className="text-sm text-[#697a91]">Type a studio name to see her deposit rate and every change on her account.</p>}
      {loading && <p className="flex items-center gap-2 text-sm text-[#697a91]"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>}
      {error && <p className="text-sm text-[#b42318]">{error}</p>}

      {data && !loading && (
        <>
          <section className="rounded-2xl border border-[#e4ebf2] bg-white p-3 sm:p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                {!fixed && <p className="text-sm font-semibold text-[#1c2b3a]">{data.business}</p>}
                <p className="text-2xl font-extrabold text-[#1c2b3a] leading-tight">{data.total.d} of {data.total.l} <span className="text-base font-semibold text-[#52627a]">leads paid a deposit ({pct(data.total.d, data.total.l)})</span></p>
                <p className="text-xs text-[#697a91]">since {day(`${data.total.since}T12:00:00Z`)} · deposit rate by week (Pacific)</p>
              </div>
              <div className="flex gap-1">
                {[12, 26, 52].map((w) => (
                  <button key={w} type="button" onClick={() => setWeeks(w)} className={`rounded-lg px-2.5 py-1 text-xs font-semibold border ${weeks === w ? "bg-[#0e9c9c] text-white border-[#0e9c9c]" : "bg-white text-[#52627a] border-[#e4ebf2]"}`}>{w === 52 ? "1 year" : `${w} weeks`}</button>
                ))}
              </div>
            </div>
            <div ref={chartBox} className="mt-2"><Chart data={data} marks={marks} onPick={setPick} width={chartW} /></div>
            <p className="text-[11px] text-[#697a91]">Dot = one week (bigger = more leads; label = % of leads who paid; tap a dot for the count). Numbered circles = a change on her account — tap one.</p>
          </section>

          <section className="rounded-2xl border border-[#e4ebf2] bg-white px-3 sm:px-4 py-1">
            {marks.length === 0 && <p className="py-3 text-sm text-[#697a91]">No recorded changes in this time.</p>}
            <ul>
              {[...marks].reverse().map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => setPick(m)} className="flex w-full items-start gap-2.5 border-b border-[#eef3f8] py-2.5 text-left last:border-0 hover:bg-[#f9fbfd]">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white" style={{ background: COLOR[m.kind] }}>{m.n}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-[#1c2b3a]">{m.title}</span>
                      <span className="block text-xs text-[#697a91]">{KIND[m.kind]} · {when(m)} · {m.who ? `by ${m.who}` : "who: not recorded"}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <div className="text-[11px] leading-relaxed text-[#697a91]">
            {hiddenCount > 0 && (
              <button type="button" onClick={() => setShowSite((v) => !v)} className="mr-2 font-semibold text-[#0e9c9c] underline">
                {showSite ? "Hide" : "Show"} our site updates and automatic refreshes ({hiddenCount})
              </button>
            )}
            Recorded since: {data.recording.map((r) => `${r.what} ${r.since ? day(r.since) : "— starts with the first daily check"}`).join(" · ")}. Changes before that are not known.
          </div>
        </>
      )}
      {pick && <Detail m={pick} n={marks.find((x) => x.id === pick.id)?.n ?? 0} onClose={() => setPick(null)} />}
    </div>
  );
}
