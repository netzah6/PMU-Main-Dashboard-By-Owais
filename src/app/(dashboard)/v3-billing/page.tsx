"use client";
import { failedNext, failedReason, skippedTodo } from "@/lib/autocharge-plain";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw, Search, ChevronDown, ChevronRight, Check, DollarSign, CalendarClock, Ban, RotateCcw, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { CopyOwedButton } from "@/components/billing/CopyOwedButton";
import { FeeCheckButton, type FeeCheckSent } from "@/components/billing/FeeCheckButton";
import { useUser } from "@/lib/hooks/useUser";
import { CardCell, ActionsCell, PaymentDetails, PayMsg, showSplit, type PayMsgData, type VReport, type VRow } from "@/components/billing/PaymentSection";
import { CreditsPanel } from "@/components/billing/CreditsPanel";
import { RecentBilling } from "@/components/billing/RecentBilling";
import { CoachBilling } from "@/components/billing/CoachBilling";

// ── Types (mirror /api/ppa/*) ────────────────────────────────────────────────
interface ClientRow {
  ownerKey: string; ownerName: string; business: string; status: string; version: string;
  coach?: string;
  isPpa: boolean; fee: number; feeSource?: "sheet" | "dashboard"; sheetNotes?: string | null; note: string | null;
  deposits: number; depositTotal: number;
  served: number; pastDue: number; upcoming: number; noshow: number; noAppt: number; selfBooked?: number; selfBookedReady?: number;
  readyToCharge: number; chargedCount: number; chargedAmount: number; readyOwed: number; billingExempt?: boolean; ppsStart?: string | null;
  showed: number; noShowMarked: number; excludedCount: number; refundedCount?: number; showRate: number | null;
  depositsThisMonth?: number; depositsThisMonthUsd?: number;
  ltv?: number; ltvFees?: number; ltvDeposits?: number; ltvRefunded?: number;
  monthsActive?: number; avgPerMonth?: number;
  last30?: number; last30Fees?: number; last30Deposits?: number; last30DepositCount?: number; last30Refunded?: number;
  ltvAssumedDeposits?: number; spend30?: number; net30?: number;
}
interface Appt {
  apptId: string; contactName: string | null; email: string | null; depositDate: string | null;
  amount: string | null; status: string | null; notes: string | null; source: string | null;
  currentStage: string | null; appointmentDate: string | null; appointmentStatus: string | null;
  chargeStatus: string; charged: boolean; chargedAmount: number | null; chargedAt: string | null;
  chargedBy: string | null; chargeNote: string | null;
  excluded: boolean; excludeReason: string | null;
  refunded?: boolean; refundedAt?: string | null;
  /** Touch-up check (owner 12/19/2026): why the visit is held, and whether it is only CALLED a touch-up. */
  touchupProof?: string | null; touchupWord?: boolean;
}
interface PaymentGroup {
  paymentId: string | null; chargedAt: string | null; chargedBy: string | null;
  shows: number; total: number; manual: boolean; receiptUrl: string | null; contacts?: string[];
  gross?: number; credit?: number; creditOnly?: boolean;
  items?: Array<{ name: string; date: string | null; dateLabel: string | null }>;
  credits?: Array<{ amount: number; reason: string }>;
}
interface LedgerEvent {
  at: string; kind: "credit" | "card" | "credit_used"; amount: number; creditUsed: number;
  names: string[]; reason: string | null; paymentId: string | null; receiptUrl: string | null; chargedBy: string | null; balanceAfter: number;
}
interface Drill {
  payments?: PaymentGroup[];
  credits?: Array<{ amount: number; applied: number; reason: string; approvedAt: string | null }>;
  ledger?: LedgerEvent[];
  creditLeft?: number;
  client: { ownerKey: string; ownerName: string; business: string; isPpa: boolean; fee: number; note: string | null };
  summary: { deposits: number; served: number; pastDue: number; upcoming: number; noshow: number; noAppt: number; selfBooked?: number; readyToCharge: number; excluded: number; refunded?: number; duplicate?: number; touchup?: number; showed: number; noShowMarked: number; showRate: number | null };
  appointments: Appt[];
}

// Reasons an appointment is voided (not billed, not pending). "no_show" is the
// only one that counts against show rate; the rest are neutral voids.
const EXCLUDE_REASONS: { key: string; label: string }[] = [
  { key: "no_show", label: "No-show" },
  { key: "cancelled", label: "Cancelled" },
  { key: "refunded", label: "Refunded" },
  { key: "test", label: "Test" },
  { key: "not_a_fit", label: "Not a fit" },
  { key: "ai_check", label: "AI: moved to a later date" },
  { key: "other", label: "Other" },
];
const reasonLabel = (k: string | null) => EXCLUDE_REASONS.find((r) => r.key === k)?.label ?? "Excluded";

const CS: Record<string, { label: string; cls: string }> = {
  served:   { label: "Served",       cls: "bg-[#e6f7ee] text-[#15803d] border-[#c7edd4]" },
  past_due: { label: "Past due",     cls: "bg-[#fff7ec] text-[#d97706] border-[#fcd9a8]" },
  upcoming: { label: "Upcoming",     cls: "bg-[#eef4ff] text-[#3b6fd4] border-[#c9dbfb]" },
  noshow:   { label: "No-show",      cls: "bg-[#fde8ee] text-[#e11d48] border-[#f5c2cf]" },
  no_appt:  { label: "No appt",      cls: "bg-[#f1f5f9] text-[#64748b] border-[#e2e8f0]" },
  // Lead moved to Declining — they are not proceeding, so no service fee is
  // charged for them (user request 2026-09-05). A session that already happened
  // still bills as "served"; a no-show still counts against the show rate.
  declining: { label: "Declining", cls: "bg-[#fdf2f4] text-[#be123c] border-[#f5c2cf]" },
  // Deposit refunded = the client didn't do the appointment (owner 11/09/2026),
  // so it never bills — in the Ready count, the Charge button and auto-charge.
  refunded: { label: "Refunded", cls: "bg-[#fff1f2] text-[#be123c] border-[#fecdd3]" },
  // Booked on the artist's end (no deposit through us) — still our lead, so
  // the show fee applies. Billable since Aug 1, 2026. "Self-booked" = she
  // marked the lead done in the pipeline; "Calendar" = the appointment sits on
  // her GHL calendar and its date has passed.
  self_booked: { label: "Self-booked", cls: "bg-[#f3e8ff] text-[#7c3aed] border-[#ddd6fe]" },
  calendar_booked: { label: "Calendar", cls: "bg-[#f3e8ff] text-[#7c3aed] border-[#ddd6fe]" },
  // Billed from the Booked-in-chat panel; collected by the next charge run.
  chat_booked: { label: "Chat", cls: "bg-[#f3e8ff] text-[#7c3aed] border-[#ddd6fe]" },
  // Before the client's PPS start date — retainer era, never billed.
  before_start: { label: "Before PPS", cls: "bg-[#f1f5f9] text-[#94a3b8] border-[#e2e8f0]" },
  // A second deposit from the same lead for the same visit — the visit bills
  // once, through the other deposit (owner 11/11/2026). Never charged.
  duplicate: { label: "Same visit", cls: "bg-[#f1f5f9] text-[#64748b] border-[#e2e8f0]" },
  // Owner 12/19/2026: bill ONCE per client per artist. The same client already
  // had a session with this artist, so this visit is held out of Ready and
  // waits in the "Touch-up? check" box. Never charged automatically.
  touchup: { label: "Touch-up · held", cls: "bg-[#fef9c3] text-[#a16207] border-[#fde68a]" },
};
const isReady = (a: Appt) => !a.charged && !a.excluded && !a.refunded &&
  (a.chargeStatus === "served" || a.chargeStatus === "past_due" || a.chargeStatus === "self_booked" || a.chargeStatus === "calendar_booked" || a.chargeStatus === "chat_booked");

function money(n: number): string {
  return "$" + (n || 0).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0 });
}
// Dates are always US-style (owner rule 2026-10-12): locale pinned to en-US
// so an Israeli or other browser never renders day-first.
function fmtDate(d: string | null): string {
  if (!d) return "—";
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
// Numeric US date for the pasted list: 10/12/2026.
function usDate(d: string | null): string {
  if (!d) return "—";
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
}

// ── Copyable client list ────────────────────────────────────────────────────
// Four short sections the artist can read in a glance: everyone who paid a
// deposit, who we already charged her for (grouped by charge, with dates),
// whose appointments are still ahead, and the billing math per charge with
// any account credit. Plain text, ready to paste.
function clientListText(d: Drill): string {
  const who = d.client.business || d.client.ownerName;
  const pays = d.payments ?? [];
  const shows = pays.reduce((n, p) => n + p.shows, 0);
  const paid = pays.reduce((n, p) => n + p.total + (p.credit ?? 0), 0);
  const upcoming = d.appointments
    .filter((a) => a.chargeStatus === "upcoming" && !a.excluded && !a.refunded)
    .sort((x, y) => String(x.appointmentDate ?? "").localeCompare(String(y.appointmentDate ?? "")));
  const deposits = d.appointments
    .filter((a) => a.depositDate != null)
    .sort((x, y) => String(x.depositDate ?? "").localeCompare(String(y.depositDate ?? "")));
  const lines = [`${who} — ${usDate(new Date().toISOString())}`, ""];

  // Everyone who paid a deposit, oldest first, so the artist can tick them
  // off against the charged and upcoming lists below.
  lines.push(`💵 Paid deposit — ${deposits.length}`);
  if (deposits.length === 0) lines.push("  (none yet)");
  for (const a of deposits) lines.push(`  • ${a.contactName ?? "—"}${a.depositDate ? ` — ${usDate(a.depositDate)}` : ""}${a.refunded ? " (refunded)" : ""}`);

  lines.push("", `✅ Charged — ${shows} show${shows === 1 ? "" : "s"} · ${money(paid)}`);
  if (shows === 0) lines.push("  (none yet)");
  for (const p of pays) {
    if (p.shows === 0) continue;
    lines.push(`  ${usDate(p.chargedAt)} · ${money(p.total + (p.credit ?? 0))}`);
    const items = [...(p.items ?? (p.contacts ?? []).map((name) => ({ name, date: null, dateLabel: null })))]
      .sort((x, y) => (x.date ? 0 : 1) - (y.date ? 0 : 1) || String(x.date ?? "").localeCompare(String(y.date ?? "")));
    for (const it of items) lines.push(`  • ${it.name}${it.date ? ` — ${usDate(it.date)}` : ""}`);
  }

  lines.push("", `📅 Upcoming — ${upcoming.length}`);
  if (upcoming.length === 0) lines.push("  (none booked)");
  for (const a of upcoming) lines.push(`  • ${a.contactName ?? "—"}${a.appointmentDate ? ` — ${usDate(a.appointmentDate)}` : ""}`);

  // Billing: each charge broken down — who was in it and any account credit
  // that came off it (with the reason, which is where the credited client's
  // name lives). Blank line between charges (owner's layout, 2026-10-12).
  const fee = d.client.fee;
  lines.push("", "💳 Billing");
  const charges = [...pays].filter((p) => p.shows > 0)
    .sort((x, y) => String(x.chargedAt ?? "").localeCompare(String(y.chargedAt ?? "")));
  if (charges.length === 0) lines.push("  No charges yet");
  charges.forEach((p, i) => {
    if (i > 0) lines.push("");
    const gross = p.total + (p.credit ?? 0);
    const math = p.shows * fee === gross ? `${p.shows} × ${money(fee)}` : `${p.shows} show${p.shows === 1 ? "" : "s"}`;
    lines.push((p.credit ?? 0) > 0
      ? `  ${usDate(p.chargedAt)} — ${money(p.total)} charged (${money(gross)} for ${math}, minus ${money(p.credit ?? 0)} credit)`
      : `  ${usDate(p.chargedAt)} — ${money(gross)} (${math})`);
    const names = (p.items ?? []).map((it) => it.name).concat(p.items ? [] : (p.contacts ?? []));
    if (names.length) lines.push(`    ${names.join(", ")}`);
    for (const c of p.credits ?? []) lines.push(`    ↳ credit ${money(c.amount)}${c.reason ? ` — ${c.reason}` : ""}`);
  });
  const unused = (d.credits ?? []).filter((c) => c.amount - c.applied > 0.005);
  if (unused.length) {
    lines.push("", `  Credit still available: ${money(unused.reduce((n, c) => n + c.amount - c.applied, 0))}`);
    for (const c of unused) lines.push(`    • ${money(c.amount - c.applied)}${c.reason ? ` — ${c.reason}` : ""}${c.approvedAt ? ` (${usDate(c.approvedAt)})` : ""}`);
  }
  return lines.join("\n");
}

// One click copies the list, always fetched fresh (a charge made a moment ago
// must be in it). Passing the fetch as a promise to ClipboardItem keeps the
// click's permission alive while the data loads (a plain writeText after an
// await can be refused); writeText is the fallback.
function CopyListButton({ ownerKey, className }: { ownerKey: string; className?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const copy = async () => {
    if (state === "busy") return;
    if (timer.current) clearTimeout(timer.current);
    setState("busy");
    const text: Promise<string> = fetch(`/api/ppa/client?owner_key=${encodeURIComponent(ownerKey)}`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "load failed");
      return clientListText(j as Drill);
    });
    try {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
      } catch {
        await navigator.clipboard.writeText(await text);
      }
      setState("done");
    } catch {
      setState("error");
    }
    timer.current = setTimeout(() => setState("idle"), 2500);
  };
  // Small icon button next to the deposit count (owner, 11/12/2026: the full
  // "Copy list" button made every client row too tall). The icon itself shows
  // the state: spinner → green check, or red on failure.
  const label = state === "busy" ? "Copying…" : state === "done" ? "Copied!" : state === "error" ? "Copy failed — click to try again"
    : "Copy list: who we charged for + upcoming appointments";
  return (
    <button onClick={(e) => { e.stopPropagation(); copy(); }} disabled={state === "busy"}
      title={label} aria-label={label}
      className={cn("inline-flex items-center justify-center w-5 h-5 shrink-0 rounded border transition-colors disabled:opacity-60",
        state === "done" ? "bg-[#e6f7ee] border-[#c7edd4] text-[#15803d]"
          : state === "error" ? "bg-[#fde8ee] border-[#f5c2cf] text-[#e11d48]"
          : "bg-white border-[#a7e3df] text-[#0e8f88] hover:bg-[#e6f7f5]", className)}>
      {state === "busy" ? <Loader2 size={11} className="animate-spin" /> : state === "done" ? <Check size={11} /> : <Copy size={11} />}
    </button>
  );
}

// ── Drill-down fold ──────────────────────────────────────────────────────────
// Each block of the open row (Square data, activity, the
// contacts) sits behind its own fold, closed by default (owner, 2026-10-20):
// "sometimes we only want to see that the charge went through, or we just come
// for the Square data". The header carries the one-line summary so a closed
// fold still answers the quick question.
function Section({ title, summary, tone = "gray", defaultOpen = false, action, children }: {
  title: string; summary?: React.ReactNode; tone?: "gray" | "green" | "teal";
  defaultOpen?: boolean; action?: React.ReactNode; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const head = tone === "green" ? "text-[#15803d]" : tone === "teal" ? "text-[#0e8f88]" : "text-[#34568a]";
  return (
    <div className="rounded-lg border border-[#e4ebf2] bg-white">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="flex items-center gap-2 flex-1 min-w-0 text-left">
          <ChevronRight size={13} className={cn("shrink-0 text-[#8595a8] transition-transform", open && "rotate-90")} />
          <span className={cn("text-[11px] font-bold whitespace-nowrap", head)}>{title}</span>
          {summary && <span className="text-[11px] text-[#697a91] truncate">{summary}</span>}
        </button>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {open && <div className="px-2.5 pb-2.5 pt-0.5 border-t border-[#eef3f8]">{children}</div>}
    </div>
  );
}

// ── Appointment tracker (drill-down) ─────────────────────────────────────────
function AppointmentList({ client, onCharged }: { client: ClientRow; onCharged: () => void }) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // "✓ $45 credited to Jessica" after a void of an already-collected show.
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/ppa/client?owner_key=${encodeURIComponent(client.ownerKey)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load");
      setDrill(json as Drill);
    } catch (e) { setError(`${e}`.replace("Error: ", "")); }
    finally { setLoading(false); }
  }, [client.ownerKey]);
  useEffect(() => { load(); }, [load]);

  const toggleCharge = async (a: Appt, charged: boolean) => {
    if (!drill) return;
    setBusy((b) => new Set(b).add(a.apptId));
    setDrill({ ...drill, appointments: drill.appointments.map((x) => x.apptId === a.apptId ? { ...x, charged, chargedAmount: charged ? client.fee : null } : x) });
    try {
      const res = await fetch("/api/ppa/charge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appt_id: a.apptId, owner_key: client.ownerKey, charged, amount: charged ? client.fee : null }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "save failed");
      onCharged();
    } catch (e) {
      setError(`${e}`.replace("Error: ", "")); await load();
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(a.apptId); return n; });
    }
  };

  const chargeAllReady = async () => {
    if (!drill) return;
    for (const a of drill.appointments.filter(isReady)) await toggleCharge(a, true);
  };

  // Void an appointment (or restore it). Excluding clears any charge server-side.
  const setExclude = async (a: Appt, excluded: boolean, reason?: string) => {
    if (!drill) return;
    setMenuFor(null);
    setNotice(null);
    setBusy((b) => new Set(b).add(a.apptId));
    setDrill({ ...drill, appointments: drill.appointments.map((x) => x.apptId === a.apptId
      ? { ...x, excluded, excludeReason: excluded ? (reason ?? "other") : null } : x) });
    try {
      const res = await fetch("/api/ppa/charge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appt_id: a.apptId, owner_key: client.ownerKey, excluded, exclude_reason: reason,
          contact_name: a.contactName, client_label: client.ownerName,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "save failed");
      // The server decides whether the charge stays on the books (fee was
      // already collected → stays + credit) or simply clears (never collected).
      const keptCharge = !!json.keptCharge;
      setDrill((d) => d ? { ...d, appointments: d.appointments.map((x) => x.apptId === a.apptId
        ? { ...x, charged: keptCharge ? x.charged : false } : x) } : d);
      if (json.credited > 0) setNotice(`✓ ${money(json.credited)} credited to ${client.ownerName} for ${a.contactName || "this lead"} — it comes off her next charge automatically.`);
      else if (json.withdrawn > 0) setNotice(`Restored — the unused ${money(json.withdrawn)} credit for ${a.contactName || "this lead"} was withdrawn.`);
      onCharged();
    } catch (e) {
      setError(`${e}`.replace("Error: ", "")); await load();
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(a.apptId); return n; });
    }
  };

  if (loading) return <div className="flex items-center gap-2 text-xs text-[#697a91] py-6 justify-center"><Loader2 size={13} className="animate-spin" /> Loading appointments…</div>;
  if (error) return <div className="text-xs text-[#e11d48] py-4 text-center">{error}</div>;
  if (!drill) return null;
  const noticeBar = notice ? (
    <div className="flex items-center gap-2 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] px-2.5 py-1.5 text-[11px] font-semibold text-[#1d4ed8]">
      <span className="flex-1">{notice}</span>
      <button onClick={() => setNotice(null)} className="text-[#93c5fd] hover:text-[#1d4ed8]">✕</button>
    </div>
  ) : null;

  const s = drill.summary;
  const readyCount = drill.appointments.filter(isReady).length;

  return (
    <div className="space-y-3 pt-1">
      {/* One line (owner, 2026-10-20 — "to save some scrolling"): show rate
          from our review decisions, then the deposit snapshot. Scrolls
          sideways on a narrow screen instead of wrapping into two rows. */}
      <div className="flex items-center gap-1.5 text-[11px] whitespace-nowrap overflow-x-auto pb-0.5">
        <span className="px-2 py-0.5 rounded-md font-bold border bg-[#eef7ff] text-[#1d4ed8] border-[#c9dbfb]">
          Show rate {s.showRate == null ? "—" : `${s.showRate}%`}
          <span className="font-normal text-[#64748b]"> · {s.showed} showed / {s.noShowMarked} no-show</span>
        </span>
        {(s.refunded ?? 0) > 0 && <Pill label="Refunded" value={s.refunded!} tone="amber" />}
        {s.excluded > 0 && <Pill label="Excluded" value={s.excluded} tone="gray" />}
        <span className="text-[#c4ced9]">|</span>
        <Pill label="Served" value={s.served} tone="green" />
        <Pill label="Past due" value={s.pastDue} tone={s.pastDue > 0 ? "amber" : "gray"} />
        <Pill label="Upcoming" value={s.upcoming} tone="gray" />
        {(s.selfBooked ?? 0) > 0 && <Pill label="Self-booked" value={s.selfBooked!} tone="amber" />}
        {s.noshow > 0 && <Pill label="No-show" value={s.noshow} tone="gray" />}
        {s.noAppt > 0 && <Pill label="No appt" value={s.noAppt} tone="gray" />}
        {(s.duplicate ?? 0) > 0 && <Pill label="Same visit" value={s.duplicate!} tone="gray" />}
      </div>

      {/* Exactly WHO is ready to charge — names, path, and date — so the
          Ready number on the card is never a mystery. */}
      {noticeBar}
      {readyCount > 0 && (
        <div className="rounded-lg border border-[#fcd9a8] bg-[#fffdf7] px-2.5 py-2">
          <div className="flex items-center gap-2 mb-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#b45309]">🟡 Ready to charge ({readyCount} × {money(client.fee)} = {money(readyCount * client.fee)})</div>
            <CopyOwedButton className="ml-auto" fee={client.fee} credit={drill.creditLeft ?? 0}
              lines={drill.appointments.filter(isReady).map((a) => ({ name: a.contactName || a.email || null, date: a.appointmentDate ?? a.depositDate ?? null, how: a.chargeStatus }))} />
          </div>
          <div className="space-y-0.5">
            {drill.appointments.filter(isReady).map((a) => (
              <div key={a.apptId} className="flex items-center gap-2 text-[11px] text-[#1f3559] flex-wrap">
                <span className="font-semibold">{a.contactName || a.email || "—"}</span>
                <span className={cn("px-1.5 py-0.5 rounded text-[9px] font-semibold border", (CS[a.chargeStatus] ?? CS.no_appt).cls)}>{(CS[a.chargeStatus] ?? CS.no_appt).label}</span>
                <span className="text-[#8595a8]">{fmtDate(a.appointmentDate ?? a.depositDate)}</span>
                {/* Owner, 12/08/2026: on a phone the Void button sat far to the
                    right of the table below. Decide "don't charge" right here. */}
                <div className="relative">
                  <button onClick={() => setMenuFor(menuFor === "r:" + a.apptId ? null : "r:" + a.apptId)} disabled={busy.has(a.apptId)}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border bg-white text-[#be123c] border-[#fecdd3] hover:bg-[#fff1f2] whitespace-nowrap">
                    {busy.has(a.apptId) ? <Loader2 size={11} className="animate-spin" /> : <Ban size={11} />} Don&apos;t charge
                  </button>
                  {menuFor === "r:" + a.apptId && (
                    <div className="absolute right-0 z-30 mt-1 w-44 rounded-lg border border-[#e4ebf2] bg-white py-1" style={{ boxShadow: "0 8px 20px -6px rgba(0,0,0,0.25)" }}>
                      <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#697a91]">Why not?</div>
                      {EXCLUDE_REASONS.map((r) => (
                        <button key={r.key} onClick={() => { setMenuFor(null); setExclude(a, true, r.key); }}
                          className="block w-full text-left px-3 py-2 text-xs text-[#34568a] hover:bg-[#f1f5f9]">{r.label}</button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Activity log — every payment and credit in order, with the credit
          balance after each step (owner, 2026-10-20: "who were the two clients
          we already charged her for since we issued the credit?"). */}
      {(drill.ledger?.length ?? 0) > 0 && (
        <Section title="📒 Activity & credit balance"
          summary={<>{drill.ledger!.length} event{drill.ledger!.length === 1 ? "" : "s"}{(drill.creditLeft ?? 0) > 0 ? <> · <strong className="text-[#15803d]">{money(drill.creditLeft!)} credit left</strong></> : " · no credit on file"}</>}>
          <div className="space-y-1">
            {drill.ledger!.map((e, i) => {
              const when = new Date(e.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
              const names = e.names.length ? e.names.join(" · ") : "";
              return (
                <div key={i} className={cn("flex items-start gap-2 text-[11px] flex-wrap rounded-md px-2 py-1 border",
                  e.kind === "credit" ? "bg-[#eef7ff] border-[#c9dbfb]" : e.kind === "credit_used" ? "bg-[#fffbeb] border-[#fde68a]" : "bg-[#f4fbf7] border-[#c7edd4]")}>
                  <span className="text-[#8595a8] whitespace-nowrap w-[92px] shrink-0">{when}</span>
                  <span className="flex-1 min-w-[200px] text-[#1f3559]">
                    {e.kind === "credit" && <><strong className="text-[#1d4ed8]">+{money(e.amount)} credit added</strong>{e.reason ? <span className="text-[#697a91]"> — {e.reason}</span> : null}</>}
                    {e.kind === "credit_used" && <><strong className="text-[#b45309]">−{money(e.amount)} credit used</strong> for {e.names.length} show{e.names.length === 1 ? "" : "s"}{names ? <span className="text-[#697a91]"> — {names}</span> : null}{e.chargedBy ? <span className="text-[#8595a8]"> · by {e.chargedBy}</span> : null}</>}
                    {e.kind === "card" && <><strong className="text-[#15803d]">{money(e.amount)} charged on card</strong> for {e.names.length} show{e.names.length === 1 ? "" : "s"}{e.creditUsed > 0 ? <span className="text-[#697a91]"> (less {money(e.creditUsed)} credit)</span> : null}{names ? <span className="text-[#697a91]"> — {names}</span> : null}{e.chargedBy ? <span className="text-[#8595a8]"> · by {e.chargedBy}</span> : null}
                      {e.receiptUrl ? <a href={e.receiptUrl} target="_blank" rel="noreferrer" className="ml-1 text-[#15803d] underline" title={`Square payment ${e.paymentId}`}>receipt ↗</a>
                        : <span className="ml-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#f1f5f9] text-[#64748b] border border-[#e2e8f0]" title="Recorded in the dashboard as collected outside it (e.g. charged directly in Square)">recorded manually</span>}</>}
                  </span>
                  <span className={cn("whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-bold border", e.balanceAfter > 0 ? "bg-white text-[#1d4ed8] border-[#c9dbfb]" : "bg-white text-[#8595a8] border-[#e2e8f0]")}
                    title="Unused credit after this step">credit left {money(e.balanceAfter)}</span>
                </div>
              );
            })}
          </div>
        </Section>
      )}

      {/* The "✅ Charged & went through" box was removed 11/11/2026 (owner):
          every charge already shows above in Activity, with the same names,
          time, who ran it, receipt / "recorded manually". Copy list stays on
          the client row (Deposits & charged cell). */}

      <Section title="👤 Contacts we charge for" tone="teal"
        summary={<>{drill.appointments.length} deposit{drill.appointments.length === 1 ? "" : "s"}{readyCount > 0 && <> · <strong className="text-[#0e8f88]">{readyCount} to review</strong></>}</>}
        action={readyCount > 0 ? (
          <button onClick={chargeAllReady}
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[#e6f7f5] hover:bg-[#d6f0ed] text-[#0e8f88] border border-[#a7e3df]">
            <Check size={11} /> Mark all charged manually ({money(readyCount * client.fee)})
          </button>
        ) : undefined}>
      {drill.appointments.length === 0 ? (
        <div className="text-xs text-[#8595a8] py-4 text-center border border-dashed border-[#e4ebf2] rounded-lg">
          No deposits found for this client{client.business ? ` (matched by business name "${client.business}")` : ""}.
        </div>
      ) : (
        <div className="rounded-lg border border-[#e4ebf2] overflow-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#e4ebf2] bg-[#f8fafc]">
                {["Contact", "Deposit", "Appt date", "Stage", "Status", "Bill / Void"].map((h) => (
                  <th key={h} className={cn(h === "Deposit" || h === "Stage" ? "hidden sm:table-cell" : "", "px-2.5 py-1 text-left text-[10px] font-bold uppercase tracking-wider text-[#697a91] whitespace-nowrap")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {drill.appointments.map((a, i) => {
                const ready = isReady(a);
                const cs = CS[a.chargeStatus] ?? CS.no_appt;
                const b = busy.has(a.apptId);
                return (
                  <tr key={a.apptId} className={cn("border-b border-[#eef3f8]",
                    a.excluded || a.refunded ? "bg-[#f6f7f9] text-[#94a3b8]" : a.charged ? "bg-[#f2fbf9]" : ready ? "bg-[#fffdf5]" : i % 2 ? "bg-[#fafcfe]" : "bg-white")}>
                    <td className="px-2.5 py-1.5">
                      <div className={cn("font-medium", a.excluded ? "text-[#94a3b8] line-through" : "text-[#1f3559]")}>{a.contactName || "—"}</div>
                      {a.email && <div className="text-[10px] text-[#8595a8]">{a.email}</div>}
                    </td>
                    <td className="hidden sm:table-cell px-2.5 py-1.5 whitespace-nowrap">
                      <span className={cn("font-semibold", a.excluded ? "text-[#94a3b8]" : "text-[#0e8f88]")}>{a.amount ? (a.amount.startsWith("$") ? a.amount : "$" + a.amount) : "—"}</span>
                      <div className="text-[10px] text-[#a6b3c4]">{fmtDate(a.depositDate)}</div>
                    </td>
                    {/* The date is the lead's LATEST appointment. A served
                        lead with a FUTURE date means: the session already
                        happened (stage = Session Done) and this is her next
                        booking — usually the touch-up. Label it so a future
                        date next to "Served" doesn't read as a bug. */}
                    <td className="px-2.5 py-1.5 text-[#697a91] whitespace-nowrap">
                      {fmtDate(a.appointmentDate)}
                      {a.chargeStatus === "served" && a.appointmentDate && new Date(a.appointmentDate).getTime() > Date.now() && (
                        <span className="ml-1 px-1 py-0.5 rounded text-[9px] font-semibold bg-[#eef4ff] text-[#3b6fd4] border border-[#c9dbfb]"
                          title='"Served" comes from the Session Done stage — the billed session already happened on an earlier appointment. This future date is the lead&apos;s NEXT booking (usually the touch-up).'>
                          next appt
                        </span>
                      )}
                    </td>
                    <td className="hidden sm:table-cell px-2.5 py-1.5 whitespace-nowrap">
                      {a.currentStage ? <span className="text-[#697a91]">{a.currentStage}</span> : <span className="text-[10px] text-[#b9c3d0]">no lead match</span>}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <span title={a.touchupProof ?? undefined} className={cn("px-1.5 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap", cs.cls)}>{cs.label}</span>
                      {a.chargeStatus === "touchup" && a.touchupProof && (
                        <div className="mt-0.5 text-[10px] text-[#a16207] max-w-[220px]">{a.touchupProof}</div>
                      )}
                      {a.chargeStatus !== "touchup" && a.touchupWord && !a.charged && !a.excluded && !a.refunded && (
                        <div className="mt-0.5 text-[10px] text-[#8595a8] max-w-[220px]" title="The appointment is called a touch-up, but no earlier session with this artist was found — it stays billable (first visit with her).">
                          touch-up word, no earlier session found
                        </div>
                      )}
                    </td>
                    <td className="px-2.5 py-1.5">
                      {a.excluded ? (
                        <div className="flex items-center gap-1.5">
                          {a.charged ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold border bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe] whitespace-nowrap"
                              title={`${reasonLabel(a.excludeReason)} after the ${money(a.chargedAmount ?? client.fee)} fee was collected — credited back; comes off the next charge.`}>
                              {reasonLabel(a.excludeReason)} · {money(a.chargedAmount ?? client.fee)} credited ✓
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold border bg-[#f1f5f9] text-[#64748b] border-[#e2e8f0] whitespace-nowrap">Excluded · {reasonLabel(a.excludeReason)}</span>
                          )}
                          <button onClick={() => setExclude(a, false)} disabled={b} title={a.charged ? "Restore (withdraws the credit if it hasn't been used yet)" : "Restore"} className="text-[#94a3b8] hover:text-[#0e8f88]">
                            {b ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={12} />}
                          </button>
                        </div>
                      ) : (
                        a.refunded && !a.charged ? (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold border bg-[#fff1f2] text-[#be123c] border-[#fecdd3] whitespace-nowrap">↩ Refunded — not billable</span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => toggleCharge(a, !a.charged)} disabled={b}
                            title="Record this show as already collected — e.g. you charged her directly in Square. Marks the fee charged WITHOUT creating a new Square payment (the Charge button on the row is what moves money)."
                            className={cn("flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                              a.charged ? "bg-[#e6f7ee] text-[#15803d] border-[#86efac]"
                                : ready ? "bg-white text-[#0e8f88] border-[#a7e3df] hover:bg-[#e6f7f5]"
                                : "bg-white text-[#697a91] border-[#e4ebf2] hover:border-[#15B7AE] hover:text-[#0e8f88]")}>
                            {b ? <Loader2 size={11} className="animate-spin" /> : a.charged ? <Check size={11} /> : <DollarSign size={11} />}
                            {a.charged ? `Charged ${a.chargedAmount != null ? money(a.chargedAmount) : ""}` : "Charged manually"}
                          </button>
                          {!a.charged && (
                            <div className="relative">
                              <button onClick={() => setMenuFor(menuFor === a.apptId ? null : a.apptId)} disabled={b}
                                title="Don't charge" className="flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-semibold border bg-white text-[#94a3b8] border-[#e4ebf2] hover:border-[#e11d48] hover:text-[#e11d48]">
                                <Ban size={11} /> Void
                              </button>
                              {menuFor === a.apptId && (
                                <div className="absolute right-0 z-30 mt-1 w-32 rounded-lg border border-[#e4ebf2] bg-white py-1" style={{ boxShadow: "0 8px 20px -6px rgba(0,0,0,0.25)" }}>
                                  {EXCLUDE_REASONS.map((r) => (
                                    <button key={r.key} onClick={() => setExclude(a, true, r.key)}
                                      className="block w-full text-left px-3 py-1.5 text-[11px] text-[#34568a] hover:bg-[#f1f5f9]">{r.label}</button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                      {a.charged && a.chargedBy && <div className="text-[9px] text-[#a6b3c4] mt-0.5">by {a.chargedBy}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </Section>
    </div>
  );
}

function Pill({ label, value, tone }: { label: string; value: number | string; tone: "green" | "amber" | "gray" }) {
  const c = tone === "green" ? "bg-[#e6f7ee] text-[#15803d] border-[#c7edd4]"
    : tone === "amber" ? "bg-[#fff7ec] text-[#d97706] border-[#fcd9a8]"
    : "bg-[#f1f5f9] text-[#64748b] border-[#e2e8f0]";
  return <span className={cn("px-1.5 py-0.5 rounded border font-semibold", c)}>{label}: {value}</span>;
}

// ── Client table row ─────────────────────────────────────────────────────────
// The client list is a real table: every number lives in a fixed column, so
// rows align and can be compared down the page. NumCell keeps digits tabular.

const COLS = 10; // for colSpan on the message/drill-down rows

function NumCell({ value, sub, tone, title }: { value: string | number; sub?: string; tone?: "green" | "amber" | "teal" | "gray" | "red"; title?: string }) {
  const color = tone === "green" ? "text-[#15803d]" : tone === "amber" ? "text-[#d97706]" : tone === "teal" ? "text-[#0e8f88]" : tone === "red" ? "text-[#be123c]" : "text-[#1f3559]";
  return (
    <td className="px-2 py-1 text-center align-middle" title={title}>
      <div className={cn("text-[13px] font-bold leading-none tabular-nums", color)}>{value}</div>
      {sub && <div className="text-[9px] text-[#8595a8] leading-tight whitespace-nowrap">{sub}</div>}
    </td>
  );
}

// Local "YYYY-MM-DDTHH:mm" for a datetime-local input.
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function PpsStartCell({ value, onSave }: { value: string | null; onSave: (iso: string | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(toLocalInput(value));
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(toLocalInput(value)); }, [value]);
  const save = async (iso: string | null) => { setSaving(true); await onSave(iso); setSaving(false); setEditing(false); };
  if (saving) return <Loader2 size={13} className="animate-spin text-[#8595a8] inline" />;
  if (editing) return (
    <div className="flex flex-col items-center gap-0.5">
      <input type="datetime-local" value={draft} autoFocus onChange={(e) => setDraft(e.target.value)}
        className="w-[150px] px-1 py-0.5 text-[11px] rounded-lg border border-[#a7e3df] focus:outline-none focus:border-[#15B7AE]" />
      <div className="flex gap-1">
        <button onClick={() => save(draft ? new Date(draft).toISOString() : null)}
          className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#15B7AE] text-white">Save</button>
        {value && <button onClick={() => save(null)} className="px-1.5 py-0.5 rounded text-[9px] font-bold border border-[#e2e8f0] text-[#64748b]">All time</button>}
        <button onClick={() => { setDraft(toLocalInput(value)); setEditing(false); }} className="px-1 text-[9px] text-[#8595a8]">✕</button>
      </div>
    </div>
  );
  return (
    <button onClick={() => setEditing(true)}
      title={value ? "Only clients booked on or after this day are billed (the day the deposit was paid, or the day the appointment was made). Click to change." : "Billing counts all appointments. Click to set the day this client switched to pay per appointment."}
      className={cn("px-1.5 py-0.5 rounded-lg text-[10px] font-semibold whitespace-nowrap border",
        value ? "bg-[#eef4ff] text-[#3b6fd4] border-[#c9dbfb]" : "text-[#94a3b8] border-transparent hover:border-[#e2e8f0]")}>
      {value
        ? new Date(value).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })
        : "All time"}
    </button>
  );
}

function ClientTableRow({ c, v, verifyLoading, onChange, onVerifyReload, open, onToggle }: {
  c: ClientRow; v: VRow | undefined; verifyLoading: boolean;
  onChange: () => void; onVerifyReload: () => void; open: boolean; onToggle: () => void;
}) {
  const [fee, setFee] = useState(String(c.fee));
  const [payMsg, setPayMsg] = useState<PayMsgData | null>(null);
  useEffect(() => { setFee(String(c.fee)); }, [c.fee]);
  // A charge changes both the billing numbers and the payment state.
  const reloadBoth = () => { onChange(); onVerifyReload(); };
  // "Not organizing" = several past appointments left in "confirmed" (never moved
  // to session-done/showed). We bill these as shown by default, per agreement.
  const notOrganizing = c.pastDue >= 3;
  const ready = v ? v.readyToCharge : c.readyToCharge;
  const owed = v ? v.amount : c.readyOwed;
  const split = v ? showSplit(v) : null;

  const saveConfig = async (patch: { fee?: number; pps_start?: string | null }) => {
    try {
      await fetch("/api/ppa/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ owner_key: c.ownerKey, ...patch }) });
      onChange();
    } catch { /* refresh on next load */ }
  };

  return (
    <>
      {/* Paused clients sink to the bottom (page-level sort) and render muted
          — same live-on-top, faded-paused treatment as the Performance tab. */}
      <tr className={cn("border-b border-[#eef3f8] transition-colors hover:bg-[#f8fafc]",
        ready > 0 && "bg-[#fffdf7]", open && "bg-[#f8fafc]",
        c.status === "paused" && "opacity-50 saturate-50 hover:opacity-90")}>
        {/* Client */}
        <td className="pl-3 pr-2 py-1 align-middle">
          <div className="flex items-center gap-2">
            <button onClick={onToggle} className="text-[#8595a8] hover:text-[#0e8f88] shrink-0">
              {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <div className="min-w-[150px] max-w-[190px]">
              <div className="font-bold text-[13px] text-[#1f3559] leading-tight truncate flex items-center gap-1" title={c.ownerName}>
                <span className={cn("shrink-0 w-1.5 h-1.5 rounded-full", c.status === "paused" ? "bg-[#d97706]" : "bg-[#22c55e]")}
                  title={c.status === "paused" ? "Paused (Clients Master)" : "Live (Clients Master)"} />
                <span className="truncate">{c.ownerName}</span>
                {notOrganizing && (
                  <span title={`${c.pastDue} past appointments left in "confirmed" — not organizing their dashboard. Billed as shown by default per agreement.`}
                    className="shrink-0 px-1 py-0.5 rounded text-[8px] font-bold bg-[#fff7ec] text-[#d97706] border border-[#fcd9a8]">⚠</span>
                )}
              </div>
              <div className="text-[10px] text-[#8595a8] truncate" title={c.business || undefined}>{c.business || "—"}
                {c.status === "paused" && <span className="ml-1 px-1 py-0.5 rounded text-[8px] font-bold bg-[#fff7ec] text-[#d97706]">PAUSED</span>}
              </div>
            </div>
          </div>
        </td>

        {/* Fee */}
        <td className="px-2 py-1 text-center align-middle">
          {c.feeSource === "sheet" ? (
            <span title={`From the financing sheet's notes: "${c.sheetNotes ?? ""}" — edit the sheet to change it.`}
              className="inline-block px-2 py-0.5 text-xs font-bold rounded-lg bg-[#e6f7f5] text-[#0e8f88] border border-[#a7e3df] cursor-help whitespace-nowrap">
              ${c.fee}<span className="font-normal text-[9px]"> · sheet</span>
            </span>
          ) : (
            <div className="relative inline-block" title="No per-show fee found in the financing sheet notes — this dashboard fee is used instead. Add it to the sheet to make the sheet authoritative.">
              <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[11px] text-[#8595a8]">$</span>
              <input value={fee} onChange={(e) => setFee(e.target.value.replace(/[^0-9.]/g, ""))}
                onBlur={() => { const n = Number(fee); if (!isNaN(n) && n !== c.fee) saveConfig({ fee: n }); }}
                className="w-14 pl-4 pr-1 py-0.5 text-xs text-right rounded-lg border border-[#fcd9a8] focus:outline-none focus:border-[#15B7AE]" />
            </div>
          )}
          {/* "No fee" switch removed (owner, 11/12/2026): every PPS client pays the
              per-show fee. Clients who are not PPS (Standard) are not on this tab. */}
        </td>

        {/* PPA since (owner, 11/02/2026; renamed + booked-day rule 12/17/2026): blank =
            bill all time; a date = only clients BOOKED on or after that day count
            (deposit day, else the day the appointment was made). */}
        <td className="px-2 py-1 text-center align-middle">
          <PpsStartCell value={c.ppsStart ?? null} onSave={(iso) => saveConfig({ pps_start: iso })} />
        </td>

        {/* Deposits & charged in one cell (user, 2026-09-17): "29 − 4" when
            some were refunded, then the service fees charged so far. */}
        <td className="px-2 py-1 text-center align-middle"
          title={`${c.deposits} deposits taken${(c.refundedCount ?? 0) > 0 ? ` · ${c.refundedCount} refunded · ${c.deposits - (c.refundedCount ?? 0)} kept` : ""}\n${c.chargedCount} service fee${c.chargedCount === 1 ? "" : "s"} charged · ${money(c.chargedAmount)}`}>
          <div className="flex items-center justify-center gap-1.5 text-[13px] font-bold leading-none tabular-nums text-[#1f3559]">
            <span>{c.deposits}{(c.refundedCount ?? 0) > 0 && <span className="text-[#d97706]"> − {c.refundedCount}</span>}</span>
            <CopyListButton ownerKey={c.ownerKey} />
          </div>
          {(c.refundedCount ?? 0) > 0 && <div className="text-[9px] text-[#d97706] leading-tight whitespace-nowrap">{c.refundedCount} deposit{c.refundedCount === 1 ? "" : "s"} refunded</div>}
          <div className={cn("text-[9px] leading-tight whitespace-nowrap", c.chargedCount > 0 ? "text-[#0e8f88] font-semibold" : "text-[#8595a8]")}>
            {c.chargedCount} charged · {money(c.chargedAmount)}
          </div>
        </td>
        <NumCell value={c.upcoming} tone="gray" />
        {/* Ready mirrors the payment check's row — the same shows the Charge
            button charges — so count, split, and amount always agree. */}
        <NumCell value={ready}
          sub={split && split.hers > 0 ? `${money(owed)} · ${split.ours}+${split.hers} her` : money(owed)}
          tone={ready > 0 ? "amber" : "gray"}
          title={v ? `${split!.ours} we booked · ${split!.hers} she booked (no deposit)\n${v.shows.map((sh) => `• ${sh.contactName ?? "—"}`).join("\n")}` : undefined} />
        <NumCell value={c.selfBooked ?? 0}
          sub={(c.selfBookedReady ?? 0) > 0 ? `${c.selfBookedReady} to charge` : "their end"}
          tone={(c.selfBookedReady ?? 0) > 0 ? "amber" : "gray"} />
        <NumCell value={c.noAppt} sub={c.noAppt > 0 ? "not booked" : undefined} tone={c.noAppt > 0 ? "amber" : "gray"} />
        {/* LTV, Dep 30d, Last 30d and Show % columns removed 2026-10-20 (owner):
            the tab is for the client-success coaches, who only need what is
            owed and whether the card will go through. Show rate still lives
            in the opened row. */}

        {/* Card · status · actions */}
        <td className="px-2 py-1 align-middle whitespace-nowrap"><CardCell v={v} loading={verifyLoading} onOpen={() => {
          if (!open) onToggle();
          // Land on the card list in the opened row.
          setTimeout(() => { if (v) document.getElementById(`cards-${v.ownerKey}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, 80);
        }} /></td>
        {/* Status column removed 2026-10-20 (owner): the card check is already
            spelled out on the Charge button and inside the opened row. */}
        <td className="pl-2 pr-2 py-1 align-middle whitespace-nowrap"><ActionsCell v={v} onMsg={setPayMsg} onReload={reloadBoth} /></td>

      </tr>

      {payMsg && (
        <tr className="border-b border-[#eef3f8]"><td colSpan={COLS} className="px-3 pb-2 pt-0"><PayMsg msg={payMsg} /></td></tr>
      )}

      {open && (
        <tr className="border-b border-[#e4ebf2] bg-[#fbfcfe]">
          <td colSpan={COLS} className="px-4 py-3">
            <div className="space-y-2">
              {/* Square customer + cards — folded; the header says which
                  card will be charged so the fold rarely needs opening. */}
              <Section title="💳 Square" tone="gray"
                summary={v ? (() => {
                  const card = v.cards.find((x) => x.wouldCharge);
                  const warn = v.flags.filter((f) => f.level !== "info").length;
                  return <>{v.match ? v.match.customerName : <span className="text-[#be123c]">no Square customer</span>}
                    {card ? ` · ${card.brand} ••${card.last4}` : v.match ? " · no usable card" : ""}
                    {warn > 0 && <span className="ml-1 text-[#b45309]">· {warn} note{warn === 1 ? "" : "s"}</span>}</>;
                })() : "checking…"}>
                <PaymentDetails v={v} onMsg={setPayMsg} onReload={onVerifyReload} />
              </Section>
              <AppointmentList client={c} onCharged={onChange} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
type Filter = "all" | "ready" | "issues" | "verified" | "auto";

// ── Chat-detected bookings review panel ──────────────────────────────────────
// Bookings that exist only inside a conversation: Claude reads recent chats of
// leads no other billing path covers and flags concrete agreements. A human
// bills or dismisses each — chat evidence never auto-charges.
interface ChatFlag {
  conversation_id: string; owner_key: string; contact_id: string | null; contact_name: string | null;
  detected_when: string | null; evidence: string | null; last_message_at: string | null;
  /** Set when the detected booking (or a calendar appt) is still in the
      future — the fee only becomes billable after this date. */
  billableAfter?: string | null;
}

function ChatFlagsPanel({ feeByOwner, nameByOwner, onBilled, onSummary }: {
  feeByOwner: Map<string, number>; nameByOwner: Map<string, string>; onBilled: () => void;
  onSummary?: (toReview: number) => void;
}) {
  const [flags, setFlags] = useState<ChatFlag[]>([]);
  const [lastScanAt, setLastScanAt] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ppa/chat-flags");
      const j = await res.json();
      if (res.ok) { setFlags(j.flags ?? []); setLastScanAt(j.lastScanAt ?? null); }
    } catch { /* panel is best-effort */ }
  }, []);
  useEffect(() => { load(); }, [load]);
  // The panel bar shows "3 to review" without the panel being open.
  useEffect(() => { onSummary?.(flags.length); }, [flags.length, onSummary]);

  const scan = async () => {
    setScanning(true); setMsg(null);
    try {
      const res = await fetch("/api/ppa/chat-scan", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Scan failed");
      setMsg(`Scanned ${j.scanned} conversation${j.scanned === 1 ? "" : "s"} across ${j.clients} clients — ${j.flagged} new booking${j.flagged === 1 ? "" : "s"} flagged${j.partial ? " (time ran out — run again to continue)" : ""}.`);
      load();
    } catch (e) { setMsg(`${e}`.replace("Error: ", "")); }
    finally { setScanning(false); }
  };

  const act = async (f: ChatFlag, bill: boolean) => {
    setBusy(f.conversation_id); setMsg(null);
    try {
      if (bill) {
        const fee = feeByOwner.get(f.owner_key) ?? 30;
        const res = await fetch("/api/ppa/charge", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            appt_id: `chat:${f.conversation_id}`, owner_key: f.owner_key, charged: true, amount: fee,
            note: `Chat-detected booking${f.detected_when ? ` (${f.detected_when})` : ""}${f.contact_name ? ` — ${f.contact_name}` : ""}`,
          }),
        });
        if (!res.ok) throw new Error((await res.json()).error || "Charge record failed");
      }
      const res2 = await fetch("/api/ppa/chat-flags", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: f.conversation_id, action: bill ? "billed" : "dismiss" }),
      });
      if (!res2.ok) throw new Error((await res2.json()).error || "Failed to update flag");
      setFlags((cur) => cur.filter((x) => x.conversation_id !== f.conversation_id));
      if (bill) onBilled();
    } catch (e) { setMsg(`${e}`.replace("Error: ", "")); }
    finally { setBusy(null); }
  };

  return (
    <div className="rounded-xl border border-[#ddd6fe] bg-[#faf8ff] p-3">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-sm font-bold text-[#1f3559]">💬 Booked in chat</h2>
        {flags.length > 0
          ? <span className="text-xs font-semibold text-[#7c3aed]">{flags.length} to review — found in conversations, no deposit / stage / calendar entry</span>
          : <span className="text-xs text-[#8595a8]">No unreviewed chat bookings{lastScanAt ? ` · last scan ${new Date(lastScanAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : " — run a scan"}</span>}
        <button onClick={scan} disabled={scanning}
          className="ml-auto flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white hover:bg-[#f3e8ff] text-[#7c3aed] border border-[#ddd6fe]">
          {scanning ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />} {scanning ? "Reading chats…" : "Scan chats"}
        </button>
      </div>
      {msg && <div className="mt-1.5 text-[11px] font-semibold text-[#7c3aed]">{msg}</div>}
      {flags.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {flags.map((f) => (
            <div key={f.conversation_id} className="rounded-lg border border-[#e4ebf2] bg-white px-2.5 py-1.5 flex items-start gap-2 flex-wrap">
              <div className="min-w-[160px]">
                <div className="text-[12px] font-bold text-[#1f3559]">{nameByOwner.get(f.owner_key) ?? f.owner_key}</div>
                <div className="text-[11px] text-[#697a91]">{f.contact_name ?? "Unknown lead"}{f.detected_when ? ` · ${f.detected_when}` : ""}</div>
              </div>
              {f.evidence && <div className="flex-1 min-w-[200px] text-[11px] italic text-[#64748b]">&ldquo;{f.evidence}&rdquo;</div>}
              <div className="flex items-center gap-1.5 shrink-0">
                {f.billableAfter ? (
                  // Policy: the service fee bills only AFTER the appointment
                  // happened — the artist gets paid first.
                  <span className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-[#eef4ff] text-[#3b6fd4] border-[#c9dbfb]"
                    title={`Their appointment hasn't happened yet — the fee becomes billable after ${fmtDate(f.billableAfter)}. We only charge once the artist has been paid.`}>
                    ⏳ billable after {fmtDate(f.billableAfter)}
                  </span>
                ) : (
                <button onClick={() => act(f, true)} disabled={busy === f.conversation_id}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df] hover:bg-[#d6f0ed]">
                  {busy === f.conversation_id ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                  Bill {money(feeByOwner.get(f.owner_key) ?? 30)}
                </button>
                )}
                <button onClick={() => act(f, false)} disabled={busy === f.conversation_id}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold border bg-white text-[#94a3b8] border-[#e4ebf2] hover:border-[#94a3b8]">
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Touch-up? check (owner 12/19/2026) ──────────────────────────────────────
// Bill ONCE per client per artist. "Held" = the same client already had a
// session with this artist (earlier deposit, showed appointment, earlier billed
// visit, or a team mark) — out of Ready, never auto-charged. "Note" = only
// CALLED a touch-up, no earlier session found — stays billable.
interface TouchupItem {
  apptId: string; ownerKey: string; ownerName: string; contactName: string | null;
  apptDate: string | null; depositDate: string | null; title: string | null;
  proof: string | null; source: "team" | "auto" | null; markedBy: string | null;
}
function TouchupPanel({ onChanged, onSummary }: {
  onChanged: () => void; onSummary?: (c: { held: number; wordOnly: number }) => void;
}) {
  const [held, setHeld] = useState<TouchupItem[]>([]);
  const [wordOnly, setWordOnly] = useState<TouchupItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ppa/touchups");
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Could not load the touch-up check");
      setHeld(j.held ?? []); setWordOnly(j.wordOnly ?? []);
    } catch (e) { setMsg(`${e}`.replace("Error: ", "")); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { onSummary?.({ held: held.length, wordOnly: wordOnly.length }); }, [held.length, wordOnly.length, onSummary]);

  const post = async (t: TouchupItem, body: Record<string, unknown>) => {
    setBusy(t.apptId); setMsg(null);
    try {
      const res = await fetch("/api/ppa/touchups", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appt_id: t.apptId, owner_key: t.ownerKey, ...body }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Save failed");
      await load(); onChanged();
    } catch (e) { setMsg(`${e}`.replace("Error: ", "")); }
    finally { setBusy(null); }
  };
  const mark = (t: TouchupItem) => {
    const reason = window.prompt(`Earlier session with ${t.ownerName} confirmed for ${t.contactName ?? "this client"}?\nWrite the proof (e.g. her words in the chat):`);
    if (reason && reason.trim()) post(t, { reason });
  };
  const unmark = (t: TouchupItem) => {
    if (window.confirm(`Remove the team mark? ${t.contactName ?? "This visit"} goes back to Ready to charge.`)) post(t, { action: "remove" });
  };

  const Row = ({ t, children }: { t: TouchupItem; children: React.ReactNode }) => (
    <div className="rounded-lg border border-[#e4ebf2] bg-white px-2.5 py-1.5 flex items-start gap-2 flex-wrap">
      <div className="min-w-[160px]">
        <div className="text-[12px] font-bold text-[#1f3559]">{t.ownerName}</div>
        <div className="text-[11px] text-[#697a91]">{t.contactName ?? "—"} · {fmtDate(t.apptDate)}</div>
        {t.title && <div className="text-[10px] text-[#8595a8]">{t.title}</div>}
      </div>
      {children}
    </div>
  );

  return (
    <div className="rounded-xl border border-[#fde68a] bg-[#fffdf2] p-3">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-sm font-bold text-[#1f3559]">✂️ Touch-up? check</h2>
        <span className="text-xs text-[#a16207]">Bill once per client per artist. Held visits are not in To charge.</span>
      </div>
      {msg && <div className="mt-1.5 text-[11px] font-semibold text-[#be123c]">{msg}</div>}
      <div className="mt-2 text-[11px] font-bold uppercase tracking-wider text-[#a16207]">Held — earlier session with the same artist ({held.length})</div>
      <div className="mt-1 space-y-1.5">
        {held.length === 0 && <div className="text-[11px] text-[#8595a8]">None.</div>}
        {held.map((t) => (
          <Row key={t.apptId} t={t}>
            <div className="flex-1 min-w-[200px] text-[11px] text-[#64748b]">{t.proof}{t.source === "team" && t.markedBy ? ` — marked by ${t.markedBy}` : ""}</div>
            {t.source === "team" && (
              <button onClick={() => unmark(t)} disabled={busy === t.apptId}
                className="shrink-0 px-2 py-1 rounded-lg text-[11px] font-semibold border bg-white text-[#94a3b8] border-[#e4ebf2] hover:border-[#94a3b8]">
                {busy === t.apptId ? <Loader2 size={11} className="animate-spin" /> : "Remove mark"}
              </button>
            )}
          </Row>
        ))}
      </div>
      <div className="mt-3 text-[11px] font-bold uppercase tracking-wider text-[#64748b]">Called a touch-up, no earlier session found — still billable ({wordOnly.length})</div>
      <div className="mt-1 space-y-1.5">
        {wordOnly.length === 0 && <div className="text-[11px] text-[#8595a8]">None.</div>}
        {wordOnly.map((t) => (
          <Row key={t.apptId} t={t}>
            <div className="flex-1 min-w-[200px] text-[11px] text-[#8595a8]">touch-up word, no earlier session found</div>
            <button onClick={() => mark(t)} disabled={busy === t.apptId}
              className="shrink-0 px-2 py-1 rounded-lg text-[11px] font-semibold border bg-white text-[#a16207] border-[#fde68a] hover:bg-[#fef9c3]">
              {busy === t.apptId ? <Loader2 size={11} className="animate-spin" /> : "Earlier session confirmed"}
            </button>
          </Row>
        ))}
      </div>
    </div>
  );
}

// Latest Monday auto-charge run, one line + expandable detail.
interface AutoLogRow { owner_key: string; owner_name: string | null; status: string; amount: number | null; shows: number | null; square_payment_id: string | null; detail: string | null }

// Dismissals are remembered per RUN, so clearing a failed Monday keeps it gone
// on reload while the next run still announces itself.
const AUTORUN_DISMISSED = "pps.autorun.dismissed";

function AutoRunBanner({ onSummary, vBy, verifyLoading }: {
  onSummary?: (s: { failed: number; charged: number; runAt: string } | null) => void;
  /** The payment check rows — the "Fee check" button reads its breakdown here. */
  vBy: Map<string, VRow>; verifyLoading: boolean;
}) {
  const [run, setRun] = useState<{ runAt: string; rows: AutoLogRow[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/ppa/autocharge-log").then((r) => r.json()).then((j) => setRun(j.run ?? null)).catch(() => {});
    try { setDismissed(localStorage.getItem(AUTORUN_DISMISSED)); } catch { /* private mode */ }
  }, []);
  // Who already got this run's "fee check" text — shown as Sent ✓ on her row.
  const [feeSent, setFeeSent] = useState<Record<string, FeeCheckSent>>({});
  const runAtKey = run?.runAt ?? null;
  useEffect(() => {
    if (!runAtKey) return;
    fetch(`/api/ppa/fee-check?sent=1&run_at=${encodeURIComponent(runAtKey)}`).then((r) => r.json())
      .then((j) => setFeeSent(j.sent ?? {})).catch(() => {});
  }, [runAtKey]);
  const hidden = !run || run.rows.length === 0 || (!!dismissed && dismissed === run.runAt);
  useEffect(() => {
    onSummary?.(hidden || !run ? null : {
      failed: run.rows.filter((r) => r.status === "failed").length,
      charged: run.rows.filter((r) => r.status === "charged").length,
      runAt: run.runAt,
    });
  }, [hidden, run, onSummary]);
  if (hidden || !run) return null;
  const charged = run.rows.filter((r) => r.status === "charged");
  const skipped = run.rows.filter((r) => r.status === "skipped");
  const failed = run.rows.filter((r) => r.status === "failed");
  const total = charged.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  return (
    <div className={cn("relative rounded-xl border px-3 py-2 pr-7 text-[12px]", failed.length ? "border-[#f5c2cf] bg-[#fde8ee] text-[#be123c]" : "border-[#c9dbfb] bg-[#eef7ff] text-[#1d4ed8]")}>
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 w-full text-left">
        <span className="font-bold">⚡ Last auto-charge run</span>
        <span>{new Date(run.runAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        <span>· {charged.length} charged ({money(total)})</span>
        {failed.length > 0 && <span className="font-bold">· {failed.length} card{failed.length === 1 ? "" : "s"} refused</span>}
        {skipped.length > 0 && <span className="font-bold">· {skipped.length} need you</span>}
        <span className="ml-auto text-[10px]">{open ? "hide" : "details"}</span>
      </button>
      <button
        onClick={() => {
          setDismissed(run.runAt);
          try { localStorage.setItem(AUTORUN_DISMISSED, run.runAt); } catch { /* private mode */ }
        }}
        title="Clear this notice — it comes back after the next auto-charge run"
        className="absolute top-1 right-1 px-1.5 text-[13px] leading-none opacity-60 hover:opacity-100"
      >
        ×
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-[#1e2a3a]">
          {failed.length > 0 && (
            <RunGroup tone="#be123c" title={`❌ Card refused — ${failed.length} (${money(failed.reduce((s, r) => s + (Number(r.amount) || 0), 0))})`}>
              {failed.map((r, i) => (
                <RunLine key={i} r={r} what={failedReason(r.detail)} next={failedNext(r.detail)}>
                  <FeeCheckButton v={vBy.get(r.owner_key)} loading={verifyLoading} ownerKey={r.owner_key} ownerName={r.owner_name}
                    runAt={run.runAt} alreadySent={feeSent[r.owner_key] ?? null}
                    refusedAmount={r.amount != null ? Number(r.amount) : null} />
                </RunLine>
              ))}
            </RunGroup>
          )}
          {skipped.length > 0 && (
            <RunGroup tone="#b45309" title={`⏸ Not charged — needs you — ${skipped.length} (${money(skipped.reduce((s, r) => s + (Number(r.amount) || 0), 0))})`}
              note="The system did not try these cards. Fix the item, then press Charge on her row.">
              {skipped.map((r, i) => <RunLine key={i} r={r} what={skippedTodo(r.detail)} />)}
            </RunGroup>
          )}
          {charged.length > 0 && (
            <RunGroup tone="#15803d" title={`✅ Charged — ${charged.length} (${money(total)})`}>
              <div className="pl-1">{charged.map((r) => `${r.owner_name ?? r.owner_key} ${money(Number(r.amount) || 0)}`).join(" · ")}</div>
            </RunGroup>
          )}
        </div>
      )}
    </div>
  );
}

function RunGroup({ tone, title, note, children }: { tone: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-white/70 px-2 py-1.5">
      <div className="font-bold" style={{ color: tone }}>{title}</div>
      {note && <div className="text-[11px] text-[#5b6b80] mb-0.5">{note}</div>}
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

/** One client: name, amount, what happened in plain words. The full system
 *  note stays in the tooltip for whoever needs the detail. */
function RunLine({ r, what, next, children }: { r: AutoLogRow; what: string; next?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 pl-1" title={r.detail ?? ""}>
      <span className="font-semibold w-[150px] shrink-0 truncate">{r.owner_name ?? r.owner_key}</span>
      <span className="w-[60px] shrink-0 tabular-nums">{r.amount != null ? money(Number(r.amount)) : ""}</span>
      {children}
      <span>{what}{next ? <span className="text-[#5b6b80]"> · {next}</span> : null}</span>
    </div>
  );
}

// The boxes that used to stack above the client table; one opens at a time.
type PanelKey = "auto" | "billing" | "credit" | "chat" | "missing" | "charge" | "touchup";

type PanelItem = { k: PanelKey; label: string; icon: string; badge?: string; alert?: boolean };

/** One small "Panels" dropdown next to the title (owner 11/15/2026: the row of
 *  boxes took too much of the phone screen). Tick any panels to show them —
 *  several at once is fine; the badge on each row still says what is inside,
 *  and a red dot on the button means something needs a look. */
function PanelMenu({ items, open, onToggle }: { items: PanelItem[]; open: Set<PanelKey>; onToggle: (k: PanelKey) => void }) {
  const [show, setShow] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!show) return;
    const close = (e: Event) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || menu.current?.contains(t)) return;
      setShow(false);
    };
    const shut = () => setShow(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      window.removeEventListener("resize", shut);
    };
  }, [show]);
  const toggleMenu = () => {
    if (!show && btn.current) {
      // Fixed position, kept on screen: on a phone the button can sit near
      // either edge once the header wraps.
      const r = btn.current.getBoundingClientRect();
      const width = Math.min(288, window.innerWidth - 16);
      setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width });
    }
    setShow((v) => !v);
  };
  const alerts = items.filter((i) => i.alert).length;
  const shown = items.filter((i) => open.has(i.k)).length;
  return (
    <>
      <button ref={btn} onClick={toggleMenu} aria-expanded={show} aria-haspopup="true"
        title={alerts ? `${alerts} panel${alerts === 1 ? "" : "s"} need a look` : "Show or hide the panels"}
        className={cn(
          "relative shrink-0 flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors",
          show ? "bg-[#e6f7f5] text-[#0e8f88] border-[#15B7AE]" : "bg-white text-[#34568a] border-[#e4ebf2] hover:border-[#15B7AE]",
        )}>
        Panels
        {shown > 0 && <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#e6f7f5] text-[#0e8f88]">{shown}</span>}
        <ChevronDown size={12} className={cn("transition-transform", show && "rotate-180")} />
        {alerts > 0 && <span aria-hidden className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#e11d48] ring-2 ring-white" />}
      </button>
      {show && pos && (
        <div ref={menu} role="menu" style={{ top: pos.top, left: pos.left, width: pos.width }}
          className="fixed z-40 rounded-xl border border-[#e4ebf2] bg-white shadow-lg py-1">
          {items.map((i) => (
            <label key={i.k} className="flex items-center gap-2 px-3 py-2.5 text-xs cursor-pointer hover:bg-[#f5f8fb]">
              <input type="checkbox" checked={open.has(i.k)} onChange={() => onToggle(i.k)} className="w-4 h-4 accent-[#15B7AE]" />
              <span aria-hidden>{i.icon}</span>
              <span className={cn("font-semibold flex-1", i.alert ? "text-[#be123c]" : "text-[#34568a]")}>{i.label}</span>
              {i.badge && (
                <span className={cn("px-1.5 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap",
                  i.alert ? "bg-[#fde8ee] text-[#be123c]" : "bg-[#eef2f7] text-[#697a91]")}>{i.badge}</span>
              )}
            </label>
          ))}
        </div>
      )}
    </>
  );
}

// The tab shows two different pages. An admin gets the full billing desk
// below; a Client Success Coach gets their own book and the money already
// collected (CoachBilling) — no pending amounts, no charge buttons. The split
// is a convenience: every /api/ppa/* route the admin page calls is admin-only
// server-side, so a coach could not drive it even if this branch were wrong.
export default function V3BillingPage() {
  const { role, loading } = useUser();
  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-[#697a91] py-12 justify-center">
        <Loader2 size={15} className="animate-spin" /> Loading…
      </div>
    );
  }
  return role === "admin" ? <AdminBilling /> : <CoachBilling />;
}

function AdminBilling() {
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // One client expanded at a time — every dropdown open at once was unreadable.
  const [openKey, setOpenKey] = useState<string | null>(null);
  // The panels above the client table live behind ONE "Panels" dropdown next
  // to the title (owner 11/15/2026 — the row of boxes ate the phone screen).
  // Any mix can be ticked; none by default. Remembered on this device only.
  const [openPanels, setOpenPanels] = useState<Set<PanelKey>>(() => new Set());
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ppaBilling.openPanels") ?? "[]");
      if (Array.isArray(saved)) setOpenPanels(new Set(saved as PanelKey[]));
    } catch { /* storage blocked — start closed */ }
  }, []);
  const setPanelOpen = useCallback((k: PanelKey, on: boolean) => {
    setOpenPanels((prev) => {
      const next = new Set(prev);
      if (on) next.add(k); else next.delete(k);
      try { localStorage.setItem("ppaBilling.openPanels", JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const togglePanel = useCallback((k: PanelKey) => setPanelOpen(k, !openPanels.has(k)), [openPanels, setPanelOpen]);
  const isOpen = (k: PanelKey) => openPanels.has(k);
  // Headline numbers the collapsed panels report up, so a chip can say what is
  // inside without being opened.
  const [autoRun, setAutoRun] = useState<{ failed: number; charged: number; runAt: string } | null>(null);
  const [creditSummary, setCreditSummary] = useState<{ unused: number; pending: number }>({ unused: 0, pending: 0 });
  const [chatToReview, setChatToReview] = useState(0);
  const [touchupCounts, setTouchupCounts] = useState<{ held: number; wordOnly: number }>({ held: 0, wordOnly: 0 });
  // Which coach's book to show. "" = the whole roster.
  const [coach, setCoach] = useState("");
  // Bumped whenever money moves, so the Recent-billing panel re-pulls.
  const [billingKey, setBillingKey] = useState(0);
  // Payment verification (Square match/cards/flags) loads separately — it's
  // slower than the billing overview, so cards render first and the payment
  // cluster fills in when this arrives.
  const [verify, setVerify] = useState<VReport | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(true);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/ppa/overview${refresh ? "?refresh=1" : ""}`);
      const text = await res.text();
      let json: { clients?: ClientRow[]; missingFromMaster?: string[]; error?: string } = {};
      try { json = JSON.parse(text); } catch { throw new Error(res.ok ? "Unexpected response" : `Server error (${res.status})`); }
      if (!res.ok) throw new Error(json.error || "Failed to load");
      setClients(json.clients ?? []);
      setMissing(json.missingFromMaster ?? []);
      setBillingKey((k) => k + 1);
    } catch (e) { setError(`${e}`.replace("Error: ", "")); }
    finally { setLoading(false); }
  }, []);
  const loadVerify = useCallback(async () => {
    setVerifyLoading(true); setVerifyError(null);
    try {
      const res = await fetch("/api/ppa/verify");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Payment check failed");
      setVerify(json as VReport);
    } catch (e) { setVerifyError(`${e}`.replace("Error: ", "")); }
    finally { setVerifyLoading(false); }
  }, []);
  useEffect(() => { load(); loadVerify(); }, [load, loadVerify]);

  const coaches = useMemo(
    () => [...new Set(clients.map((c) => (c.coach ?? "").trim()).filter(Boolean))].sort(),
    [clients]);
  const feeByOwner = useMemo(() => new Map(clients.map((c) => [c.ownerKey, c.fee])), [clients]);
  const nameByOwner = useMemo(() => new Map(clients.map((c) => [c.ownerKey, c.ownerName])), [clients]);
  const vBy = useMemo(() => {
    const m = new Map<string, VRow>();
    for (const r of verify?.clients ?? []) m.set(r.ownerKey, r);
    return m;
  }, [verify]);

  // Ready numbers prefer the payment check's row — it's what the Charge button
  // charges, so the worklist, the banner, and the button always agree even
  // when the two fetches caught the data at different moments.
  const readyOf = useCallback((c: ClientRow) => {
    const v = vBy.get(c.ownerKey);
    return v ? { ready: v.readyToCharge, owed: v.amount } : { ready: c.readyToCharge, owed: c.readyOwed };
  }, [vBy]);

  const totals = useMemo(() => {
    const t = { count: clients.length, ready: 0, readyUsd: 0 };
    for (const c of clients) {
      const r = readyOf(c);
      t.ready += r.ready; t.readyUsd += r.owed;
    }
    return t;
  }, [clients, readyOf]);

  // The Monday worklist — clients with appointments ready to charge.
  const worklist = useMemo(() =>
    clients.filter((c) => readyOf(c).ready > 0).sort((a, b) => readyOf(b).owed - readyOf(a).owed),
  [clients, readyOf]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return clients.filter((c) => {
      const v = vBy.get(c.ownerKey);
      if (filter === "ready" && !(c.readyToCharge > 0)) return false;
      if (filter === "issues" && !(v && v.flags.some((f) => f.level !== "info"))) return false;
      if (filter === "verified" && !v?.safeToAutoCharge) return false;
      if (filter === "auto" && !v?.autoCharge) return false;
      if (coach && (c.coach ?? "").trim().toLowerCase() !== coach.toLowerCase()) return false;
      if (q && !`${c.ownerName} ${c.business}`.toLowerCase().includes(q)) return false;
      return true;
    // Live clients first, paused sink to the bottom (alphabetical within each
    // group — the sort is stable). Mirrors the Performance tab's ordering.
    }).sort((a, b) => (a.status === "paused" ? 1 : 0) - (b.status === "paused" ? 1 : 0));
  }, [clients, search, filter, coach, vBy]);

  // Who owes what, in reading order: money to collect first, settled next,
  // write-offs last (user request 2026-09-05). The "No service fee" group was
  // removed 11/12/2026 (owner): every PPS client pays.
  const sections = useMemo(() => {
    const need: ClientRow[] = [], charged: ClientRow[] = [], nothing: ClientRow[] = [],
          voided: ClientRow[] = [];
    for (const c of filtered) {
      if (readyOf(c).ready > 0) { need.push(c); continue; }
      if (c.chargedCount > 0 || c.chargedAmount > 0) { charged.push(c); continue; }
      if (c.excludedCount > 0) { voided.push(c); continue; }
      nothing.push(c);
    }
    const owed = (c: ClientRow) => readyOf(c).owed;
    need.sort((a, b) => owed(b) - owed(a)); // biggest money at the top
    return [
      { key: "need",    title: "\ud83d\udcb3 Need to be charged", hint: "shows are billable now", rows: need,
        tone: "bg-[#fff7ec] text-[#b45309]" },
      { key: "charged", title: "\u2705 Charged", hint: "already paid this month", rows: charged,
        tone: "bg-[#e6f7ee] text-[#15803d]" },
      { key: "nothing", title: "\u2014 Nothing due", hint: "no billable shows right now", rows: nothing,
        tone: "bg-[#f1f5f9] text-[#64748b]" },
      { key: "voided",  title: "\ud83d\udeab Voided", hint: "written off \u2014 no-shows, cancellations, refunds", rows: voided,
        tone: "bg-[#fdf2f4] text-[#be123c]" },
    ].filter((g) => g.rows.length > 0);
  }, [filtered, readyOf]);

  return (
    <div className="p-3 sm:p-4 space-y-3">
      {/* One short line: title, the two counters, the Panels dropdown and a
          Refresh icon — nothing stacks above the client table. */}
      <div className="flex items-center gap-1 sm:gap-1.5 sm:flex-wrap">
        {/* Owner 12/02/2026: on a phone this header took 4 lines — now 2
            (smaller title + chips here, search and both filters on one line). */}
        <h1 className="text-base sm:text-xl font-bold text-[#1f3559] mr-0.5 sm:mr-1.5 whitespace-nowrap">PPA Billing</h1>
        <span className="px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-[#eef2f7] text-[#34568a] border border-[#e4ebf2]">{totals.count} clients</span>
        {verify && verify.totals.blocked > 0 && <span className="px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap bg-[#fde8ee] text-[#be123c] border border-[#f5c2cf]" title="Money waiting but something needs your eyes first">{verify.totals.blocked}<span className="hidden sm:inline"> need</span> review</span>}
        <PanelMenu open={openPanels} onToggle={togglePanel} items={[
          ...(autoRun ? [{ k: "auto" as const, label: "Auto-charge run", icon: "⚡", alert: autoRun.failed > 0,
            badge: autoRun.failed > 0 ? `${autoRun.failed} failed` : `${autoRun.charged} charged` }] : []),
          { k: "charge", label: "To charge", icon: "🗓️",
            badge: totals.ready > 0 ? `${totals.ready} · ${money(totals.readyUsd)}` : "all caught up" },
          { k: "billing", label: "Recent billing", icon: "💵" },
          ...(creditSummary.unused > 0 || creditSummary.pending > 0 ? [{ k: "credit" as const, label: "Account credit", icon: "💳",
            alert: creditSummary.pending > 0,
            badge: creditSummary.pending > 0 ? `${creditSummary.pending} to approve` : money(creditSummary.unused) }] : []),
          ...(chatToReview > 0 ? [{ k: "chat" as const, label: "Booked in chat", icon: "💬", badge: `${chatToReview} to review` }] : []),
          ...(touchupCounts.held + touchupCounts.wordOnly > 0 ? [{ k: "touchup" as const, label: "Touch-up? check", icon: "✂️",
            badge: `${touchupCounts.held} held${touchupCounts.wordOnly ? ` · ${touchupCounts.wordOnly} note${touchupCounts.wordOnly === 1 ? "" : "s"}` : ""}` }] : []),
          ...(missing.length > 0 ? [{ k: "missing" as const, label: "No GHL account found", icon: "⚠️", alert: true, badge: String(missing.length) }] : []),
        ]} />
        <button onClick={() => { load(true); loadVerify(); }} disabled={loading} title="Refresh" aria-label="Refresh"
          className="shrink-0 flex items-center px-1.5 sm:px-2 py-1.5 text-xs font-semibold rounded-lg bg-[#f1f5f9] hover:bg-[#e6f7f5] text-[#34568a] border border-[#e4ebf2]">
          <RefreshCw size={13} className={loading || verifyLoading ? "animate-spin" : ""} />
        </button>
      </div>

      {/* The panels themselves. They stay mounted so their chips keep showing
          live numbers, and only the open one is on screen. */}
      <div className={cn(!isOpen("auto") && "hidden")}>
        <AutoRunBanner onSummary={setAutoRun} vBy={vBy} verifyLoading={verifyLoading} />
      </div>
      <div className={cn(!isOpen("billing") && "hidden")}>
        {/* History is fetched only while its panel is open — it is long. */}
        <RecentBilling coach={coach || undefined} refreshKey={billingKey}
          open={isOpen("billing")} onOpenChange={(o) => setPanelOpen("billing", o)} />
      </div>
      <div className={cn(!isOpen("credit") && "hidden")}>
        <CreditsPanel
          clients={clients.map((c) => ({ ownerKey: c.ownerKey, label: `${c.ownerName}${c.business ? ` — ${c.business}` : ""}` }))}
          onChanged={() => { load(); loadVerify(); }}
          open={isOpen("credit")} onOpenChange={(o) => setPanelOpen("credit", o)}
          onSummary={setCreditSummary}
        />
      </div>
      <div className={cn(!isOpen("touchup") && "hidden")}>
        <TouchupPanel onChanged={() => { load(); loadVerify(); }} onSummary={setTouchupCounts} />
      </div>
      <div className={cn(!isOpen("chat") && "hidden")}>
        <ChatFlagsPanel feeByOwner={feeByOwner} nameByOwner={nameByOwner}
          onBilled={() => { load(); loadVerify(); }} onSummary={setChatToReview} />
      </div>

      {verifyError && (
        <div className="rounded-xl border border-[#fcd9a8] bg-[#fffdf7] px-3 py-2 text-[12px] text-[#b45309]">
          Payment check unavailable: {verifyError} — billing numbers still work; card info and the Charge buttons are hidden until it loads (hit Refresh to retry).
        </div>
      )}

      {/* PPA names in the financing sheet with no Clients Master row — they
          can't be tracked until they're added to the Master sheet. */}
      {missing.length > 0 && isOpen("missing") && (
        <div className="rounded-xl border border-[#f5c2cf] bg-[#fde8ee] px-3 py-2 text-sm text-[#be123c]">
          <strong>No GHL account found:</strong> {missing.join(", ")} — marked PPA in the financing sheet, but no Clients Master row links them to a GHL sub-account, so their appointments can&apos;t be read. Add a Clients Master row with the same name (a nickname in parentheses is fine) to include them.
        </div>
      )}

      {/* Monday worklist — opened from the Panels dropdown. */}
      {isOpen("charge") && (
      <div className="rounded-xl border border-[#fcd9a8] bg-[#fffdf7]">
        <div className="w-full flex items-center gap-2 px-3 py-2 text-left">
          <CalendarClock size={15} className="text-[#d97706] shrink-0" />
          <h2 className="text-sm font-bold text-[#1f3559]">To charge</h2>
          {totals.ready > 0
            ? <span className="text-xs font-semibold text-[#d97706]">{totals.ready} appointment{totals.ready === 1 ? "" : "s"} · {money(totals.readyUsd)} across {worklist.length} client{worklist.length === 1 ? "" : "s"}</span>
            : <span className="text-xs text-[#15803d] font-semibold">All caught up 🎉</span>}
        </div>
        {worklist.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3 pb-3">
            {worklist.map((c) => (
              <button key={c.ownerKey} onClick={() => { setFilter("ready"); setSearch(c.ownerName); }}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-white border border-[#fcd9a8] hover:border-[#d97706]">
                <span className="font-semibold text-[#1f3559]">{c.ownerName}</span>
                <span className="text-[#d97706] font-bold">{readyOf(c).ready}</span>
                <span className="text-[#8595a8]">· {money(readyOf(c).owed)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      )}

      <div className="flex items-center gap-1.5 sm:gap-2 sm:flex-wrap">
        <div className="relative flex-1 min-w-0 sm:min-w-[200px]">
          <Search size={13} className="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…"
            className="w-full pl-7 sm:pl-8 pr-2 sm:pr-3 py-1.5 sm:py-2 bg-[#eef2f7] border border-[#e4ebf2] rounded-lg text-base sm:text-sm text-[#1f3559] focus:outline-none focus:border-[#15B7AE]" />
        </div>
        <select value={coach} onChange={(e) => setCoach(e.target.value)}
          title="Show only the clients one Client Success Coach looks after"
          className="shrink-0 max-w-[30%] sm:max-w-none px-1.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm rounded-lg border border-[#e4ebf2] bg-white text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
          <option value="">All coaches</option>
          {coaches.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}
          className="shrink-0 max-w-[30%] sm:max-w-none px-1.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm rounded-lg border border-[#e4ebf2] bg-white text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
          <option value="all">All clients</option>
          <option value="ready">Ready to charge</option>
          <option value="issues">Needs review</option>
          <option value="verified">Verified only</option>
          <option value="auto">Auto-charge ON</option>
        </select>
      </div>

      {error ? (
        <div className="px-4 py-6 rounded-xl border border-[#e4ebf2] bg-white text-center text-sm text-[#e11d48]">{error}</div>
      ) : loading && clients.length === 0 ? (
        <div className="flex items-center gap-2 text-sm text-[#697a91] py-12 justify-center"><Loader2 size={15} className="animate-spin" /> Loading PPS clients, stages &amp; appointments…</div>
      ) : filtered.length === 0 ? (
        <div className="py-12 text-center text-[#8595a8]">No clients match.</div>
      ) : (
        <div className="rounded-xl border border-[#e4ebf2] bg-white overflow-x-auto" style={{ boxShadow: "0 1px 3px rgba(31,53,89,0.06)" }}>
          <table className="w-full text-sm border-collapse min-w-[1040px]">
            <thead>
              <tr className="border-b-2 border-[#e4ebf2] bg-[#f8fafc]">
                {[
                  ["Client", "left"], ["Fee", "center"], ["PPA since", "center"], ["Deposits · charged", "center"],
                  ["Upcoming", "center"], ["Owed now", "center"], ["Self-booked", "center"],
                  ["No appt", "center"], ["Card", "left"], ["Actions", "right"],
                ].map(([h, align]) => (
                  <th key={h} className={cn("px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#697a91] whitespace-nowrap",
                    align === "left" ? "text-left first:pl-4" : align === "right" ? "text-right pr-4" : "text-center")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sections.map((g) => (
                <Fragment key={g.key}>
                  <tr className={cn("border-y border-[#e4ebf2]", g.tone)}>
                    <td colSpan={COLS} className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider">
                      {g.title}
                      <span className="ml-2 font-semibold normal-case opacity-70">({g.rows.length}) &middot; {g.hint}</span>
                      {g.key === "need" && (
                        <span className="ml-2 font-bold normal-case">
                          ${Math.round(g.rows.reduce((t, c) => t + readyOf(c).owed, 0)).toLocaleString()} to collect
                        </span>
                      )}
                    </td>
                  </tr>
                  {g.rows.map((c) => (
                    <ClientTableRow key={c.ownerKey} c={c} v={vBy.get(c.ownerKey)} verifyLoading={verifyLoading}
                      onChange={() => load()} onVerifyReload={() => loadVerify()}
                      open={openKey === c.ownerKey} onToggle={() => setOpenKey((k) => (k === c.ownerKey ? null : c.ownerKey))} />
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
