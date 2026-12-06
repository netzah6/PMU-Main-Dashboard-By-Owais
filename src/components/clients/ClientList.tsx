"use client";
import { VersionChip } from "@/components/ui/VersionChip";
import { useState, useMemo } from "react";
import { Search, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { cn, userColor } from "@/lib/utils";
import type { ClientRecord } from "@/lib/types";

interface ClientListProps {
  clients: ClientRecord[];
  selectedId: string | null;
  onSelect: (client: ClientRecord) => void;
  programOf?: (client: ClientRecord) => "PPS" | "Standard" | null;
}

function uniqueSorted(clients: ClientRecord[], key: keyof ClientRecord) {
  const seen: Record<string, boolean> = {};
  return clients
    .map((c) => String(c[key] ?? ""))
    .filter((v) => v && !seen[v] && (seen[v] = true))
    .sort();
}

// "Assigned to no one" — the Assigned filter's extra option (owner request
// 2026-09-28). Nearly half the sheet rows have a blank Assigned cell.
const UNASSIGNED = "__unassigned__";

// Version filter (owner request 2026-09-28). The sheet spells a version many
// ways — "(V3)", "V3", "(V2.3)", "V2.3" — so options are the normalized
// family and matching normalizes both sides. "(V2.2)" (one client) files
// under V2.3, the same way the profile's version colours treat it.
const VERSION_OPTIONS = ["V1", "V2", "V2.3", "V3", "Not Interested", "No version"] as const;
const NO_VERSION = "No version";
export function versionFamily(raw: unknown): string {
  const v = String(raw ?? "").replace(/[()]/g, "").trim().toUpperCase();
  if (!v) return NO_VERSION;
  if (v.startsWith("V2.3") || v.startsWith("V2.2")) return "V2.3";
  if (v.startsWith("V3")) return "V3";
  if (v.startsWith("V2")) return "V2";
  if (v.startsWith("V1")) return "V1";
  if (v.startsWith("NOT INTERESTED")) return "Not Interested";
  return String(raw).trim();
}

// Program filter (owner request 12/05/2026: "filter between the clients that
// are pay per appointment or standard"). It reads the SAME programOf() the
// row chip uses, so the filter and the chip can never disagree.
const PROGRAM_OPTIONS = [
  { value: "PPS", label: "Pay per appointment" },
  { value: "Standard", label: "Standard" },
] as const;

// Soft, deterministic avatar colors so the list reads bright and lively.
const AVATARS = [
  { bg: "#dff5f1", fg: "#0e8f88" },
  { bg: "#e3eefb", fg: "#185fa5" },
  { bg: "#efe9fd", fg: "#6d28d9" },
  { bg: "#fde9ef", fg: "#be123c" },
  { bg: "#fff1e0", fg: "#c2410c" },
  { bg: "#e9f6e3", fg: "#3b6d11" },
  { bg: "#fbeafc", fg: "#a21caf" },
];
function avatarFor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATARS[h % AVATARS.length];
}

export function ClientList({ clients, selectedId, onSelect, programOf }: ClientListProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [assignedFilter, setAssignedFilter] = useState("All");
  const [mediaBuyerFilter, setMediaBuyerFilter] = useState("All");
  const [versionFilter, setVersionFilter] = useState("All");
  const [programFilter, setProgramFilter] = useState("All");

  const assignedOptions = useMemo(() => ["All", UNASSIGNED, ...uniqueSorted(clients, "assigned")], [clients]);
  const mediaBuyerOptions = useMemo(() => ["All", ...uniqueSorted(clients, "media_buyer")], [clients]);
  // Only offer version families that actually occur, so the list never shows
  // an option that filters to nothing.
  const versionOptions = useMemo(() => {
    const present = new Set(clients.map((c) => versionFamily(c.version)));
    const known = VERSION_OPTIONS.filter((v) => present.has(v));
    const extra = Array.from(present).filter((v) => !(VERSION_OPTIONS as readonly string[]).includes(v)).sort();
    return ["All", ...known, ...extra];
  }, [clients]);

  // Everything except the program filter, so the program options can show
  // how many clients each one would leave on screen.
  const base = useMemo(() => {
    return clients.filter((c) => {
      const name = `${c.business_name ?? ""} ${c.owner_name ?? ""}`.toLowerCase();
      if (search && !name.includes(search.toLowerCase())) return false;
      if (statusFilter !== "All" && String(c.status ?? "").toLowerCase() !== statusFilter.toLowerCase()) return false;
      if (assignedFilter === UNASSIGNED) {
        if (String(c.assigned ?? "").trim() !== "") return false;
      } else if (assignedFilter !== "All" && String(c.assigned ?? "") !== assignedFilter) return false;
      if (mediaBuyerFilter !== "All" && String(c.media_buyer ?? "") !== mediaBuyerFilter) return false;
      // "V1" also lists the red "Not Interested" artists — they are V1 too
      // (owner, 12/06/2026); "V1 · not interested" lists only them.
      if (versionFilter !== "All") {
        const fam = versionFamily(c.version);
        if (versionFilter === "V1" ? fam !== "V1" && fam !== "Not Interested" : fam !== versionFilter) return false;
      }
      return true;
    });
  }, [clients, search, statusFilter, assignedFilter, mediaBuyerFilter, versionFilter]);

  const programCounts = useMemo(() => {
    const counts: Record<string, number> = { PPS: 0, Standard: 0 };
    if (programOf) base.forEach((c) => { const pr = programOf(c); if (pr) counts[pr]++; });
    return counts;
  }, [base, programOf]);

  const filtered = useMemo(
    () => (programFilter === "All" || !programOf ? base : base.filter((c) => programOf(c) === programFilter)),
    [base, programFilter, programOf]);

  const hasFilters = statusFilter !== "All" || assignedFilter !== "All" || mediaBuyerFilter !== "All" || versionFilter !== "All" || programFilter !== "All" || search;

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { live: 0, paused: 0, lost: 0, offboarded: 0, onboarding: 0, other: 0 };
    clients.forEach((c) => {
      const s = String(c.status ?? "").toLowerCase();
      if (s === "live") counts.live++;
      else if (s === "onboarding") counts.onboarding++;
      else if (s === "paused") counts.paused++;
      else if (s === "lost") counts.lost++;
      else if (s === "offboarded") counts.offboarded++;
      else counts.other++;
    });
    return counts;
  }, [clients]);

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Bright brand header + status chips */}
      <div className="px-2.5 py-1.5" style={{ background: "linear-gradient(135deg, #15B7AE 0%, #2f8f9e 55%, #34568a 100%)" }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-white font-semibold text-[13px] tracking-tight">Clients</h2>
            <span className="text-[10px] font-bold text-white bg-white/25 rounded-full px-1.5 py-0.5">{clients.length}</span>
          </div>
          <div className="flex items-center gap-2.5 text-[11px] font-medium text-white/90">
            <span><b className="text-white">{statusCounts.live}</b> Live</span>
            <span><b className="text-white">{statusCounts.paused}</b> Paused</span>
            <span><b className="text-white">{statusCounts.lost}</b> Lost</span>
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="p-2 border-b border-[#e4ebf2] space-y-1.5 bg-[#f6fbfc]">
        <div className="relative">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#15B7AE]" />
          <input
            type="text"
            placeholder="Search clients…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-8 pr-8 py-2 bg-white border border-[#d7e0ea] rounded-lg text-sm text-[#1f3559] placeholder:text-[#8595a8] shadow-sm focus:outline-none focus:border-[#15B7AE] focus:ring-2 focus:ring-[#15B7AE]/20 transition-colors"
          />
          {search && (
            <button onClick={() => setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#697a91] hover:text-[#1f3559]">
              <X size={13} />
            </button>
          )}
        </div>

        {/* Filters */}
        {/* 2×2 so the four selects keep a readable width in the 200–300px panel */}
        <div className="grid grid-cols-2 gap-1.5">
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2 py-1.5 bg-white border border-[#d7e0ea] rounded text-xs text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
            <option value="All">All Status</option>
            {/* Onboarding = filled the form, not Live yet (owner, 12/03/2026). */}
            {["Onboarding", "Live", "Paused", "Lost", "Offboarded"].map((s) => (
              <option key={s} value={s}>{s}{s === "Onboarding" ? ` (${statusCounts.onboarding})` : ""}</option>
            ))}
          </select>
          <select value={versionFilter} onChange={(e) => setVersionFilter(e.target.value)}
            title="Program version from the Clients Master sheet"
            className={cn("px-2 py-1.5 bg-white border rounded text-xs focus:outline-none focus:border-[#15B7AE]",
              versionFilter === "All" ? "border-[#d7e0ea] text-[#34568a]" : "border-[#15B7AE] text-[#0e8f88] font-semibold")}>
            {versionOptions.map((o) => (
              <option key={o} value={o}>{o === "All" ? "All Versions" : o === "Not Interested" ? "V1 · not interested" : o}</option>
            ))}
          </select>
          <select value={assignedFilter} onChange={(e) => setAssignedFilter(e.target.value)}
            className={cn("px-2 py-1.5 bg-white border rounded text-xs focus:outline-none focus:border-[#15B7AE]",
              assignedFilter === UNASSIGNED ? "border-[#fcd9a8] bg-[#fff7ec] text-[#9a5b00] font-semibold" : "border-[#d7e0ea] text-[#34568a]")}>
            {assignedOptions.map((o) => (
              <option key={o} value={o}>{o === "All" ? "All Assigned" : o === UNASSIGNED ? "⚠ Not assigned" : o}</option>
            ))}
          </select>
          <select value={mediaBuyerFilter} onChange={(e) => setMediaBuyerFilter(e.target.value)}
            className="px-2 py-1.5 bg-white border border-[#d7e0ea] rounded text-xs text-[#34568a] focus:outline-none focus:border-[#15B7AE]">
            {mediaBuyerOptions.map((o) => (
              <option key={o} value={o}>{o === "All" ? "All Buyers" : o}</option>
            ))}
          </select>
          {programOf && (
            <select value={programFilter} onChange={(e) => setProgramFilter(e.target.value)}
              title="Program this month on the money sheet: pay per appointment or standard"
              className={cn("col-span-2 px-2 py-1.5 bg-white border rounded text-xs focus:outline-none focus:border-[#15B7AE]",
                programFilter === "All" ? "border-[#d7e0ea] text-[#34568a]" : "border-[#15B7AE] text-[#0e8f88] font-semibold")}>
              <option value="All">All Programs</option>
              {PROGRAM_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label} ({programCounts[o.value]})</option>
              ))}
            </select>
          )}
        </div>

        {hasFilters && (
          <button onClick={() => { setSearch(""); setStatusFilter("All"); setAssignedFilter("All"); setMediaBuyerFilter("All"); setVersionFilter("All"); setProgramFilter("All"); }}
            className="text-xs text-[#0e8f88] hover:text-[#0e8f88] flex items-center gap-1">
            <X size={11} /> Clear filters ({filtered.length} showing)
          </button>
        )}
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="p-6 text-center text-[#8595a8] text-sm">No clients match filters</div>
        ) : (
          filtered.map((c, i) => {
            const id = String(c._id ?? c.row_number ?? i);
            const selected = selectedId === id;
            const status = String(c.status ?? "").toLowerCase();
            const label = String(c.business_name || c.owner_name || "Unnamed");
            const av = avatarFor(label);
            const initial = label.trim().charAt(0).toUpperCase() || "?";
            return (
              <button
                key={id}
                onClick={() => onSelect(c)}
                className={cn(
                  "group w-full text-left flex items-center gap-2.5 px-2.5 py-2 border-b border-[#f1f5f9] transition-colors hover:bg-[#effbf9]",
                  selected ? "bg-[#e6f7f5] border-l-[3px] border-l-[#15B7AE] pl-[7px]" : "border-l-[3px] border-l-transparent"
                )}
              >
                <span className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-bold ring-1 ring-black/5"
                  style={{ background: av.bg, color: av.fg }}>
                  {initial}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="text-sm font-semibold text-[#1f3559] truncate leading-tight flex-1">
                      {c.business_name || "Unnamed"}
                    </p>
                    <Badge variant={
                      status === "live" ? "green" :
                      status === "paused" ? "yellow" :
                      status === "onboarding" ? "blue" :
                      status === "lost" ? "red" : "gray"
                    }>
                      {c.status || "—"}
                    </Badge>
                  </div>
                  <p className="text-xs text-[#697a91] truncate mt-0.5">
                    {c.owner_name || ""}
                  </p>
                  {(c.assigned || c.version || programOf?.(c)) && (
                    <p className="text-xs mt-0.5 truncate flex items-center gap-1">
                      {c.assigned && (
                        <span className="font-medium" style={{ color: userColor(String(c.assigned))?.ink ?? "#a6b3c4" }}>
                          {String(c.assigned)}
                        </span>
                      )}
                      {c.assigned && c.version && <span className="text-[#a6b3c4]"> · </span>}
                      {c.version && <VersionChip version={String(c.version)} />}
                      {/* Program chip — PPS blue, Standard purple: the old
                          yellow was the exact Paused-status palette and read
                          as a status (user, 2026-09-23). */}
                      {(() => { const pr = programOf?.(c); return pr ? (
                        <span className={cn("ml-auto shrink-0 px-1.5 py-px rounded text-[10px] font-bold border",
                          pr === "PPS" ? "bg-[#eef2ff] text-[#3a5a8c] border-[#c7d2fe]" : "bg-[#f3e8ff] text-[#7e22ce] border-[#e3cffb]")}>
                          {pr}
                        </span>
                      ) : null; })()}
                    </p>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
