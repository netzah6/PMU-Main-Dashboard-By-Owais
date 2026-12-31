"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTableData } from "@/lib/hooks/useTableData";
import { useUser } from "@/lib/hooks/useUser";
import { DataTable, Column } from "@/components/ui/DataTable";
import { cn, formatCurrency, formatDate, formatPercent, sortNewestFirst } from "@/lib/utils";
import { Search } from "lucide-react";

const numv = (v: unknown) => {
  const n = parseFloat(String(v ?? "").replace(/[$,]/g, ""));
  return isNaN(n) ? null : n;
};

// Payment source pill colors (match the sheet's color scheme)
function sourceStyle(s: string): { bg: string; text: string } {
  const u = s.toLowerCase();
  if (u === "square") return { bg: "#3f3f46", text: "#ffffff" };
  if (u === "fanbasis") return { bg: "#ffd9d9", text: "#b91c1c" };
  if (u === "paypal") return { bg: "#1d4ed8", text: "#ffffff" };
  if (u === "whop") return { bg: "#b91c1c", text: "#ffffff" };
  return { bg: "#f1f5f9", text: "#64748b" };
}

function Kpi({ label, value, bg }: { label: string; value: string; bg: string }) {
  return (
    <div className="rounded-lg px-3 py-2 text-center border border-black/5" style={{ background: bg }}>
      <p className="text-[10px] font-bold uppercase tracking-wide text-[#1e2a3a]/70">{label}</p>
      <p className="text-sm font-bold text-[#0f1b2d] mt-0.5">{value}</p>
    </div>
  );
}

interface ClientLtv { name: string; signed: string; ltv: number; dep?: Dep }
// Lead deposits we took for this client, minus refunds (owner, 11/25/2026) — /api/ltv/deposits.
type Dep = { deposits: number; refunds: number; count: number; businesses: string[] };
type LiveResp = {
  builtAt: string; cutoff: string; warnings: string[];
  counts: { sheetKept: number; sheetSquare2026Dropped: number; square: number; squareNoName: number };
  rows: Array<Record<string, unknown>>;
  clients: Array<{ name: string; signed: string; ltv: number; payments: number }>;
  total: number; oldTotal: number;
  compare: Array<{ month: string; old: number; real: number }>;
  inputs: { goal?: unknown; adSpent?: unknown };
  ppaStart?: { byName: Record<string, { name: string; since: string; dep?: Dep }>; noPayment: Array<{ name: string; since: string; dep?: Dep }> };
};

export default function LtvPage() {
  const [activeTab, setActiveTab] = useState<"payments" | "summary">("payments");
  // LTV is admin-only — bounce anyone else who reaches this URL directly.
  const { role, loading: roleLoading } = useUser();
  const router = useRouter();
  useEffect(() => {
    if (!roleLoading && role !== "admin") router.replace("/clients");
  }, [roleLoading, role, router]);
  // Real payments (owner 12/28/2026, INBOX #309): sheet history before 2026 +
  // live Square from 01/01/2026 (src/lib/ltv-live.ts). The sheet's Summary
  // still gives the goal inputs and "signed up" names.
  const { data: summary, loading: ls0, error: es0 } = useTableData<Record<string, unknown>>({ table: "ltv_sheet2" });
  const [live, setLive] = useState<LiveResp | null>(null);
  const [liveErr, setLiveErr] = useState<string | null>(null);
  useEffect(() => {
    if (role !== "admin") return;
    fetch("/api/ltv/live").then(async (r) => {
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`);
      setLive(j as LiveResp);
    }).catch((e) => setLiveErr(String(e instanceof Error ? e.message : e)));
  }, [role]);
  const payments = useMemo(() => (live?.rows ?? []) as unknown as Record<string, unknown>[], [live]);
  const lp = !live && !liveErr, ep = liveErr;
  const ls = ls0 || lp, es = es0 || liveErr;
  const [deps, setDeps] = useState<Record<string, Dep>>({});
  useEffect(() => {
    if (role !== "admin") return;
    fetch("/api/ltv/deposits").then((r) => r.json()).then((j) => setDeps(j.byName ?? {})).catch(() => {});
  }, [role]);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("All");
  // Owner 12/28/2026 (INBOX #313): only clients who were pay per appointment from the start.
  const [ppaOnly, setPpaOnly] = useState(false);
  const ppaBy = useMemo(() => live?.ppaStart?.byName ?? {}, [live]);

  // ── Payments: newest first, filter by source + client search ──
  const paymentSources = useMemo(
    () => ["All", ...Array.from(new Set(payments.map((r) => String(r["Source"] ?? "").trim()).filter(Boolean))).sort()],
    [payments]
  );
  const paymentsRows = useMemo(() => {
    let rows = sortNewestFirst(payments);
    if (sourceFilter !== "All") rows = rows.filter((r) => String(r["Source"] ?? "").trim() === sourceFilter);
    if (ppaOnly) rows = rows.filter((r) => !!ppaBy[String(r["Full Name (On Payment)"] ?? "")]);
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter((r) =>
        `${r["Full Name (On Payment)"] ?? ""} ${r["Full Name (When Sign Up)"] ?? ""} ${r["Email"] ?? ""}`.toLowerCase().includes(q)
      );
    }
    return rows;
  }, [payments, search, sourceFilter, ppaOnly, ppaBy]);

  const paymentTotal = useMemo(
    () => paymentsRows.reduce((s, r) => s + (numv(r["Amount"]) ?? 0), 0),
    [paymentsRows]
  );

  const paymentCols = useMemo<Column<Record<string, unknown>>[]>(() => [
    { key: "Date", header: "Date", render: (r) => formatDate(String(r["Date"] ?? "")) },
    { key: "Full Name (On Payment)", header: "Name (On Payment)", render: (r) => <span className="font-medium text-[#1f3559]">{String(r["Full Name (On Payment)"] ?? r["Full Name (When Sign Up)"] ?? "—")}</span> },
    { key: "Email", header: "Email", render: (r) => (r["Email"] ? String(r["Email"]) : <span className="text-[#a6b3c4]">—</span>) },
    { key: "Amount", header: "Amount", render: (r) => <span className="font-semibold text-[#0e8f88]">{formatCurrency(String(r["Amount"] ?? ""))}</span> },
    {
      key: "Source", header: "Source", render: (r) => {
        const s = String(r["Source"] ?? "").trim();
        if (!s) return <span className="text-[#a6b3c4]">—</span>;
        const st = sourceStyle(s);
        return <span className="inline-block px-3 py-0.5 rounded-full text-xs font-semibold" style={{ background: st.bg, color: st.text }}>{s}</span>;
      },
    },
    { key: "Kind", header: "Type", render: (r) => {
      const k = String(r["Kind"] ?? "");
      return k && k !== "Sheet" && k !== "Square" ? <span className="text-xs text-[#34568a]">{k}</span> : <span className="text-[#a6b3c4]">—</span>;
    } },
  ], []);

  // ── Summary KPI aggregates (rows 2 & 4, columns E–J) ──
  const kpis = useMemo(() => {
    const r2: Record<string, unknown> = { ...(summary.find((r) => Number(r._row_number) === 2) ?? {}) };
    const r4: Record<string, unknown> = { ...(summary.find((r) => Number(r._row_number) === 4) ?? {}) };
    // Money boxes come from the real payments; goal + ad spend stay the owner's sheet inputs.
    if (live) {
      const n = live.clients.filter((x) => x.ltv > 0).length;
      const goal = numv(r2["Goal"]), ad = numv(r2["Ad Spent"]);
      r2["Collected"] = live.total;
      r2["Average LTV"] = n ? live.total / n : null;
      r2["Goal %"] = goal ? live.total / goal : null;
      r2["ROI"] = ad ? live.total / ad : null;
      r4["Collected"] = goal != null ? goal - live.total : null;
    }
    const c = (v: unknown) => (numv(v) != null ? formatCurrency(numv(v)!) : "—");
    return [
      { label: "Average LTV", value: c(r2["Average LTV"]), bg: "#ffe2ad" },
      { label: "Collected", value: c(r2["Collected"]), bg: "#5ee65a" },
      { label: "Goal", value: c(r2["Goal"]), bg: "#5fe6ff" },
      { label: "Goal %", value: numv(r2["Goal %"]) != null ? formatPercent(numv(r2["Goal %"])!) : "—", bg: "#ff66e0" },
      { label: "Ad Spent", value: c(r2["Ad Spent"]), bg: "#ffe2ad" },
      { label: "ROI", value: numv(r2["ROI"]) != null ? numv(r2["ROI"])!.toFixed(2) : "—", bg: "#5ee65a" },
      { label: "Real LTV ($250 & Deposits)", value: c(r4["Average LTV"]), bg: "#ffe2ad" },
      { label: "Left", value: c(r4["Collected"]), bg: "#5fe6ff" },
      { label: "Close More", value: numv(r4["Goal"]) != null ? Math.round(numv(r4["Goal"])!).toLocaleString() : "—", bg: "#ff9f1a" },
      { label: "Goal $", value: String(r4["Goal %"] ?? "—"), bg: "#5fe6ff" },
      { label: "Discoveries Goal", value: numv(r4["Ad Spent"]) != null ? String(numv(r4["Ad Spent"])) : "—", bg: "#5fe6ff" },
      { label: "New Clients/mo", value: numv(r4["ROI"]) != null ? String(numv(r4["ROI"])) : "—", bg: "#5fe6ff" },
    ];
  }, [summary, live]);

  const clients = useMemo<ClientLtv[]>(() => {
    const list = (live?.clients ?? [])
      // In the pay-per-appointment group the deposits come from her own business (owner 12/28/2026, INBOX #315).
      .map((c) => ({ name: c.name, signed: c.signed, ltv: Math.round(c.ltv * 100) / 100, dep: ppaOnly ? ppaBy[c.name]?.dep : deps[c.name], since: ppaBy[c.name]?.since }))
      .filter((c) => c.name && !isNaN(c.ltv) && (!ppaOnly || !!c.since));
    // Pay-per-appointment starters with no payment yet still belong in the group, at $0.
    if (ppaOnly) for (const n of live?.ppaStart?.noPayment ?? []) list.push({ name: n.name, signed: "", ltv: 0, dep: n.dep, since: n.since });
    return list.sort((a, b) => b.ltv - a.ltv);
  }, [live, deps, ppaOnly, ppaBy]);

  const filteredClients = useMemo(() => {
    if (!search) return clients;
    const q = search.toLowerCase();
    return clients.filter((c) => `${c.name} ${c.signed}`.toLowerCase().includes(q));
  }, [clients, search]);

  const filteredTotal = useMemo(() => filteredClients.reduce((s, c) => s + c.ltv, 0), [filteredClients]);
  const netDep = (d?: Dep) => (d ? Math.max(0, d.deposits - d.refunds) : 0);
  const filteredDeposits = useMemo(() => filteredClients.reduce((s, c) => s + netDep(c.dep), 0), [filteredClients]);

  const clientCols = useMemo<Column<Record<string, unknown>>[]>(() => [
    { key: "name", header: "Name (On Payment)", render: (r) => <span className="font-medium text-[#1f3559]">{String(r.name)}</span> },
    { key: "signed", header: "Name (Signed Up)", render: (r) => (r.signed ? String(r.signed) : <span className="text-[#a6b3c4]">—</span>) },
    ...(ppaOnly ? [{ key: "since", header: "Pay per appt. since", render: (r: Record<string, unknown>) => (r.since ? `${String(r.since).slice(5)}/${String(r.since).slice(0, 4)}` : "—") }] : []),
    { key: "ltv", header: "Lifetime Value + Deposits", render: (r) => {
      const d = r.dep as Dep | undefined;
      const net = d ? Math.max(0, d.deposits - d.refunds) : 0;
      return (
        <span className="whitespace-nowrap">
          <span className="font-semibold text-[#0e8f88]">{formatCurrency(Number(r.ltv))}</span>
          {d && net > 0 && (
            <span className="text-[#6d28d9] font-semibold cursor-help"
              title={`${d.count} lead deposits ${formatCurrency(d.deposits)}${d.refunds ? ` − refunds ${formatCurrency(d.refunds)}` : ""} = ${formatCurrency(net)}\n${d.businesses.join(", ")}`}>
              {" + "}{formatCurrency(net)}
            </span>
          )}
        </span>
      );
    } },
  ], [ppaOnly]);

  // Hold rendering until the role resolves; non-admins are redirected above.
  if (roleLoading || role !== "admin") return null;

  return (
    <div className="p-3 md:p-4 space-y-3">
      <h1 className="text-lg font-semibold text-[#1f3559]">LTV</h1>
      <div className="flex gap-1 border-b border-[#e4ebf2]">
        {(["payments", "summary"] as const).map((tab) => (
          <button key={tab} onClick={() => { setActiveTab(tab); setSearch(""); setSourceFilter("All"); }}
            className={cn("px-4 py-2.5 text-sm font-medium capitalize transition-colors border-b-2",
              activeTab === tab ? "text-[#0e8f88] border-[#15B7AE]" : "text-[#697a91] border-transparent hover:text-[#1e2a3a]")}>
            {tab}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
          <input type="text" placeholder={activeTab === "summary" ? "Search client…" : "Search client or email…"} value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE]" />
        </div>
        <select value={ppaOnly ? "ppa" : "all"} onChange={(e) => setPpaOnly(e.target.value === "ppa")}
          className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
          <option value="all">All clients</option>
          <option value="ppa">Started as pay per appointment</option>
        </select>
        {activeTab === "payments" && (
          <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}
            className="px-3 py-2 bg-white border border-[#e4ebf2] rounded-lg text-sm text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
            {paymentSources.map((s) => <option key={s} value={s}>{s === "All" ? "All sources" : s}</option>)}
          </select>
        )}
      </div>

      {live && (
        <p className="text-xs text-[#697a91]">
          From 01/01/2026: real Square payments, read live (refunds taken off). Before: the LTV sheet. Lead $50 deposits are not in this list.
          {live.warnings.length > 0 && <span className="text-[#b45309]"> · {live.warnings.join(" · ")}</span>}
        </p>
      )}

      {ppaOnly && (
        <p className="text-xs text-[#34568a]">Started as pay per appointment = the Financing sheet marks her pay per appointment, and no month or payment before that shows the standard program (visit fees do not count). Clients who switched later are left out. Purple = $50 lead deposits we collected for her business, minus refunds; in this view they count in her total. On the main view deposits stay apart.</p>
      )}

      {activeTab === "payments" ? (
        <>
          <div className="flex items-center justify-end">
            <span className="text-xs text-[#697a91]">{paymentsRows.length} payments · total <strong className="text-[#0e8f88]">{formatCurrency(paymentTotal)}</strong></span>
          </div>
          <DataTable columns={paymentCols} data={paymentsRows} loading={lp} error={ep} exportFilename="ltv-payments.csv" emptyMessage="No payments match" />
        </>
      ) : (
        <div className="space-y-3">
          {!ls && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {kpis.map((k) => <Kpi key={k.label} {...k} />)}
            </div>
          )}
          {live && (
            <details className="bg-white border border-[#e4ebf2] rounded-lg">
              <summary className="px-3 py-2 text-sm font-semibold text-[#34568a] cursor-pointer">Old sheet vs real payments, by month</summary>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-[#697a91]"><th className="px-3 py-1">Month</th><th className="px-3 py-1 text-right">Old (sheet)</th><th className="px-3 py-1 text-right">Real</th><th className="px-3 py-1 text-right">Difference</th></tr></thead>
                <tbody>
                  {live.compare.map((m) => (
                    <tr key={m.month} className="border-t border-[#eef2f6]">
                      <td className="px-3 py-1">{m.month.slice(5)}/{m.month.slice(0, 4)}</td>
                      <td className="px-3 py-1 text-right">{formatCurrency(m.old)}</td>
                      <td className="px-3 py-1 text-right font-semibold text-[#0e8f88]">{formatCurrency(m.real)}</td>
                      <td className={cn("px-3 py-1 text-right", m.real - m.old > 0 ? "text-[#0e8f88]" : m.real - m.old < 0 ? "text-[#b42318]" : "text-[#697a91]")}>{m.real - m.old >= 0 ? "+" : "−"}{formatCurrency(Math.abs(m.real - m.old))}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-[#e4ebf2] font-semibold">
                    <td className="px-3 py-1">All time</td>
                    <td className="px-3 py-1 text-right">{formatCurrency(live.oldTotal)}</td>
                    <td className="px-3 py-1 text-right text-[#0e8f88]">{formatCurrency(live.total)}</td>
                    <td className="px-3 py-1 text-right">{live.total - live.oldTotal >= 0 ? "+" : "−"}{formatCurrency(Math.abs(live.total - live.oldTotal))}</td>
                  </tr>
                </tbody>
              </table>
            </details>
          )}
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#34568a]">Client Lifetime Value</h2>
            <span className="text-xs text-[#697a91]">{filteredClients.length} clients · total <strong className="text-[#0e8f88]">{formatCurrency(filteredTotal)}</strong>{ppaOnly && <> <strong className="text-[#6d28d9]">+ {formatCurrency(filteredDeposits)} deposits</strong> = <strong className="text-[#1f3559]">{formatCurrency(filteredTotal + filteredDeposits)}</strong></>}{ppaOnly && filteredClients.length > 0 && <> · average <strong className="text-[#1f3559]">{formatCurrency((filteredTotal + filteredDeposits) / filteredClients.length)}</strong></>}</span>
          </div>
          <DataTable columns={clientCols} data={filteredClients as unknown as Record<string, unknown>[]} loading={ls} error={es} exportFilename="ltv-summary.csv" emptyMessage="No client LTV data" />
        </div>
      )}
    </div>
  );
}
