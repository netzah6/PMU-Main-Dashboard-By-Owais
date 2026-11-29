"use client";
import { useState, useMemo, useEffect, useCallback } from "react";
import { useTableData } from "@/lib/hooks/useTableData";
import { useUser } from "@/lib/hooks/useUser";
import { sortNewestFirst, cn } from "@/lib/utils";
import { Search, Copy, X, Loader2, Check, Ban, RefreshCw, RotateCcw, ShieldAlert } from "lucide-react";
import { disputeMatchesDeposit, type DepositDispute } from "@/lib/disputes";

type Row = Record<string, unknown>;
interface Refund {
  id: string; deposit_key: string; business: string | null; contact_name: string | null; email: string | null;
  amount: string | null; product_id: string | null; deposit_date: string | null; reason: string | null;
  status: string; requested_by: string | null; requested_at: string; decided_by: string | null;
  fanbasis_transaction_id: string | null; error: string | null;
  keep_ppa_fee?: boolean; // refunded, but PPA Billing still charges the service fee (owner, 11/11/2026)
}

// Deposit date lives in `Date`/`f` — mixed ISO timestamps and DD/MM/YYYY.
function parseDepositDate(f: string): Date | null {
  if (!f) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(f)) { const d = new Date(f); return isNaN(d.getTime()) ? null : d; }
  const m = f.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) { const day = +m[1], mon = +m[2], yr = +m[3]; if (mon >= 1 && mon <= 12) return new Date(yr, mon - 1, day); }
  return null;
}
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthLabel = (key: string) => { const [y, m] = key.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }); };
const dateStr = (r: Row) => String(r["Date"] ?? r["f"] ?? r["date"] ?? "");
const depDate = (r: Row) => parseDepositDate(dateStr(r));
const bizNorm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const contactKey = (r: Row) => String(r["Email"] ?? "").trim().toLowerCase() || String(r["Full Name"] ?? "").trim().toLowerCase();
const fmtDate = (f: string) => { const d = parseDepositDate(f); return d ? d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : f; };

// Identity shared with the server (product|email|amount|date) — used to line a
// deposit row up with its refund record without hashing on the client.
const rkey = (product: unknown, email: unknown, amount: unknown, date: unknown) =>
  [product, email, amount, date].map((s) => String(s ?? "").trim().toLowerCase()).join("|");

const STATUS: Record<string, { label: string; cls: string }> = {
  pending:  { label: "Pending approval", cls: "bg-[#fff7ec] text-[#d97706] border-[#fcd9a8]" },
  refunded: { label: "Refunded",         cls: "bg-[#e6f7ee] text-[#15803d] border-[#86efac]" },
  denied:   { label: "Denied",           cls: "bg-[#f1f5f9] text-[#64748b] border-[#e2e8f0]" },
  failed:   { label: "Failed",           cls: "bg-[#fde8ee] text-[#e11d48] border-[#f5c2cf]" },
};

export default function DepositsPage() {
  // Realtime so a deposit landing in the table appears in this tab without a
  // reload; the pull below covers the sheet -> table hop.
  const { data, loading, error, syncing, refetch } = useTableData<Row>({ table: "deposits", realtimeEnabled: true });

  // A deposit can sit in the sheet for up to a minute before the cron picks it
  // up, and whoever is watching this tab is usually watching because they're
  // expecting one. Pull on open and whenever the tab regains focus.
  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      try {
        const r = await fetch("/api/deposits/refresh", { method: "POST" });
        if (r.ok && !cancelled) refetch();
      } catch { /* the cron still runs every minute */ }
    };
    pull();
    const onFocus = () => { if (document.visibilityState === "visible") pull(); };
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [refetch]);
  const { role } = useUser();
  const canRequest = role === "admin" || role === "editor";
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("All");
  const [dupOpen, setDupOpen] = useState(false);

  const [refunds, setRefunds] = useState<Refund[]>([]);
  // Businesses (normalized) where a refund may keep the PPA fee: V3 + pay-per-appointment.
  const [keepFeeBiz, setKeepFeeBiz] = useState<Set<string>>(new Set());
  // Refund id → why keeping the fee must not be used (e.g. the visit is already billed via another deposit).
  const [keepFeeBlocked, setKeepFeeBlocked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [requestFor, setRequestFor] = useState<Row | null>(null);
  const [reason, setReason] = useState("");
  const [banner, setBanner] = useState<string | null>(null);

  const loadRefunds = useCallback(async () => {
    try {
      const r = await fetch("/api/refunds");
      if (r.ok) {
        const j = await r.json();
        setRefunds((j.refunds ?? []) as Refund[]);
        setKeepFeeBiz(new Set((j.keepFeeBiz ?? []) as string[]));
        setKeepFeeBlocked((j.keepFeeBlocked ?? {}) as Record<string, string>);
      }
    } catch { /* ignore */ }
  }, []);
  useEffect(() => { loadRefunds(); }, [loadRefunds]);

  // Open bank disputes (owner, 11/29/2026): not refunded, and can't be — the bank decides.
  const [disputes, setDisputes] = useState<DepositDispute[]>([]);
  const [disputesOpen, setDisputesOpen] = useState(false);
  useEffect(() => {
    fetch("/api/disputes").then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setDisputes((j.disputes ?? []) as DepositDispute[]); }).catch(() => {});
  }, []);
  const disputeFor = useCallback((email: unknown, business: unknown) => disputes.find((d) => disputeMatchesDeposit(d, email, business)), [disputes]);

  const refundByKey = useMemo(() => {
    const m = new Map<string, Refund>();
    for (const rf of refunds) m.set(rkey(rf.product_id, rf.email, rf.amount, rf.deposit_date), rf);
    return m;
  }, [refunds]);
  const queue = useMemo(() => refunds.filter((r) => r.status === "pending" || r.status === "failed"), [refunds]);

  const months = useMemo(() => {
    const set = new Set<string>();
    data.forEach((r) => { const d = depDate(r); if (d) set.add(monthKey(d)); });
    return Array.from(set).sort().reverse();
  }, [data]);

  const filtered = useMemo(() => sortNewestFirst(data.filter((r) => {
    const hay = `${r["Business Name"] ?? r.client_name ?? ""} ${r["Full Name"] ?? ""} ${r["Email"] ?? ""}`.toLowerCase();
    if (search && !hay.includes(search.toLowerCase())) return false;
    if (month !== "All") { const d = depDate(r); if (!d || monthKey(d) !== month) return false; }
    return true;
  })), [data, search, month]);

  // A duplicate is the SAME payment written more than once — same client,
  // same contact, same amount, within 3 days (Make re-fires, fund-release
  // copies). The same person paying again weeks later is a repeat customer,
  // not a duplicate, and no longer lands here (user, 2026-09-16).
  const dups = useMemo(() => {
    const map = new Map<string, { business: string; name: string; email: string; rows: { date: string; t: number }[] }>();
    data.forEach((r) => {
      const c = contactKey(r); if (!c) return;
      const biz = String(r["Business Name"] ?? "").trim(); if (!biz) return;
      const key = biz.toLowerCase().trim() + "|" + c + "|" + String(r["Amount"] ?? "").replace(/[^0-9.]/g, "");
      const e = map.get(key) ?? { business: biz, name: String(r["Full Name"] ?? ""), email: String(r["Email"] ?? ""), rows: [] };
      e.rows.push({ date: dateStr(r), t: depDate(r)?.getTime() ?? 0 });
      map.set(key, e);
    });
    const out: { business: string; name: string; email: string; dates: string[] }[] = [];
    for (const e of map.values()) {
      const rows = e.rows.sort((a, b) => a.t - b.t);
      // Cluster rows that fall within 3 days of the previous one.
      let cluster: typeof rows = [];
      const flush = () => { if (cluster.length > 1) out.push({ business: e.business, name: e.name, email: e.email, dates: cluster.map((x) => x.date) }); cluster = []; };
      for (const r of rows) {
        if (cluster.length && r.t - cluster[cluster.length - 1].t > 3 * 86400_000) flush();
        cluster.push(r);
      }
      flush();
    }
    return out.sort((a, b) => b.dates.length - a.dates.length);
  }, [data]);

  async function submitRequest() {
    if (!requestFor) return;
    const r = requestFor;
    setBusy((b) => new Set(b).add("request"));
    try {
      const res = await fetch("/api/refunds/request", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          business: String(r["Business Name"] ?? ""), contact_name: String(r["Full Name"] ?? ""),
          email: String(r["Email"] ?? ""), amount: String(r["Amount"] ?? ""),
          product_id: String(r["Product ID"] ?? ""), deposit_date: dateStr(r), reason,
        }),
      });
      const j = await res.json();
      if (!res.ok) { setBanner(j.error || "Request failed"); return; }
      setRequestFor(null); setReason(""); setBanner(null); await loadRefunds();
    } finally { setBusy((b) => { const n = new Set(b); n.delete("request"); return n; }); }
  }

  async function decide(id: string, decision: "approve" | "deny", keepPpaFee = false) {
    const rf = refunds.find((x) => x.id === id);
    if (decision === "approve" && keepPpaFee) {
      const ok = window.confirm(
        `Refund ${money(rf?.amount)} to ${rf?.contact_name || rf?.email || "this lead"}, but STILL charge ${rf?.business || "the artist"} the PPA service fee for this appointment?`,
      );
      if (!ok) return;
    }
    // The last try kept the fee: a plain retry would drop it — say so first.
    if (decision === "approve" && !keepPpaFee && rf?.keep_ppa_fee) {
      if (!window.confirm("The last try kept the PPA fee. A normal refund REMOVES this deposit from PPA Billing. Continue?")) return;
    }
    setBusy((b) => new Set(b).add(id));
    try {
      const res = await fetch("/api/refunds/decide", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision, keepPpaFee }),
      });
      const j = await res.json();
      if (!res.ok || j.error) setBanner(j.error || "Action failed");
      else setBanner(null);
      await loadRefunds();
    } finally { setBusy((b) => { const n = new Set(b); n.delete(id); return n; }); }
  }

  // Short, plain reason for a failed refund; the raw text stays behind "details".
  const plainRefundError = (e: string) => {
    const t = e.toLowerCase();
    if (t.includes("declined")) return "the payment company refused it.";
    if (t.includes("already") && t.includes("refund")) return "it looks already refunded.";
    if (/\b(500|502|503|504)\b/.test(t) || t.includes("try again")) return "the payment company had an error. Try again later.";
    return "tap for details.";
  };

  const money = (a: unknown) => { const s = String(a ?? ""); return s ? (s.startsWith("$") ? s : "$" + s) : "—"; };

  return (
    <div className="p-2 sm:p-3 space-y-2">
      {/* Phone (owner 11/29/2026): title + total on row 1, full-width search on
          row 2, month / duplicates on row 3 — nothing overlaps. */}
      <div className="flex items-center flex-wrap gap-2">
        <div className="flex items-center gap-2 order-1">
          <h1 className="text-lg font-semibold text-[#1f3559]">Deposits</h1>
          {/* Live means live — say so, and show when a new one lands. */}
          <span
            title="New deposits appear here automatically — no refresh needed"
            className={cn(
              "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border",
              syncing
                ? "bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df]"
                : "bg-[#e7f6ec] text-[#15803d] border-[#bfe3cd]"
            )}
          >
            <span className={cn("w-1.5 h-1.5 rounded-full", syncing ? "bg-[#0e8f88] animate-ping" : "bg-[#15803d]")} />
            {syncing ? "updating" : "live"}
          </span>
        </div>
        {/* Search + month + duplicates ride on the headline row (owner 10/29/2026: save scrolling). */}
        <div className="flex flex-wrap gap-2 items-center order-3 sm:order-2 w-full sm:w-auto sm:flex-1 min-w-0">
          <div className="relative flex-1 min-w-0 basis-full sm:basis-auto sm:flex-none">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
            <input type="text" placeholder="Search client, name, or email…" value={search} onChange={(e) => setSearch(e.target.value)}
              className="w-full sm:w-auto pl-8 pr-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE]" />
          </div>
          <select value={month} onChange={(e) => setMonth(e.target.value)}
            className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
            <option value="All">All months</option>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
  
          <div className="relative">
            <button onClick={() => setDupOpen((o) => !o)}
              className={cn("flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm border transition-colors",
                dups.length ? "bg-[#fff4ed] border-[#fbcfae] text-[#c2410c] hover:bg-[#ffe9da]" : "bg-white border-[#e4ebf2] text-[#697a91] hover:border-[#cbd5e1]")}>
              <Copy size={14} /> Duplicates
              {dups.length > 0 && <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#ea580c] text-white">{dups.length}</span>}
            </button>
            {dupOpen && (
              <div className="absolute left-0 mt-1.5 z-40 w-[calc(100vw-3rem)] sm:w-[440px] max-h-[440px] overflow-auto rounded-xl border border-[#e4ebf2] bg-white p-3 space-y-2" style={{ boxShadow: "0 10px 30px -8px rgba(0,0,0,0.25)" }}>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#1f3559]">Duplicate deposits ({dups.length})</h3>
                  <button onClick={() => setDupOpen(false)} className="text-[#94a3b8] hover:text-[#1e2a3a]"><X size={15} /></button>
                </div>
                {dups.length === 0 ? <p className="text-xs text-[#8595a8] py-3 text-center">No duplicate deposits 🎉</p> : (
                  <ul className="space-y-1.5">
                    {dups.map((d, i) => (
                      <li key={i} className="rounded-lg border border-[#eef3f8] bg-[#fafcfe] px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-[#1f3559] truncate">{d.name || d.email || "—"}</span>
                          <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-[#fde8d6] text-[#c2410c]">{d.dates.length}×</span>
                        </div>
                        <div className="text-[11px] text-[#697a91] truncate">{d.business}{d.email ? ` · ${d.email}` : ""}</div>
                        <div className="text-[10px] text-[#8595a8] mt-0.5">{d.dates.map(fmtDate).join(" · ")}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 order-2 sm:order-3 ml-auto">
          <button onClick={loadRefunds} className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#f1f5f9] hover:bg-[#e6f7f5] text-[#34568a] border border-[#e4ebf2]"><RefreshCw size={12} /> Refunds</button>
          {role === "admin" && (
            <div className="bg-white rounded-lg px-3 py-1 border border-[#e4ebf2] text-right">
              <p className="text-xs text-[#697a91]">Total deposits{month !== "All" ? ` · ${monthLabel(month)}` : ""}</p>
              <p className="text-[#0e8f88] font-bold text-base leading-tight">{filtered.length.toLocaleString()}</p>
            </div>
          )}
        </div>
      </div>

      {banner && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#fde8ee] border border-[#f5c2cf] text-[#e11d48] text-sm">
          <span>{banner}</span>
          <button onClick={() => setBanner(null)}><X size={14} /></button>
        </div>
      )}

      {/* Open bank disputes — not refunded, and a refund can't go through while one is open. */}
      {disputes.length > 0 && (
        <div className="rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3">
          <button onClick={() => setDisputesOpen((o) => !o)} className="w-full flex items-start gap-2 text-left">
            <ShieldAlert size={16} className="text-[#b45309] mt-0.5 shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-bold text-[#92400e]">{disputes.length} open bank dispute{disputes.length === 1 ? "" : "s"} — not refunded</span>
              <span className="block text-[12px] text-[#92400e]">We can&apos;t refund these while the dispute is open. The client&apos;s bank decides and gives the money back itself. {disputesOpen ? "Hide" : "Show"} list</span>
            </span>
          </button>
          {disputesOpen && (
            <ul className="mt-2 space-y-1">
              {disputes.map((d) => (
                <li key={d.id} className="rounded-lg bg-white border border-[#fef3c7] px-2.5 py-1.5 text-[12px] text-[#1f3559]">
                  <span className="font-semibold">{d.buyer_name || d.buyer_email || "—"}</span>
                  {d.amount != null ? <span className="text-[#0e8f88] font-semibold"> · ${Number(d.amount).toFixed(0)}</span> : null}
                  <span className="text-[#697a91]"> · {String(d.item_title ?? "").split(" - ").slice(1).join(" - ") || d.item_title || "—"}</span>
                  {d.disputed_at ? <span className="text-[#8595a8]"> · opened {new Date(d.disputed_at).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit" })}</span> : null}
                </li>
              ))}
              <li className="pt-1">
                <a href="https://commas.com/dashboard/org_wJZhk7TsGgWU/resolution-center" target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold text-[#b45309] underline">Open disputes on Commas ↗</a>
              </li>
            </ul>
          )}
        </div>
      )}

      {/* Admin approval queue */}
      {role === "admin" && queue.length > 0 && (
        <div className="rounded-xl border border-[#fcd9a8] bg-[#fffdf7] p-3">
          <h2 className="text-sm font-bold text-[#1f3559] mb-2">Refund requests to review ({queue.length})</h2>
          <div className="space-y-1.5">
            {queue.map((rf) => (
              <div key={rf.id} className="flex items-center gap-3 flex-wrap rounded-lg border border-[#f0e4cf] bg-white px-3 py-2">
                <div className="min-w-[180px] flex-1">
                  <div className="text-sm font-semibold text-[#1f3559]">{rf.contact_name || rf.email || "—"} · <span className="text-[#0e8f88]">{money(rf.amount)}</span></div>
                  <div className="text-[11px] text-[#8595a8]">{rf.business || "—"}{rf.email ? ` · ${rf.email}` : ""}</div>
                  <div className="text-[11px] text-[#697a91]">requested by {rf.requested_by || "—"}{rf.reason ? ` · “${rf.reason}”` : ""}</div>
                  {/* Plain words first; the raw payment-company reply is one tap away (owner 11/29/2026). */}
                  {rf.status === "failed" && rf.error && (
                    <details className="text-[11px] text-[#e11d48] mt-0.5">
                      <summary className="cursor-pointer">Refund didn&apos;t go through{rf.keep_ppa_fee ? " (it kept the PPA fee)" : ""}: {plainRefundError(rf.error)}</summary>
                      <div className="mt-1 break-all text-[10px] text-[#8595a8]">{rf.error}</div>
                    </details>
                  )}
                  {/* A "declined" refund almost always means the buyer opened a bank
                      dispute (Shaunta Russell + Jearlyn Dennie, 11/29/2026): a disputed
                      payment can't be refunded — her bank returns the money instead.
                      Link straight to the payment page so the dispute is one tap away. */}
                  {rf.status === "failed" && rf.error && /declined/i.test(rf.error) && (
                    <div className="text-[11px] text-[#92400e] bg-[#fffbeb] border border-[#fde68a] rounded-md px-2 py-1 mt-1">
                      Usually this means the client opened a <b>bank dispute</b>. A disputed payment can&apos;t be refunded — her bank gives the money back instead, so Retry won&apos;t work. Accept or answer the dispute on the payment page, then press Deny here to clear it.
                      {rf.fanbasis_transaction_id && (
                        <> <a href={`https://commas.com/dashboard/org_wJZhk7TsGgWU/transactions/${encodeURIComponent(rf.fanbasis_transaction_id)}`} target="_blank" rel="noopener noreferrer" className="font-semibold underline">Open the payment ↗</a></>
                      )}
                    </div>
                  )}
                  {keepFeeBiz.has(bizNorm(rf.business)) && keepFeeBlocked[rf.id] && <div className="text-[11px] text-[#1d4ed8] mt-0.5">PPA fee: {keepFeeBlocked[rf.id]}</div>}
                </div>
                {/* Buttons stay together on one line under the text on a phone. */}
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button disabled={busy.has(rf.id)} onClick={() => decide(rf.id, "approve")}
                  className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#e6f7ee] hover:bg-[#d5f0e0] text-[#15803d] border border-[#86efac]">
                  {busy.has(rf.id) ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                  {rf.status === "failed" ? "Retry refund" : "Approve & refund"}
                </button>
                {/* V3 pay-per-appointment clients only: refund the lead, still bill the PPA fee (owner, 11/11/2026).
                    Hidden when it would bill one visit twice — the reason shows instead. */}
                {keepFeeBiz.has(bizNorm(rf.business)) && !keepFeeBlocked[rf.id] && (
                  <button disabled={busy.has(rf.id)} onClick={() => decide(rf.id, "approve", true)}
                    title="The lead gets the deposit back, but PPA Billing still charges the artist the service fee for this appointment."
                    className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#eef4ff] hover:bg-[#dfe9ff] text-[#1d4ed8] border border-[#bfd3fe]">
                    {busy.has(rf.id) ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    {rf.status === "failed" ? "Retry · keep PPA fee" : "Refund · keep PPA fee"}
                  </button>
                )}
                <button disabled={busy.has(rf.id)} onClick={() => decide(rf.id, "deny")}
                  className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white hover:bg-[#fde8ee] text-[#e11d48] border border-[#f5c2cf]">
                  <Ban size={12} /> Deny
                </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Deposits table with a Refund column */}
      <div className="rounded-xl border border-[#e4ebf2] bg-white overflow-x-auto sm:overflow-auto">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-[#697a91] py-12 justify-center"><Loader2 size={15} className="animate-spin" /> Loading deposits…</div>
        ) : error ? (
          <div className="py-10 text-center text-[#e11d48] text-sm">{error}</div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-[#8595a8]">No deposits match.</div>
        ) : (
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-[#e4ebf2] bg-[#f8fafc]">
                {/* On a phone only Contact / Amount / Refund are shown — business,
                    date and source ride along inside the Contact cell, so the
                    table fits the screen with no sideways scrolling. */}
                {([["Business", "hidden sm:table-cell"], ["Contact", ""], ["Amount", ""],
                   ["Date", "hidden sm:table-cell"], ["Source", "hidden sm:table-cell"], ["Refund", ""]] as const).map(([h, cls]) => (
                  <th key={h} className={cn("px-2 sm:px-3 py-1.5 text-left text-[10px] font-bold uppercase tracking-wider text-[#697a91] whitespace-nowrap", cls)}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r, i) => {
                const key = rkey(r["Product ID"], r["Email"], r["Amount"], dateStr(r));
                const rf = refundByKey.get(key);
                return (
                  <tr key={i} className={cn("border-b border-[#eef3f8]", i % 2 ? "bg-[#fafcfe]" : "bg-white")}>
                    <td className="hidden sm:table-cell px-3 py-0.5 text-[#1f3559]">{String(r["Business Name"] ?? r.client_name ?? "—")}</td>
                    <td className="px-2 sm:px-3 py-0.5 max-w-[46vw] sm:max-w-none">
                      <div className="text-[#1f3559] truncate">{String(r["Full Name"] ?? "—")}</div>
                      {r["Email"] ? <div className="text-[11px] text-[#8595a8] truncate">{String(r["Email"])}</div> : null}
                      <div className="sm:hidden text-[11px] text-[#8595a8] truncate">
                        {String(r["Business Name"] ?? r.client_name ?? "—")} · {fmtDate(dateStr(r))}
                      </div>
                    </td>
                    <td className="px-2 sm:px-3 py-0.5 font-semibold text-[#0e8f88] whitespace-nowrap">{money(r["Amount"])}</td>
                    <td className="hidden sm:table-cell px-3 py-0.5 text-[#697a91] whitespace-nowrap">{fmtDate(dateStr(r))}</td>
                    <td className="hidden sm:table-cell px-3 py-0.5 text-[#697a91]">{String(r["Source"] ?? "—").replace(/fanbasis/i, "Commas")}</td>
                    <td className="px-2 sm:px-3 py-0.5 whitespace-nowrap">
                      {disputeFor(r["Email"], r["Business Name"] ?? r.client_name) && rf?.status !== "refunded" ? (
                        <span title="Open bank dispute — can't be refunded; the bank returns the money" className="px-2 py-0.5 rounded text-[10px] font-bold border bg-[#fffbeb] text-[#b45309] border-[#fde68a]">Dispute open</span>
                      ) : rf ? (
                        <div className="flex items-center gap-1.5">
                          <span className={cn("px-2 py-0.5 rounded text-[10px] font-bold border", (STATUS[rf.status] ?? STATUS.denied).cls)}>{(STATUS[rf.status] ?? STATUS.denied).label}{rf.status === "refunded" && rf.keep_ppa_fee ? " · fee kept" : ""}</span>
                          {(rf.status === "denied") && canRequest && (
                            <button onClick={() => setRequestFor(r)} className="text-[#8595a8] hover:text-[#0e8f88]" title="Request again"><RotateCcw size={12} /></button>
                          )}
                        </div>
                      ) : canRequest ? (
                        <button onClick={() => setRequestFor(r)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white text-[#e11d48] border border-[#f5c2cf] hover:bg-[#fde8ee]">Refund</button>
                      ) : <span className="text-[#a6b3c4]">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Request confirmation modal */}
      {requestFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => setRequestFor(null)}>
          <div className="bg-white rounded-xl border border-[#e4ebf2] w-full max-w-md p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-[#1f3559]">Request deposit refund</h3>
            <div className="rounded-lg bg-[#f8fafc] border border-[#eef3f8] px-3 py-2 text-sm">
              <div className="font-semibold text-[#1f3559]">{String(requestFor["Full Name"] ?? "—")} · <span className="text-[#0e8f88]">{money(requestFor["Amount"])}</span></div>
              <div className="text-[12px] text-[#697a91]">{String(requestFor["Business Name"] ?? "—")}{requestFor["Email"] ? ` · ${String(requestFor["Email"])}` : ""}</div>
            </div>
            <p className="text-xs text-[#697a91]">This sends an approval request. {role === "admin" ? "As an admin you can approve it in the queue above." : "Nicolas will review and approve it."} The refund runs on Commas only after approval.</p>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#e4ebf2] focus:outline-none focus:border-[#15B7AE]" />
            <div className="flex justify-end gap-2">
              <button onClick={() => { setRequestFor(null); setReason(""); }} className="px-3 py-1.5 text-sm rounded-lg text-[#697a91] hover:bg-[#f1f5f9]">Cancel</button>
              <button onClick={submitRequest} disabled={busy.has("request")}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold rounded-lg bg-[#e11d48] hover:bg-[#c81a40] text-white">
                {busy.has("request") ? <Loader2 size={13} className="animate-spin" /> : null} Send refund request
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
