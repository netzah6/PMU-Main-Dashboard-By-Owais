"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import { STEPS, VIDEOS, VIDEO_ORDER, INTERVIEWS, WATCHED_PCT, TOTAL_STEPS, summary, type Row, type VideoKey } from "@/lib/ppa-onboarding-config";

/* 🎬 PPA onboarding: one short line per client — steps done, the two
   interviews, the price video, launch call, last visit. Click a line for
   every step and every video. The coach opens it before the launch call. */

type R = Row & { link: string };
const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" }) : "—");

function Pct({ v }: { v: number }) {
  const cls = v >= WATCHED_PCT ? "bg-[#dcfce7] text-[#15803d]" : v >= 50 ? "bg-[#fef9c3] text-[#a16207]" : v > 0 ? "bg-[#ffedd5] text-[#c2410c]" : "bg-[#f1f5f9] text-[#94a3b8]";
  return <span className={`inline-block min-w-[44px] rounded-md px-1.5 py-0.5 text-center text-xs font-bold ${cls}`}>{v >= WATCHED_PCT ? "✓ " : ""}{v}%</span>;
}

export default function PpaVideosPage() {
  const [rows, setRows] = useState<R[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [withTest, setWithTest] = useState(false);
  const [followupOn, setFollowupOn] = useState(false);

  useEffect(() => {
    setRows(null);
    fetch(`/api/onboarding/ppa-videos${withTest ? "?test=1" : ""}`).then(async (r) => {
      const j = (await r.json()) as { rows?: R[]; followupOn?: boolean; error?: string };
      if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
      setRows(j.rows ?? []); setFollowupOn(Boolean(j.followupOn));
    }).catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [withTest]);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/onboarding" className="text-xs font-semibold text-[#0e8f88]">‹ Onboarding</Link>
        <h1 className="text-lg font-bold text-[#1e2b3d]">🎬 PPA onboarding — who watched what</h1>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-[#52627a]">
          <input type="checkbox" checked={withTest} onChange={(e) => setWithTest(e.target.checked)} /> show test contacts
        </label>
      </div>
      <p className="text-xs text-[#697a91]">
        Pay-per-appointment clients on their personal onboarding link. ✓ = watched 90% or more.
        Interview reminder: <b className={followupOn ? "text-[#15803d]" : "text-[#94a3b8]"}>{followupOn ? "ON" : "OFF"}</b>
      </p>

      {err && <p className="rounded-lg bg-[#fef2f2] p-3 text-sm text-[#b91c1c]">{err}</p>}
      {!rows && !err && <p className="flex items-center gap-2 text-sm text-[#697a91]"><Loader2 size={14} className="animate-spin" /> Loading…</p>}
      {rows && rows.length === 0 && <p className="text-sm text-[#697a91]">Nobody has opened a personal onboarding link yet.</p>}

      {rows && rows.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-[#e4ebf2] bg-white">
          <div className="hidden grid-cols-[1fr_70px_70px_70px_70px_120px_110px] gap-2 border-b border-[#eef3f8] px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-[#8595a8] md:grid">
            <span>Client</span><span>Steps</span><span>Tracey</span><span>Martha</span><span>Price</span><span>Launch call</span><span>Last visit</span>
          </div>
          {rows.map((r) => {
            const s = summary(r);
            const isOpen = open === r.contact_id;
            return (
              <div key={r.contact_id} className="border-b border-[#eef3f8] last:border-0">
                <button type="button" onClick={() => setOpen(isOpen ? null : r.contact_id)}
                  className="grid w-full grid-cols-2 items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-[#f7fdfc] md:grid-cols-[1fr_70px_70px_70px_70px_120px_110px]">
                  <span className="col-span-2 flex items-center gap-1.5 font-semibold text-[#1e2b3d] md:col-span-1">
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    {r.name || r.contact_id}
                    {r.is_test && <span className="rounded bg-[#f1f5f9] px-1 text-[10px] text-[#64748b]">test</span>}
                    {r.launch_call_at && !s.interviewsWatched && <span className="rounded bg-[#fee2e2] px-1.5 text-[10px] font-bold text-[#b91c1c]">interviews not watched</span>}
                  </span>
                  <span className="text-xs font-semibold text-[#34568a]">{s.done}/{TOTAL_STEPS}</span>
                  <Pct v={s.pct("tracey")} />
                  <Pct v={s.pct("martha")} />
                  <Pct v={s.pct("price")} />
                  <span className="text-xs text-[#52627a]">{r.launch_call_at ? fmt(r.launch_call_at) : "not booked"}</span>
                  <span className="text-xs text-[#52627a]">{fmt(r.last_seen_at)}</span>
                </button>
                {isOpen && (
                  <div className="grid gap-4 bg-[#fafcfe] px-4 pb-4 pt-2 md:grid-cols-2">
                    <div>
                      <p className="mb-1 text-xs font-bold text-[#52627a]">Steps</p>
                      <ul className="space-y-0.5 text-xs">
                        {STEPS.map((st) => {
                          const m = r.steps?.[String(st.n)];
                          return (
                            <li key={st.n} className="flex gap-2">
                              <span className="w-4">{m?.done ? "✅" : m?.opened ? "👀" : "·"}</span>
                              <span className="flex-1 text-[#1e2b3d]">{st.n}. {st.short}</span>
                              <span className="text-[#8595a8]">{m?.done ? `done ${fmt(m.done)}` : m?.opened ? `opened ${fmt(m.opened)}` : ""}</span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-bold text-[#52627a]">Videos (share really played)</p>
                      <ul className="space-y-1 text-xs">
                        {VIDEO_ORDER.map((k: VideoKey) => (
                          <li key={k} className="flex items-center gap-2">
                            <Pct v={Math.round(r.videos?.[k]?.pct ?? 0)} />
                            <span className={INTERVIEWS.includes(k) ? "font-semibold text-[#1e2b3d]" : "text-[#1e2b3d]"}>{VIDEOS[k].label}</span>
                            <span className="ml-auto text-[#8595a8]">{r.videos?.[k]?.at ? fmt(r.videos[k]!.at) : ""}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-3 text-xs text-[#697a91]">
                        Visits: {r.visits} · first {fmt(r.first_seen_at)}
                        {r.reminder_sent_at ? ` · reminder sent ${fmt(r.reminder_sent_at)}` : ""}
                        {r.coach_note_at ? ` · coach note ${fmt(r.coach_note_at)}` : ""}
                      </p>
                      <button type="button" onClick={() => { void navigator.clipboard.writeText(r.link); toast.success("Link copied"); }}
                        className="mt-2 inline-flex items-center gap-1 rounded-md border border-[#e4ebf2] px-2 py-1 text-xs font-semibold text-[#34568a] hover:bg-[#e6f7f5]">
                        <Copy size={12} /> Copy her link
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
