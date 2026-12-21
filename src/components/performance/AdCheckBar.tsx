"use client";

import { useState } from "react";
import type { AdDataInfo } from "@/lib/ad-data-status";

/* Owner 12/21/2026: "I still don't see it running … I want to have a refresh
   as well." One line above the table: when the red / orange ad-account dots
   were last checked and when the next hourly check is (his own clock), plus
   "Refresh now" = the hourly check, right away. Admins only. */
export type AdChecks = { last: string | null; next: string; lastAllAt: string | null; cardCount?: number | null };
const clock = (iso: string) => {
  const d = new Date(iso), now = new Date();
  const t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getTime() + 86400_000).toDateString() === d.toDateString();
  return sameDay ? `today ${t}` : tomorrow ? `tomorrow ${t}` : `${d.toLocaleDateString("en-US", { weekday: "short", month: "2-digit", day: "2-digit" })} ${t}`;
};
export function AdCheckBar({ checks, adData, onDone }: { checks: AdChecks | null; adData: Record<string, AdDataInfo>; onDone: (bySlug: Record<string, AdDataInfo>, checks: AdChecks) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const open = Object.values(adData).filter((i) => i.state === "no_access" || i.state === "waiting").length;
  const cards = checks?.cardCount ?? null;
  const refresh = async () => {
    if (busy) return;
    setBusy(true); setNote(null);
    try {
      const r = await fetch("/api/performance/ad-data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setNote(j.error ?? "Refresh failed");
      else {
        if (j.bySlug && j.checks) onDone(j.bySlug, j.checks);
        const fixed = Number(j.cardsFixed ?? 0), green = Number(j.nowOk ?? 0);
        setNote(j.stopped ? "Facebook said wait, try later"
          : `Checked ${j.cardsChecked ?? 0} card problem${j.cardsChecked === 1 ? "" : "s"}${fixed ? ` · ${fixed} now paid ✓` : " · none paid yet"}${green ? ` · ${green} ad account${green === 1 ? "" : "s"} now approved` : ""}`);
      }
    } catch { setNote("Refresh failed"); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2 text-xs text-[#475569]">
      <span title={`Every "Card problem" / "Payment due soon" ad account (and every red or orange Ad data dot${open ? `, ${open} now` : ""}) is read again every hour, Mon–Fri, 9 AM Eastern – 6 PM Pacific, and when you press Refresh now. Everything else is read once a night.`}>
        💳 Card problems last checked: <b>{checks?.last ? clock(checks.last) : "—"}</b>, next check <b>{checks ? clock(checks.next) : "—"}</b>
        {cards != null && <span className="text-[#8595a8]"> · {cards} with a card problem</span>}
      </span>
      <button type="button" onClick={refresh} disabled={busy}
        className="px-2 py-1 rounded-md border border-[#a7e3df] bg-[#e6f7f5] text-[#0e8f88] font-semibold hover:bg-[#d5f1ee] disabled:opacity-60"
        title="Ask Facebook now about every card problem (and red / orange Ad data dot): the same as the hourly check">
        {busy ? "Checking…" : "↻ Refresh now"}
      </button>
      {note && !busy && <span className="text-[#475569]">{note}</span>}
    </div>
  );
}
