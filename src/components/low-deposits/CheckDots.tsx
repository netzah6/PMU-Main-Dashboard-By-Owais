"use client";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/* The green / orange / red check dots of the Low deposit studios tab, shared with the
   Funnels timeline (owner 12/20/2026). Checks come from GET /api/low-deposits?checks=… */

export type CheckColor = "red" | "orange" | "green" | "grey";
export type Check = { key: string; label: string; color: CheckColor; value: string; how: string; group?: "lead" | "page" };
/* null = still checking, "failed" = the checks could not load, undefined = none for this studio */
export type RowChecks = Check[] | null | "failed" | undefined;
export const DOT: Record<CheckColor, string> = { red: "bg-[#ef4444]", orange: "bg-[#f59e0b]", green: "bg-[#22c55e]", grey: "bg-[#cbd5e1]" };
const NOT_COUNTED_N = 8;
const PAGE_NOT_COUNTED_N = 6;
const PAGE_NOT_COUNTED = "Leads live too far away · lead wants a service she doesn't offer · open times that don't fit her leads · her own Google listing · price vs our studios near her · page speed";
const GROUPS = [
  { g: "lead" as const, short: "leads", title: "Why is she low? Her leads (checked by the computer)", n: NOT_COUNTED_N, nc: () => NOT_COUNTED },
  { g: "page" as const, short: "page", title: "Her booking page (checked by the computer)", n: PAGE_NOT_COUNTED_N, nc: () => PAGE_NOT_COUNTED },
];
const inGroup = (c: Check, g: "lead" | "page") => (c.group ?? "lead") === g;
const NOT_COUNTED = "Artist calls leads (count being fixed) · AI talks to her leads · leads on the right route · photo texts arrive · name in first text · booked with no deposit · AI price = page price · her own site or phone in her texts";

export function Dots({ checks }: { checks: RowChecks }) {
  if (checks === null) return <span className="inline-flex items-center gap-1 text-[11px] text-[#697a91]"><Loader2 size={11} className="animate-spin" /> Checking…</span>;
  if (checks === "failed") return <span className="text-[11px] text-[#697a91]">Checks did not load</span>;
  if (!checks) return null;
  return (
    <span className="flex flex-col gap-0.5">
      {GROUPS.map(({ g, short, n }) => {
        const cs = checks.filter((c) => inGroup(c, g));
        if (!cs.length) return null;
        return (
          <span key={g} className="inline-flex items-center gap-[3px]" aria-label={`${short}: ` + cs.map((c) => `${c.label}: ${c.value}`).join(", ")}>
            <span className="w-[34px] text-[10.5px] text-[#8595a8]">{short}</span>
            {cs.map((c) => <i key={c.key} className={cn("inline-block w-[9px] h-[9px] rounded-full", DOT[c.color])} />)}
            <span className="ml-1 text-[10.5px] text-[#8595a8]">+{n} not counted yet</span>
          </span>
        );
      })}
    </span>
  );
}

export function CheckList({ checks }: { checks: RowChecks }) {
  if (checks === null) return <div className="flex items-center gap-2 text-xs text-[#556274]"><Loader2 size={13} className="animate-spin" /> Checking…</div>;
  if (checks === "failed") return <div className="text-xs text-[#556274]">Checks could not load. Tap ↻ to try again.</div>;
  if (!checks) return null;
  return (
    <div className="space-y-2">
      {GROUPS.map(({ g, title, nc }) => {
        const cs = checks.filter((c) => inGroup(c, g));
        if (!cs.length) return null;
        return (
          <div key={g}>
            <div className="text-[11px] font-bold uppercase text-[#556274]">{title}</div>
            {cs.map((c) => (
              <div key={c.key} className="flex gap-2 py-1 border-t border-dashed border-[#eef1f5] first:border-t-0">
                <i className={cn("mt-[5px] shrink-0 inline-block w-[9px] h-[9px] rounded-full", DOT[c.color])} />
                <div className="min-w-0"><div className="text-sm text-[#1e2a3a]"><b className="font-semibold">{c.label}</b> — {c.value}</div><div className="text-[11.5px] text-[#556274]">{c.how}</div></div>
              </div>
            ))}
            <div className="mt-1 rounded-lg bg-[#f3f5f8] px-2 py-1.5 text-[11.5px] text-[#556274]"><b>Not counted yet</b> (green above does not mean she is fine): {nc()}.</div>
          </div>
        );
      })}
    </div>
  );
}

