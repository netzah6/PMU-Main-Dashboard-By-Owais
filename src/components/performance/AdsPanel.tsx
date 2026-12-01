"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AdBreakdown } from "@/lib/ad-breakdown";

/* Performance → open a client: leads and deposits per ad, counted by us
   with no 7-day limit (owner 12/01/2026). See src/lib/ad-breakdown.ts. */
const RANGES = [7, 14, 30, 90] as const;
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
          {data.ads.length === 0 ? (
            <div className="text-xs text-[#8595a8]">No funnel leads in this time.</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[#8595a8] border-b border-[#eef3f8]">
                  <th className="py-1 pr-2 font-medium">Ad</th>
                  <th className="py-1 px-2 font-medium text-right">Leads</th>
                  <th className="py-1 px-2 font-medium text-right">Deposits</th>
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
                    <td className="py-1 px-2 text-right">{a.leads}</td>
                    <td className="py-1 px-2 text-right font-bold text-[#0e8f88]">{a.deposits}</td>
                    <td className="py-1 pl-2 text-right">{a.leads ? Math.round((a.deposits / a.leads) * 100) : 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!data.namesFound && data.ads.some((a) => a.adId) && (
            <div className="mt-2 text-[10px] text-[#8595a8]">Ad names aren&apos;t readable from Facebook for this account yet; hover an ad to see its full number.</div>
          )}
        </div>
      ) : null}
    </div>
  );
}
