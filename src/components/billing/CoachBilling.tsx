"use client";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Copy, ExternalLink, Loader2, RefreshCw, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { CopyOwedButton } from "@/components/billing/CopyOwedButton";
import { useUser } from "@/lib/hooks/useUser";

// PPS Billing as a Client Success Coach sees it: their own clients, the money
// already collected from them, what is still to be charged on their upcoming
// appointments, and account credit they can request.
//
// The "no pending money" rule from 2026-09-08 was lifted on 2026-09-23 at the
// owner's request — a coach now sees the fee, the deposits charged, Upcoming /
// Ready / Self-booked / No appointment and whether a card is on file, because
// chasing a missing card and a client's next appointments is their job.
//
// Still admin-only, and unreachable from this screen: the charge buttons, the
// appointment-by-appointment worklist and the roster-wide to-collect total.
//
// Owner 11/06/2026: the summary is one line, to save scrolling. Credit moved
// into each client's row: open it, see the contacts we charged them for, and
// ask an admin for credit on one contact. Pending until an admin approves it
// in the Account credit panel on the admin view.

type Client = {
  ownerKey: string; ownerName: string; business: string; status: string; coach: string;
  shows: number; paid: number; lastChargedAt: string | null; credit: number;
  fee: number; feeSource: "sheet" | "dashboard" | null;
  deposits: number; refundedCount: number; chargedCount: number; chargedAmount: number;
  upcoming: number; readyToCharge: number; readyOwed: number; owes: number;
  selfBooked: number; selfBookedReady: number; noAppt: number; billingExempt: boolean;
};
type OwedShow = { apptId?: string; name: string | null; date: string | null; how: string };
type Skipped = { apptId: string; name: string | null; reason: string; by: string; at: string | null; mine: boolean };
type Card = {
  ownerKey: string; hasCard: boolean; brand: string | null; last4: string | null; reason: string | null;
  /** Same list + amount as the admin's Charge button. */
  owed?: { amount: number; gross: number; creditApplied: number; fee: number; shows: OwedShow[] };
  skipped?: Skipped[];
};
/* What a coach may pick when taking a contact off the bill (owner 12/02/2026). */
const SKIP_REASONS: { key: string; label: string }[] = [
  { key: "no_show", label: "No-show" },
  { key: "cancelled", label: "Cancelled" },
  { key: "not_a_fit", label: "Not a fit" },
  { key: "other", label: "Other (shouldn't charge)" },
];
/* How the show was booked, in plain words (owner, 11/11/2026). */
const HOW: Record<string, { label: string; cls: string }> = {
  served: { label: "Deposit booking", cls: "bg-[#e6f7ee] text-[#15803d] border-[#c7edd4]" },
  past_due: { label: "Deposit booking", cls: "bg-[#e6f7ee] text-[#15803d] border-[#c7edd4]" },
  self_booked: { label: "Self-booked", cls: "bg-[#fff7ed] text-[#b45309] border-[#fcd9a8]" },
  calendar_booked: { label: "Self-booked (calendar)", cls: "bg-[#fff7ed] text-[#b45309] border-[#fcd9a8]" },
  chat_booked: { label: "Booked in chat", cls: "bg-[#f3e8ff] text-[#7e22ce] border-[#e9d5ff]" },
};
type Credit = { id: string; owner_key: string; amount: number; reason: string; status: "pending" | "approved" | "denied" };
type Run = {
  day: string;
  clients: Array<{ ownerKey: string; receiptUrl: string | null; lines: Array<{ name: string; amount: number; source: string }> }>;
};

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const money2 = (n: number) => `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
function fmtDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
// A billing day is a plain date: read at midday so it can't slip a day west of UTC.
const fmtDay = (day: string) => fmtDate(`${day}T12:00:00`);

/* A request is tied to its contact by the reason text. The second form is what
   the admin's one-click "Give credit" writes, so those count here too. */
const creditReason = (name: string, why: string) => `Credit for ${name}: ${why}`;
const isForContact = (reason: string, name: string) =>
  reason.startsWith(`Credit for ${name}:`) || reason.startsWith(`Charged in error for ${name} —`);

// A count with a smaller line under it — same shape as the admin table's cells
// so the two screens read alike.
function NumCell({ value, sub, tone = "gray", title, className }: {
  value: string | number; sub?: string; tone?: "gray" | "amber" | "green" | "teal"; title?: string; className?: string;
}) {
  const colour = tone === "amber" ? "text-[#b45309]" : tone === "green" ? "text-[#15803d]"
    : tone === "teal" ? "text-[#0e8f88]" : "text-[#1f3559]";
  return (
    <td className={cn("px-2 py-1.5 text-center align-middle whitespace-nowrap", className)} title={title}>
      <div className={cn("text-[13px] font-bold leading-none tabular-nums", colour)}>{value}</div>
      {sub && <div className="text-[9px] text-[#8595a8] leading-tight mt-0.5">{sub}</div>}
    </td>
  );
}

/* One charged contact, and the coach's way to ask for credit on it. */
function ChargeRow({ ownerKey, clientLabel, charge, credit, onRequested, preview, checked, onCheck }: {
  ownerKey: string; clientLabel: string; preview: boolean; checked: boolean; onCheck: (on: boolean) => void;
  charge: { day: string; name: string; amount: number; source: string; receiptUrl: string | null };
  credit?: Credit; onRequested: () => Promise<void>;
}) {
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (busy || !why.trim()) return;
    // An admin's request is approved on the spot, so a preview must never send one.
    if (preview) { setError("Preview only. Nothing was sent. A coach's request goes to the admin."); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/credits/request", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerKey, clientLabel, amount: charge.amount, reason: creditReason(charge.name, why.trim()) }),
      });
      if (!r.ok) throw new Error((await r.json()).error || "Request failed");
      await onRequested();
      setAsking(false);
      setWhy("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="py-1.5 border-b border-[#eef3f8] last:border-b-0">
      <div className="flex items-center gap-3 flex-wrap text-xs">
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} aria-label={`Pick ${charge.name} to copy`}
          className="w-3.5 h-3.5 shrink-0 accent-[#0e8f88] cursor-pointer" />
        <span className="w-[86px] shrink-0 text-[#697a91] tabular-nums">{fmtDay(charge.day)}</span>
        <span className="font-medium text-[#1f3559] min-w-[140px]">{charge.name}</span>
        <span className="font-semibold text-[#34568a] tabular-nums">{money2(charge.amount)}</span>
        {charge.source && <span className="text-[10px] text-[#8595a8]">{charge.source}</span>}
        {charge.receiptUrl && (
          <a href={charge.receiptUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0e8f88] hover:underline">
            Receipt <ExternalLink size={10} />
          </a>
        )}
        <span className="ml-auto">
          {credit?.status === "pending" ? (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#fff7ec] text-[#b45309] border border-[#fcd9a8]">Pending approval</span>
          ) : credit?.status === "approved" ? (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#e6f7ee] text-[#15803d] border border-[#c7edd4]">Credited</span>
          ) : !asking ? (
            <span className="flex items-center gap-2">
              {credit?.status === "denied" && <span className="text-[11px] font-semibold text-[#be123c]">Denied</span>}
              <button onClick={() => setAsking(true)}
                className="px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-white text-[#1d4ed8] border border-[#bfdbfe] hover:bg-[#eff6ff]">
                Ask for credit
              </button>
            </span>
          ) : null}
        </span>
      </div>
      {asking && (
        <div className="mt-1.5 flex items-center gap-2 flex-wrap">
          <input autoFocus value={why} onChange={(e) => setWhy(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
            placeholder="Why? For example: she did not go ahead with the service"
            className="flex-1 min-w-[240px] px-2.5 py-1.5 bg-white border border-[#e4ebf2] rounded-lg text-xs text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE]" />
          <button onClick={() => void send()} disabled={busy || !why.trim()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#1d4ed8] text-white disabled:opacity-50">
            {busy && <Loader2 size={11} className="animate-spin" />} Send to admin
          </button>
          <button onClick={() => { setAsking(false); setError(null); }} disabled={busy} className="px-2 py-1.5 text-xs text-[#697a91] hover:underline">Cancel</button>
          {error && <span className="text-[11px] text-[#e11d48]">{error}</span>}
        </div>
      )}
    </li>
  );
}

/* The dropdown under a client: every contact we charged them for, plus their credit. */
// ── Activity & credit balance (owner, 11/06/2026) ─────────────────────────────
// The same event list the admin sees on a client — every card charge, credit
// added and credit used, newest first, with the credit left after each step —
// so a coach can track the activity of their own PPS clients. Read-only; the
// API only serves it for clients in the coach's book.
type LedgerEvent = {
  at: string; kind: "credit" | "card" | "credit_used"; amount: number; creditUsed: number;
  names: string[]; reason: string | null; receiptUrl: string | null; balanceAfter: number;
};

function ActivityLog({ ownerKey }: { ownerKey: string }) {
  const [events, setEvents] = useState<LedgerEvent[] | null>(null);
  const [creditLeft, setCreditLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let alive = true;
    setEvents(null); setError(null);
    fetch(`/api/ppa/client?owner_key=${encodeURIComponent(ownerKey)}&ledger=1`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "Could not load activity"); return j; })
      .then((j) => { if (alive) { setEvents(j.ledger ?? []); setCreditLeft(j.creditLeft ?? 0); } })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Could not load activity"); });
    return () => { alive = false; };
  }, [ownerKey]);

  return (
    <div className="mt-3 rounded-lg border border-[#e4ebf2] bg-white">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2 px-3 py-2 text-left">
        <ChevronRight size={14} className={cn("text-[#8595a8] transition-transform", open && "rotate-90")} />
        <span className="text-xs font-bold text-[#1f3559]">📒 Activity & credit balance</span>
        <span className="text-[11px] text-[#697a91]">
          {events ? <>{events.length} event{events.length === 1 ? "" : "s"}{creditLeft > 0 ? <> · <strong className="text-[#15803d]">{money2(creditLeft)} credit left</strong></> : " · no credit on file"}</> : null}
        </span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          {error ? (
            <p className="text-xs text-[#e11d48]">{error}</p>
          ) : !events ? (
            <div className="flex items-center gap-2 text-xs text-[#697a91] py-1"><Loader2 size={13} className="animate-spin" /> Loading activity…</div>
          ) : events.length === 0 ? (
            <p className="text-xs text-[#8595a8] py-1">No charges or credits yet.</p>
          ) : (
            <div className="space-y-1">
              {events.map((e, i) => {
                const when = new Date(e.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
                const names = e.names.length ? e.names.join(" · ") : "";
                return (
                  <div key={i} className={cn("flex items-start gap-2 text-[11px] flex-wrap rounded-md px-2 py-1 border",
                    e.kind === "credit" ? "bg-[#eef7ff] border-[#c9dbfb]" : e.kind === "credit_used" ? "bg-[#fffbeb] border-[#fde68a]" : "bg-[#f4fbf7] border-[#c7edd4]")}>
                    <span className="text-[#8595a8] whitespace-nowrap w-[92px] shrink-0">{when}</span>
                    <span className="flex-1 min-w-[200px] text-[#1f3559]">
                      {e.kind === "credit" && <><strong className="text-[#1d4ed8]">+{money2(e.amount)} credit added</strong>{e.reason ? <span className="text-[#697a91]"> — {e.reason}</span> : null}</>}
                      {e.kind === "credit_used" && <><strong className="text-[#b45309]">−{money2(e.amount)} credit used</strong> for {e.names.length} show{e.names.length === 1 ? "" : "s"}{names ? <span className="text-[#697a91]"> — {names}</span> : null}</>}
                      {e.kind === "card" && <><strong className="text-[#15803d]">{money2(e.amount)} charged on card</strong> for {e.names.length} show{e.names.length === 1 ? "" : "s"}{e.creditUsed > 0 ? <span className="text-[#697a91]"> (less {money2(e.creditUsed)} credit)</span> : null}{names ? <span className="text-[#697a91]"> — {names}</span> : null}
                        {e.receiptUrl && <a href={e.receiptUrl} target="_blank" rel="noreferrer" className="ml-1 text-[#15803d] underline">receipt ↗</a>}</>}
                    </span>
                    <span className={cn("whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-bold border", e.balanceAfter > 0 ? "bg-white text-[#1d4ed8] border-[#c9dbfb]" : "bg-white text-[#8595a8] border-[#e2e8f0]")}
                      title="Unused credit after this step">credit left {money2(e.balanceAfter)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* Who the client still owes for, and how each was booked — the same list
   the admin charges from (owner, 11/11/2026). */
function StillOwed({ client, card, cardsLoading, preview, onChanged }: { client: Client; card?: Card; cardsLoading: boolean; preview: boolean; onChanged: () => Promise<void> }) {
  /* Take a contact off the bill, or put back one you took off (owner
     12/02/2026). Only contacts not charged yet; a charged one goes through
     "Ask for credit". */
  const [menu, setMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const setSkip = async (apptId: string, name: string | null, excluded: boolean, reason?: string) => {
    setMenu(null);
    if (preview) { setMsg({ ok: false, text: "Preview only. Nothing was changed." }); return; }
    setBusy(apptId); setMsg(null);
    try {
      const r = await fetch("/api/ppa/charge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appt_id: apptId, owner_key: client.ownerKey, excluded, exclude_reason: reason, contact_name: name ?? "", client_label: client.ownerName }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Could not save");
      setMsg({ ok: true, text: excluded ? `${name || "This contact"} will not be charged.` : `${name || "This contact"} is back on the bill.` });
      await onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save" });
    } finally { setBusy(null); }
  };
  const skipped = card?.skipped ?? [];
  if (client.billingExempt || (client.readyToCharge === 0 && !skipped.length)) return null;
  const owed = card?.owed;
  return (<>
    {client.readyToCharge > 0 && (
    <div className="mb-3 rounded-lg border border-[#fcd9a8] bg-[#fffdf7] px-3 py-2">
      <p className="flex items-center gap-1 flex-wrap text-sm font-bold text-[#b45309]">
        {client.ownerName} owes {money2(owed?.amount ?? client.owes)}
        <span className="ml-1 text-[11px] font-semibold text-[#8a6d3b]">
          ({client.readyToCharge} × {money(client.fee)} = {money(client.readyOwed)}
          {(owed?.creditApplied ?? client.readyOwed - client.owes) > 0 && <> − {money2(owed?.creditApplied ?? client.readyOwed - client.owes)} credit</>})
        </span>
        {owed && <CopyOwedButton className="ml-auto" lines={owed.shows} fee={owed.fee} credit={owed.creditApplied} />}
      </p>
      {!owed ? (
        <p className="flex items-center gap-1.5 text-[11px] text-[#8595a8] py-1">
          {cardsLoading ? <><Loader2 size={11} className="animate-spin" /> Loading the list…</> : "List not available right now."}
        </p>
      ) : (
        <ul className="mt-1">
          {owed.shows.map((sh, i) => {
            const how = HOW[sh.how] ?? { label: sh.how, cls: "bg-[#f1f5f9] text-[#475569] border-[#e2e8f0]" };
            return (
              <li key={i} className="flex items-center gap-2 py-0.5 text-xs">
                <span className="font-medium text-[#1f3559] min-w-[140px]">{sh.name ?? "(no name)"}</span>
                <span className={cn("px-1.5 py-0.5 rounded text-[10px] font-semibold border", how.cls)}>{how.label}</span>
                <span className="text-[#8595a8]">{sh.how === "chat_booked" ? "billed " : ""}{fmtDate(sh.date)}</span>
                <span className="ml-auto font-semibold text-[#1f3559]">{money(owed.fee)}</span>
                {sh.apptId && (
                  <span className="relative">
                    <button type="button" onClick={() => setMenu(menu === sh.apptId ? null : sh.apptId!)} disabled={busy === sh.apptId}
                      title="Don't charge for this contact (no-show, cancelled…)"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#e2e8f0] bg-white text-[10px] font-semibold text-[#64748b] hover:bg-[#f1f5f9] disabled:opacity-50">
                      {busy === sh.apptId ? <Loader2 size={10} className="animate-spin" /> : null} Don&apos;t charge
                    </button>
                    {menu === sh.apptId && (
                      <span className="absolute right-0 top-full mt-1 z-20 w-48 bg-white border border-[#e4ebf2] rounded-lg p-1 flex flex-col" style={{ boxShadow: "var(--shadow-md)" }}>
                        <span className="px-2 py-1 text-[10px] text-[#697a91]">Why not charge for {sh.name || "this contact"}?</span>
                        {SKIP_REASONS.map((r) => (
                          <button key={r.key} type="button" onClick={() => void setSkip(sh.apptId!, sh.name, true, r.key)}
                            className="text-left px-2 py-1 rounded text-[11px] text-[#1f3559] hover:bg-[#f1f5f9]">{r.label}</button>
                        ))}
                      </span>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
    )}
    {msg && <p className={cn("mb-2 text-[11px] font-semibold", msg.ok ? "text-[#0e8f88]" : "text-[#e11d48]")}>{msg.text}</p>}
    {skipped.length > 0 && (
      <div className="mb-3 rounded-lg border border-[#e2e8f0] bg-white px-3 py-2">
        <p className="text-xs font-bold text-[#64748b]">Not charging ({skipped.length}) <span className="font-normal text-[#94a3b8]">· last 60 days</span></p>
        <ul className="mt-1">
          {skipped.map((k) => (
            <li key={k.apptId} className="flex items-center gap-2 py-0.5 text-xs text-[#64748b]">
              <span className="font-medium min-w-[140px] line-through">{k.name ?? "(no name)"}</span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold border bg-[#f1f5f9] border-[#e2e8f0]">{k.reason}</span>
              <span className="text-[#94a3b8]">by {k.by}{k.at ? ` · ${fmtDate(k.at)}` : ""}</span>
              {k.mine && (
                <button type="button" onClick={() => void setSkip(k.apptId, k.name, false)} disabled={busy === k.apptId}
                  className="ml-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#a7e3df] bg-white text-[10px] font-semibold text-[#0e8f88] hover:bg-[#e6f7f5] disabled:opacity-50">
                  {busy === k.apptId ? <Loader2 size={10} className="animate-spin" /> : null} Put back
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    )}
  </>);
}

/* Credit of any amount, not tied to one charged contact (owner 12/02/2026):
   a deal made with the client on a call, a goodwill gesture, a birthday gift.
   Same rule as every coach credit: it waits for an admin to approve it. */
function OtherCreditAsk({ ownerKey, clientLabel, onRequested, preview }: {
  ownerKey: string; clientLabel: string; onRequested: () => Promise<void>; preview: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const n = Number(amount.replace(/[^0-9.]/g, ""));
  const ready = Number.isFinite(n) && n > 0 && !!why.trim();

  const send = async () => {
    if (busy || !ready) return;
    if (preview) { setMsg({ ok: false, text: "Preview only. Nothing was sent. A coach's request goes to the admin." }); return; }
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/credits/request", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerKey, clientLabel, amount: n, reason: `Other credit: ${why.trim()}` }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Request failed");
      await onRequested();
      setOpen(false); setAmount(""); setWhy("");
      setMsg({ ok: true, text: j.credit?.status === "approved" ? `${money2(n)} credit added.` : `Sent — ${money2(n)} waits for an admin to approve.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Request failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-2">
      {!open ? (
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => { setOpen(true); setMsg(null); }}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white text-[#1d4ed8] border border-[#bfdbfe] hover:bg-[#eff6ff]">
            + Ask for credit — any amount
          </button>
          {msg && <span className={`text-[11px] font-semibold ${msg.ok ? "text-[#15803d]" : "text-[#e11d48]"}`}>{msg.text}</span>}
        </div>
      ) : (
        <div className="rounded-lg border border-[#bfdbfe] bg-white p-2 flex items-center gap-2 flex-wrap">
          <div className="relative w-24 shrink-0">
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-[#697a91]">$</span>
            <input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount"
              className="w-full pl-5 pr-2 py-1.5 bg-white border border-[#e4ebf2] rounded-lg text-base sm:text-xs text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE]" />
          </div>
          <input value={why} onChange={(e) => setWhy(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
            placeholder="Why? For example: agreed on the call / birthday gift"
            className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-white border border-[#e4ebf2] rounded-lg text-base sm:text-xs text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE]" />
          <button onClick={() => void send()} disabled={busy || !ready}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#1d4ed8] text-white disabled:opacity-50">
            {busy && <Loader2 size={11} className="animate-spin" />} Send to admin
          </button>
          <button onClick={() => { setOpen(false); setMsg(null); }} disabled={busy} className="px-2 py-1.5 text-xs text-[#697a91] hover:underline">Cancel</button>
          {msg && !msg.ok && <span className="text-[11px] text-[#e11d48]">{msg.text}</span>}
        </div>
      )}
    </div>
  );
}

function ClientCharges({ client, card, cardsLoading, runs, runsLoading, runsError, credits, onRequested, onBillChanged, preview }: {
  client: Client; card?: Card; cardsLoading: boolean; runs: Run[] | null; runsLoading: boolean; runsError: string | null;
  credits: Credit[]; onRequested: () => Promise<void>; onBillChanged: () => Promise<void>; preview: boolean;
}) {
  const charges = (runs ?? []).flatMap((run) => run.clients
    .filter((c) => c.ownerKey === client.ownerKey)
    .flatMap((c) => c.lines.map((l) => ({ day: run.day, name: l.name, amount: l.amount, source: l.source, receiptUrl: c.receiptUrl }))));
  const mine = credits.filter((c) => c.owner_key === client.ownerKey);
  const pending = mine.filter((c) => c.status === "pending").reduce((t, c) => t + Number(c.amount), 0);
  /* Copy only the contacts you tick (owner 12/02/2026) — to paste to the artist. */
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [copied, setCopied] = useState<"idle" | "done" | "error">("idle");
  const pick = (i: number, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(i); else n.delete(i); return n; });
  const allOn = charges.length > 0 && picked.size === charges.length;
  const copyPicked = async () => {
    const rows = charges.filter((_, i) => picked.has(i));
    if (!rows.length) return;
    const total = rows.reduce((t, c) => t + c.amount, 0);
    const text = [`Charged (${rows.length}):`, ...rows.map((c, i) => `${i + 1}. ${c.name} — ${fmtDay(c.day)} — ${money2(c.amount)}${c.source ? ` (${c.source.toLowerCase()})` : ""}`), "", `Total: ${money2(total)}`].join("\n");
    try { await navigator.clipboard.writeText(text); setCopied("done"); } catch { setCopied("error"); }
    setTimeout(() => setCopied("idle"), 2500);
  };

  return (
    <div className="px-4 py-3 bg-[#f8fafc]">
      <StillOwed client={client} card={card} cardsLoading={cardsLoading} preview={preview} onChanged={onBillChanged} />
      <div className="flex items-start justify-between gap-3 flex-wrap mb-2">
        <div>
          <p className="text-sm font-bold text-[#1f3559]">Contacts we charged {client.ownerName} for</p>
          <p className="text-[11px] text-[#697a91]">Charged for a booking that was not right, or the service did not go ahead? Ask an admin for credit on that contact — or for any amount (a deal on a call, a gift).</p>
        </div>
        <div className="rounded-lg border border-[#c7edd4] bg-white px-3 py-1.5 text-right">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8]">Credit for {client.ownerName}</p>
          <p className="text-sm font-bold text-[#15803d]">{money2(client.credit)} available</p>
          {pending > 0 && <p className="text-[11px] font-semibold text-[#b45309]">{money2(pending)} pending approval</p>}
        </div>
      </div>
      <div className="flex items-start gap-2 flex-wrap">
        <OtherCreditAsk ownerKey={client.ownerKey} onRequested={onRequested} preview={preview}
          clientLabel={`${client.ownerName}${client.business ? ` — ${client.business}` : ""}`} />
        {charges.length > 0 && (
          <div className="ml-auto mb-2 flex items-center gap-2">
            <label className="inline-flex items-center gap-1 text-[11px] text-[#34568a] cursor-pointer">
              <input type="checkbox" checked={allOn} onChange={(e) => setPicked(e.target.checked ? new Set(charges.map((_, i) => i)) : new Set())}
                className="w-3.5 h-3.5 accent-[#0e8f88] cursor-pointer" /> Select all
            </label>
            <button onClick={() => void copyPicked()} disabled={!picked.size}
              title="Copy the names you ticked — to paste to the artist"
              className={cn("inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-50",
                copied === "done" ? "bg-[#e6f7ee] border-[#c7edd4] text-[#15803d]" : copied === "error" ? "bg-[#fde8ee] border-[#f5c2cf] text-[#e11d48]" : "bg-white border-[#a7e3df] text-[#0e8f88] hover:bg-[#e6f7f5]")}>
              {copied === "done" ? <Check size={11} /> : <Copy size={11} />}
              {copied === "done" ? "Copied" : copied === "error" ? "Copy failed" : `Copy selected (${picked.size})`}
            </button>
          </div>
        )}
      </div>
      {runsError ? (
        <p className="text-xs text-[#e11d48]">{runsError}</p>
      ) : runsLoading && !runs ? (
        <div className="flex items-center gap-2 text-xs text-[#697a91] py-2"><Loader2 size={13} className="animate-spin" /> Loading charges…</div>
      ) : charges.length === 0 ? (
        <p className="text-xs text-[#8595a8] py-1">No charges in the last few months.</p>
      ) : (
        <ul className="rounded-lg border border-[#e4ebf2] bg-white px-3">
          {charges.map((ch, i) => (
            <ChargeRow key={`${ch.day}-${ch.name}-${i}`} ownerKey={client.ownerKey}
              clientLabel={`${client.ownerName}${client.business ? ` — ${client.business}` : ""}`}
              charge={ch} credit={mine.find((c) => isForContact(c.reason, ch.name))} onRequested={onRequested} preview={preview}
              checked={picked.has(i)} onCheck={(on) => pick(i, on)} />
          ))}
        </ul>
      )}
      <ActivityLog ownerKey={client.ownerKey} />
    </div>
  );
}

export function CoachBilling() {
  // An admin using "View as coach" has no book of their own: show every client
  // so the screen can be checked, and never send a real credit request from it.
  const { realRole } = useUser();
  const preview = realRole === "admin";
  const [clients, setClients] = useState<Client[]>([]);
  const [cards, setCards] = useState<Map<string, Card>>(new Map());
  const [cardsLoading, setCardsLoading] = useState(false);
  const [cardsError, setCardsError] = useState<string | null>(null);
  const [coach, setCoach] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [credits, setCredits] = useState<Credit[]>([]);

  // The charge history is long, so it is only fetched when a client is opened.
  const loadRuns = useCallback(async () => {
    setRunsLoading(true);
    setRunsError(null);
    try {
      const r = await fetch("/api/ppa/payments");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed to load charges");
      setRuns((j.runs as Run[]) ?? []);
    } catch (e) {
      setRunsError(e instanceof Error ? e.message : "Failed to load charges");
    } finally {
      setRunsLoading(false);
    }
  }, []);
  const loadCredits = useCallback(async () => {
    const r = await fetch("/api/credits");
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "Failed to load credits");
    setCredits((j.credits as Credit[]) ?? []);
  }, []);
  useEffect(() => { loadCredits().catch(() => {}); }, [loadCredits]);

  // Cards are a second pass (~2 Square reads per client) so the table is not
  // held behind them — the column shows "checking…" until they land.
  const loadCards = useCallback(async () => {
    setCardsLoading(true);
    setCardsError(null);
    try {
      const r = await fetch("/api/ppa/coach?cards=1");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Card check failed");
      setCards(new Map(((j.cards as Card[]) ?? []).map((c) => [c.ownerKey, c])));
    } catch (e) {
      setCardsError(e instanceof Error ? e.message : "Card check failed");
    } finally {
      setCardsLoading(false);
    }
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const r = await fetch("/api/ppa/coach");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed to load");
      setClients((j.clients as Client[]) ?? []);
      setCoach(j.coach ?? "");
      if (j.cardsAvailable && ((j.clients as Client[]) ?? []).length) void loadCards();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [loadCards]);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? clients.filter((c) => `${c.ownerName} ${c.business}`.toLowerCase().includes(q)) : clients;
  }, [clients, search]);

  const totals = useMemo(() => ({
    clients: clients.length,
    paid: clients.reduce((t, c) => t + c.paid, 0),
    shows: clients.reduce((t, c) => t + c.shows, 0),
    credit: clients.reduce((t, c) => t + c.credit, 0),
    ready: clients.reduce((t, c) => t + c.readyToCharge, 0),
    owed: clients.reduce((t, c) => t + c.readyOwed, 0),
    upcoming: clients.reduce((t, c) => t + c.upcoming, 0),
    noCard: clients.filter((c) => cards.get(c.ownerKey)?.hasCard === false).length,
  }), [clients, cards]);

  const refresh = () => {
    load();
    loadCredits().catch(() => {});
    if (runs) void loadRuns();
  };
  const toggleClient = (key: string) => {
    setOpenKey((k) => (k === key ? null : key));
    if (!runs && !runsLoading) void loadRuns();
  };
  /* After a request: the new row must show Pending, and the Credit column with it. */
  const onRequested = async () => { await loadCredits(); };
  /* After a contact is taken off (or put back): new totals and the new list, without closing the row. */
  const onBillChanged = async () => { await load(true); };
  const pendingFor = (ownerKey: string) => credits
    .filter((c) => c.owner_key === ownerKey && c.status === "pending")
    .reduce((t, c) => t + Number(c.amount), 0);

  return (
    <div className="p-3 sm:p-4 space-y-3">
      {/* Everything on one line (owner, 11/06/2026): less scrolling. */}
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="text-xl font-bold text-[#1f3559]">PPA Billing</h1>
        {(coach || preview) && (
          <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[#eef2ff] text-[#3a5a8c] border border-[#c7d2fe]">
            {preview ? "Preview: all clients" : <>{coach}&apos;s clients</>}
          </span>
        )}
        {[
          { label: "PPA clients", value: totals.clients, accent: false },
          { label: "Upcoming appointments", value: totals.upcoming, accent: false },
          { label: "Ready to charge", value: totals.ready, accent: totals.ready > 0 },
        ].map((k) => (
          <span key={k.label} className={cn("inline-flex items-baseline gap-1.5 rounded-lg border bg-white px-2.5 py-1 whitespace-nowrap",
            k.accent ? "border-[#fcd9a8] bg-[#fffdf7]" : "border-[#e4ebf2]")}>
            <b className={cn("text-sm", k.accent ? "text-[#b45309]" : "text-[#1f3559]")}>{k.value}</b>
            <span className="text-[11px] text-[#697a91]">{k.label}</span>
          </span>
        ))}
        {totals.noCard > 0 && (
          <span className="inline-flex items-baseline gap-1.5 rounded-lg border border-[#f5c2cf] bg-[#fff5f7] px-2.5 py-1 whitespace-nowrap"
            title="Their shows cannot be charged until they add a card.">
            <b className="text-sm text-[#be123c]">{totals.noCard}</b>
            <span className="text-[11px] text-[#be123c]">no usable card</span>
          </span>
        )}
        <div className="relative ml-auto w-full sm:w-56">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search your clients…"
            className="w-full pl-8 pr-3 py-1.5 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE]" />
        </div>
        <button onClick={refresh}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#f1f5f9] hover:bg-[#e6f7f5] text-[#34568a] border border-[#e4ebf2]">
          <RefreshCw size={12} className={cn(loading && "animate-spin")} /> Refresh
        </button>
      </div>

      {error && <div className="px-3 py-2 rounded-lg bg-[#fde8ee] border border-[#f5c2cf] text-[#e11d48] text-sm">{error}</div>}

      {loading && clients.length === 0 ? (
        <div className="flex items-center gap-2 text-sm text-[#697a91] py-10 justify-center">
          <Loader2 size={15} className="animate-spin" /> Loading your PPS clients…
        </div>
      ) : !coach && !preview ? (
        <div className="rounded-xl border border-[#fcd9a8] bg-[#fffdf7] px-4 py-6 text-sm text-[#8a6d3b]">
          No clients are assigned to your name yet. The Clients Master sheet&apos;s <b>Assigned</b> column is what links a
          client to you — ask an admin to set it to your first name.
        </div>
      ) : shown.length === 0 ? (
        <div className="py-10 text-center text-[#8595a8]">
          {clients.length === 0 ? "None of your clients are on pay-per-show billing." : "No clients match."}
        </div>
      ) : (
        <div className="rounded-xl border border-[#e4ebf2] bg-white overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[1080px]">
            <thead>
              <tr className="border-b border-[#e4ebf2] bg-[#f8fafc]">
                {[
                  ["Client", "left"], ["Status", "center"], ["Fee", "center"],
                  ["Deposits · charged", "center"], ["Upcoming", "center"], ["Ready", "center"],
                  ["Self-booked", "center"], ["No appt", "center"], ["Card on file", "left"],
                  ["Paid us", "center"], ["Last charge", "center"], ["Credit", "center"],
                ].map(([h, align]) => (
                  <th key={h} className={cn("px-2 sm:px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#697a91] whitespace-nowrap",
                    align === "left" ? "text-left first:pl-4" : "text-center")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((c, i) => {
                const card = cards.get(c.ownerKey);
                const isOpen = openKey === c.ownerKey;
                const pending = pendingFor(c.ownerKey);
                return (
                  <Fragment key={c.ownerKey}>
                  <tr onClick={() => toggleClient(c.ownerKey)} title="Click to see the contacts we charged them for"
                    className={cn("border-b border-[#eef3f8] cursor-pointer hover:bg-[#eef6f6]", i % 2 ? "bg-[#fafcfe]" : "bg-white",
                    c.status === "paused" && "opacity-60")}>
                    <td className="px-2 sm:px-3 py-1.5 max-w-[46vw] sm:max-w-none">
                      <div className="flex items-center gap-1">
                        <ChevronRight size={13} className={cn("shrink-0 text-[#94a3b8] transition-transform", isOpen && "rotate-90")} />
                        <div className="min-w-0">
                          <div className="font-medium text-[#1f3559] truncate">{c.ownerName}</div>
                          <div className="text-[11px] text-[#8595a8] truncate">{c.business}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-center text-[#697a91] whitespace-nowrap capitalize text-xs">{c.status || "—"}</td>

                    {/* Fee — the financing sheet's notes win over the dashboard value. */}
                    <NumCell
                      value={c.billingExempt ? "—" : money(c.fee)}
                      sub={c.billingExempt ? "no fee" : c.feeSource === "sheet" ? "sheet" : "dashboard"}
                      tone={c.billingExempt ? "gray" : "teal"}
                      title={c.billingExempt
                        ? "Deposit-only client — no per-show service fee is charged."
                        : c.feeSource === "sheet"
                          ? "Per-show fee from the financing sheet's notes — edit the sheet to change it."
                          : "No per-show fee in the financing sheet notes, so the dashboard fee is used."} />

                    {/* Deposits taken (minus any refunded) and the service fees charged so far. */}
                    <NumCell
                      value={c.refundedCount > 0 ? `${c.deposits} − ${c.refundedCount}` : c.deposits}
                      sub={`${c.chargedCount} charged · ${money(c.chargedAmount)}`}
                      title={`${c.deposits} deposits taken${c.refundedCount > 0 ? ` · ${c.refundedCount} refunded · ${c.deposits - c.refundedCount} kept` : ""}\n${c.chargedCount} service fee${c.chargedCount === 1 ? "" : "s"} charged · ${money(c.chargedAmount)}`} />

                    <NumCell value={c.upcoming} sub={c.upcoming > 0 ? "booked ahead" : undefined}
                      title="Appointments still to happen — nothing is owed for these yet." />

                    {/* Ready = shows that happened and are not charged yet, and what they add up to. */}
                    <NumCell value={c.readyToCharge} sub={c.readyToCharge > 0 ? `owes ${money(c.owes)}` : undefined}
                      tone={c.readyToCharge > 0 ? "amber" : "gray"}
                      title={c.readyToCharge > 0
                        ? `${c.readyToCharge} show${c.readyToCharge === 1 ? "" : "s"} × ${money(c.fee)} = ${money(c.readyOwed)}${c.readyOwed > c.owes ? ` − ${money(c.readyOwed - c.owes)} credit` : ""} = ${money(c.owes)} still to charge. Click the row to see who.`
                        : "Nothing waiting to be charged."} />

                    <NumCell value={c.selfBooked} sub={c.selfBookedReady > 0 ? `${c.selfBookedReady} to charge` : "their end"}
                      tone={c.selfBookedReady > 0 ? "amber" : "gray"}
                      title="Booked on the artist's end with no deposit through us — still our lead, so the show fee applies." />

                    <NumCell value={c.noAppt} sub={c.noAppt > 0 ? "not booked" : undefined}
                      tone={c.noAppt > 0 ? "amber" : "gray"}
                      title="Paid a deposit but has no appointment booked — worth a follow-up." />

                    <td className="px-2 sm:px-3 py-1.5 align-middle whitespace-nowrap">
                      {cardsLoading && !card ? (
                        <span className="flex items-center gap-1.5 text-[10px] text-[#8595a8]"><Loader2 size={11} className="animate-spin" /> checking…</span>
                      ) : !card ? (
                        <span className="text-[10px] text-[#b9c3d0]" title={cardsError ?? undefined}>—</span>
                      ) : card.hasCard ? (
                        <span className="text-[11px] font-semibold text-[#34568a]">{card.brand} ••{card.last4}</span>
                      ) : (
                        <span className="text-[11px] font-semibold text-[#be123c]">{card.reason}</span>
                      )}
                    </td>

                    <NumCell value={money(c.paid)} tone="green" />
                    <td className="px-3 py-1.5 text-center text-[#697a91] whitespace-nowrap text-xs">{fmtDate(c.lastChargedAt)}</td>
                    <td className="px-2 sm:px-3 py-1.5 text-center whitespace-nowrap">
                      {c.credit > 0
                        ? <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#e6f7ee] text-[#15803d] border border-[#c7edd4]">{money2(c.credit)}</span>
                        : pending === 0 && <span className="text-[#b6c0cd]">—</span>}
                      {pending > 0 && <div className="mt-0.5 text-[10px] font-semibold text-[#b45309]">{money2(pending)} pending</div>}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-[#e4ebf2]">
                      <td colSpan={12} className="p-0">
                        <ClientCharges client={c} card={card} cardsLoading={cardsLoading} runs={runs} runsLoading={runsLoading} runsError={runsError} credits={credits} onRequested={onRequested} onBillChanged={onBillChanged} preview={preview} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
