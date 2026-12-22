"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { Plan } from "@/components/ceo/MonthPlan";
import { MarketingTracker } from "@/components/ceo/MarketingTracker";
import { GoalPathChart } from "@/components/ceo/GoalPathChart";
import { RoadTo100k, type RoadPayload } from "@/components/ceo/RoadTo100k";

/* The goal path chart and the marketing tracker, both fed by /api/ceo/plan.
   12/21/2026 (owner): the "<month> so far" card (leads → demos → closed,
   the three goals and the to-do lists) was taken off the CEO tab. */

export function Scorecard({ road }: { road?: RoadPayload | null } = {}) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/ceo/plan").then((r) => r.json()).then((j) => {
      if (j.error) setErr(j.error); else setPlan(j);
    }).catch((e) => setErr(String(e)));
  }, []);

  if (err) return <div className="rounded-lg border border-[#fcd9a8] bg-[#fff7ec] px-3 py-2 text-xs text-[#b45309]">This month&apos;s numbers unavailable: {err}</div>;
  if (!plan) return <div className="rounded-xl border border-[#e4ebf2] bg-white p-3 text-xs text-[#8595a8] flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Counting this month…</div>;

  return (
    <>
    {plan.goalPath ? <GoalPathChart g={plan.goalPath} road={road ?? null} /> : <RoadTo100k data={road ?? null} />}
    <MarketingTracker m={plan.marketing} />
    </>
  );
}
