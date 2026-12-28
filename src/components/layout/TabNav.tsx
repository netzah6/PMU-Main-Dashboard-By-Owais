"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useUser } from "@/lib/hooks/useUser";
import type { UserRole } from "@/lib/types";

// `collapsed` tabs stay off the bar behind a "⋯ More" toggle — their data
// already shows on the Clients tab, but the pages stay reachable for manual
// digging (user request 2026-08-27).
// `alsoRoles` opens an adminOnly tab to specific other roles — the page itself
// decides what those roles actually see (PPS Billing shows a coach only their
// own clients and none of the pending money).
// `hidden` tabs never show on the bar but still gate their page (who may open it).
type Tab = { label: string; href: string; adminOnly?: boolean; collapsed?: boolean; hidden?: boolean; alsoRoles?: NonNullable<UserRole>[] };

// Owner 12/02/2026: Coach Report, Presentations, Blast, Instagram, Reports and
// Upcoming moved under "⋯ More" ("too many tabs, it makes me confused").
const TABS: Tab[] = [
  // Order set by the user (2026-10-05): AI, Clients, CEO, then the rest as before.
  // Hidden from the menu (page still exists at /overview): Overview
  { label: "🤖 AI", href: "/ask" },
  { label: "👥 Clients", href: "/clients" },
  { label: "👑 CEO", href: "/ceo", adminOnly: true },
  // One place for the whole reactivation effort: former clients + demos that didn't close (owner, 2026-11-06).
  { label: "🔁 Win-back", href: "/winback", adminOnly: true },
  // Pay-per-appointment offer: tick people from the 12/09 list, one button adds them to the PPA AI automation (owner, 12/10/2026).
  // Owner 12/28/2026 (INBOX 314): hidden from the menu, its tracking is on Sales; page + data stay, still opens at /ppa-offer.
  { label: "💸 PPA Offer", href: "/ppa-offer", adminOnly: true, collapsed: true, hidden: true },
  // Sales + Subs sit right after AI, always visible (user request 2026-09-16).
  { label: "💼 Sales", href: "/sales", adminOnly: true }, // sales board (setter + closer KPIs & to-dos), demo checker, coach tracker
  // The appointment setter's discovery-call script: one page that splits into
  // Quick Start Call (brows under $400) or Demo Call (owner, 11/27/2026). Sales
  // seats get it on their bar right after Sales; admins and coaches can open
  // it too, under "⋯ More".
  { label: "📞 Call Script", href: "/call-script", adminOnly: true, collapsed: true, alsoRoles: ["sales", "closer", "setter"] }, // owner 12/02/2026: not for Client Success Coaches
  { label: "🔄 Subs", href: "/subscriptions", adminOnly: true }, // Square + dashboard billing — admins only
  // Hidden from the menu (page still exists at /payment-check) — owner request 2026-10-30.
  { label: "✅ Tasks", href: "/tasks" },
  { label: "📈 Performance", href: "/performance" },
  // Hidden from the menu (page still exists at /client-health) — owner request 2026-10-08.
  { label: "🚨 Alerts", href: "/alerts", adminOnly: true }, // CEO notification center — user request 2026-08-28
  // Lead-leak checklist, moved in from the separate tracker page so the nightly check can add leaks (owner, 11/23/2026).
  { label: "🩹 Leaks", href: "/leaks", adminOnly: true },
  // Coach-facing feed (client filled their info-request form, …). Hidden from the menu
  // (page still exists at /notifications) — owner request 2026-10-15.
  // CPD moved inside Performance as an admin-only view (owner, 11/27/2026); the old link redirects there.
  { label: "💰 CPD", href: "/cost-per-deposit", adminOnly: true, hidden: true },
  // Low deposit studios list, opened from a button on Performance (owner, 12/15/2026, task #76).
  { label: "📉 Low deposits", href: "/low-deposits", adminOnly: true, hidden: true },
  { label: "💵 Deposits", href: "/deposits" },
  { label: "📅 Bookings", href: "/bookings", collapsed: true },
  { label: "🧲 Leads", href: "/leads", collapsed: true },
  { label: "📞 Calls", href: "/calls", collapsed: true },
  // Build a partner agreement from the standard Scope of Service, edit it in
  // plain English, download it as a PDF (user request 2026-09-11). Sits right
  // after Calls (user request 2026-09-14).
  // One "Agreements" tab (owner, 11/26/2026): opens on "Send for signature"
  // (E-Sign — sales changes only the numbers, the client signs on
  // /sign/<token>), with "Signed agreements" next to it for the whole team.
  { label: "📝 Agreements", href: "/esign", adminOnly: true, alsoRoles: ["sales", "closer", "setter"] },
  // The old builder: off the bar (a button inside Agreements opens it),
  // still admins only.
  { label: "📝 Agreement builder", href: "/agreement", adminOnly: true, hidden: true },
  // Hidden from the menu (page still exists at /reply): AI Replies — merged into the AI chat
  // Hidden from the menu (page still exists at /agreements) — user request 2026-08-21
  // Hidden from the menu (pages still exist): CPL 7 Days, CPL 14 Days, Budget
  { label: "💎 LTV", href: "/ltv", adminOnly: true, collapsed: true }, // admins only
  { label: "🛡️ Chargebacks", href: "/chargebacks", adminOnly: true, collapsed: true }, // Square disputes + evidence prep — admins only
  // Pay-per-show tracking. Admins get the full billing desk; a Client Success
  // Coach gets their own clients and the money already collected (2026-09-08).
  { label: "🧾 PPA Billing", href: "/v3-billing", adminOnly: true, alsoRoles: ["editor"] },
  // Monthly Managed Accounts Accountability Report — replaces the GHL form
  // (user request 2026-09-21). Coaches file it; admin reviews it in Alerts.
  { label: "📋 Coach Report", href: "/coach-report", adminOnly: true, alsoRoles: ["editor"], collapsed: true },
  // Every deck and tool a coach shows on a client call + her profile picture
  // for the Launch Call decks (owner, 11/26/2026). Admins + coaches.
  { label: "🎬 Presentations", href: "/presentations", adminOnly: true, alsoRoles: ["editor"], collapsed: true },
  { label: "🚀 Onboarding", href: "/onboarding" }, // setup checklist + Check Setup — whole team runs their own checks
  { label: "🧪 Funnels", href: "/funnels", adminOnly: true, alsoRoles: ["editor"] }, // one-box funnels — coaches see the client funnels read-only (user request 2026-09-14)
  // Our Instagram follows + engages with every client via the Mac Mini (owner 2026-10-30).
  { label: "📸 Instagram", href: "/instagram", adminOnly: true, collapsed: true },
  // Removed 2026-09-26 (user request "we don't need it anymore on the dashboard"):
  // Pixel Checking — the tab, the /pixel-checking page and the /api/pixel-check
  // route are all gone. The pixel_checks table still holds the audit rows.
  // Cleanup is no longer a tab (owner, 2026-09-29): the wipe + pool tools sit
  // inside Onboarding as an admin-only section; /cleanup redirects there.
  { label: "🕵️ Logs", href: "/activity", adminOnly: true, collapsed: true }, // team-member change log
  { label: "📣 Blast", href: "/blast", collapsed: true }, // text blasts — human-confirmed; admins + coaches (user request 2026-08-27)
  { label: "🗺️ Map", href: "/map" },
  { label: "📊 Reports", href: "/reports", collapsed: true },
  // Every planned launch, test readout and open decision by date (owner, 2026-11-03).
  // Last main tab, right after Reports (owner, 2026-11-09).
  { label: "🗓️ Upcoming", href: "/upcoming", adminOnly: true, collapsed: true },
];

// Strict per-role allowlists — these roles see ONLY the listed tabs.
const TAB_OPENS_KEY = "pmu-tab-opens-v1";
const MIN_OPENS_TO_SORT = 20;

const VA_TABS = new Set(["/clients", "/onboarding"]);
const MEDIA_BUYER_TABS = new Set([
  // Clients dropped 2026-09-08 — a media buyer works from Performance and the
  // funnels; the client profiles carry contact and billing detail they do not
  // need. Pixel Checking sat in here too until it was removed 2026-09-26.
  "/tasks", "/performance", "/onboarding", "/leads",
  "/funnels", // B2C only; may edit each funnel's OFFER (user request 2026-09-25)
]);

// Sales seats: the Sales tab plus Tasks (the tasks API already shows a
// non-admin only the tasks assigned to them — user request 2026-09-17).
const SALES_TABS = new Set(["/sales", "/call-script", "/tasks", "/esign"]);

const ALLOWLISTS: Partial<Record<NonNullable<UserRole>, Set<string>>> = {
  va: VA_TABS,
  media_buyer: MEDIA_BUYER_TABS,
  setter: SALES_TABS,
  closer: SALES_TABS,
  sales: SALES_TABS,
};

// Where a role lands when it opens a page it may not see (RoleGate) — the
// first tab it is allowed to open, so an allowlist role without /clients
// never bounces in a loop.
export function homeFor(role: UserRole | null): string {
  const allow = role ? ALLOWLISTS[role] : undefined;
  if (!allow) return "/clients";
  return TABS.find((t) => allow.has(t.href))?.href ?? "/clients";
}

// Which pages each role may actually OPEN. Hiding a tab is not access
// control — RoleGate in DashboardShell calls this on every navigation and
// bounces a disallowed URL to /clients. Kept next to TABS so the tab list
// and the gate can never disagree.
export function pathAllowedFor(role: UserRole | null, pathname: string): boolean {
  const hit = TABS.find((t) => pathname === t.href || pathname.startsWith(t.href + "/"));
  // Allowlist roles (VA, Media Buyer): their tabs and nothing else — the
  // allowlist wins over adminOnly (e.g. Funnels for media buyers).
  const allow = role ? ALLOWLISTS[role] : undefined;
  if (allow) return !!hit && allow.has(hit.href);
  // Pages outside the tab list guard themselves (/settings is admin-gated).
  if (!hit) return true;
  if (!hit.adminOnly) return true;
  return role === "admin" || (!!role && !!hit.alsoRoles?.includes(role));
}

export function TabNav() {
  const pathname = usePathname();
  const { role } = useUser();
  const allow = role ? ALLOWLISTS[role] : undefined;
  const tabs = TABS.filter((t) =>
    !t.hidden && (allow ? allow.has(t.href) : pathAllowedFor(role, t.href))
  )
    // An allowlist role's bar is short — show every tab directly instead of
    // hiding some (e.g. Leads) behind "⋯ More".
    .map((t) => (allow ? { ...t, collapsed: false } : t));

  const isActive = (t: Tab) => pathname === t.href || pathname.startsWith(t.href + "/");

  /* Most-used tabs first (owner, 11/15/2026: "organize my tabs according to
     the tabs I use more often"). Each open is counted in this browser; once
     there are enough opens the main tabs sort by count (ties keep the list
     order). The "⋯ More" group stays at the right. */
  const [opens, setOpens] = useState<Record<string, number>>({});
  useEffect(() => {
    try { setOpens(JSON.parse(localStorage.getItem(TAB_OPENS_KEY) || "{}")); } catch { /* storage blocked */ }
  }, []);
  useEffect(() => {
    const hit = TABS.find((t) => pathname === t.href || pathname.startsWith(t.href + "/"));
    if (!hit) return;
    setOpens((prev) => {
      const next = { ...prev, [hit.href]: (prev[hit.href] ?? 0) + 1 };
      try { localStorage.setItem(TAB_OPENS_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
      return next;
    });
  }, [pathname]);
  const totalOpens = Object.values(opens).reduce((a, b) => a + b, 0);
  const mainTabs = tabs.filter((t) => !t.collapsed);
  const orderedMain = totalOpens >= MIN_OPENS_TO_SORT
    ? mainTabs.map((t, i) => ({ t, i })).sort((a, b) => (opens[b.t.href] ?? 0) - (opens[a.t.href] ?? 0) || a.i - b.i).map((x) => x.t)
    : mainTabs;
  const collapsedTabs = tabs.filter((t) => t.collapsed);
  // Being ON one of the hidden pages keeps the group visible — otherwise the
  // active tab would have no highlight anywhere on the bar.
  const onCollapsed = collapsedTabs.some(isActive);
  const [moreOpen, setMoreOpen] = useState(false);
  const showCollapsed = moreOpen || onCollapsed;

  // Open-alert count for the 🚨 tab's red badge — admins only, refreshed
  // every minute so a new alert shows up without touching the page.
  const [alertCount, setAlertCount] = useState(0);
  useEffect(() => {
    if (role !== "admin") return;
    let stop = false;
    const poll = () =>
      fetch("/api/alerts?count=1")
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (!stop && j) setAlertCount(Number(j.open) || 0); })
        .catch(() => {});
    poll();
    const t = setInterval(() => { if (document.visibilityState === "visible") poll(); }, 60_000);
    return () => { stop = true; clearInterval(t); };
  }, [role]);

  const linkCls = (active: boolean) => cn(
    "px-4 py-3 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors tracking-tight",
    active
      ? "border-[#15B7AE] text-[#0e8f88]"
      : "border-transparent text-[#34568a] hover:text-[#0e8f88] hover:border-[#d7e0ea]"
  );

  // The bar: main tabs in order, then the collapsed group at the VERY RIGHT —
  // a "⋯ More" chip when hidden, the tabs (+ a ✕ to re-hide) when shown.
  return (
    <nav
      className="flex overflow-x-auto border-b border-[#e4ebf2] bg-white px-2 gap-0 flex-shrink-0"
      style={{ scrollbarWidth: "none" }}
    >
      {orderedMain.map((tab) => (
        <Link key={tab.href} href={tab.href} className={linkCls(isActive(tab))}>
          {tab.label}
          {tab.href === "/alerts" && alertCount > 0 && (
            <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold align-middle">
              {alertCount > 99 ? "99+" : alertCount}
            </span>
          )}
        </Link>
      ))}
      {collapsedTabs.length > 0 && !showCollapsed && (
        <button key="more" onClick={() => setMoreOpen(true)}
          title={`Show ${collapsedTabs.map((t) => t.label.replace(/^\S+\s/, "")).join(", ")}`}
          className={linkCls(false)}>
          ⋯ More
        </button>
      )}
      {showCollapsed && collapsedTabs.map((tab) => (
        <Link key={tab.href} href={tab.href} className={linkCls(isActive(tab))}>
          {tab.label}
        </Link>
      ))}
      {/* ✕ only when the group CAN close — hiding the page you're standing on
          would drop its highlight. */}
      {showCollapsed && !onCollapsed && (
        <button key="less" onClick={() => setMoreOpen(false)} title="Hide these tabs again"
          className={cn(linkCls(false), "text-[#8595a8]")}>
          ✕
        </button>
      )}
    </nav>
  );
}
