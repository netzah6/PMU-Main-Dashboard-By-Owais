"use client";
import { NOT_INTERESTED_TIP, isNotInterested, versionLabel, versionStyle } from "@/lib/version-style";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTableData } from "@/lib/hooks/useTableData";
import { usePayments, lookupPayment, programOf } from "@/lib/hooks/usePayments";
import { createClient } from "@/lib/supabase/client";
import { formatDate, cn } from "@/lib/utils";
import { decliningTone } from "@/lib/declining-tone";
import { buildDateIndex, dateLabel, dateShort, msFromIndex } from "@/lib/report-dates";
import { Search, Sparkles, Loader2 } from "lucide-react";
import { toast } from "sonner";

// ── helpers ──────────────────────────────────────────────────────────────────
type RefundLite = {
  status: string; business: string | null; product_id: string | null; email: string | null; amount: string | null;
  deposit_date: string | null; decided_at: string | null; requested_at: string | null;
};
// The deposit identity the Deposits tab and the refund request use
// (product|email|amount|date) plus the business: one payment can sit on two
// businesses' rows (a routing duplicate — Candi Patschke, 27/06/2026, on both
// Inkredible Glow and The Boujee Ink Studio), and the refund only belongs to
// the one it was issued for.
const bizNorm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const rkey = (business: unknown, product: unknown, email: unknown, amount: unknown, date: unknown) =>
  [bizNorm(business), ...[product, email, amount, date].map((v) => String(v ?? "").trim().toLowerCase())].join("|");
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = parseFloat(String(v).replace(/[$,%]/g, ""));
  return isNaN(n) ? null : n;
};
// performance_tracking dates are mostly MM/DD/YYYY, but a real share of rows
// were typed DD/MM/YYYY (the sheet accepts both). Used for one-off fields like
// "Last Strategy?" where there is no sequence to lean on.
function parseMs(s: string): number {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const a = +m[1], b = +m[2], y = +m[3];
    const month = a > 12 ? b : a, day = a > 12 ? a : b;
    const dt = new Date(y, month - 1, day);
    return isNaN(dt.getTime()) ? 0 : dt.getTime();
  }
  const dt = new Date(s);
  return isNaN(dt.getTime()) ? 0 : dt.getTime();
}

// Render a secondary date (Last Strategy) the same way the Date column decided
// to render that exact string; fall back to the old parser when unseen.
function strategyLabel(index: Map<string, number>, raw: string): string {
  const s = raw.trim();
  if (!s) return "—";
  const ms = msFromIndex(index, s);
  return isNaN(ms) ? formatDate(s, true) : dateLabel(ms);
}

function onState(v: unknown): boolean | null {
  const u = String(v ?? "").trim().toUpperCase();
  if (!u || u === "-" || u === "—") return null;
  if (["YES", "Y", "TRUE", "1", "ORGANIZED", "ORGANISED", "DONE"].includes(u)) return true;
  if (["NOT", "NO", "N", "FALSE", "0"].includes(u)) return false;
  return null;
}

/** Name → value lookup that survives accents, case, stray "\r" and extra
 *  words: "Monique García" (Reports sheet) finds "Monique Garcia" (Clients /
 *  ad budgets). Exact match first; then a word match, used only when exactly
 *  ONE name matches — so a short name like "Erin" never grabs a stranger. */
function nameLookup<T>(pairs: Array<[string, T]>): (name: string) => T | undefined {
  const plain = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
  const words = (x: string) => plain(x).split(/[^\p{L}\p{N}']+/u).filter((t) => t.length > 1);
  const exact = new Map<string, T>();
  const entries: { tokens: string[]; v: T }[] = [];
  for (const [n, v] of pairs) {
    const k = plain(n);
    if (!k) continue;
    if (!exact.has(k)) exact.set(k, v);
    entries.push({ tokens: words(n), v });
  }
  return (name: string) => {
    const hit = exact.get(plain(name));
    if (hit !== undefined) return hit;
    const toks = words(name);
    if (!toks.length) return undefined;
    const found = entries.filter((e) => e.tokens.length > 0 &&
      (toks.every((t) => e.tokens.includes(t)) || e.tokens.every((t) => toks.includes(t))));
    return found.length === 1 ? found[0].v : undefined;
  };
}

interface Report {
  // `date` is the raw sheet string (written back verbatim on save); `label` is
  // the resolved date actually shown, so an ambiguous D/M row can't read as M/D.
  date: string; label: string; short: string; ms: number; raw: Record<string, unknown>;
  leads: number | null; booking: number | null; sessions: number | null; declining: number | null;
}

// Canonical "Action" options — mirrors the "Dropdown" tab column C on the sheet
// (the Action data-validation source). Keep these EXACT, including the trailing
// space on "Give a Call ☎️ ", so saved values match the sheet's dropdown.
// AI suggestions reuse the same strings so the emoji matches exactly.
const ACTION_OPTIONS = [
  "GMB ⭐️",
  "Check In 🤩",
  "Strategy call 🧠",
  "Fantastic Path 🎉",
  "Text Blast 💬",
  "Roleplay 🗣️",
  "Give a Call ☎️ ",
  "Increase Budget 💰",
  "No Action ⛔️",
  "Send Video 📹",
  "Power PMU Arrtist 🙋🏻‍♀️",
  "Offer switch to V3 🔵",
  "Offer switch to V2.3 🟣",
  "Drop Price 🏷️",
];
const ACTION_INCREASE_BUDGET = "Increase Budget 💰";
const ACTION_GMB = "GMB ⭐️";
const ACTION_STRATEGY_CALL = "Strategy call 🧠";
const ACTION_OFFER_V3 = "Offer switch to V3 🔵";
const ACTION_OFFER_V23 = "Offer switch to V2.3 🟣";

// "Nice" axis scale → a round max with ~5 even ticks
function niceScale(max: number): { max: number; step: number } {
  if (max <= 0) return { max: 1, step: 1 };
  const rough = max / 5;
  const p = Math.pow(10, Math.floor(Math.log10(rough)));
  const f = rough / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  return { max: Math.ceil(max / step) * step, step };
}
// ── SVG area chart: Y-axis scale + gridlines, X-axis dates, line + area + dots ─
function AreaChart({ values, dates, color, yFmt }: {
  values: number[]; dates: string[]; color: string; yFmt: (v: number) => string;
}) {
  const W = 380, H = 200, mL = 38, mR = 14, mT = 12, mB = 26;
  const plotW = W - mL - mR, plotH = H - mT - mB;
  const vals = values.map((v) => (isNaN(v) ? 0 : v));
  if (!vals.length) return <div className="h-52" />;
  const { max, step } = niceScale(Math.max(...vals, 1));
  const n = vals.length;
  const X = (i: number) => (n <= 1 ? mL + plotW / 2 : mL + (i * plotW) / (n - 1));
  const Y = (v: number) => mT + plotH - (v / max) * plotH;
  const line = vals.map((v, i) => `${X(i)},${Y(v)}`);
  const path = "M" + line.join(" L");
  const area = `${path} L${X(n - 1)},${mT + plotH} L${X(0)},${mT + plotH} Z`;
  const ticks: number[] = [];
  for (let t = 0; t <= max + 1e-9; t += step) ticks.push(t);
  const want = Math.min(5, n);
  const xIdx = want <= 1 ? [0] : Array.from({ length: want }, (_, k) => Math.round((k * (n - 1)) / (want - 1)));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 168 }}>
      {ticks.map((t, k) => (
        <g key={k}>
          <line x1={mL} x2={W - mR} y1={Y(t)} y2={Y(t)} stroke="#eef3f8" strokeWidth={1} />
          <text x={mL - 5} y={Y(t) + 4} textAnchor="end" fontSize={12} fill="#8595a8">{yFmt(t)}</text>
        </g>
      ))}
      <path d={area} fill={color} opacity={0.14} />
      <path d={path} fill="none" stroke={color} strokeWidth={2.6} />
      {vals.map((v, i) => <circle key={i} cx={X(i)} cy={Y(v)} r={3.5} fill="#ffffff" stroke={color} strokeWidth={2} />)}
      {xIdx.map((i) => (
        <text key={i} x={X(i)} y={H - 8} textAnchor="middle" fontSize={10.5} fill="#697a91">{dates[i] ?? ""}</text>
      ))}
    </svg>
  );
}

// ── behaviour & context row definitions ──────────────────────────────────────
const BEHAVIOURS: { label: string; key: string }[] = [
  { label: "Happy?", key: "Happy?" },
  { label: "Deposits?", key: "Deposits?" },
  { label: "Dashboard Organised", key: "Dashboard Organized?" },
  { label: "Called 2x in a Row", key: "Call 2X In a Row?" },
  { label: "Called within 24h", key: "Call In 24/H?" },
  { label: "Called 5–7 PM", key: "5-7 PM?" },
  { label: "3x Follow-ups", key: "3X Follow Ups?" },
  { label: "Price Discussed", key: "What’s the price?" },
  { label: "Follows Script", key: "Follow Script?" },
];

export default function ReportsPage() {
  const { data, loading, refetch } = useTableData<Record<string, unknown>>({ table: "performance_tracking" });
  const { data: rawClients } = useTableData<Record<string, unknown>>({ table: "clients_master" });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"az" | "leads" | "growth">("az");
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Mobile-only: whether the user has tapped into a report (list → detail flow).
  const [mobilePicked, setMobilePicked] = useState(false);
  /* Fresh start (owner 11/18/2026): a returning client on a new sub-account,
     or one who moved to Pay Per Appointment, only counts from that day on —
     older reports, deposits and leads are left out (admins can show them). */
  const [starts, setStarts] = useState<Record<string, FreshStart>>({});
  const [isAdmin, setIsAdmin] = useState(false);
  const [showOld, setShowOld] = useState(false);
  // A client with no report yet, picked from the client list (＋ New client).
  const [extraName, setExtraName] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    fetch("/api/reports/fresh-start").then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j?.starts) setStarts(j.starts);
      setIsAdmin(!!j?.isAdmin);
    }).catch(() => { /* no fresh starts → everything shows as before */ });
  }, []);
  const startInfo = useMemo(() => {
    const look = nameLookup(Object.entries(starts));
    return (name: string): { ms: number; label: string } | null => {
      const v = look(name);
      const d = typeof v === "string" ? v : v?.date;
      const m = d ? d.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
      if (!m) return null;
      return { ms: new Date(+m[1], +m[2] - 1, +m[3]).getTime(), label: (typeof v === "object" && v?.label?.trim()) || "Fresh start" };
    };
  }, [starts]);
  const saveStart = useCallback(async (name: string, date: string | null, label?: string) => {
    const res = await fetch("/api/reports/fresh-start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, date, label }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.success) { toast.error(`Couldn't save: ${j.error || "failed"}`); return; }
    setStarts(j.starts);
    toast.success(date ? "Fresh start saved" : "Fresh start removed");
  }, []);

  // local optimistic overrides for the editable Action column, keyed by sheet row
  const [actionEdits, setActionEdits] = useState<Record<number, string>>({});

  // client name → Version (from clients_master). Report names don't always
  // equal "Owner Full Name" exactly, so resolve by owner name, then business
  // name, then name-token overlap.
  const versionMap = useMemo(() => {
    const m = new Map<string, string>();
    const entries: { tokens: string[]; version: string }[] = [];
    rawClients.forEach((c) => {
      const v = String(c["Version"] ?? "").trim();
      if (!v) return;
      const owner = String(c["Owner Full Name"] ?? "").trim().toLowerCase();
      const biz = String(c["Business Name"] ?? "").trim().toLowerCase();
      if (owner) m.set(owner, v);
      if (biz && !m.has(biz)) m.set(biz, v);
      if (owner) entries.push({ tokens: owner.split(/\s+/).filter((t) => t.length > 1), version: v });
    });
    return {
      get(name: string): string {
        const k = name.trim().toLowerCase();
        const exact = m.get(k);
        if (exact) return exact;
        const tokens = k.split(/\s+/).filter((t) => t.length > 1);
        if (!tokens.length) return "";
        const hit = entries.find((e) =>
          tokens.every((t) => e.tokens.includes(t)) || e.tokens.every((t) => tokens.includes(t)));
        return hit?.version ?? "";
      },
    };
  }, [rawClients]);

  // client name → Google My Business active? (clients_master "GMB" = "true"/"false")
  // Same checkbox as the Clients tab's onboarding "GMB" step.
  const gmbOf = useMemo(() => nameLookup(rawClients.map((c) => [
    String(c["Owner Full Name"] ?? ""),
    ["true", "yes", "1"].includes(String(c["GMB"] ?? "").trim().toLowerCase()),
  ] as [string, boolean])), [rawClients]);

  // client name → Business Name (from clients_master, matched on Owner Full Name)
  const businessMap = useMemo(() => {
    const m = new Map<string, string>();
    rawClients.forEach((c) => {
      const owner = String(c["Owner Full Name"] ?? "").trim().toLowerCase();
      const biz = String(c["Business Name"] ?? "").trim();
      if (owner && biz) m.set(owner, biz);
    });
    return m;
  }, [rawClients]);

  // client name → daily budget + ad spend (performance_overview, one row per owner)
  const [aiOpen, setAiOpen] = useState(false);
  const [budgetPairs, setBudgetPairs] = useState<Array<[string, number]>>([]);
  const budgetOf = useMemo(() => nameLookup(budgetPairs), [budgetPairs]);
  useEffect(() => {
    const supabase = createClient();
    supabase.from("performance_overview").select("owner_name, daily_budget").then(({ data }) => {
      const out: Array<[string, number]> = [];
      (data ?? []).forEach((r) => {
        const row = r as { owner_name?: string; daily_budget?: unknown };
        const b = row.daily_budget == null ? NaN : Number(row.daily_budget);
        if (row.owner_name && !isNaN(b)) out.push([row.owner_name, b]);
      });
      setBudgetPairs(out);
    });
  }, []);

  // Billing program (PPS vs Standard) from the financing-sheet snapshot.
  const payments = usePayments();

  // Write an edited Action (col T) back to Supabase + the "Add Data - Tracking" sheet.
  const saveAction = useCallback(async (rowNumber: number, raw: Record<string, unknown>, value: string) => {
    const { _supabase_id, _row_number, ...rest } = raw;
    void _supabase_id; void _row_number;
    const res = await fetch("/api/sync/performance_tracking", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rowNumber, rowData: { ...rest, Action: value }, columns: ["Action"] }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) throw new Error(json.error || "save failed");
    setActionEdits((m) => ({ ...m, [rowNumber]: value }));
    toast.success(json.sheetsUpdated ? "Action saved & synced to the sheet" : "Action saved");
    refetch();
  }, [refetch]);

  // One agreed reading per date STRING, decided from every client at once --
  // the sheet files one row per client on a shared reporting day, so the same
  // string must render as the same day on every client's tab. Reused by every
  // other date on the page (e.g. "Last Strategy?") so one literal never renders
  // two ways a few pixels apart.
  const dateIndex = useMemo(() => {
    const byClient = new Map<string, string[]>();
    data.forEach((r) => {
      const name = String(r["Name"] ?? "").trim();
      const date = String(r["Date"] ?? "").trim();
      if (!name || !date) return;
      const list = byClient.get(name);
      if (list) list.push(date); else byClient.set(name, [date]);
    });
    return buildDateIndex(Array.from(byClient.values()));
  }, [data]);

  // Owner-name → Business Name with the same token-overlap tolerance as
  // versionMap: report names don't always equal the master sheet's owner
  // exactly ("Irma Contella" vs "Irma Contella (Robert)"). Accents are
  // dropped and words split on punctuation, so "Monique García" finds
  // "Monique Garcia" and "Stephany Wiltse" finds "Dean Wiltse (Stephany
  // Wiltse)" — the bracket used to stay glued to the word and never match.
  const bizResolve = useMemo(() => {
    const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
    const words = (s: string) => plain(s).split(/[^\p{L}\p{N}']+/u).filter((t) => t.length > 1);
    const m = new Map<string, string>();
    const entries: { tokens: string[]; biz: string }[] = [];
    rawClients.forEach((c) => {
      const biz = String(c["Business Name"] ?? "").trim();
      if (!biz) return;
      const owner = String(c["Owner Full Name"] ?? "");
      if (!plain(owner)) return;
      const had = m.get(plain(owner));
      if (!had || biz.length > had.length) m.set(plain(owner), biz);
      entries.push({ tokens: words(owner), biz });
    });
    return (name: string): string => {
      const exact = m.get(plain(name));
      if (exact) return exact;
      const tokens = words(name);
      if (!tokens.length) return "";
      const hit = entries.find((e) =>
        tokens.every((t) => e.tokens.includes(t)) || e.tokens.every((t) => tokens.includes(t)));
      return hit?.biz ?? "";
    };
  }, [rawClients]);

  // group reports by client
  const clients = useMemo(() => {
    // useTableData returns rows already ordered by sheet_row, and that order is
    // what resolveDates() leans on to read the ambiguous dates — so group
    // without re-ordering, resolve per client, and only then sort by date.
    const map = new Map<string, Report[]>();
    const bizNames = new Map<string, { key: string; toks: string[] }[]>();
    data.forEach((r) => {
      const name = String(r["Name"] ?? "").trim();
      const date = String(r["Date"] ?? "").trim();
      if (!name || !date) return;
      const rep: Report = {
        date, label: date, short: date, ms: NaN, raw: r,
        leads: num(r["Total Leads"]), booking: num(r["Booking %"]),
        sessions: num(r["Sessions Done?"]), declining: num(r["Declining %"]),
      };
      // One client, one history: a coach renaming the client on the sheet
      // ("Stephany Wiltse" → "Dean Wiltse (Stephany Wiltse)") used to split
      // the reports into two clients, so group by the business they resolve to.
      // Only names sharing a word merge, so two people filed under one
      // business (Jennifer Darling / Donna Stodola on the agency) stay apart.
      const toks = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}']+/u).filter((t) => t.length > 1);
      const biz = bizResolve(name).toLowerCase();
      let key = `name:${name.toLowerCase()}`;
      if (biz) {
        const peers = bizNames.get(biz) ?? bizNames.set(biz, []).get(biz)!;
        const hit = peers.find((p) => p.toks.some((t) => toks.includes(t)));
        if (hit) key = hit.key; else peers.push({ key, toks });
      }
      (map.get(key) ?? map.set(key, []).get(key)!).push(rep);
    });
    type Client = { name: string; reports: Report[]; oldReports: Report[]; leadsTotal: number; sessionsTotal: number; bookingRate: number; count: number; growth: number; last: Report | null; hiddenOld: number; startMs: number | null; startLabel: string };
    const out: Client[] = Array.from(map.values()).map((all): Client => {
      let reps = all;
      reps.forEach((r) => {
        const ms = dateIndex.get(r.date) ?? NaN;
        r.ms = ms;
        r.label = isNaN(ms) ? r.date : dateLabel(ms);
        r.short = isNaN(ms) ? r.date : dateShort(ms);
      });
      // A date we could not read at all keeps its sheet position rather than
      // being dumped at the front (the old parse returned 0 = Jan 1970).
      reps.forEach((r, i) => { if (isNaN(r.ms)) r.ms = i > 0 ? reps[i - 1].ms : 0; });
      reps.sort((a, b) => a.ms - b.ms);
      const name = String(reps[reps.length - 1].raw["Name"] ?? "").trim();
      // Fresh start: reports from before that day belong to the old account / program.
      const si = startInfo(name);
      const startMs = si?.ms ?? null;
      // Old reports stay on the sheet and in the table (before a divider);
      // charts, totals and the live numbers only use the ones from the fresh start.
      // A report is new only if it is dated on/after the fresh start AND sits
      // below every older report on the sheet: old blocks carry year typos
      // (Sharmila's 2024 block has "10/24/2026"), which must stay old.
      // 12/02/2026 (Jessica Mosher): a typo row can also sit at the END of the
      // old block ("9/27/2026" right after her 10/9/2024 row), so every row
      // touching the old block on the sheet (≤ 2 rows apart) is old too.
      const rowOf = (r: Report) => Number(r.raw["_row_number"] ?? r.raw["row_number"]) || 0;
      const oldRows = new Set(startMs == null ? [] : reps.filter((r) => r.ms < startMs).map(rowOf).filter((n) => n > 0));
      for (let grew = oldRows.size > 0; grew;) {
        grew = false;
        for (const r of reps) {
          const n = rowOf(r);
          if (n > 0 && !oldRows.has(n) && [...oldRows].some((o) => Math.abs(o - n) <= 2)) { oldRows.add(n); grew = true; }
        }
      }
      const lastOldRow = oldRows.size ? Math.max(...oldRows) : 0;
      const isOld = (r: Report) => startMs != null && (r.ms < startMs || oldRows.has(rowOf(r)) || rowOf(r) <= lastOldRow);
      const oldReports = startMs != null && !showOld ? reps.filter(isOld) : [];
      const hiddenOld = oldReports.length;
      if (hiddenOld) reps = reps.filter((r) => !isOld(r));
      const first = reps[0] as Report | undefined, last = (reps[reps.length - 1] ?? null) as Report | null;
      // "amount we got" = highest recorded value (the latest report can reset to 0)
      const leadsTotal = Math.max(0, ...reps.map((r) => r.leads ?? 0));
      const sessionsTotal = Math.max(0, ...reps.map((r) => r.sessions ?? 0));
      const bvals = reps.map((r) => r.booking).filter((b): b is number => b != null);
      const bookingRate = bvals.length ? (bvals.reduce((s, b) => s + b, 0) / bvals.length) * 100 : 0;
      const growth = first?.leads && last?.leads != null ? ((last.leads - first.leads) / first.leads) * 100 : 0;
      return { name, reports: reps, oldReports, leadsTotal, sessionsTotal, bookingRate, count: reps.length, growth, last, hiddenOld, startMs, startLabel: si?.label ?? "Fresh start" };
    });
    // A client picked with ＋ New client (no report on the sheet yet).
    const plainName = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
    if (extraName && !out.some((c) => plainName(c.name) === plainName(extraName))) {
      const si = startInfo(extraName);
      out.push({ name: extraName, reports: [], oldReports: [], leadsTotal: 0, sessionsTotal: 0, bookingRate: 0, count: 0, growth: 0, last: null, hiddenOld: 0, startMs: si?.ms ?? null, startLabel: si?.label ?? "Fresh start" });
    }
    return out;
  }, [data, dateIndex, bizResolve, startInfo, showOld, extraName]);

  const listed = useMemo(() => {
    let list = clients;
    // Search finds a client by her name or her studio's business name (owner 12/16/2026).
    if (search) { const q = search.toLowerCase(); list = list.filter((c) => c.name.toLowerCase().includes(q) || bizResolve(c.name).toLowerCase().includes(q)); }
    const sorted = [...list];
    if (sort === "az") sorted.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "leads") sorted.sort((a, b) => b.leadsTotal - a.leadsTotal);
    else sorted.sort((a, b) => b.growth - a.growth);
    return sorted;
  }, [clients, search, sort, bizResolve]);

  const current = useMemo(() => clients.find((c) => c.name === selected) ?? listed[0], [clients, listed, selected]);
  // Clients on the Clients sheet with no report yet (for ＋ New client).
  const newClientOptions = useMemo(() => {
    const plain = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
    const have = new Set(clients.filter((c) => c.count > 0 || c.hiddenOld > 0).map((c) => plain(c.name)));
    const seen = new Set<string>();
    const out: string[] = [];
    rawClients.forEach((c) => {
      const o = String(c["Owner Full Name"] ?? "").trim();
      if (!o || have.has(plain(o)) || seen.has(plain(o))) return;
      seen.add(plain(o)); out.push(o);
    });
    return out.sort((a, b) => a.localeCompare(b));
  }, [clients, rawClients]);
  const reps = current?.reports ?? [];

  // business name (lowercased) → its deposits, from the real Deposits sheet —
  // the tracking sheet has no deposit counts, so the chart uses actual
  // collected deposits matched by the client's Business Name. Loaded through
  // useTableData, which pages past Supabase's 1,000-row cap: the old one-shot
  // select silently dropped every row after the first 1,000, so recent
  // deposits went missing (INKredible Body Art showed 1 of 5, 2026-09-30).
  const { data: depositRows } = useTableData<Record<string, unknown>>({ table: "deposits" });
  // Executed refunds by deposit identity → when the money went back. A
  // refunded deposit leaves the running total from that day on.
  const [refundedAt, setRefundedAt] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    fetch("/api/refunds").then((r) => (r.ok ? r.json() : null)).then((j) => {
      const m = new Map<string, number>();
      for (const rf of ((j?.refunds ?? []) as RefundLite[])) {
        if (rf.status !== "refunded") continue;
        m.set(rkey(rf.business, rf.product_id, rf.email, rf.amount, rf.deposit_date), Date.parse(rf.decided_at ?? rf.requested_at ?? ""));
      }
      setRefundedAt(m);
    }).catch(() => { /* no refund data → the chart shows deposits as taken */ });
  }, []);
  const depositsByBiz = useMemo(() => {
    const m = new Map<string, { at: number; refundedAt: number | null }[]>();
    depositRows.forEach((d) => {
      const biz = String(d["Business Name"] ?? "").trim().toLowerCase();
      const raw = String(d["Date"] ?? "").trim();
      if (!biz || !raw) return;
      // Two formats live in Date: DD/MM/YYYY (swap if the month slot is >12)
      // and, for everything up to late May 2026, an ISO timestamp — 345 rows
      // the chart used to skip, so older deposits never counted.
      let at = NaN;
      if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) at = new Date(raw).getTime();
      else {
        const ds = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (!ds) return;
        let day = +ds[1], mon = +ds[2];
        if (mon > 12) { const t = day; day = mon; mon = t; }
        at = new Date(+ds[3], mon - 1, day).getTime();
      }
      if (isNaN(at)) return;
      const back = refundedAt.get(rkey(d["Business Name"], d["Product ID"], d["Email"], d["Amount"], d["Date"]));
      // A refund with no readable date still counts — from the deposit's own day.
      const entry = { at, refundedAt: back === undefined ? null : isNaN(back) ? at : back };
      (m.get(biz) ?? m.set(biz, []).get(biz)!).push(entry);
    });
    m.forEach((arr) => arr.sort((a, b) => a.at - b.at));
    return m;
  }, [depositRows, refundedAt]);

  // Deposits kept at each report date for the selected client: taken by then,
  // minus any refunded by then.
  const depositCum = useMemo(() => {
    if (!current) return [] as number[];
    const biz = bizResolve(current.name).trim().toLowerCase();
    const from = showOld ? null : current.startMs;
    const deps = (depositsByBiz.get(biz) ?? []).filter((d) => from == null || d.at >= from);
    return current.reports.map((r) => {
      const end = r.ms + 86399999;
      return deps.filter((d) => d.at <= end && !(d.refundedAt != null && d.refundedAt <= end)).length;
    });
  }, [current, bizResolve, depositsByBiz, showOld]);
  // Business Name (lowercased) → owner key as GHL lead status files it.
  const ownerByBiz = useMemo(() => {
    const m = new Map<string, string>();
    rawClients.forEach((c) => {
      const biz = String(c["Business Name"] ?? "").trim().toLowerCase();
      const owner = String(c["Owner Full Name"] ?? "").trim().toLowerCase();
      if (biz && owner && !m.has(biz)) m.set(biz, owner);
    });
    return m;
  }, [rawClients]);

  // "Today" point on the charts: coach reports stop at their last date, but
  // the charts should show where the client is now. Leads / sessions = the
  // last report's totals + what came in since (Leads sheet rows by unique
  // phone; GHL contacts added since that booked). Deposits = kept today.
  const [live, setLive] = useState<{ key: string; leads: number; sessions: number } | null>(null);
  useEffect(() => {
    const last = current?.reports[current.reports.length - 1];
    const biz = current ? bizResolve(current.name) : "";
    if (!current || (last && isNaN(last.ms)) || !biz) { setLive(null); return; }
    const owner = ownerByBiz.get(biz.toLowerCase()) ?? "";
    // After the last report's day; with no report, from the fresh start (or all time).
    const from = showOld ? null : current.startMs;
    const after = last ? last.ms + 86399999 : from != null ? from - 1 : -Infinity;
    const dmy = (v: unknown) => {
      const m = String(v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      return m ? new Date(+m[3], +m[2] - 1, +m[1]).getTime() : NaN;
    };
    let dead = false;
    (async () => {
      const supabase = createClient();
      const phones = new Set<string>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("leads_master").select("data")
          .contains("data", { "Business Name": biz }).range(from, from + 999);
        if (error) throw error;
        (data ?? []).forEach((r) => {
          const d = (r as { data: Record<string, unknown> }).data;
          const at = dmy(d["col_6"] ?? d["Date"]);
          if (last ? at > after : (after === -Infinity || at > after)) phones.add(String(d["Phone Number"] ?? d["Full Name"] ?? ""));
        });
        if (!data || data.length < 1000) break;
      }
      let booked = 0;
      if (owner) {
        let q = supabase.from("ghl_lead_status").select("id", { count: "exact", head: true })
          .eq("owner_key", owner).eq("booked", true);
        if (after !== -Infinity) q = q.gt("date_added", new Date(after).toISOString());
        const { count, error } = await q;
        if (error) throw error;
        booked = count ?? 0;
      }
      if (!dead) setLive({ key: current.name, leads: (last?.leads ?? 0) + phones.size, sessions: (last?.sessions ?? 0) + booked });
    })().catch(() => { if (!dead) setLive(null); });
    return () => { dead = true; };
  }, [current, bizResolve, ownerByBiz, showOld]);
  const liveNow = live && current && live.key === current.name ? live : null;
  const depositsNow = useMemo(() => {
    if (!current) return 0;
    const from = showOld ? null : current.startMs;
    const deps = depositsByBiz.get(bizResolve(current.name).trim().toLowerCase()) ?? [];
    return deps.filter((d) => d.refundedAt == null && (from == null || d.at >= from)).length;
  }, [current, bizResolve, depositsByBiz, showOld]);
  const repDates = reps.map((r) => r.short);
  const tableReps = useMemo(() => [...(current?.oldReports ?? []), ...(current?.reports ?? [])], [current]);
  const divAt = current?.oldReports.length ?? 0;
  const todayDates = [...repDates, "Today"];
  const showToday = reps.length > 0;
  const payRow = useMemo(() => (current ? lookupPayment(payments, current.name) : null), [current, payments]);
  const gmbActive = current ? gmbOf(current.name) === true : false;
  const dailyBudget = current ? budgetOf(current.name) ?? null : null;

  // ── AI suggestions (rule-based) — each is one of the canonical Action options ──
  const suggestions = useMemo(() => {
    const out: { option: string; accent: string; body: string }[] = [];
    if (!current) return out;
    const rr = current.reports;
    // Rule 1: booking rate up across 3 consecutive reports → Increase Budget 💰
    if (rr.length >= 3) {
      const [a, b, c] = rr.slice(-3).map((r) => r.booking);
      if (a != null && b != null && c != null && b > a && c > b) {
        out.push({
          option: ACTION_INCREASE_BUDGET,
          accent: "#16a34a",
          body: `Booking rate climbed three reports in a row (${(a * 100).toFixed(1)}% → ${(b * 100).toFixed(1)}% → ${(c * 100).toFixed(1)}%). Scale the budget while conversion is rising.`,
        });
      }
    }
    // Rule 2: from the 2nd report onward, suggest GMB ⭐️ if it isn't active yet
    if (rr.length >= 2 && !gmbActive) {
      out.push({
        option: ACTION_GMB,
        accent: "#eab308",
        body: "Google My Business isn't active yet. Turning it on early (by the 2nd report) adds a strong local-trust and review source.",
      });
    }
    // Rule 3: early on (first 3 reports), touch base monthly — suggest a strategy
    // call if there hasn't been one in the last 30 days.
    if (rr.length <= 3) {
      let lastStrategyMs = 0;
      rr.forEach((r) => {
        const d = String(r.raw["Last Strategy?"] ?? "").trim();
        if (d) { const ms = parseMs(d); if (ms > lastStrategyMs) lastStrategyMs = ms; }
      });
      const daysSince = lastStrategyMs ? Math.round((Date.now() - lastStrategyMs) / 86400000) : null;
      if (daysSince == null || daysSince > 30) {
        out.push({
          option: ACTION_STRATEGY_CALL,
          accent: "#7c3aed",
          body: daysSince == null
            ? "No strategy call logged yet. In the first 3 months, touch base at least once a month — book a strategy call."
            : `Last strategy call was ${daysSince} days ago. In the first 3 months, touch base at least monthly — book a strategy call.`,
        });
      }
    }
    // ── Version-upgrade rules ──
    // Only when the client's version is KNOWN — if the report name doesn't
    // match a master-sheet row, suggesting an upgrade could target a client
    // who's already on V3.
    const version = versionMap.get(current.name.trim().toLowerCase()) ?? "";
    const isV3 = /v3/i.test(version);
    const knownNotV3 = version !== "" && !isV3;
    const noAutomation = /v1|not\s*interested/i.test(version);
    const latest = rr[rr.length - 1];
    const latestBooking = latest?.booking ?? null;
    // "Launch anchor" = the earliest signal we have for when this client
    // started: their first tracking report, or an earlier logged strategy call.
    let anchorMs = rr[0]?.ms ?? 0;
    rr.forEach((r) => {
      const d = String(r.raw["Last Strategy?"] ?? "").trim();
      if (d) { const ms = parseMs(d); if (ms && ms < anchorMs) anchorMs = ms; }
    });
    const monthsSinceLaunch = anchorMs ? (Date.now() - anchorMs) / (30 * 86400000) : 0;

    // Rule 4: not on V3, 2+ months in, booking rate stuck under 6% → offer V3.
    let v3Suggested = false;
    if (knownNotV3 && latestBooking != null && latestBooking < 0.06 && monthsSinceLaunch >= 2) {
      v3Suggested = true;
      out.push({
        option: ACTION_OFFER_V3,
        accent: "#2563eb",
        body: `Booking rate is ${(latestBooking * 100).toFixed(1)}% after ${Math.floor(monthsSinceLaunch)}+ months since launch — below the 6% benchmark. Offer the V3 upgrade so the AI takes over follow-up and booking.`,
      });
    }
    // Rule 5: not on V3, booking rate sliding down 3 reports in a row and
    // getting close to the 6% line → offer V3 before it drops under.
    else if (knownNotV3 && rr.length >= 3) {
      const [a, b, c] = rr.slice(-3).map((r) => r.booking);
      if (a != null && b != null && c != null && b < a && c < b && c < 0.09) {
        v3Suggested = true;
        out.push({
          option: ACTION_OFFER_V3,
          accent: "#2563eb",
          body: `Booking rate is sliding (${(a * 100).toFixed(1)}% → ${(b * 100).toFixed(1)}% → ${(c * 100).toFixed(1)}%) and approaching the 6% line. Offer the V3 upgrade before it drops further.`,
        });
      }
    }
    // Rule 6: doing well WITHOUT automation (V1 / no version / "Not
    // Interested") → offer V2.3 to add auto-bookings on top of the manual work.
    // Never alongside a V3 suggestion — one clear recommendation at a time.
    if (!v3Suggested && noAutomation && latest && ((latest.sessions ?? 0) > 0 || (latestBooking ?? 0) >= 0.06)) {
      out.push({
        option: ACTION_OFFER_V23,
        accent: "#9333ea",
        body: `Doing well on ${version ? (isNotInterested(version) ? "V1 (said not interested in V2.3 / V3)" : versionLabel(version)) : "manual work"} (${latestBooking != null ? (latestBooking * 100).toFixed(1) + "% booking" : "steady sessions"}) with no automation. Offer V2.3 to add automated bookings on top of their great manual work.`,
      });
    }
    return out;
  }, [current, gmbActive, versionMap]);

  return (
    <div className="flex h-full">
      {/* ── Sidebar — full-width list on mobile; hidden there once a report is open ── */}
      <div className={`w-full md:w-[20%] md:min-w-[210px] md:max-w-[300px] border-r border-[#e4ebf2] flex-col h-full bg-white ${mobilePicked ? "hidden md:flex" : "flex"}`}>
        <div className="p-2.5 border-b border-[#e4ebf2] space-y-2">
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#697a91]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search clients…"
              className="w-full pl-8 pr-3 py-2 bg-[#eef2f7] border border-[#e4ebf2] rounded-lg text-sm text-[#1f3559] placeholder:text-[#8595a8] focus:outline-none focus:border-[#15B7AE]" />
          </div>
          <div className="grid grid-cols-3 gap-1">
            {([["az", "A–Z"], ["leads", "Leads"], ["growth", "Growth"]] as const).map(([v, l]) => (
              <button key={v} onClick={() => setSort(v)}
                className={cn("py-1.5 rounded-lg text-xs font-medium border transition-colors",
                  sort === v ? "bg-[#15B7AE] text-white border-[#15B7AE]" : "bg-white text-[#697a91] border-[#e4ebf2] hover:bg-[#f1f5f9]")}>
                {l}
              </button>
            ))}
          </div>
        </div>
        <div className="px-2.5 py-1.5 border-b border-[#e4ebf2]">
          {!picking ? (
            <button onClick={() => setPicking(true)} className="w-full py-1.5 rounded-lg text-xs font-semibold border border-dashed border-[#15B7AE] text-[#0e8f88] hover:bg-[#e6f7f5]">
              ＋ New client (no report yet)
            </button>
          ) : (
            <select autoFocus defaultValue="" onBlur={() => setPicking(false)}
              onChange={(e) => { const v = e.target.value; if (!v) return; setExtraName(v); setSelected(v); setMobilePicked(true); setPicking(false); }}
              className="w-full rounded-lg border border-[#d7e0ea] px-2 py-1.5 text-sm bg-white">
              <option value="">Pick a client…</option>
              {newClientOptions.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          {listed.map((c) => {
            const active = current?.name === c.name;
            return (
              <button key={c.name} onClick={() => { setSelected(c.name); setMobilePicked(true); }}
                className={cn("w-full text-left px-3 py-2 border-b border-[#eef3f8] flex items-center justify-between gap-2 hover:bg-[#f1f5f9] transition-colors",
                  active && "bg-[#e6f7f5] border-l-[3px] border-l-[#15B7AE]")}>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#1f3559] truncate">
                    {c.name}
                    {bizResolve(c.name) && <span className="font-normal text-[#697a91]"> · {bizResolve(c.name)}</span>}
                  </p>
                  <p className="text-xs text-[#8595a8] truncate">{c.count} reports · {c.leadsTotal.toLocaleString()} leads · {c.sessionsTotal} sessions</p>
                </div>
                <span className="text-xs font-semibold whitespace-nowrap text-[#0e8f88]" title="Avg booking rate">
                  {c.bookingRate.toFixed(1)}%
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Main — full-screen report on mobile with a back button ── */}
      <div className={`flex-1 h-full overflow-auto ${!mobilePicked ? "hidden md:block" : ""}`}>
        <div className="md:hidden sticky top-0 z-20 flex items-center px-3 py-2 border-b border-[#e4ebf2] bg-white">
          <button onClick={() => setMobilePicked(false)} className="flex items-center gap-1 text-sm font-semibold text-[#0e8f88]">
            ‹ All clients
          </button>
        </div>
        {loading ? (
          <div className="p-10 text-center text-[#697a91]">Loading reports…</div>
        ) : !current ? (
          <div className="p-10 text-center text-[#8595a8]">No tracking data found.</div>
        ) : !current.last ? (
          /* No report yet (new client) or none since the fresh start. */
          <div className="p-2 sm:p-3 space-y-2">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl font-bold text-[#1f3559]">{current.name}</h1>
              {bizResolve(current.name) && <span className="text-sm font-medium text-[#697a91]">· {bizResolve(current.name)}</span>}
              <FreshStartChip name={current.name} startMs={current.startMs} label={current.startLabel} hidden={current.hiddenOld} isAdmin={isAdmin}
                showOld={showOld} onShowOld={setShowOld} onSave={saveStart} />
            </div>
            <p className="text-sm text-[#697a91]">
              {current.startMs != null ? `No report since the fresh start (${formatUs(current.startMs)}) yet.` : "No report for this client yet."}{" "}
              Numbers below are counted live{current.startMs != null ? ` from ${formatUs(current.startMs)}` : ""}. Check them, then save the first report.
            </p>
            <AddReportPanel key={`${current.name}|${current.startMs ?? ""}|${liveNow ? "live" : "wait"}`} last={null} name={current.name} live={liveNow} deposits={depositsNow}
              onDone={() => { setExtraName(null); setSelected(current.name); refetch(); }} />
          </div>
        ) : (
          <div className="p-2 sm:p-3 space-y-2 md:min-w-[900px]">
            {/* Header */}
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl font-bold text-[#1f3559]">{current.name}</h1>
              {(() => {
                const biz = businessMap.get(current.name.toLowerCase());
                return biz ? <span className="text-sm font-medium text-[#697a91]">· {biz}</span> : null;
              })()}
              <FreshStartChip name={current.name} startMs={current.startMs} label={current.startLabel} hidden={current.hiddenOld} isAdmin={isAdmin}
                showOld={showOld} onShowOld={setShowOld} onSave={saveStart} />
              {(() => {
                const r = current.last!.raw;
                const badge = (label: string, on: boolean | null) => (
                  <span className={cn("px-2 py-0.5 rounded-full text-xs font-semibold border",
                    on === true ? "bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df]" : on === false ? "bg-[#fde8ee] text-[#e11d48] border-[#f5c2cf]" : "bg-[#f1f5f9] text-[#64748b] border-[#d7e0ea]")}>
                    {label}
                  </span>
                );
                return (
                  <>
                    {badge(`Happy: ${String(r["Happy?"] ?? "—")}`, onState(r["Happy?"]))}
                    {badge(`Deposits: ${String(r["Deposits?"] ?? "—")}`, onState(r["Deposits?"]))}
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[#eef2ff] text-[#3a5a8c] border border-[#c7d2fe]">Channel: {String(r["Call or Chat?"] ?? "—")}</span>
                    {dailyBudget != null && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[#f0fdf4] text-[#15803d] border border-[#bbf7d0]">
                        Budget: ${Math.round(dailyBudget).toLocaleString()}/d
                      </span>
                    )}
                    {/* Was the ad-spend badge ("Spent: $x · $y last 14d"). Replaced
                        with the billing program the client is on (user, 2026-09-23) —
                        same PPS/Standard rule as the Clients tab. */}
                    {(() => {
                      const prog = programOf(lookupPayment(payments, current.name));
                      return (
                        <span title={prog
                          ? `Billing program from the financing sheet${payRow?.month ? ` (${payRow.month})` : ""}` +
                            `${payRow?.payment_status ? ` — Payment Status: ${payRow.payment_status}` : " — Payment Status blank, so a standard monthly plan"}`
                          : "No row for this client in the financing sheet"}
                          className={cn("px-2 py-0.5 rounded-full text-xs font-semibold border",
                            prog === "PPS" ? "bg-[#eef2ff] text-[#3a5a8c] border-[#c7d2fe]"
                              : prog === "Standard" ? "bg-[#f3e8ff] text-[#7e22ce] border-[#e3cffb]"
                              : "bg-[#f1f5f9] text-[#64748b] border-[#d7e0ea]")}>
                          Program: {prog === "PPS" ? "PPS (Pay Per Show)" : prog ?? "—"}
                        </span>
                      );
                    })()}
                    {badge(`GMB: ${gmbActive ? "Yes" : "No"}`, gmbActive)}
                    {(() => {
                      const ver = versionMap.get(current.name);
                      if (!ver) {
                        return <span className="px-2 py-0.5 rounded-full text-xs font-semibold border bg-[#f1f5f9] text-[#64748b] border-[#d7e0ea]">Version: —</span>;
                      }
                      const vs = versionStyle(ver);
                      return <span className="px-2 py-0.5 rounded-full text-xs font-semibold border" title={isNotInterested(ver) ? NOT_INTERESTED_TIP : undefined} style={{ background: vs.bg, color: vs.text, borderColor: vs.border }}>Version: {isNotInterested(ver) ? "V1" : ver}</span>;
                    })()}
                    <span className="text-xs text-[#697a91]">{current.count} reports · {reps[0].label} – {current.last!.label}</span>
                    <button onClick={() => setAdding((a) => !a)}
                      className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#15B7AE] text-white hover:bg-[#0e8f88]">
                      {adding ? "Close" : "＋ Add report"}
                    </button>
                    {String(r["Last Strategy?"] ?? "").trim() && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[#fff7ec] text-[#d97706] border border-[#fcd9a8]">
                        Last Strategy Call: {strategyLabel(dateIndex, String(r["Last Strategy?"]))}
                      </span>
                    )}
                  </>
                );
              })()}
            </div>

            {adding && current && (
              <AddReportPanel key={current.name} last={current.last!} name={current.name} live={liveNow} deposits={depositsNow}
                onDone={() => { setAdding(false); refetch(); }} />
            )}

            {/* AI suggestions — collapsed by default: this block used to push the
                charts and the section table below the fold. */}
            {suggestions.length > 0 && (
              <div className="rounded-2xl border border-[#bfe9e5] bg-gradient-to-br from-[#f0fbfa] to-[#eef4ff]">
                <button onClick={() => setAiOpen((o) => !o)} className="w-full flex items-center gap-2 px-3 py-1.5 text-left">
                  <Sparkles size={14} className="text-[#0e8f88]" />
                  <h2 className="text-sm font-bold text-[#0e8f88]">AI Suggestions</h2>
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-white/70 text-[#0e8f88] border border-[#a7e3df]">{suggestions.length}</span>
                  <span className="text-[10px] text-[#697a91] hidden sm:inline">based on this client&apos;s report trend</span>
                  <span className="ml-auto text-[#0e8f88] text-xs">{aiOpen ? "\u25b2" : "\u25bc"}</span>
                </button>
                {aiOpen && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 px-3 pb-3">
                    {suggestions.map((s, i) => (
                      <div key={i} className="rounded-xl bg-white/80 border border-[#e4ebf2] border-l-4 p-2.5" style={{ borderLeftColor: s.accent }}>
                        <p className="text-sm font-semibold text-[#1f3559]">{s.option}</p>
                        <p className="text-xs text-[#56678a] leading-snug mt-0.5">{s.body}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Charts */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
              <ChartCard title="Total Leads Over Time" color="#34568a" values={[...reps.map((r) => r.leads ?? 0), ...(liveNow ? [liveNow.leads] : [])]} dates={liveNow ? todayDates : repDates} yFmt={(v) => String(Math.round(v))} />
              <ChartCard title="Booking Rate %" color="#15B7AE" values={[...reps.map((r) => (r.booking ?? 0) * 100), ...(liveNow && liveNow.leads ? [(liveNow.sessions / liveNow.leads) * 100] : [])]} dates={liveNow && liveNow.leads ? todayDates : repDates} yFmt={(v) => `${Math.round(v)}%`} />
              <ChartCard title="Sessions Booked" color="#7e8fc4" values={[...reps.map((r) => r.sessions ?? 0), ...(liveNow ? [liveNow.sessions] : [])]} dates={liveNow ? todayDates : repDates} yFmt={(v) => String(Math.round(v))} />
              <ChartCard title="Deposits (Total, after refunds)" color="#d97706" values={reps.length ? [...depositCum, depositsNow] : depositCum} dates={reps.length ? todayDates : repDates} yFmt={(v) => String(Math.round(v))} />
            </div>

            {/* Date-by-date comparison */}
            <div className="rounded-2xl border border-[#e4ebf2] bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="text-sm border-collapse w-full">
                  <thead>
                    <tr style={{ background: "linear-gradient(180deg,#34568a,#26416b)" }} className="text-white">
                      <th className="px-3 py-0.5 text-left text-[10px] font-bold uppercase tracking-wider sticky left-0 z-10" style={{ background: "#2d4c79" }}>Metric</th>
                      {tableReps.map((r, i) => (
                        <th key={i} className={cn("px-3 py-0.5 text-center text-[10px] font-bold uppercase whitespace-nowrap", i < divAt && "opacity-60", i === divAt && divAt > 0 && "border-l-4 border-l-[#1d4ed8]")}>
                          {i === divAt && divAt > 0 && <span className="block normal-case text-[10px] font-bold text-[#bfdbfe]">🔄 {current.startLabel} · {formatUs(current.startMs!)}</span>}
                          #{i < divAt ? i + 1 : i - divAt + 1}<br /><span className="font-medium opacity-80" title={r.date === r.label ? undefined : `Sheet value: ${r.date}`}>{r.label}</span>
                        </th>
                      ))}
                      {showToday && (
                        <th className="px-3 py-0.5 text-center text-[10px] font-bold uppercase whitespace-nowrap bg-[#0e8f88]">
                          Today<br /><span className="font-medium opacity-80">live</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    <ContextRow label="Call or Chat" reps={tableReps} divAt={divAt} today={showToday} get={(r) => String(r.raw["Call or Chat?"] ?? "—")} />
                    <ContextRow label="Last Strategy" reps={tableReps} divAt={divAt} today={showToday} get={(r) => strategyLabel(dateIndex, String(r.raw["Last Strategy?"] ?? ""))} />
                    <ActionRow reps={tableReps} divAt={divAt} today={showToday} edits={actionEdits} onSave={saveAction} />

                    <NumRow label="Total Leads" reps={tableReps} divAt={divAt} today={showToday ? liveNow?.leads ?? null : undefined} get={(r) => r.leads} fmt={(v) => String(v)} higherBetter />
                    <NumRow label="Booking %" reps={tableReps} divAt={divAt} today={showToday ? (liveNow && liveNow.leads ? (liveNow.sessions / liveNow.leads) * 100 : null) : undefined} get={(r) => (r.booking == null ? null : r.booking * 100)} fmt={(v) => `${v.toFixed(2)}%`} higherBetter />
                    <NumRow label="Sessions Booked" reps={tableReps} divAt={divAt} today={showToday ? liveNow?.sessions ?? null : undefined} get={(r) => r.sessions} fmt={(v) => String(v)} higherBetter />
                    <NumRow label="Deposits (total, after refunds)" reps={tableReps} divAt={divAt} today={showToday ? depositsNow : undefined} get={(r) => depositCum[reps.indexOf(r)] ?? null} fmt={(v) => String(v)} higherBetter />
                    <NumRow label="Declining %" reps={tableReps} divAt={divAt} today={showToday ? null : undefined} get={(r) => (r.declining == null ? null : r.declining * 100)} fmt={(v) => `${v.toFixed(2)}%`} higherBetter={false} tone={decliningTone} />

                    <SectionRow label="Behaviours & Process" span={tableReps.length + (showToday ? 1 : 0)} />
                    {BEHAVIOURS.map((b) => <BehaviourRow key={b.key} label={b.label} bkey={b.key} reps={tableReps} divAt={divAt} today={showToday} />)}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Notes from GoHighLevel — same as the Clients tab */}
          </div>
        )}
      </div>
    </div>
  );
}

type FreshStart = string | { date: string; label?: string };
const formatUs = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
const isoDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/* "Fresh start" chip: shows the day this client's numbers count from, how many
   older reports are hidden, and lets an admin set or clear the day. */
function FreshStartChip({ name, startMs, label, hidden, isAdmin, showOld, onShowOld, onSave }: {
  name: string; startMs: number | null; label: string; hidden: number; isAdmin: boolean; showOld: boolean;
  onShowOld: (v: boolean) => void; onSave: (name: string, date: string | null, label?: string) => Promise<void>;
}) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(startMs != null ? isoDay(startMs) : "");
  const [lab, setLab] = useState(label === "Fresh start" ? "" : label);
  const [busy, setBusy] = useState(false);
  if (startMs == null && !isAdmin) return null;
  if (edit) {
    return (
      <span className="inline-flex items-center gap-1 text-xs">
        <span className="font-semibold text-[#1f3559]">Count from</span>
        <input type="date" value={val} onChange={(e) => setVal(e.target.value)} className="rounded border border-[#d7e0ea] px-1 py-0.5" />
        <input value={lab} onChange={(e) => setLab(e.target.value)} placeholder="Why (e.g. Started Pay Per Appointment)" className="w-56 rounded border border-[#d7e0ea] px-1 py-0.5" />
        <button disabled={busy || !val} onClick={async () => { setBusy(true); await onSave(name, val, lab.trim() || undefined); setBusy(false); setEdit(false); }}
          className="px-2 py-0.5 rounded-full bg-[#15B7AE] text-white font-semibold disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
        {startMs != null && (
          <button disabled={busy} onClick={async () => { setBusy(true); await onSave(name, null); setBusy(false); setEdit(false); }}
            className="px-2 py-0.5 rounded-full border border-[#f5c2cf] text-[#e11d48] font-semibold">Remove</button>
        )}
        <button onClick={() => setEdit(false)} className="px-1 text-[#697a91]">Cancel</button>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      {startMs != null ? (
        <span title="Reports, leads and deposits before this day are left out (old sub-account or old program)."
          className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[#1d4ed8] text-white border border-[#1d4ed8]">
          🔄 {label} {formatUs(startMs)}{hidden > 0 ? ` · ${hidden} older report${hidden === 1 ? "" : "s"} before the line` : ""}
        </span>
      ) : null}
      {startMs != null && (hidden > 0 || showOld) && (
        <button onClick={() => onShowOld(!showOld)} className="text-xs font-semibold text-[#0e8f88] underline">
          {showOld ? "Back to new numbers" : "Count old numbers too"}
        </button>
      )}
      {isAdmin && (
        <button onClick={() => setEdit(true)} className="text-xs font-semibold text-[#697a91] underline">
          {startMs != null ? "Change" : "Set fresh start"}
        </button>
      )}
    </span>
  );
}

function ChartCard({ title, color, values, dates, yFmt }: { title: string; color: string; values: number[]; dates: string[]; yFmt: (v: number) => string }) {
  return (
    <div className="rounded-2xl border border-[#e4ebf2] bg-white p-2.5">
      <h3 className="text-[11px] font-bold uppercase tracking-wide text-[#34568a] mb-1 truncate">{title}</h3>
      <AreaChart values={values} dates={dates} color={color} yFmt={yFmt} />
    </div>
  );
}

const TodayBlank = () => <td className="px-3 py-0.5 text-center text-[#a6b3c4] bg-[#f2fbfa]">–</td>;

// Old reports (before the fresh start) look muted; the first new one gets the divider.
const divCls = (i: number, divAt?: number) => cn(divAt != null && divAt > 0 && i < divAt && "opacity-50", divAt != null && divAt > 0 && i === divAt && "border-l-4 border-l-[#1d4ed8]");

function SectionRow({ label, span }: { label: string; span: number }) {
  return (
    <tr className="bg-[#eef2f7]">
      <td colSpan={span + 1} className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#34568a] sticky left-0 z-10 bg-[#eef2f7]">{label}</td>
    </tr>
  );
}

const TONE_CLS = { red: "bg-[#fde8ee] text-[#be123c] font-bold", orange: "bg-[#fff1e0] text-[#c2410c] font-bold" } as const;
function NumRow({ label, reps, get, fmt, higherBetter, today, divAt, tone }: {
  label: string; reps: Report[]; get: (r: Report) => number | null; fmt: (v: number) => string; higherBetter: boolean; divAt?: number;
  /** Colors a cell by its value (Declining %: red ≥ 20, orange 15–19.9 — owner 12/02/2026). */
  tone?: (v: number | null) => "red" | "orange" | null;
  // undefined = no Today column; null = Today column with nothing to show
  today?: number | null;
}) {
  const lastV = reps.length ? get(reps[reps.length - 1]) : null;
  const td = today != null && lastV != null ? today - lastV : null;
  return (
    <tr className="border-b border-[#eef3f8]">
      <td className="px-3 py-0.5 font-medium text-[#1f3559] whitespace-nowrap sticky left-0 z-10 bg-white">{label}</td>
      {reps.map((r, i) => {
        const v = get(r);
        const prev = i > 0 && i !== divAt ? get(reps[i - 1]) : null;
        const d = v != null && prev != null ? v - prev : null;
        const good = d == null ? null : higherBetter ? d >= 0 : d <= 0;
        return (
          <td key={i} className={cn("px-3 py-0.5 text-center whitespace-nowrap text-[#1e2a3a]", tone?.(v) && TONE_CLS[tone(v)!], divCls(i, divAt))}>
            {v == null ? <span className="text-[#a6b3c4]">–</span> : fmt(v)}
            {d != null && Math.abs(d) > 0.001 && (
              <span className={cn("ml-1 text-[10px] font-semibold", good ? "text-[#0e8f88]" : "text-[#e11d48]")}>
                {d > 0 ? "▲" : "▼"}{Math.abs(Math.round(d * 100) / 100)}
              </span>
            )}
          </td>
        );
      })}
      {today !== undefined && (
        <td className={cn("px-3 py-0.5 text-center whitespace-nowrap font-semibold text-[#0e8f88] bg-[#f2fbfa]", tone?.(today ?? null) && TONE_CLS[tone(today ?? null)!])}>
          {today == null ? <span className="text-[#a6b3c4]">–</span> : fmt(today)}
          {td != null && Math.abs(td) > 0.001 && (
            <span className={cn("ml-1 text-[10px] font-semibold", (higherBetter ? td >= 0 : td <= 0) ? "text-[#0e8f88]" : "text-[#e11d48]")}>
              {td > 0 ? "▲" : "▼"}{Math.abs(Math.round(td * 100) / 100)}
            </span>
          )}
        </td>
      )}
    </tr>
  );
}

function BehaviourRow({ label, bkey, reps, today, divAt }: { label: string; bkey: string; reps: Report[]; today?: boolean; divAt?: number }) {
  return (
    <tr className="border-b border-[#eef3f8]">
      <td className="px-3 py-0.5 font-medium text-[#34568a] whitespace-nowrap sticky left-0 z-10 bg-white">{label}</td>
      {reps.map((r, i) => {
        const raw = r.raw[bkey];
        const on = onState(raw);
        const prevOn = i > 0 ? onState(reps[i - 1].raw[bkey]) : on;
        const flipped = i > 0 && prevOn !== on && (on != null || prevOn != null);
        const txt = String(raw ?? "").trim() || "–";
        return (
          <td key={i} className={cn("px-3 py-1 text-center text-xs font-semibold",
            on === true ? "bg-[#e6f7f5] text-[#0e8f88]" : on === false ? "bg-[#fde8ee] text-[#e11d48]" : "text-[#a6b3c4]",
            flipped && i !== divAt && (on === true ? "border-l-4 border-l-[#0e8f88]" : "border-l-4 border-l-[#e11d48]"), divCls(i, divAt))}>
            {txt}
          </td>
        );
      })}
      {today && <TodayBlank />}
    </tr>
  );
}

function ContextRow({ label, reps, get, today, divAt }: { label: string; reps: Report[]; get: (r: Report) => string; today?: boolean; divAt?: number }) {
  return (
    <tr className="border-b border-[#eef3f8]">
      <td className="px-3 py-0.5 font-medium text-[#34568a] whitespace-nowrap sticky left-0 z-10 bg-white">{label}</td>
      {reps.map((r, i) => <td key={i} className={cn("px-3 py-0.5 text-center whitespace-nowrap text-[#34568a]", divCls(i, divAt))}>{get(r)}</td>)}
      {today && <TodayBlank />}
    </tr>
  );
}

// Editable "Action" row (col T of "Add Data - Tracking") — writes back to the sheet.
function ActionRow({ reps, edits, onSave, today, divAt }: {
  reps: Report[]; divAt?: number;
  today?: boolean;
  edits: Record<number, string>;
  onSave: (rowNumber: number, raw: Record<string, unknown>, value: string) => Promise<void>;
}) {
  return (
    <tr className="border-b border-[#eef3f8]">
      <td className="px-3 py-0.5 font-medium text-[#34568a] whitespace-nowrap sticky left-0 z-10 bg-white">Action</td>
      {reps.map((r, i) => <ActionCell key={i} report={r} edits={edits} onSave={onSave} cls={divCls(i, divAt)} />)}
      {today && <TodayBlank />}
    </tr>
  );
}

function ActionCell({ report, edits, onSave, cls }: {
  report: Report; cls?: string;
  edits: Record<number, string>;
  onSave: (rowNumber: number, raw: Record<string, unknown>, value: string) => Promise<void>;
}) {
  const rowNumber = Number(report.raw["_row_number"] ?? report.raw["row_number"]) || 0;
  const value = edits[rowNumber] ?? String(report.raw["Action"] ?? "");
  const [saving, setSaving] = useState(false);

  const change = async (next: string) => {
    if (!rowNumber) { toast.error("No sheet row found for this report"); return; }
    if (next === value) return;
    setSaving(true);
    try {
      await onSave(rowNumber, report.raw, next);
    } catch {
      toast.error("Couldn't save the action");
    } finally {
      setSaving(false);
    }
  };

  // Keep any legacy free-text value selectable so an edit never loses it.
  const options = value && !ACTION_OPTIONS.includes(value) ? [value, ...ACTION_OPTIONS] : ACTION_OPTIONS;

  return (
    <td className={cn("px-3 py-0.5 text-center min-w-[150px]", cls)}>
      <div className="inline-flex items-center gap-1">
        <select value={value} onChange={(e) => change(e.target.value)} disabled={saving} title="Set the action (synced to the sheet)"
          className="max-w-[170px] text-xs rounded border border-[#d7e0ea] bg-white px-2 py-1 text-[#34568a] cursor-pointer focus:outline-none focus:border-[#15B7AE] disabled:opacity-60">
          <option value="">—</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        {saving && <Loader2 size={11} className="animate-spin text-[#94a3b8]" />}
      </div>
    </td>
  );
}

// ── Add a report (writes the next row of "Add Data - Tracking") ─────────────
const YES_NOT = ["YES", "NOT", "NO RECORD"];
const REPORT_BEHAVIOURS = BEHAVIOURS.filter((b) => b.key !== "Happy?" && b.key !== "Deposits?");
const todayUs = () => new Date().toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });

function AddReportPanel({ name, last, live, deposits, onDone }: {
  name: string; last: Report | null; live: { leads: number; sessions: number } | null; deposits: number; onDone: () => void;
}) {
  const lr = last?.raw ?? {};
  const str = (k: string) => String(lr[k] ?? "").trim();
  // Prefilled from the live numbers and the last report — the coach only fixes what changed.
  const [v, setV] = useState<Record<string, string>>(() => ({
    "Name": name,
    "Date": todayUs(),
    "Call or Chat?": str("Call or Chat?") || "Chat",
    "Happy?": str("Happy?") || "Yes",
    "Last Strategy?": str("Last Strategy?"),
    "Deposits?": deposits > 0 ? "YES" : str("Deposits?") || "NO",
    "Total Leads": String(live?.leads ?? last?.leads ?? ""),
    "Sessions Done?": String(live?.sessions ?? last?.sessions ?? ""),
    "Total Declining": str("Total Declining"),
    ...Object.fromEntries(REPORT_BEHAVIOURS.map((b) => [b.key, str(b.key) || "NOT"])),
    "Action": "",
    "Notes": "",
  }));
  const [saving, setSaving] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV((o) => ({ ...o, [k]: e.target.value }));
  const leads = Number(v["Total Leads"]), sessions = Number(v["Sessions Done?"]);
  const booking = leads > 0 && Number.isFinite(sessions) ? `${((sessions / leads) * 100).toFixed(2)}%` : "–";

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/reports/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values: v }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.success) throw new Error(j.error || "save failed");
      toast.success(`Report added to the sheet (row ${j.rowNumber})`);
      onDone();
    } catch (e) {
      toast.error(`Couldn't add the report: ${(e as Error).message}`);
    } finally { setSaving(false); }
  };

  const box = "w-full rounded-lg border border-[#d7e0ea] px-2 py-1 text-sm bg-white";
  const field = (label: string, el: React.ReactNode) => (
    <label className="flex flex-col gap-0.5 text-[11px] font-semibold text-[#34568a]">{label}{el}</label>
  );
  const pick = (k: string, opts: string[]) => (
    <select className={box} value={v[k]} onChange={set(k)}>
      {(v[k] && !opts.includes(v[k]) ? [v[k], ...opts] : opts).map((o) => <option key={o} value={o}>{o || "—"}</option>)}
    </select>
  );
  return (
    <div className="rounded-2xl border border-[#bfe9e5] bg-[#f6fdfc] p-3 space-y-2">
      <p className="text-sm font-bold text-[#1f3559]">New report for {name}</p>
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2">
        {field("Name (as on the sheet)", <input className={box} value={v["Name"]} onChange={set("Name")} />)}
        {field("Date (MM/DD/YYYY)", <input className={box} value={v["Date"]} onChange={set("Date")} />)}
        {field("Call or Chat", pick("Call or Chat?", ["Chat", "Call"]))}
        {field("Happy?", pick("Happy?", ["Yes", "Chill", "No", "No Data"]))}
        {field("Last Strategy (MM/DD/YYYY)", <input className={box} value={v["Last Strategy?"]} onChange={set("Last Strategy?")} />)}
        {field("Deposits?", pick("Deposits?", ["YES", "NO"]))}
        {field("Total Leads", <input className={box} inputMode="numeric" value={v["Total Leads"]} onChange={set("Total Leads")} />)}
        {field("Sessions Booked", <input className={box} inputMode="numeric" value={v["Sessions Done?"]} onChange={set("Sessions Done?")} />)}
        {field("Booking % (auto)", <div className={cn(box, "bg-[#eef3f8] text-[#56678a]")}>{booking}</div>)}
        {field("Total Declining", <input className={box} inputMode="numeric" value={v["Total Declining"]} onChange={set("Total Declining")} />)}
        {REPORT_BEHAVIOURS.map((b) => <div key={b.key}>{field(b.label, pick(b.key, YES_NOT))}</div>)}
        {field("Action", pick("Action", ["", ...ACTION_OPTIONS]))}
      </div>
      {field("Notes", <textarea className={cn(box, "min-h-[48px]")} value={v["Notes"]} onChange={set("Notes")} />)}
      <div className="flex items-center gap-2">
        <button onClick={save} disabled={saving}
          className="px-3 py-1 rounded-lg text-sm font-semibold bg-[#15B7AE] text-white hover:bg-[#0e8f88] disabled:opacity-60 inline-flex items-center gap-1">
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{saving ? "Saving…" : "Save to sheet"}
        </button>
        <span className="text-[11px] text-[#697a91]">Leads & sessions are prefilled with today&apos;s live numbers — change anything before saving.</span>
      </div>
    </div>
  );
}
