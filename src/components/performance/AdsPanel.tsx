"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AdBreakdown } from "@/lib/ad-breakdown";

/* Performance → open a client: leads and deposits per ad, counted by us
   with no 7-day limit (owner 12/01/2026). See src/lib/ad-breakdown.ts. */
const RANGES = [7, 14, 30, 90] as const;
const usd = (n: number) => `$${n >= 100 ? Math.round(n).toLocaleString("en-US") : n.toFixed(2)}`;
/* Facebook's status words in plain words (owner 12/06/2026: "are the ads actually running, any issue"). */
const STATUS: Record<string, { t: string; c: string }> = {
  ACTIVE: { t: "Running", c: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  PAUSED: { t: "Off", c: "bg-slate-50 text-slate-600 border-slate-200" },
  ADSET_PAUSED: { t: "Off (ad set)", c: "bg-slate-50 text-slate-600 border-slate-200" },
  CAMPAIGN_PAUSED: { t: "Off (campaign)", c: "bg-slate-50 text-slate-600 border-slate-200" },
  DISAPPROVED: { t: "Rejected", c: "bg-red-50 text-red-700 border-red-200" },
  WITH_ISSUES: { t: "Problem", c: "bg-red-50 text-red-700 border-red-200" },
  PENDING_BILLING_INFO: { t: "Payment needed", c: "bg-red-50 text-red-700 border-red-200" },
  PENDING_REVIEW: { t: "In review", c: "bg-amber-50 text-amber-700 border-amber-200" },
  IN_PROCESS: { t: "In review", c: "bg-amber-50 text-amber-700 border-amber-200" },
  PREAPPROVED: { t: "In review", c: "bg-amber-50 text-amber-700 border-amber-200" },
};
function StatusChip({ status, issues }: { status: string | null; issues?: string | null }) {
  if (!status) return <span className="text-[#8595a8]">—</span>;
  const s = STATUS[status] ?? { t: status.toLowerCase().replace(/_/g, " "), c: "bg-slate-50 text-slate-600 border-slate-200" };
  return <span title={issues ?? undefined} className={cn("inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px]", s.c)}>{s.t}{issues ? " ⓘ" : ""}</span>;
}
const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "UTC" });

export function AdsPanel({ slug, biz }: { slug?: string; biz?: string | null }) {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<AdBreakdown | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!slug) return;
    let alive = true;
    setLoading(true); setErr(null);
    fetch(`/api/performance/ads?slug=${encodeURIComponent(slug)}&days=${days}&biz=${encodeURIComponent(biz ?? "")}`)
      .then((r) => r.json())
      .then((j) => { if (!alive) return; if (j.error) setErr(j.error); else setData(j as AdBreakdown); })
      .catch(() => alive && setErr("Could not load"))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [slug, days, biz]);

  return (
    <div className="rounded-lg border border-[#dbe4ee] bg-white p-3">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <div className="text-sm font-semibold text-[#1f3559]">📣 Which ad brings deposits</div>
        {slug && (
          <div className="ml-auto flex gap-1">
            {RANGES.map((d) => (
              <button key={d} onClick={() => setDays(d)} disabled={loading}
                className={cn("rounded px-2 py-0.5 text-xs border", days === d ? "bg-[#0e8f88] text-white border-[#0e8f88]" : "bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#e2f6f4]")}>
                {d} days
              </button>
            ))}
          </div>
        )}
      </div>

      {!slug ? (
        <div className="text-xs text-[#8595a8]">This client has no one-box funnel, so we can&apos;t see which ad each lead came from.</div>
      ) : loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-[#8595a8]"><Loader2 size={14} className="animate-spin" /> Counting…</div>
      ) : err ? (
        <div className="text-xs text-[#c2410c]">Could not load: {err}</div>
      ) : data ? (
        <div className={cn(loading && "opacity-60")}>
          <div className="text-xs text-[#5b6b80] mb-2">
            Since {usDate(data.since)}: <b>{data.leads}</b> leads, <b>{data.deposits}</b> paid a deposit. Each person counts once. Every deposit counts, no matter how many days after the click.
          </div>
          {data.campaigns.length > 0 && (
            <div className="mb-3 space-y-1">
              {data.campaigns.map((c) => (
                <div key={c.campaignId} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded border border-[#eef3f8] bg-[#f8fafc] px-2 py-1 text-xs">
                  <span className="font-semibold text-[#1f3559]">{c.name ?? `Campaign …${c.campaignId.slice(-6)}`}</span>
                  <StatusChip status={c.status} />
                  <span className="text-[#5b6b80]">Budget: <b>{c.dailyBudget != null ? `${usd(c.dailyBudget)}/day` : c.lifetimeBudget != null ? `${usd(c.lifetimeBudget)} total` : "—"}</b></span>
                  <span className="text-[#5b6b80]">Spent: <b>{usd(c.spend)}</b></span>
                  <span className="text-[#5b6b80]">Per lead: <b>{c.leads ? usd(c.spend / c.leads) : "—"}</b></span>
                  <span className="text-[#5b6b80]">Per deposit: <b>{c.deposits ? usd(c.spend / c.deposits) : "—"}</b></span>
                </div>
              ))}
            </div>
          )}
          {data.ads.length === 0 ? (
            <div className="text-xs text-[#8595a8]">No funnel leads in this time.</div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[#8595a8] border-b border-[#eef3f8]">
                  <th className="py-1 pr-2 font-medium">Ad</th>
                  <th className="py-1 px-2 font-medium">Status</th>
                  <th className="py-1 px-2 font-medium text-right">Spent</th>
                  <th className="py-1 px-2 font-medium text-right">Leads</th>
                  <th className="py-1 px-2 font-medium text-right">Per lead</th>
                  <th className="py-1 px-2 font-medium text-right">Deposits</th>
                  <th className="py-1 px-2 font-medium text-right">Per deposit</th>
                  <th className="py-1 pl-2 font-medium text-right">Paid %</th>
                </tr>
              </thead>
              <tbody>
                {data.ads.map((a) => (
                  <tr key={a.adId ?? "none"} className="border-b border-[#f3f6fa] last:border-0">
                    <td className="py-1 pr-2 text-[#1f3559]">
                      {a.adId ? (
                        <div className="flex items-center gap-2" title={`Ad number ${a.adId}${a.adsetId ? ` · ad set ${a.adsetId}` : ""}${a.campaignId ? ` · campaign ${a.campaignId}` : ""}`}>
                          {a.picture && (
                            <a href={a.picture} target="_blank" rel="noreferrer" className="shrink-0">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={a.picture} alt="" className="h-10 w-10 rounded object-cover border border-[#eef3f8]" />
                            </a>
                          )}
                          <div>
                            <div className="font-medium">{a.name ?? `Ad …${a.adId.slice(-6)}`}</div>
                            {(a.campaignName || a.adsetName) && (
                              <div className="text-[10px] text-[#8595a8]">{[a.campaignName, a.adsetName].filter(Boolean).join(" › ")}</div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[#8595a8]" title="These leads did not come through an ad link (Instagram bio, old link, shared link, or before 11/10/2026)">No ad info</span>
                      )}
                    </td>
                    <td className="py-1 px-2">{a.adId ? <StatusChip status={a.status ?? null} issues={a.issues ?? null} /> : null}</td>
                    <td className="py-1 px-2 text-right">{a.spend != null ? usd(a.spend) : "—"}</td>
                    <td className="py-1 px-2 text-right">{a.leads}</td>
                    <td className="py-1 px-2 text-right">{a.spend != null && a.leads ? usd(a.spend / a.leads) : "—"}</td>
                    <td className="py-1 px-2 text-right font-bold text-[#0e8f88]">{a.deposits}</td>
                    <td className="py-1 px-2 text-right">{a.spend != null && a.deposits ? usd(a.spend / a.deposits) : "—"}</td>
                    <td className="py-1 pl-2 text-right">{a.leads ? Math.round((a.deposits / a.leads) * 100) : 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          {!data.spendFound && data.ads.some((a) => a.adId) && (
            <div className="mt-2 text-[10px] text-[#8595a8]">Spend, budget and on/off come from Facebook once a night. They will show here after the next night.</div>
          )}
          {data.spendUpdatedAt && (
            <div className="mt-2 text-[10px] text-[#8595a8]">Spend and status from Facebook, last read {usDate(data.spendUpdatedAt)}. Leads and deposits are our own count.</div>
          )}
          {data.ads.some((a) => a.adId && !a.name) && (
            <div className="mt-2 text-[10px] text-[#8595a8]">New ad names and pictures are added once a night. Until then, hover an ad to see its number.</div>
          )}
        </div>
      ) : null}
    </div>
  );
}
