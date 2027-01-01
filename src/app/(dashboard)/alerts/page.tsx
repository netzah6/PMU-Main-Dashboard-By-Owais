"use client";
import { TeamName } from "@/components/ui/TeamChip";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUser } from "@/lib/hooks/useUser";
import { Loader2, RefreshCw } from "lucide-react";
import { cn, userColor } from "@/lib/utils";
import type { AlertRow } from "@/lib/alerts";
import { alertPageLink, isPageLink } from "@/lib/alert-page-link";

// Admin-only Alerts board — the CEO's notification center. Crons file alerts
// for: compliance opt-out footers going to leads, upset/churn-risk clients,
// and Make.com scenarios that are off or piling up failed runs.

const TYPE_META: Record<string, { label: string; icon: string; chip: string }> = {
  compliance_text: { label: "Bot-looking texts", icon: "🤖", chip: "bg-rose-50 text-rose-700 border-rose-200" },
  upset_client: { label: "Upset client", icon: "🔥", chip: "bg-orange-50 text-orange-700 border-orange-200" },
  make_scenario: { label: "Make.com automation", icon: "⚙️", chip: "bg-amber-50 text-amber-800 border-amber-200" },
  data_quality: { label: "Data problem", icon: "🧮", chip: "bg-purple-50 text-purple-700 border-purple-200" },
  onboarding: { label: "Onboarding", icon: "🚀", chip: "bg-blue-50 text-blue-700 border-blue-200" },
  agreement: { label: "Agreement not signed", icon: "📝", chip: "bg-red-50 text-red-700 border-red-200" },
  status: { label: "Leads but not Live", icon: "🚦", chip: "bg-amber-50 text-amber-800 border-amber-200" },
  coach_tracker: { label: "Coach report", icon: "📋", chip: "bg-teal-50 text-teal-700 border-teal-200" },
  silent_leads: { label: "Leads got no text", icon: "🔇", chip: "bg-rose-50 text-rose-700 border-rose-200" },
  paid_not_synced: { label: "Paid, GHL missed it", icon: "💳", chip: "bg-amber-50 text-amber-800 border-amber-200" },
  paid_not_booked: { label: "Paid but not booked", icon: "📅", chip: "bg-rose-50 text-rose-700 border-rose-200" },
  double_booking: { label: "Double booking", icon: "📆", chip: "bg-amber-50 text-amber-800 border-amber-200" },
  ig_drop: { label: "Deposit rate dropped", icon: "📉", chip: "bg-pink-50 text-pink-700 border-pink-200" },
  closebot_missing: { label: "V3 without CloseBot", icon: "🔌", chip: "bg-rose-50 text-rose-700 border-rose-200" },
  closebot_not_v3: { label: "CloseBot on, not V3", icon: "🔌", chip: "bg-amber-50 text-amber-800 border-amber-200" },
  closebot_check: { label: "CloseBot check", icon: "🔌", chip: "bg-slate-50 text-slate-700 border-slate-200" },
  high_declining: { label: "Too many declined", icon: "🔴", chip: "bg-rose-50 text-rose-700 border-rose-200" },
  closebot_ai_name: { label: "AI name wrong", icon: "🤖", chip: "bg-rose-50 text-rose-700 border-rose-200" },
  agent_logins: { label: "Mac Mini logins", icon: "🔑", chip: "bg-slate-50 text-slate-700 border-slate-200" },
  funnel_widgets: { label: "Instagram / reviews broken", icon: "🧩", chip: "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200" },
  pay_date: { label: "Live, no pay date", icon: "🗓️", chip: "bg-red-50 text-red-700 border-red-200" },
  ltv_guard: { label: "No client left behind", icon: "🧾", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  onebox_notify: { label: "No booking texts", icon: "🔕", chip: "bg-orange-50 text-orange-700 border-orange-200" },
  discovery_no_call: { label: "Discovery lead not called", icon: "📞", chip: "bg-red-50 text-red-700 border-red-200" },
  sms_limit: { label: "Text limit reached", icon: "📵", chip: "bg-red-50 text-red-700 border-red-200" },
  bad_number: { label: "Texts not arriving", icon: "📵", chip: "bg-red-50 text-red-700 border-red-200" },
  ai_back_on: { label: "Check-in: answer her", icon: "💬", chip: "bg-red-50 text-red-700 border-red-200" },
  rebook_sms: { label: "New-time text: answer her", icon: "📅", chip: "bg-red-50 text-red-700 border-red-200" },
  still_sms: { label: "Next-day text: answer her", icon: "⏰", chip: "bg-red-50 text-red-700 border-red-200" },
  apify_limit: { label: "Instagram pictures stopped", icon: "🖼️", chip: "bg-red-50 text-red-700 border-red-200" },
  live_build_failed: { label: "Live site update failed", icon: "🚨", chip: "bg-red-50 text-red-700 border-red-200" },
  service_down: { label: "Outside service not working", icon: "🔌", chip: "bg-red-50 text-red-700 border-red-200" },
  address_fix: { label: "Studio address", icon: "📍", chip: "bg-teal-50 text-teal-700 border-teal-200" },
  client_change: { label: "Client wants to cancel / move", icon: "🗓️", chip: "bg-orange-50 text-orange-700 border-orange-200" },
  knowledge_box: { label: "AI answer box", icon: "📚", chip: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  funnel_words: { label: "Wrong words on booking page", icon: "🔴", chip: "bg-red-50 text-red-700 border-red-200" },
  missed_booking: { label: "Next sales call not booked", icon: "📅", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  funnel_pixel: { label: "No ad tracking code", icon: "📡", chip: "bg-red-50 text-red-700 border-red-200" },
  ad_problem: { label: "Facebook ad problem", icon: "📣", chip: "bg-red-50 text-red-700 border-red-200" },
  cleanup_leftovers: { label: "Cleanup could not finish", icon: "🧹", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  cleanup_closebot: { label: "Cleanup: CloseBot still connected", icon: "🤖", chip: "bg-red-50 text-red-700 border-red-200" },
  ppa_facts_gap: { label: "Deposits not reaching the visit bills", icon: "🧾", chip: "bg-red-50 text-red-700 border-red-200" },
  pps_billing_gap: { label: "Pay-per-appointment client missing from the money sheet", icon: "🧾", chip: "bg-red-50 text-red-700 border-red-200" },
  ppa_agreement: { label: "Pay per appointment: agreement not signed", icon: "✍️", chip: "bg-red-50 text-red-700 border-red-200" },
  pps_retry_missed: { label: "Card retry not really tried", icon: "🔁", chip: "bg-red-50 text-red-700 border-red-200" },
  paused_spend: { label: "Our ads spend for a paused client", icon: "💸", chip: "bg-red-50 text-red-700 border-red-200" },
  ad_no_spend: { label: "Campaign on, spends $0", icon: "🪫", chip: "bg-red-50 text-red-700 border-red-200" },
  low_open_times: { label: "No open times soon", icon: "📅", chip: "bg-red-50 text-red-700 border-red-200" },
  discovery_no_reminder: { label: "No call reminder", icon: "⏰", chip: "bg-red-50 text-red-700 border-red-200" },
  ab_zero: { label: "Test has an empty side", icon: "🧪", chip: "bg-red-50 text-red-700 border-red-200" },
  client_guard: { label: "Client check", icon: "🛡️", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  campaign_pause: { label: "Pause dates failed", icon: "⏸", chip: "bg-red-50 text-red-700 border-red-200" },
  night_text: { label: "Automatic text at night", icon: "🌙", chip: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  passed_date: { label: "AI named a passed date", icon: "📆", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  ig_link: { label: "Instagram link broken", icon: "📷", chip: "bg-pink-50 text-pink-700 border-pink-200" },
  price_kept: { label: "Booking page without price", icon: "💲", chip: "bg-red-50 text-red-700 border-red-200" },
  quick_start_page: { label: "Artist page / Quick Start path", icon: "⚡", chip: "bg-red-50 text-red-700 border-red-200" },
  time_reply_end: { label: "Time reply test still sending", icon: "⏹️", chip: "bg-red-50 text-red-700 border-red-200" },
  fb_no_ad_name: { label: "Facebook leads without ad name", icon: "🏷️", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  open_times_write: { label: "3 open times not saved", icon: "🗓️", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  pick_not_v3: { label: "Night pickers skipped", icon: "🌙", chip: "bg-amber-50 text-amber-700 border-amber-200" },
  fb_no_access: { label: "Facebook refuses tracking", icon: "📡", chip: "bg-red-50 text-red-700 border-red-200" },
  texting_blocked: { label: "Texts not going out", icon: "📵", chip: "bg-red-50 text-red-700 border-red-200" },
  login_back_on: { label: "Login on again", icon: "🔓", chip: "bg-red-50 text-red-700 border-red-200" },
  pay_link: { label: "Pay link broken", icon: "💳", chip: "bg-red-50 text-red-700 border-red-200" },
};

type AlertAction = "resolve" | "mute" | "reopen" | "apply";
type CoachRow = AlertRow & { coach: string | null; client: string };

/* "Coaches" view (owner 12/04/2026): the Client Success Coaches' client
   problems — who has how many, then each client with its alerts behind a
   click. The same alerts reach each coach in their pop-up. */
function CoachesView({ rows, onAction, busyId }: { rows: CoachRow[]; onAction: (id: string, action: AlertAction) => void; busyId: string | null }) {
  const [coach, setCoach] = useState<string>("all");
  const [openClient, setOpenClient] = useState<string | null>(null);
  const coachOf = (r: CoachRow) => r.coach ?? "No coach";
  const coaches = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(coachOf(r), (m.get(coachOf(r)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const shown = coach === "all" ? rows : rows.filter((r) => coachOf(r) === coach);
  const clients = useMemo(() => {
    const m = new Map<string, CoachRow[]>();
    for (const r of shown) {
      const k = `${coachOf(r)}|${r.client}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [shown]);
  if (!rows.length) {
    return <div className="mt-3 rounded-xl border border-dashed border-[#d7e0ea] p-8 text-center text-sm text-[#8595a8]">✅ The coaches have no open client alerts.</div>;
  }
  const chip = (name: string, n: number, active: boolean, onClick: () => void) => {
    const c = name === "all" || name === "No coach" ? null : userColor(name);
    return (
      <button key={name} onClick={onClick}
        className={cn("inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border", active ? "ring-2 ring-[#15B7AE] ring-offset-1" : "")}
        style={c ? { background: c.bg, color: c.text, borderColor: c.border } : { background: "#f1f5f9", color: "#34568a", borderColor: "#d7e0ea" }}>
        {name === "all" ? "All coaches" : name} <span className="opacity-80">{n}</span>
      </button>
    );
  };
  return (
    <div className="mt-3">
      <div className="flex items-center gap-2 flex-wrap">
        {chip("all", rows.length, coach === "all", () => setCoach("all"))}
        {coaches.map(([name, n]) => chip(name, n, coach === name, () => setCoach(name)))}
      </div>
      <div className="mt-3 space-y-2">
        {clients.map(([key, list]) => {
          const isOpen = openClient === key;
          const [who, client] = key.split("|");
          return (
            <div key={key} className="rounded-xl border border-[#e4ebf2] bg-white">
              <button onClick={() => setOpenClient(isOpen ? null : key)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left">
                <span className="text-[#8595a8] text-xs">{isOpen ? "▾" : "▸"}</span>
                <span className="text-sm font-semibold text-[#1c2f4a] truncate">{client}</span>
                <span className="text-xs">{Array.from(new Set(list.map((a) => typeMeta(a.type).icon))).join(" ")}</span>
                {coach === "all" && <span className="text-[11px] text-[#8595a8] truncate">· {who}</span>}
                <span className="ml-auto inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-700 border border-red-200">{list.length}</span>
              </button>
              {isOpen && (
                <div className="px-3 pb-3 space-y-2">
                  {list.map((a) => <AlertCard key={a.id} a={a} onAction={onAction} busy={busyId === a.id} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* "Studio address" card body (owner 11/28/2026): what the client texts print
   now, the suggested fix, and anything only a person can fix. */
function AddressFix({ a }: { a: AlertRow }) {
  const m = (a.meta ?? {}) as Record<string, unknown>;
  const f = (x: unknown) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return `${o.address ?? ""}, ${o.city ?? ""} ${o.state ?? ""} ${o.postalCode ?? ""}`;
  };
  const sug = m.suggested ? f(m.suggested) : "";
  const after = m.after ? f(m.after) : "";
  const needs = Array.isArray(m.needs_person) ? (m.needs_person as string[]) : [];
  const why = /Why checked: ([^\n]+)/.exec(a.detail ?? "")?.[1]?.replace(/\.$/, "");
  return (
    <div className="mt-2 space-y-1 text-[13px]">
      <div className="grid grid-cols-[76px_1fr] gap-2"><span className="text-[#8595a8]">Now</span><span className="text-[#5a6b82] break-words">{f(m.current)}</span></div>
      {sug && <div className="grid grid-cols-[76px_1fr] gap-2"><span className="text-[#0e8f88] font-semibold">Suggested</span><span className="font-semibold text-[#1c2f4a] break-words">{sug}</span></div>}
      {after && <div className="grid grid-cols-[76px_1fr] gap-2"><span className="text-emerald-700 font-semibold">Saved</span><span className="text-emerald-800 break-words">{after}</span></div>}
      {needs.length > 0 && <div className="text-amber-800">Needs a person: {needs.join("; ")}.</div>}
      {typeof m.error === "string" && m.error && <div className="text-red-700">Last try failed: {m.error}</div>}
      {why && <div className="text-[11px] text-[#8595a8]">Checked because: {why}</div>}
    </div>
  );
}

function typeMeta(t: string) {
  return TYPE_META[t] ?? { label: t, icon: "⚠️", chip: "bg-slate-50 text-slate-700 border-slate-200" };
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function AlertCard({ a, onAction, busy }: { a: AlertRow; onAction: (id: string, action: AlertAction) => void; busy: boolean }) {
  const m = typeMeta(a.type);
  const [expanded, setExpanded] = useState(false);
  // Cards with a one-press save: an address to approve, a pay link to fix.
  const canApply = (a.type === "address_fix" && !!a.meta?.suggested) || (a.type === "pay_link" && !!a.meta?.fixable);
  const open = a.status === "open";
  return (
    <div className={cn("rounded-xl border bg-white p-3 sm:p-4", open ? "border-[#e4ebf2]" : "border-[#eef2f6] opacity-70")}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap", m.chip)}>
          {m.icon} {m.label}
        </span>
        {a.severity === "high" && open && (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border bg-red-50 text-red-700 border-red-200">HIGH</span>
        )}
        {/* Who takes care of this client + one-click jump to the contact in GHL. */}
        {(() => {
          const csm = typeof a.meta?.csm === "string" ? a.meta.csm : "";
          const buyer = typeof a.meta?.media_buyer === "string" ? a.meta.media_buyer : "";
          // Older alerts stored one combined "Assigned · Media buyer" string.
          const legacy = typeof a.meta?.team === "string" ? a.meta.team : "";
          const people: Array<{ name: string; role: string }> = csm || buyer
            ? [
                ...(csm ? [{ name: csm, role: "Client Success Coach" }] : []),
                ...(buyer ? [{ name: buyer, role: "Media buyer" }] : []),
              ]
            : legacy.split("·").map((n) => ({ name: n.trim(), role: "Looks after this client" })).filter((p) => p.name);
          // A studio-page link is shown as the page button below, not as a GHL link.
          const rawLink = typeof a.meta?.link === "string" ? a.meta.link : "";
          const link = isPageLink(rawLink) ? "" : rawLink;
          const contact = typeof a.meta?.contact_name === "string" ? a.meta.contact_name : "";
          // #291: one click to the page where the broken thing shows.
          const page = alertPageLink(a);
          if (!people.length && !link && !page) return null;
          return (
            <div className="flex items-center gap-2 flex-wrap">
              {/* Same name colours as the Performance and Clients tabs. */}
              {people.map((p) => {
                const c = userColor(p.name);
                return (
                  <span key={p.role + p.name} title={p.role}
                    className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap"
                    style={c ? { background: c.bg, color: c.text, borderColor: c.border }
                             : { background: "#f1f5f9", color: "#64748b", borderColor: "#d7e0ea" }}>
                    {p.name}
                  </span>
                );
              })}
              {link && (
                <a href={link} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df] hover:bg-[#d5f0ee]">
                  {a.type === "address_fix" ? "Open address settings in GHL" : a.type === "sms_limit" ? "Open text limit settings in GHL" : a.type === "apify_limit" ? "Raise the limit in Apify" : a.type === "service_down" ? `Open ${String(a.meta?.service ?? "the service")}` : a.type === "pay_link" ? "Open the value in GHL" : a.type === "texting_blocked" ? "Open Phone System in GHL" : a.type === "login_back_on" ? "Open the staff list in GHL" : contact ? `Open ${contact} in GHL` : "Open contact in GHL"} ↗
                </a>
              )}
              {page && (
                <a href={page.url} target="_blank" rel="noopener noreferrer"
                  title="Opens the studio's live page as a preview: no lead is made, not counted as a visit"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border bg-white text-[#0b7a7a] border-[#0e9c9c] hover:bg-[#e8f7f6]">
                  👁 {page.label} ↗
                </a>
              )}
            </div>
          );
        })()}
        <span className="text-[11px] text-[#8595a8] ml-auto whitespace-nowrap">
          {open ? ago(a.created_at) : <>{`${a.muted ? "muted" : "resolved"} ${a.resolved_at ? ago(a.resolved_at) : ""}`}{a.resolved_by ? <> by {a.resolved_by.startsWith("system") ? a.resolved_by : <TeamName name={a.resolved_by} label={a.resolved_by.split("@")[0]} />}</> : ""}</>}
        </span>
      </div>
      <div className="mt-2 text-sm font-semibold text-[#1c2f4a]">{a.title}</div>
      {a.type === "address_fix" && <AddressFix a={a} />}
      {a.detail && a.type !== "address_fix" && (
        <div className={cn("mt-1 text-[13px] text-[#5a6b82] whitespace-pre-wrap", !expanded && "line-clamp-3")}>
          {a.detail}
        </div>
      )}
      <div className="mt-2 flex items-center gap-2">
        {a.detail && a.detail.length > 160 && a.type !== "address_fix" && (
          <button onClick={() => setExpanded((v) => !v)} className="text-xs font-semibold text-[#34568a] hover:text-[#0e8f88]">
            {expanded ? "Less" : "More"}
          </button>
        )}
        {open && canApply && (
          <button
            onClick={() => onAction(a.id, "apply")}
            disabled={busy}
            title={a.type === "pay_link" ? "Save the right pay link in GoHighLevel, then read it back to check" : "Save the suggested address in GoHighLevel, then read it back to check"}
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border bg-[#15B7AE] text-white border-[#15B7AE] hover:bg-[#0e8f88] disabled:opacity-50"
          >
            {busy && <Loader2 size={12} className="animate-spin" />}
            {a.type === "pay_link" ? "Fix" : "Approve"}
          </button>
        )}
        <button
          onClick={() => onAction(a.id, open ? "resolve" : "reopen")}
          disabled={busy}
          className={cn(
            "px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50",
            !(open && canApply) && "ml-auto",
            open && !canApply
              ? "bg-[#15B7AE] text-white border-[#15B7AE] hover:bg-[#0e8f88]"
              : "bg-white text-[#34568a] border-[#d7e0ea] hover:border-[#15B7AE]"
          )}
        >
          {open ? (a.type === "address_fix" ? "Fixed by hand" : "Resolve") : a.muted ? "Unmute" : "Reopen"}
        </button>
        {open && (
          <button
            onClick={() => onAction(a.id, "mute")}
            disabled={busy}
            title="Resolve and never bring this one up again (Reopen in the resolved list undoes it)"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border bg-white text-[#697a91] border-[#d7e0ea] hover:border-[#8595a8] hover:text-[#1f3559] disabled:opacity-50"
          >
            🔕 Don&apos;t show again
          </button>
        )}
      </div>
    </div>
  );
}

export default function AlertsPage() {
  const { role, loading: roleLoading } = useUser();
  const [open, setOpen] = useState<AlertRow[]>([]);
  const [coachRows, setCoachRows] = useState<CoachRow[]>([]);
  const [view, setView] = useState<"mine" | "coaches">("mine");
  const [resolved, setResolved] = useState<AlertRow[]>([]);
  const [onHold, setOnHold] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [showResolved, setShowResolved] = useState(false);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const r = await fetch("/api/alerts");
      if (r.ok) {
        const j = (await r.json()) as { open: AlertRow[]; coach?: CoachRow[]; resolved: AlertRow[]; onHold?: number };
        setOpen(j.open ?? []);
        setCoachRows(j.coach ?? []);
        setResolved(j.resolved ?? []);
        setOnHold(j.onHold ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (role === "admin") load(); }, [role, load]);

  // Fresh alerts without anyone touching anything — same pattern as the AI tab.
  useEffect(() => {
    if (role !== "admin") return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load({ silent: true });
    }, 60_000);
    return () => clearInterval(t);
  }, [role, load]);

  const onAction = async (id: string, action: AlertAction) => {
    setBusyId(id);
    try {
      const r = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        window.alert(j.error || `That did not work (error ${r.status}). Refresh the page to see whether it was saved.`);
      }
      await load({ silent: true });
    } finally {
      setBusyId(null);
    }
  };

  const types = useMemo(() => Array.from(new Set(open.map((a) => a.type))), [open]);
  const listed = filter === "all" ? open : open.filter((a) => a.type === filter);

  if (roleLoading) return <div className="flex items-center justify-center h-full"><Loader2 className="animate-spin text-[#15B7AE]" /></div>;
  if (role !== "admin") return <div className="p-8 text-sm text-[#697a91]">Admins only.</div>;

  return (
    <div className="p-3 sm:p-5 max-w-3xl mx-auto w-full">
      {/* My alerts ↔ the coaches' client alerts (owner 12/04/2026). */}
      <div className="mb-3 inline-flex rounded-lg border border-[#d7e0ea] bg-[#f6f9fc] p-0.5">
        {([["mine", `My alerts (${open.length})`], ["coaches", `Coaches (${coachRows.length})`]] as const).map(([v, label]) => (
          <button key={v} onClick={() => setView(v)}
            className={cn("px-3 py-1.5 rounded-md text-xs font-semibold", view === v ? "bg-white text-[#1c2f4a] shadow-sm" : "text-[#697a91] hover:text-[#1c2f4a]")}>
            {label}
          </button>
        ))}
      </div>
      {view === "coaches" ? <CoachesView rows={coachRows} onAction={onAction} busyId={busyId} /> : <>
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="text-lg font-bold text-[#1c2f4a]">🚨 Alerts</h1>
        <span className={cn(
          "inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold",
          open.length ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"
        )}>
          {open.length ? `${open.length} open` : "all clear"}
        </span>
        {onHold > 0 && (
          <span title="Alerts for clients marked Paused on the Clients sheet. They come back by themselves when the client is Live again."
            className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
            ⏸ {onHold} waiting (client paused)
          </span>
        )}
        {/* Filter rides on the headline row (owner 10/29/2026: save scrolling). */}
        {types.length > 1 && (
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="text-sm border border-[#d7e0ea] rounded-lg px-3 py-1 bg-white text-[#34568a] font-semibold"
          >
            <option value="all">All alerts ({open.length})</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {typeMeta(t).icon} {typeMeta(t).label} ({open.filter((a) => a.type === t).length})
              </option>
            ))}
          </select>
        )}
        <button onClick={() => load()} title="Refresh" className="ml-auto p-1.5 rounded-lg border border-[#d7e0ea] text-[#34568a] hover:border-[#15B7AE]">
          <RefreshCw size={14} className={cn(loading && "animate-spin")} />
        </button>
      </div>

      <div className="mt-3 space-y-2">
        {loading && !open.length ? (
          <div className="flex justify-center p-8"><Loader2 className="animate-spin text-[#15B7AE]" /></div>
        ) : listed.length ? (
          listed.map((a) => <AlertCard key={a.id} a={a} onAction={onAction} busy={busyId === a.id} />)
        ) : (
          <div className="rounded-xl border border-dashed border-[#d7e0ea] p-8 text-center text-sm text-[#8595a8]">
            ✅ Nothing on fire. New alerts show up here on their own.
          </div>
        )}
      </div>

      {resolved.length > 0 && (
        <div className="mt-6">
          <button onClick={() => setShowResolved((v) => !v)} className="text-xs font-semibold text-[#8595a8] hover:text-[#34568a]">
            {showResolved ? "▾" : "▸"} Resolved ({resolved.length})
          </button>
          {showResolved && (
            <div className="mt-2 space-y-2">
              {resolved.map((a) => <AlertCard key={a.id} a={a} onAction={onAction} busy={busyId === a.id} />)}
            </div>
          )}
        </div>
      )}
      </>}
    </div>
  );
}
