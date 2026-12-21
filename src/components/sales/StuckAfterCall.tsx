"use client";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Loader2, RefreshCw } from "lucide-react";
import { TeamChip } from "@/components/ui/TeamChip";
import type { StuckItem } from "@/lib/stuck-after-call";
import { copyMessage, groupByMember } from "@/lib/stuck-copy";

/* Owner 12/13/2026: discovery / demo calls that are over (2+ h) while the
   deal still sits at "Discovery Call REQUESTED / CONFIRMED" or "Demo - Booked".
   One short line; the list opens on click. Clears itself when the stage moves
   (checked live in GHL every 30 min, or now with ↻).
   Grouped by team member; "Copy message" copies a reminder for that person
   (owner 12/13/2026). Copy only, nothing is sent. */

const CONTACT = (id: string) => `https://app.gohighlevel.com/v2/location/SfpNMJ5YU9lBkxss47lK/contacts/detail/${id}`;

function since(iso: string, now: number): string {
  const h = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 3600_000));
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d ${h % 24} h`;
}
const pt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" });

export default function StuckAfterCall() {
  const [items, setItems] = useState<StuckItem[] | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (member: string, xs: StuckItem[]) => {
    navigator.clipboard.writeText(copyMessage(member, xs)).then(() => {
      setCopied(member);
      setTimeout(() => setCopied((c) => (c === member ? null : c)), 2500);
    });
  };

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/sales/stuck", { method: refresh ? "POST" : "GET", cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setItems(j.items ?? []);
      setCheckedAt(j.checkedAt ?? null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (items === null && !err) return null;
  const now = Date.now();
  const list = items ?? [];
  const disc = list.filter((i) => i.kind === "discovery").length;
  const demo = list.length - disc;

  return (
    <div className={`rounded-lg border ${list.length ? "border-amber-300 bg-amber-50" : checkedAt ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}>
      <div className="flex items-center gap-2 px-3 py-2 text-sm">
        <button onClick={() => list.length && setOpen(!open)} className="flex items-center gap-2 whitespace-nowrap font-semibold text-[#1f3559] text-left">
          {list.length ? (
            <>⏰ Stuck after call: {list.length}
              <span className="font-normal text-[#697a91]">({disc} discovery · {demo} demo)<span className="hidden sm:inline"> — call is over, stage not updated</span></span>
              <span className="text-[#0b7f7f] font-normal">{open ? "hide" : "show"}</span></>
          ) : checkedAt ? <>✅ Nobody stuck after a call</> : <span className="font-normal text-[#697a91]">⏰ Stuck after call: not checked yet</span>}
        </button>
        <button onClick={() => load(true)} disabled={busy} title={checkedAt ? `Checked ${pt(checkedAt)} PT — check again now` : "Check now"}
          className="ml-auto text-[#697a91] hover:text-[#0b7f7f] disabled:opacity-50">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </button>
      </div>
      {err && <p className="px-3 pb-2 text-xs text-rose-700">{err}</p>}
      {open && list.length > 0 && groupByMember(list).map((g) => (
        <div key={g.member ?? "none"} className="border-t border-amber-200">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-100/60 text-xs">
            {g.member ? <TeamChip name={g.member} size="xs" /> : <span className="font-semibold text-[#697a91]">Not assigned</span>}
            <span className="text-[#697a91]">{g.items.length} stuck</span>
            {g.member && (
              <button onClick={() => copy(g.member!, g.items)} data-member={g.member}
                className="ml-auto inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5 font-semibold text-[#1f3559] hover:bg-amber-50">
                {copied === g.member ? <><Check className="w-3.5 h-3.5 text-emerald-600" /> Copied ✓</> : <><Copy className="w-3.5 h-3.5" /> Copy message</>}
              </button>
            )}
          </div>
          <ul className="divide-y divide-amber-100 text-xs">
            {g.items.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
                <a href={CONTACT(i.contactId)} target="_blank" rel="noreferrer" className="font-semibold text-[#1f3559] hover:underline min-w-[9rem]">{i.name}</a>
                <span className={`rounded px-1.5 py-px font-semibold ${i.kind === "demo" ? "bg-violet-100 text-violet-700" : "bg-sky-100 text-sky-700"}`}>{i.kind === "demo" ? "Demo" : "Discovery"}</span>
                <span className="text-[#697a91]">call {pt(i.callAt)} PT{i.apptStatus === "cancelled" ? " (cancelled on calendar)" : ""}</span>
                <span className="font-semibold text-amber-800">stuck {since(i.callEndedAt, now)}</span>
                <span className="text-[#697a91]">at &ldquo;{i.stage}&rdquo;</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
