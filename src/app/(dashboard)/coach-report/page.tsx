"use client";
import { TeamChip } from "@/components/ui/TeamChip";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUser } from "@/lib/hooks/useUser";
import { ChevronDown, ChevronRight, Loader2, RefreshCw, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { monthlyDepositLine, ppaLineText, type DepTotal, type PpaLine } from "@/lib/coach-ppa-line";

// Coach Report — the monthly "Managed Accounts Accountability Report",
// submitted here instead of the old GHL form. The coach's real book is
// pre-listed (Clients Master "Assigned"), each client gets one of the three
// statuses from the form, and the submission is reviewed by the admin right
// here (owner 2026-10-21: no more Alerts-tab cards — that tab was drowning),
// with mismatches vs the dashboard already computed.

type Reported = "active" | "paused_resuming" | "churned";
type RosterRow = { owner: string; biz: string; status: string };
type Referral = { referred_name: string; referred_by: string; note: string };
type Entry = { owner: string; biz: string; reported: Reported };
type AdminEdit = { at: string; by: string; changes: string[] };
// Admin-only Financing sheet note per client (null = not on the sheet).
type Pay = { sheet_name: string; usd: number | null; status: string; billing: string; plan: string } | null;
type Submission = { ppa?: Record<string, PpaLine>; dep?: Record<string, DepTotal>; payments?: Record<string, Pay>; fin_month?: string | null; id: number; coach: string; report_month: string; snapshot_date: string | null; snapshot_live: number | null; salary: number | null; entries: Entry[]; referrals?: Referral[]; mismatches: string[]; extra: string; created_at: string; admin_edits?: AdminEdit[] };
// Each referral the coach brings in is a $100 bonus (owner, 2026-09-22).
const REFERRAL_BONUS = 100;
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/* What the Financing sheet says this client pays (admin only). Red when the
   client is not on the sheet at all; green when money came in this month. */
function PayNote({ p, month, ppa, dep }: { p: Pay | undefined; month: string; ppa?: PpaLine; dep?: DepTotal }): React.ReactNode {
  /* Pay per appointment (owner, 12/22/2026): deposits we got for her + fees
     she paid this month. The sheet's amount is the same fee money, so it is
     not shown next to it (that showed the same money twice). */
  if (ppa) return <span className="ml-1 text-[10px] font-semibold text-[#15803d]" title={`This month: ${ppa.dep_n} deposit${ppa.dep_n === 1 ? "" : "s"} we got for her (refunds left out) + ${ppa.fee_n} service fee${ppa.fee_n === 1 ? "" : "s"} she paid (pay-per-appointment billing)`}>{ppaLineText(ppa)}</span>;
  if (p === undefined) return null;
  if (p === null) return <span className="ml-1 text-[10px] font-semibold text-[#b91c1c]" title={`No row for this client on the Financing sheet (${month})`}>⚠ not on {month}</span>;
  const usd = p.usd ?? 0;
  const base = usd > 0 ? `${money(usd)}${p.status ? ` · ${p.status}` : ""}` : p.status || "$0";
  // Deposits we also got for a monthly client this month go in front (owner, 12/22/2026).
  const label = dep?.n ? monthlyDepositLine(dep.usd, usd, p.status) : base;
  const tone = usd > 0 ? "text-[#15803d]" : /upfront|pps|ppa/i.test(p.status) ? "text-[#34568a]" : "text-[#c2410c]";
  return <span className={cn("ml-1 text-[10px] font-semibold", tone)} title={[`Sheet: ${p.sheet_name}`, dep?.n ? `${dep.n} deposit${dep.n === 1 ? "" : "s"} this month (refunds left out)` : "", p.plan, p.billing].filter(Boolean).join(" · ")}>{label}</span>;
}

const CHOICES: { k: Reported; label: string; on: string }[] = [
  { k: "active", label: "Active ✅", on: "bg-[#e7f6ec] text-[#15803d] border-[#15803d]" },
  { k: "paused_resuming", label: "Paused · resumes ≤14d ⏳", on: "bg-[#fff3e6] text-[#c2410c] border-[#c2410c]" },
  { k: "churned", label: "Paused · no date 😡", on: "bg-[#fdeaea] text-[#b91c1c] border-[#b91c1c]" },
];

/* This month first, then the two before it — matches how the old GHL form's
   month dropdown was used (report the month being paid). */
function monthOptions(): { v: string; label: string }[] {
  const out: { v: string; label: string }[] = [];
  const now = new Date();
  for (let i = 0; i < 3; i++) {
    const d = new Date(Date.UTC(now.getFullYear(), now.getMonth() - i, 1));
    out.push({ v: d.toISOString().slice(0, 7), label: d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) });
  }
  return out;
}

export default function CoachReportPage() {
  const { role, loading: userLoading } = useUser();
  const isAdmin = role === "admin";
  const [coach, setCoach] = useState("");           // admin's picked coach ("" until picked)
  const [coaches, setCoaches] = useState<string[]>([]);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [month, setMonth] = useState(monthOptions()[0].v);
  const [choice, setChoice] = useState<Record<string, Reported>>({});
  const [extra, setExtra] = useState("");
  // Referrals claimed this month — a new PMU artist sent in by a client the
  // coach already manages. One blank row is always present to type into.
  const [referrals, setReferrals] = useState<Referral[]>([{ referred_name: "", referred_by: "", note: "" }]);
  const filledReferrals = referrals.filter((r) => r.referred_name.trim() || r.referred_by.trim());
  const setRef = (i: number, patch: Partial<Referral>) =>
    setReferrals((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const incompleteReferral = filledReferrals.some((r) => !r.referred_name.trim()); // referrer is optional
  const [confirm, setConfirm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null); // which previous report is expanded
  /* Admin correction of a submitted report (owner, 10/21/2026): fix a client's
     status or a forgotten referral right on the report. One draft at a time;
     Save sends only the changes, the server re-flags mismatches and logs it. */
  const [editId, setEditId] = useState<number | null>(null);
  const [draft, setDraft] = useState<{ entries: Entry[]; referrals: Referral[] } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editMsg, setEditMsg] = useState<string | null>(null);
  const startEdit = (s: Submission) => { setEditId(s.id); setDraft({ entries: s.entries.map((e) => ({ ...e })), referrals: (s.referrals ?? []).map((r) => ({ ...r })) }); setEditMsg(null); };
  const saveEdit = async () => {
    if (!editId || !draft || editBusy) return;
    setEditBusy(true); setEditMsg(null);
    try {
      const r = await fetch("/api/coach-report", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: editId, entries: draft.entries, referrals: draft.referrals }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Save failed");
      setEditMsg(j.unchanged ? "Nothing changed." : `Saved — ${j.changes.length} change${j.changes.length === 1 ? "" : "s"}${j.mismatchCount ? `, ${j.mismatchCount} still flagged` : ", nothing flagged"}.`);
      setEditId(null); setDraft(null);
      await load(coach || undefined);
    } catch (e) { setEditMsg(`${e}`.replace("Error: ", "")); }
    finally { setEditBusy(false); }
  };

  /* Reload the roster + history. Leaves the success banner alone — submit()
     shows it right after its own reload, so wiping it here would flash it
     away before the coach reads the mismatch count. */
  const load = useCallback(async (forCoach?: string) => {
    setLoading(true);
    try {
      const r = await fetch(`/api/coach-report${forCoach ? `?coach=${encodeURIComponent(forCoach)}` : ""}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(j.error ?? "Failed to load"); return; }
      setCoach(j.coach ?? "");
      setCoaches(j.coaches ?? []);
      setRoster(j.roster ?? []);
      setSubmissions(j.submissions ?? []);
      setChoice({});
      setConfirm(false);
      setError(null);
    } catch { setError("Network error — try Refresh"); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const key = (r: RosterRow) => `${r.owner}|${r.biz}`;
  const unset = roster.filter((r) => !choice[key(r)]);
  const counts = useMemo(() => ({
    active: roster.filter((r) => choice[key(r)] === "active").length,
    paused_resuming: roster.filter((r) => choice[key(r)] === "paused_resuming").length,
    churned: roster.filter((r) => choice[key(r)] === "churned").length,
  }), [roster, choice]);

  async function submit() {
    setBusy(true); setError(null); setDone(null);
    try {
      const r = await fetch("/api/coach-report", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coach: isAdmin ? coach : undefined, month, extra, confirm,
          entries: roster.map((x) => ({ owner: x.owner, biz: x.biz, reported: choice[key(x)] })),
          referrals: filledReferrals,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(j.error ?? "Submit failed"); return; }
      await load(isAdmin ? coach : undefined);
      setDone(`Report submitted ✓ — Netzah reviews it on this tab${j.mismatchCount ? ` (${j.mismatchCount} thing${j.mismatchCount === 1 ? "" : "s"} flagged for review)` : ""}${j.referrals ? ` · ${j.referrals} referral${j.referrals === 1 ? "" : "s"} claimed = $${j.referralBonus} bonus` : ""}.`);
      setReferrals([{ referred_name: "", referred_by: "", note: "" }]);
    } catch { setError("Network error — the report may not have been sent; try again"); } finally { setBusy(false); }
  }

  if (userLoading) return <div className="p-6"><Loader2 className="w-5 h-5 animate-spin text-[#697a91]" /></div>;

  return (
    <div className="p-3 md:p-6 max-w-[1400px] mx-auto">
      <div className="flex items-center justify-between gap-2 mb-1">
        <h1 className="text-base sm:text-lg font-semibold text-[#1c2b3a]">📋 Coach Report</h1>
        <button onClick={() => void load(isAdmin ? coach : undefined)} title="Refresh"
          className="flex items-center gap-1.5 text-sm border border-[#e4ebf2] rounded-lg px-2.5 py-1.5 hover:bg-[#f6f9fc]">
          <RefreshCw className={cn("w-4 h-4", loading && "animate-spin")} /> <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>
      {isAdmin && (
        <label className="grid gap-0.5 mb-3 max-w-xs">
          <select value={coach} disabled={loading}
            onChange={(e) => { setCoach(e.target.value); setDone(null); void load(e.target.value); }}
            className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-sm bg-white disabled:opacity-60">
            <option value="">— pick a coach —</option>
            {coaches.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      )}

      {error && <div className="mb-3 text-sm bg-[#fef2f2] border border-[#fecaca] text-[#b91c1c] rounded-lg px-3 py-2">{error}</div>}
      {done && <div className="mb-3 text-sm bg-[#e7f6ec] border border-[#bfe3cd] text-[#15803d] rounded-lg px-3 py-2">{done}</div>}

      {loading ? (
        <div className="text-sm text-[#697a91]"><Loader2 className="w-4 h-4 animate-spin inline" /> Loading your clients…</div>
      ) : !coach ? (
        isAdmin ? null : (
          <div className="text-sm text-[#697a91] border border-[#e4ebf2] rounded-xl bg-white p-4">
            No client book matches your login — ask an admin to check that your email matches your name in the Clients sheet.
          </div>
        )
      ) : (
        <>
          <div className="border border-[#e4ebf2] rounded-xl bg-white p-4">
            <div className="flex flex-wrap items-center gap-3 mb-3">
              <span className="text-sm font-semibold text-[#1c2b3a]"><TeamChip name={coach} />&rsquo;s clients ({roster.length})</span>
              <label className="flex items-center gap-1.5 text-xs text-[#697a91]">
                Month:
                <select value={month} onChange={(e) => setMonth(e.target.value)} className="border border-[#e4ebf2] rounded-lg px-2 py-1 text-xs bg-white">
                  {monthOptions().map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}
                </select>
              </label>
              <span className="ml-auto text-xs text-[#697a91]">
                ✅ {counts.active} · ⏳ {counts.paused_resuming} · 😡 {counts.churned}
                {unset.length > 0 && <b className="text-[#c2410c]"> · {unset.length} unmarked</b>}
              </span>
            </div>

            <div className="grid gap-1">
              {roster.map((r) => {
                const k = key(r);
                return (
                  <div key={k} className="flex flex-wrap items-center gap-1.5 border border-[#f0f4f8] rounded-lg px-2.5 py-1.5">
                    <span className="text-xs font-medium text-[#1c2b3a] min-w-[150px]">{r.owner}</span>
                    <span className="text-[11px] text-[#8595a8] flex-1 min-w-[100px] truncate">{r.biz}</span>
                    <div className="flex gap-1">
                      {CHOICES.map((c) => (
                        <button key={c.k} type="button" onClick={() => setChoice((x) => ({ ...x, [k]: c.k }))}
                          className={cn("text-[10px] font-semibold rounded-full px-2 py-0.5 border",
                            choice[k] === c.k ? c.on : "bg-white border-[#e4ebf2] text-[#697a91] hover:bg-[#f6f9fc]")}>
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {roster.length === 0 && <p className="text-xs text-[#697a91]">No live or paused clients assigned to {coach} in the Clients sheet.</p>}
            </div>

            {unset.length > 0 && (
              <button type="button" onClick={() => setChoice((x) => { const n = { ...x }; for (const r of unset) n[key(r)] = "active"; return n; })}
                className="mt-2 text-[11px] font-semibold text-[#0b7f7f] border border-[#bfe6e2] bg-[#f7fdfc] rounded-lg px-2.5 py-1.5 hover:bg-[#effaf8]">
                Mark the {unset.length} remaining as Active ✅ (then fix the exceptions)
              </button>
            )}

            {/* Referrals — a new PMU artist sent in by one of the clients above.
                $100 each, approved by the admin on the same Alerts card. */}
            <div className="mt-4 rounded-xl border border-[#ffe0b8] bg-[#fffaf3] p-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-[#1c2b3a]">🎁 Referrals this month</span>
                <span className="text-[10px] text-[#8a6d3b]">a new artist referred in by a client you manage — ${REFERRAL_BONUS} bonus each</span>
                {filledReferrals.length > 0 && (
                  <span className="ml-auto text-xs font-bold text-[#b45309]">
                    {filledReferrals.length} × ${REFERRAL_BONUS} = ${filledReferrals.length * REFERRAL_BONUS}
                  </span>
                )}
              </div>
              <div className="mt-2 grid gap-1.5">
                {referrals.map((r, i) => (
                  <div key={i} className="grid sm:grid-cols-[1fr_1fr_1fr_auto] gap-1.5">
                    <input value={r.referred_name} onChange={(e) => setRef(i, { referred_name: e.target.value })}
                      placeholder="New artist's name" className="border border-[#e4ebf2] rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                    <input value={r.referred_by} onChange={(e) => setRef(i, { referred_by: e.target.value })}
                      list="coach-roster-names" placeholder="Referred by (optional)" className="border border-[#e4ebf2] rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                    <input value={r.note} onChange={(e) => setRef(i, { note: e.target.value })}
                      placeholder="Note (optional)" className="border border-[#e4ebf2] rounded-lg px-2.5 py-1.5 text-xs bg-white" />
                    <button type="button" onClick={() => setReferrals((rs) => (rs.length === 1 ? [{ referred_name: "", referred_by: "", note: "" }] : rs.filter((_, j) => j !== i)))}
                      className="px-2 text-[#b45309] text-xs font-bold" title="Remove this referral">×</button>
                  </div>
                ))}
                <datalist id="coach-roster-names">
                  {roster.map((x) => <option key={key(x)} value={x.owner} />)}
                </datalist>
              </div>
              <button type="button" onClick={() => setReferrals((rs) => [...rs, { referred_name: "", referred_by: "", note: "" }])}
                className="mt-1.5 text-[11px] font-semibold text-[#b45309] border border-[#ffe0b8] bg-white rounded-lg px-2.5 py-1 hover:bg-[#fffaf3]">
                + Add another referral
              </button>
              {incompleteReferral && (
                <p className="mt-1 text-[10px] text-[#c2410c]">Each referral needs the new artist&apos;s name.</p>
              )}
            </div>

            <label className="grid gap-0.5 mt-3">
              <span className="text-[10px] font-medium text-[#697a91]">Anything else (a client not on this list, context on a pause…) — optional</span>
              <textarea value={extra} rows={2} onChange={(e) => setExtra(e.target.value)}
                className="border border-[#e4ebf2] rounded-lg px-3 py-2 text-xs" />
            </label>

            <label className="flex items-start gap-2 mt-3 text-xs text-[#1c2b3a]">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="mt-0.5" />
              <span className="font-semibold">I confirm that the pipeline has been organized and all clients are assigned to the correct stages prior to this form submission.</span>
            </label>

            <button onClick={() => void submit()} disabled={busy || !confirm || unset.length > 0 || roster.length === 0 || incompleteReferral}
              className="mt-3 w-full sm:w-auto flex items-center justify-center gap-2 text-sm font-semibold bg-[#15B7AE] text-white rounded-lg px-6 py-2.5 hover:bg-[#0e9c9c] disabled:opacity-40">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Yes I Confirm — Submit!
            </button>
            {unset.length > 0 && <p className="mt-1 text-[10px] text-[#c2410c]">Mark every client before submitting — {unset.length} left.</p>}
          </div>

        </>
      )}
      {!loading && submissions.length > 0 && (
            <div className="mt-4 border border-[#e4ebf2] rounded-xl bg-white p-4">
              <p className="text-sm font-semibold text-[#1c2b3a] mb-2">Previous reports</p>
              <div className="grid gap-1">
                {submissions.map((s) => {
                  const open = openId === s.id;
                  const monthLabel = new Date(s.report_month + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
                  const n = (k: Reported) => s.entries.filter((e) => e.reported === k).length;
                  return (
                  <div key={s.id} className="border border-[#f0f4f8] rounded-lg">
                  <button type="button" onClick={() => setOpenId(open ? null : s.id)}
                    className="w-full flex flex-wrap items-center gap-2 text-xs px-2.5 py-1.5 text-left hover:bg-[#f6f9fc] rounded-lg">
                    {open ? <ChevronDown className="w-3.5 h-3.5 text-[#697a91]" /> : <ChevronRight className="w-3.5 h-3.5 text-[#697a91]" />}
                    <b className="text-[#1c2b3a]">{monthLabel}</b>
                    {isAdmin && !coach ? <TeamChip name={s.coach} /> : null}
                    <span className="text-[#697a91]">{n("active")} active · {n("paused_resuming")} resuming · {n("churned")} churned</span>
                    {(s.referrals?.length ?? 0) > 0 && (
                      <span className="font-semibold text-[#b45309]">🎁 {s.referrals!.length} referral{s.referrals!.length === 1 ? "" : "s"} (${s.referrals!.length * REFERRAL_BONUS})</span>
                    )}
                    <span className={cn("ml-auto font-semibold", s.mismatches.length ? "text-[#c2410c]" : "text-[#15803d]")}>
                      {s.mismatches.length ? `${s.mismatches.length} flagged` : "all matched ✓"}
                    </span>
                    <span className="text-[#8595a8]">{new Date(s.created_at).toLocaleDateString("en-US")}</span>
                  </button>
                  {open && (
                    /* The full submission — what used to be the Alerts card, plus
                       every client's answer. Admin reviews and approves referral
                       bonuses from here. */
                    <div className="border-t border-[#f0f4f8] px-3 py-2.5 text-xs grid gap-3">
                      <p className="text-[#1c2b3a]">
                        {s.snapshot_date
                          ? (() => { const refs = s.referrals?.length ?? 0; const bonus = refs * REFERRAL_BONUS; return <>Pay check: the {new Date(s.snapshot_date + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC" })} snapshot has <b>{s.snapshot_live}</b> live for {s.coach} → salary <b>${s.salary}</b>{refs > 0 ? <> + <b>${bonus}</b> referral bonus ({refs} × ${REFERRAL_BONUS}) = <b>${(s.salary ?? 0) + bonus}</b> to pay</> : null}. Coach reports {n("active")} active.</>; })()
                          : <>No {monthLabel} snapshot yet (taken on the 20th) — pay line will use it once taken.</>}
                      </p>
                      {isAdmin && s.payments && (() => {
                        // Pay-per-appointment clients are counted from their PPA line, not the sheet (same money).
                        const ps = s.entries.filter((e) => !s.ppa?.[`${e.owner}|${e.biz}`]).map((e) => s.payments![`${e.owner}|${e.biz}`]);
                        // Partners share one sheet row ("Hong Tran (Jennifer & Natalie)") — count its money once.
                        const rows = Array.from(new Map(ps.filter((p): p is NonNullable<Pay> => !!p).map((p) => [p.sheet_name, p])).values());
                        const total = rows.reduce((t, p) => t + (p.usd ?? 0), 0);
                        const paying = ps.filter((p) => (p?.usd ?? 0) > 0).length;
                        const upfront = ps.filter((p) => p && !(p.usd ?? 0) && /upfront/i.test(p.status)).length;
                        const missing = ps.filter((p) => p === null).length;
                        // Each PPA account counted once, like the sheet rows.
                        const ppaRows = Array.from(new Map(Object.values(s.ppa ?? {}).map((x) => [x.key, x])).values());
                        const ppaTotal = ppaRows.reduce((t, x) => t + x.dep_usd + x.fee_usd, 0);
                        const depRows = Object.values(s.dep ?? {});
                        const depTotal = depRows.reduce((t, x) => t + x.usd, 0);
                        return (
                          <p className="text-[#1c2b3a]">
                            💵 Revenue on the Financing sheet ({s.fin_month ?? "latest month"}): <b>{money(total)}</b> from {paying} of {ps.length} other clients
                            {upfront ? <> · {upfront} paid upfront earlier</> : null}
                            {ppaRows.length ? <> · plus <b>{money(ppaTotal)}</b> PPA deposits + fees in {monthLabel} ({ppaRows.length} clients)</> : null}
                            {depRows.length ? <> · plus <b>{money(depTotal)}</b> deposits of monthly clients ({depRows.length} clients)</> : null}
                            {ppaRows.length || depRows.length ? <> = <b>{money(total + ppaTotal + depTotal)}</b></> : null}
                            {missing ? <> · <b className="text-[#b91c1c]">{missing} not on the sheet</b></> : null}. <span className="text-[#697a91]">Hover a client&apos;s amount for the plan note.</span>
                          </p>
                        );
                      })()}
                      {isAdmin && (
                        <div className="flex items-center gap-2 flex-wrap">
                          {editId === s.id ? (
                            <>
                              <button type="button" onClick={() => void saveEdit()} disabled={editBusy}
                                className="px-2.5 py-1 rounded-lg bg-[#15B7AE] hover:bg-[#0e8f88] text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50">
                                {editBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Save changes
                              </button>
                              <button type="button" onClick={() => { setEditId(null); setDraft(null); }} className="px-2 py-1 text-[11px] font-semibold text-[#8595a8] hover:text-[#e11d48]">Cancel</button>
                              <span className="text-[10px] text-[#697a91]">Change any client&apos;s status below, or add / remove a referral, then Save. Every change is logged.</span>
                            </>
                          ) : (
                            <button type="button" onClick={() => startEdit(s)} className="px-2.5 py-1 rounded-lg border border-[#c9dbfb] bg-white text-[11px] font-semibold text-[#34568a] hover:border-[#15B7AE] hover:text-[#0e8f88]">✏️ Fix this report</button>
                          )}
                          {editMsg && editId !== s.id && <span className="text-[11px] text-[#697a91]">{editMsg}</span>}
                        </div>
                      )}
                      <div>
                        {editId === s.id && draft ? (
                          <>
                            <p className="font-semibold text-[#b45309] mb-1">🎁 Referrals — {draft.referrals.filter((r) => r.referred_name.trim()).length} × ${REFERRAL_BONUS}</p>
                            <div className="grid gap-1">
                              {draft.referrals.map((r, i) => (
                                <div key={i} className="flex flex-wrap gap-1 items-center">
                                  <input value={r.referred_name} onChange={(e) => setDraft((d) => d && ({ ...d, referrals: d.referrals.map((x, j) => j === i ? { ...x, referred_name: e.target.value } : x) }))} placeholder="New artist's name" className="px-2 py-1 border border-[#d7e0ea] rounded text-xs w-44" />
                                  <input value={r.referred_by} onChange={(e) => setDraft((d) => d && ({ ...d, referrals: d.referrals.map((x, j) => j === i ? { ...x, referred_by: e.target.value } : x) }))} placeholder="Referred by (optional)" className="px-2 py-1 border border-[#d7e0ea] rounded text-xs w-44" />
                                  <input value={r.note} onChange={(e) => setDraft((d) => d && ({ ...d, referrals: d.referrals.map((x, j) => j === i ? { ...x, note: e.target.value } : x) }))} placeholder="Note (optional)" className="px-2 py-1 border border-[#d7e0ea] rounded text-xs w-40" />
                                  <button type="button" onClick={() => setDraft((d) => d && ({ ...d, referrals: d.referrals.filter((_, j) => j !== i) }))} className="px-2 text-[#b45309] text-xs font-bold" title="Remove this referral">×</button>
                                </div>
                              ))}
                              <button type="button" onClick={() => setDraft((d) => d && ({ ...d, referrals: [...d.referrals, { referred_name: "", referred_by: "", note: "" }] }))} className="text-[11px] font-semibold text-[#0e8f88] text-left">+ Add a referral</button>
                            </div>
                          </>
                        ) : (
                          <>
                            <p className="font-semibold text-[#b45309] mb-1">🎁 Referrals{s.referrals?.length ? ` — ${s.referrals.length} × $${REFERRAL_BONUS} = $${s.referrals.length * REFERRAL_BONUS} bonus` : ""}</p>
                            {s.referrals?.length
                              ? <ul className="grid gap-0.5 pl-4 list-disc">{s.referrals.map((r, i) => <li key={i}><b>{r.referred_name}</b>{r.referred_by && r.referred_by !== "?" ? <> — referred by {r.referred_by}</> : null}{r.note ? <span className="text-[#697a91]"> ({r.note})</span> : null}</li>)}</ul>
                              : <p className="text-[#697a91]">None claimed this month.</p>}
                          </>
                        )}
                      </div>
                      <div>
                        <p className={cn("font-semibold mb-1", s.mismatches.length ? "text-[#c2410c]" : "text-[#15803d]")}>{s.mismatches.length ? `⚠ Flagged (${s.mismatches.length}) — coach vs dashboard` : "Everything matches the dashboard ✓"}</p>
                        {s.mismatches.length > 0 && <ul className="grid gap-0.5 pl-4 list-disc">{s.mismatches.map((m, i) => <li key={i}>{m}</li>)}</ul>}
                      </div>
                      {s.extra ? <p><span className="font-semibold">Coach notes:</span> {s.extra}</p> : null}
                      {editId === s.id && draft ? (
                        <div>
                          <p className="font-semibold text-[#1c2b3a] mb-1">Clients — pick the right status</p>
                          <div className="grid gap-1 sm:grid-cols-2">
                            {[...draft.entries].sort((a, b) => a.owner.localeCompare(b.owner)).map((e) => (
                              <label key={`${e.owner}|${e.biz}`} className="flex items-center gap-2 text-[#1c2b3a]">
                                <select value={e.reported} onChange={(ev) => setDraft((d) => d && ({ ...d, entries: d.entries.map((x) => x.owner === e.owner && x.biz === e.biz ? { ...x, reported: ev.target.value as Reported } : x) }))}
                                  className={cn("px-1.5 py-0.5 border rounded-md text-[11px] font-semibold bg-white", CHOICES.find((c) => c.k === e.reported)?.on)}>
                                  {CHOICES.map((c) => <option key={c.k} value={c.k}>{c.label}</option>)}
                                </select>
                                <span>{e.owner}<span className="text-[#8595a8]"> · {e.biz}</span></span>
                              </label>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-3">
                          {CHOICES.map((c) => (
                            <div key={c.k} className="min-w-0">
                              <p className={cn("inline-block border rounded-md px-1.5 py-0.5 font-semibold mb-1", c.on)}>{c.label} · {n(c.k)}</p>
                              <ul className="grid gap-0.5 text-[#1c2b3a]">
                                {s.entries.filter((e) => e.reported === c.k).sort((a, b) => a.owner.localeCompare(b.owner)).map((e) => (
                                  <li key={`${e.owner}|${e.biz}`} className="flex items-baseline whitespace-nowrap min-w-0">
                                    {/* Owner 11/23/2026: one line per client. The business name
                                        gives way (… with the full name on hover); name + payment stay whole. */}
                                    <span className="shrink-0">{e.owner}</span>
                                    <span className="text-[#8595a8] truncate min-w-0" title={e.biz}>&nbsp;· {e.biz}</span>
                                    {isAdmin && s.payments ? <span className="shrink-0"><PayNote p={s.payments[`${e.owner}|${e.biz}`]} month={s.fin_month ?? "the sheet"} ppa={s.ppa?.[`${e.owner}|${e.biz}`]} dep={s.dep?.[`${e.owner}|${e.biz}`]} /></span> : null}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                      {(s.admin_edits?.length ?? 0) > 0 && (
                        <div className="text-[11px] text-[#697a91]">
                          <p className="font-semibold text-[#34568a]">Corrections</p>
                          <ul className="pl-4 list-disc">{s.admin_edits!.map((a, i) => <li key={i}>{new Date(a.at).toLocaleDateString("en-US")} · {a.by.split("@")[0]}: {a.changes.join("; ")}</li>)}</ul>
                        </div>
                      )}
                    </div>
                  )}
                  </div>
                  );
                })}
              </div>
            </div>
      )}
    </div>
  );
}
