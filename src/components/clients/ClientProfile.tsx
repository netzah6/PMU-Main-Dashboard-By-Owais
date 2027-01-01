"use client";
import { NOT_INTERESTED_TIP, isNotInterested, versionStyle } from "@/lib/version-style";
import { useState, useCallback, useRef, useEffect } from "react";
import { Edit2, Save, X, MessageSquare, TrendingUp, ChevronDown, Clock, Copy, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge, statusVariant } from "@/components/ui/Badge";
import { StepTracker } from "./StepTracker";
import { AppointmentFeedback } from "./AppointmentFeedback";
import { CloseBotBadge } from "./CloseBotBadge";
import { LoginAccessBadge } from "./LoginAccessBadge";
import { ActivityTabs, RangePicker, type Range } from "./ActivityTabs";
import { formatCurrency, formatPercent, userColor, cn } from "@/lib/utils";
import type { ClientRecord, PaymentRecord, UserRole } from "@/lib/types";
import { fbAdsManagerUrl, fbBillingUrl, type ResolvedStatus } from "@/lib/ad-account-status";

interface ClientProfileProps {
  client: ClientRecord;
  role: UserRole | null;
  deposits: Record<string, unknown>[];
  bookings: Record<string, unknown>[];
  leads: Record<string, unknown>[];
  calls: Record<string, unknown>[];
  performance: Record<string, unknown>[];
  payment?: PaymentRecord | null;
  onUpdate?: (updated: ClientRecord) => void;
}

// Selectable client statuses (written back to the sheet's col_1).
const STATUS_OPTIONS = ["Onboarding", "Live", "Paused", "Offboarded", "Lost"];
const VERSION_OPTIONS = ["(V3)", "(V2.3)", "(V1)", "Not Interested"];
const TEAM_OPTIONS = ["Francisco", "Stephanie", "Nicolas", "Dana", "Marie"];
function statusColors(s: string): { bg: string; color: string; border: string } {
  const u = s.toLowerCase();
  if (u === "onboarding") return { bg: "#e8f0fe", color: "#1d4ed8", border: "#bfdbfe" };
  if (u === "live") return { bg: "#e6f7ee", color: "#15803d", border: "#86efac" };
  if (u === "paused") return { bg: "#fff7ec", color: "#d97706", border: "#fcd9a8" };
  if (u === "lost") return { bg: "#fde8ee", color: "#e11d48", border: "#f5c2cf" };
  return { bg: "#f1f5f9", color: "#64748b", border: "#d7e0ea" }; // offboarded / other
}

// Per-user color for the Assigned / Media Buyer controls — consistent with the
// userColor() palette used everywhere else; empty = plain white.
function teamColorStyle(name: unknown): React.CSSProperties {
  const c = userColor(typeof name === "string" ? name : String(name ?? ""));
  return c
    ? { background: c.bg, color: c.text, borderColor: c.border }
    : { background: "#ffffff", color: "#34568a", borderColor: "#d7e0ea" };
}

// Fields editable in the edit panel
// Edit Profile only changes the two name fields; everything else is changed via
// the inline dropdowns in the header.
const EDIT_FIELDS = [
  { key: "business_name",   label: "Business Name",     sheetKey: "Business Name" },
  { key: "owner_name",      label: "Owner Full Name",   sheetKey: "Owner Full Name" },
];
// Name fields are edited at the top of the panel, so they're excluded from the
// editable detail grid at the bottom (which covers everything else).
const NAME_SHEET_KEYS = new Set(EDIT_FIELDS.map((f) => f.sheetKey));

const GHL_LOCATION = process.env.NEXT_PUBLIC_GHL_LOCATION_ID ?? "SfpNMJ5YU9lBkxss47lK";

// Current GMT offset for a time zone, e.g. "GMT-5" (DST-aware for today's date).
/* Ad account button beside the local time (owner 12/21/2026: "same like we
   have on the performance main menu tab"): the same link as the Performance
   Status column. Shown only when Facebook's nightly read knows her ad account. */
function AdAccountLink({ info }: { info: ResolvedStatus | null }) {
  if (!info || info.source !== "facebook" || !/^\d{5,25}$/.test(info.accountId ?? "")) return null;
  const unpaid = /UNSETTLED/i.test(String(info.status ?? "")); // same rule as Performance: unpaid → payment page
  return unpaid ? (
    <a href={fbBillingUrl(info.accountId!)} target="_blank" rel="noopener noreferrer"
      title={`Opens the payment page of ad account "${info.fbName ?? info.accountId}" on Facebook in a new tab. Only a link: the dashboard pays or changes nothing.`}
      aria-label="Open Facebook payment page"
      className="inline-flex items-center px-1.5 py-0.5 rounded-full border text-[11px] leading-none font-semibold border-[#f5c2cf] text-[#be123c] hover:bg-[#fde8ee] whitespace-nowrap">
      💳 Ad account ↗
    </a>
  ) : (
    <a href={fbAdsManagerUrl(info.accountId!)} target="_blank" rel="noopener noreferrer"
      title={`Opens ad account "${info.fbName ?? info.accountId}" on Facebook in a new tab.`}
      aria-label="Open ad account on Facebook"
      className="inline-flex items-center px-1.5 py-0.5 rounded-full border text-[11px] leading-none font-semibold border-[#cbd5e1] text-[#0e8f88] hover:bg-[#e2f6f4] hover:border-[#0e9c9c] whitespace-nowrap">
      Ad account ↗
    </a>
  );
}

function gmtOffset(tz: string): string | null {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value ?? "";
    const m = name.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/);
    if (!m) return name || null;
    const h = parseInt(m[1], 10);
    const min = m[2] && m[2] !== "00" ? `:${m[2]}` : "";
    return `GMT${h >= 0 ? "+" : ""}${h}${min}`;
  } catch {
    return null;
  }
}

export function ClientProfile({
  client, role, deposits, bookings, leads, calls, performance, payment, onUpdate,
}: ClientProfileProps) {
  const [localClient, setLocalClient] = useState<ClientRecord>(client);
  const [activityRange, setActivityRange] = useState<Range>("all"); // 7/14/30/All, shown in the Activity title line
  /* Media buyers = admins + media_buyer users with a team name on Settings
     (owner, 2026-10-13). Falls back to the old fixed list until it loads. */
  const [mediaBuyers, setMediaBuyers] = useState<string[] | null>(null);
  useEffect(() => {
    fetch("/api/users/team?kind=media_buyer").then((r) => r.json()).then((j) => { if (Array.isArray(j.names)) setMediaBuyers(j.names); }).catch(() => undefined);
  }, []);
  const mediaBuyerOptions = mediaBuyers ?? TEAM_OPTIONS;
  /* Client Success Coaches = admins + editors with a team name on Settings
     (owner, 10/28/2026: Mayela was invited but missing from Assigned — the
     list was hard-coded). Older names stay so existing assignments still
     show and can be picked. */
  const [coaches, setCoaches] = useState<string[] | null>(null);
  useEffect(() => {
    fetch("/api/users/team?kind=coach").then((r) => r.json()).then((j) => { if (Array.isArray(j.names)) setCoaches(j.names); }).catch(() => undefined);
  }, []);
  const assignedOptions = [...new Set([...(coaches ?? []), ...TEAM_OPTIONS])];
  const [editMode, setEditMode] = useState(false);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const editOriginalRef = useRef<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const payRef = useRef<HTMLDivElement>(null);

  // Close the payment popover on outside click
  useEffect(() => {
    if (!showPayment) return;
    function onClick(e: MouseEvent) {
      if (payRef.current && !payRef.current.contains(e.target as Node)) setShowPayment(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [showPayment]);

  const canEdit = role === "admin" || role === "editor";
  const ghlContactId = String(localClient._id2 ?? "");
  // Live IG-widget truth from the one-box funnel for the onboarding tracker.
  const [igOn, setIgOn] = useState<boolean | null>(null);
  useEffect(() => {
    const name = String(localClient.business_name ?? "").trim();
    if (!name) return;
    let cancelled = false;
    fetch(`/api/onebox/ig-presence?name=${encodeURIComponent(name)}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) setIgOn(j?.found ? !!j.on : null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [localClient.business_name]);
  const ghlUrl = ghlContactId
    ? `https://app.gohighlevel.com/v2/location/${GHL_LOCATION}/contacts/detail/${ghlContactId}`
    : null;

  // Client's time zone + their current local time. Primary source: their own
  // GHL SUB-ACCOUNT's timezone (every location has one). Fallback: the
  // agency-side contact's timezone field (rarely set).
  const [tz, setTz] = useState<string | null>(null);
  // Her own GHL sub-account (same lookup as the time zone); undefined = loading, null = none.
  const [subLoc, setSubLoc] = useState<string | null | undefined>(undefined);
  const tzBusiness = String(localClient.business_name ?? "").trim();
  useEffect(() => {
    setTz(null);
    setSubLoc(undefined);
    let cancelled = false;
    (async () => {
      if (!tzBusiness) setSubLoc(null);
      if (tzBusiness) {
        try {
          const r = await fetch(`/api/ghl/location-tz?business=${encodeURIComponent(tzBusiness)}`);
          const d = r.ok ? await r.json() : null;
          if (cancelled) return;
          setSubLoc(d?.locationId ?? null);
          if (d?.timezone) { setTz(d.timezone); return; }
        } catch { if (!cancelled) setSubLoc(null); /* fall through to contact */ }
      }
      if (!ghlContactId || cancelled) return;
      try {
        const r = await fetch(`/api/ghl/contact/${ghlContactId}`);
        const d = r.ok ? await r.json() : null;
        if (!cancelled && d?.timezone) setTz(d.timezone);
      } catch { /* leave unset */ }
    })();
    return () => { cancelled = true; };
  }, [ghlContactId, tzBusiness]);
  const tzTime = tz
    ? (() => { try { return new Date().toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }); } catch { return null; } })()
    : null;
  const tzOffset = tz ? gmtOffset(tz) : null;

  // Does this client have a one-box funnel, and is it live? Read from the
  // onebox_active_clients view (one-box clients joined to Clients Master by
  // business name); no row = never set up (user request 2026-09-14).
  const [onebox, setOnebox] = useState<{ status: string; slug: string; frozen?: boolean } | null | undefined>(undefined);
  useEffect(() => {
    setOnebox(undefined);
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/onebox/status?business=${encodeURIComponent(tzBusiness)}`);
        const d = r.ok ? await r.json() : null;
        if (!cancelled) setOnebox(d?.status ? { status: d.status, slug: d.slug, frozen: !!d.frozen } : null);
      } catch { if (!cancelled) setOnebox(null); }
    })();
    return () => { cancelled = true; };
  }, [tzBusiness]);

  const rowNumber = Number(localClient._row_number ?? localClient.row_number ?? 0);

  // Daily ad budget (owner 12/22/2026): the same number as the Performance
  // tab's Daily Budget column (Facebook's nightly read). Nothing found = "—".
  const [budget, setBudget] = useState<{ budget: number | null; source: string | null; campaigns?: number; paused?: boolean; why?: string } | undefined>(undefined);
  useEffect(() => {
    setBudget(undefined);
    if (!rowNumber) { setBudget({ budget: null, source: null }); return; }
    let cancelled = false;
    fetch(`/api/clients/budget?row=${rowNumber}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setBudget(d && !d.error ? d : { budget: null, source: null }); })
      .catch(() => { if (!cancelled) setBudget({ budget: null, source: null }); });
    return () => { cancelled = true; };
  }, [rowNumber]);
  /* Ad account button (owner 12/21/2026): everyone who may open the Performance
     tab (not VAs, who don't see Performance). */
  const [fbAcct, setFbAcct] = useState<ResolvedStatus | null>(null);
  useEffect(() => {
    setFbAcct(null);
    if (!rowNumber || role === "va") return;
    let cancelled = false;
    fetch(`/api/performance/account-status?row=${rowNumber}`).then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!cancelled) setFbAcct((j?.info ?? null) as ResolvedStatus | null); }).catch(() => {});
    return () => { cancelled = true; };
  }, [rowNumber, role]);

  /* "Set up account" (admin, 10/15/2026): only for a client who has no
     GoHighLevel sub-account yet. Opens (or creates) their Onboarding card,
     pre-filled from this sheet row; the approval and the run live there. */
  const [setupInfo, setSetupInfo] = useState<{ eligible: boolean; card: { id: string; approved: boolean } | null } | null>(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const setupOwner = String(localClient.owner_name ?? "").trim();
  useEffect(() => {
    setSetupInfo(null);
    if ((role !== "admin" && role !== "editor") || (!setupOwner && !tzBusiness)) return;
    let cancelled = false;
    fetch(`/api/onboarding/setup-start?owner=${encodeURIComponent(setupOwner)}&business=${encodeURIComponent(tzBusiness)}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) setSetupInfo({ eligible: !!j.eligible, card: j.card ?? null }); })
      .catch(() => { if (!cancelled) setSetupInfo({ eligible: false, card: null }); });
    return () => { cancelled = true; };
  }, [role, setupOwner, tzBusiness]);
  const startSetup = useCallback(async () => {
    if (setupBusy) return;
    setSetupBusy(true);
    try {
      const r = await fetch("/api/onboarding/setup-start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rowNumber, owner: setupOwner, business: tzBusiness }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not open the setup");
      window.location.href = `/onboarding?open=${encodeURIComponent(j.id)}`;
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
      setSetupBusy(false);
    }
  }, [setupBusy, rowNumber, setupOwner, tzBusiness]);

  const perfRecord = performance.find(
    (p) => String(p.client_name ?? "").toLowerCase() === String(localClient.business_name ?? "").toLowerCase()
  ) as Record<string, unknown> | undefined;

  // Price comes from the financing sheet's latest month (client_payments).
  // Fall back to the clients sheet "p" column if there's no payment record.
  // 182 of 285 financing rows carry $0 in the USD column with the real plan in
  // the notes ("$50 deposit + $45 per show" — Henry Von Norden, user report
  // 2026-09-05). A bare $0 read as "pricing missing", so a zero price falls
  // through to the plan text.
  const usdNum = Number(payment?.usd ?? NaN);
  const hasRealPrice = Number.isFinite(usdNum) && usdNum > 0;
  const planNote = String(payment?.notes ?? "").trim().replace(/\s+/g, " ");
  // Which plan the client is on, read from the financing sheet's Payment
  // Status (same row the price comes from). The sheet only fills that cell for
  // the exceptions — PPS, Paused, Grace — so a blank means an ordinary monthly
  // plan, i.e. Standard. No sheet row at all is genuinely unknown, and shows
  // "—" rather than guessing Standard. Matches getPpaRoster's PPA/PPS test so
  // the Clients tab and PPS Billing can never disagree about who is PPS.
  const payStatus = String(payment?.payment_status ?? "").toLowerCase();
  const program = !payment
    ? null
    : payStatus.includes("pps") || payStatus.includes("ppa")
      ? "PPS (Pay Per Show)"
      : "Standard";
  const priceDisplay = hasRealPrice
    ? formatCurrency(String(payment!.usd))
    : planNote
      ? (planNote.length > 34 ? `${planNote.slice(0, 34)}\u2026` : planNote)
      : payment?.usd != null
        ? formatCurrency(String(payment.usd))
        : formatCurrency(String(localClient.p ?? ""));

  // ── Edit panel ──────────────────────────────────────────────────────────
  // Edit Profile opens one edit mode covering the names (top) + every detail
  // field (bottom box). Values are keyed by their Google Sheet column name.
  function openEdit() {
    const vals: Record<string, string> = {};
    EDIT_FIELDS.forEach(({ sheetKey, key }) => {
      vals[sheetKey] = String(localClient[sheetKey] ?? localClient[key] ?? "");
    });
    DETAIL_FIELDS.forEach(({ key }) => {
      if (!(key in vals)) vals[key] = String(localClient[key] ?? "");
    });
    editOriginalRef.current = { ...vals };
    setEditValues(vals);
    setEditMode(true);
  }

  const saveEdit = useCallback(async () => {
    if (!rowNumber) { toast.error("Row number missing — re-sync first"); return; }
    const original = editOriginalRef.current;
    // Only write the columns that actually changed (field-scoped) so untouched
    // columns — like the status column — are never overwritten.
    const changed = Object.keys(editValues).filter((k) => editValues[k] !== (original[k] ?? ""));
    if (changed.length === 0) { setEditMode(false); return; }

    setSaving(true);
    const updated: ClientRecord = { ...localClient };
    changed.forEach((sheetKey) => {
      updated[sheetKey] = editValues[sheetKey];
      const alias = DETAIL_ALIAS[sheetKey];
      if (alias) updated[alias] = editValues[sheetKey];
    });
    setLocalClient(updated);
    setEditMode(false);

    try {
      const res = await fetch("/api/sync/clients_master", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowNumber, rowData: updated, columns: changed }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Save failed");
      const n = changed.length;
      if (json.sheetsUpdated) {
        toast.success(`Saved ${n} field${n > 1 ? "s" : ""} — Supabase + Google Sheet updated ✓`);
      } else if (json.sheetsError) {
        toast.success("Saved to dashboard (Sheets: " + json.sheetsError + ")");
      } else {
        toast.success("Saved to dashboard");
      }
      onUpdate?.(updated);
    } catch (e) {
      toast.error(`Save failed: ${e}`);
      setLocalClient(client);
    } finally {
      setSaving(false);
    }
  }, [rowNumber, localClient, editValues, client, onUpdate]);

  // ── Step tracker save ────────────────────────────────────────────────────
  const saveStep = useCallback(async (stepIndex: number, key: string, value: boolean | string) => {
    if (!rowNumber) { toast.error("Row number missing — re-sync first"); return; }
    // key is the actual field name e.g. "Launch Call", "A2P Verified" etc.
    const updated: ClientRecord = {
      ...localClient,
      [key]: value,
    };
    setLocalClient(updated);
    try {
      const res = await fetch("/api/sync/clients_master", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowNumber, rowData: updated, columns: [key] }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      const msg = typeof value === "boolean"
        ? `${key} ${value ? "checked" : "unchecked"}`
        : `${key} updated`;
      toast.success(msg);
      onUpdate?.(updated);
    } catch (e) {
      toast.error(`Failed: ${e}`);
      setLocalClient(client);
    }
  }, [rowNumber, localClient, client, onUpdate]);

  /* ── Move to First Cycle (owner, 10/27/2026) ───────────────────────────────
     Offered right after the status becomes Live. Ticking the box shows the
     login email / password / funnel link; "Send" saves them on the agency
     contact and THEN moves the deal, so the welcome texts are never blank. */
  const [firstCycle, setFirstCycle] = useState<{ open: boolean; checked: boolean; email: string; password: string; funnelUrl: string; loading: boolean; sending: boolean; fromSetup: boolean } | null>(null);
  const offerFirstCycle = useCallback(async () => {
    setFirstCycle({ open: true, checked: false, email: String(localClient["Email"] ?? ""), password: "", funnelUrl: "", loading: true, sending: false, fromSetup: false });
    try {
      const q = new URLSearchParams({ contactId: String(localClient["Contact ID"] ?? ""), email: String(localClient["Email"] ?? ""), business: tzBusiness });
      const r = await fetch(`/api/clients/first-cycle?${q}`);
      const j = r.ok ? await r.json() : {};
      setFirstCycle((f) => f ? { ...f, loading: false, email: j.email || f.email, password: j.password ?? "", funnelUrl: j.funnelUrl ?? "", fromSetup: !!j.fromSetup } : f);
    } catch { setFirstCycle((f) => f ? { ...f, loading: false } : f); }
  }, [localClient, tzBusiness]);
  const sendFirstCycle = useCallback(async () => {
    if (!firstCycle) return;
    setFirstCycle({ ...firstCycle, sending: true });
    try {
      const r = await fetch("/api/clients/first-cycle", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: String(localClient["Contact ID"] ?? ""), email: firstCycle.email, password: firstCycle.password, funnelUrl: firstCycle.funnelUrl, businessName: tzBusiness }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Failed");
      toast.success(j.already ? `Logins saved — the deal was already in ${j.stage}` : `Moved to ${j.stage} — the welcome texts are going out now`);
      setFirstCycle(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setFirstCycle((f) => f ? { ...f, sending: false } : f);
    }
  }, [firstCycle, localClient, tzBusiness]);

  // ── Quick status change (writes col_1 back to the sheet) ──────────────────
  const [statusSaving, setStatusSaving] = useState(false);
  const saveStatus = useCallback(async (newStatus: string) => {
    if (!rowNumber) { toast.error("Row number missing — re-sync first"); return; }
    if (newStatus === String(localClient.status ?? "")) return;
    const updated: ClientRecord = { ...localClient, status: newStatus, col_1: newStatus };
    setLocalClient(updated);
    setStatusSaving(true);
    try {
      const res = await fetch("/api/sync/clients_master", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowNumber, rowData: updated, columns: ["col_1"] }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Save failed");
      toast.success(json.sheetsUpdated ? `Status → ${newStatus} — Sheet updated ✓` : `Status → ${newStatus}`);
      onUpdate?.(updated);
      if (newStatus === "Live") void offerFirstCycle();
    } catch (e) {
      toast.error(`Status save failed: ${e}`);
      setLocalClient(client);
    } finally {
      setStatusSaving(false);
    }
  }, [rowNumber, localClient, client, onUpdate, offerFirstCycle]);

  // ── Quick version change (writes "Version" back to the sheet) ─────────────
  const [versionSaving, setVersionSaving] = useState(false);
  const saveVersion = useCallback(async (newVersion: string) => {
    if (!rowNumber) { toast.error("Row number missing — re-sync first"); return; }
    if (newVersion === String(localClient.version ?? "")) return;
    const updated: ClientRecord = { ...localClient, version: newVersion, Version: newVersion };
    setLocalClient(updated);
    setVersionSaving(true);
    try {
      const res = await fetch("/api/sync/clients_master", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowNumber, rowData: updated, columns: ["Version"] }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Save failed");
      toast.success(json.sheetsUpdated ? `Version → ${newVersion} — Sheet updated ✓` : `Version → ${newVersion}`);
      onUpdate?.(updated);
    } catch (e) {
      toast.error(`Version save failed: ${e}`);
      setLocalClient(client);
    } finally {
      setVersionSaving(false);
    }
  }, [rowNumber, localClient, client, onUpdate]);

  // ── Quick assign change (Assigned / Media Buyer) — writes that one column ──────
  const [assignSaving, setAssignSaving] = useState<string | null>(null);
  const saveTeam = useCallback(async (normKey: "assigned" | "media_buyer", sheetKey: string, value: string) => {
    if (!rowNumber) { toast.error("Row number missing — re-sync first"); return; }
    if (value === String(localClient[normKey] ?? "")) return;
    const updated: ClientRecord = { ...localClient, [normKey]: value, [sheetKey]: value };
    setLocalClient(updated);
    setAssignSaving(sheetKey);
    try {
      const res = await fetch("/api/sync/clients_master", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowNumber, rowData: updated, columns: [sheetKey] }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Save failed");
      toast.success(json.sheetsUpdated ? `${sheetKey} → ${value || "—"} — Sheet updated ✓` : `${sheetKey} → ${value || "—"}`);
      if (normKey === "assigned" && json.ghlAssign) {
        if (json.ghlAssign.ok) toast.success(`GoHighLevel owner → ${json.ghlAssign.userName} ✓`);
        else if (!json.ghlAssign.skipped) toast.error(`GoHighLevel not updated: ${json.ghlAssign.error}`);
      }
      onUpdate?.(updated);
    } catch (e) {
      toast.error(`${sheetKey} save failed: ${e}`);
      setLocalClient(client);
    } finally {
      setAssignSaving(null);
    }
  }, [rowNumber, localClient, client, onUpdate]);

  /* Survey page, Booking page, Her chats: on the FIRST header line, right after
     "Ad account" (owner 12/24/2026, INBOX #202). */
  const pageButtons = (
    <>
            {/* Survey and booking pages, like the Funnels tab (owner 12/22/2026).
                Read-only previews: no lead, no visit counted, nothing booked. A V1
                funnel has no booking page unless it is frozen. */}
            {onebox !== undefined && (() => {
              const chip = "text-[11px] font-semibold rounded-full px-1.5 py-0.5 whitespace-nowrap border inline-flex items-center gap-1";
              if (!onebox) return <span className={`${chip} bg-[#f1f5f9] text-[#94a3b8] border-[#e2e8f0]`} title="No one-box funnel for this client, so no survey or booking page">👁 Pages: —</span>;
              const base = `https://book.pmu-care.com/f/${onebox.slug}`;
              const ver = String(localClient.version ?? "");
              const v1 = /\bV1\b/i.test(ver) || isNotInterested(ver);
              return (
                <>
                  <a href={`${base}?preview=survey`} target="_blank" rel="noopener" title="Open her survey page (not counted as a visit or a lead)"
                    className={`${chip} bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#f1f5f9]`}>👁 Survey</a>
                  {v1 && !onebox.frozen
                    ? <span className={`${chip} bg-[#f1f5f9] text-[#94a3b8] border-[#e2e8f0]`} title="V1 funnel: survey then thank-you only, no booking page">👁 Booking: —</span>
                    : <a href={`${base}?preview=booking`} target="_blank" rel="noopener" title="Open her booking page without filling the survey (no lead is created)"
                        className={`${chip} bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#f1f5f9]`}>👁 Booking</a>}
                </>
              );
            })()}
            {/* Her sub-account chats (owner 12/24/2026, INBOX #200): opens the
                Conversations screen of HER GHL sub-account. Grey when none found. */}
            {subLoc !== undefined && (subLoc
              ? <a href={`https://app.gohighlevel.com/v2/location/${subLoc}/conversations/conversations`} target="_blank" rel="noopener"
                  title="Open the chats in her own GoHighLevel sub-account"
                  className="text-[11px] font-semibold rounded-full px-1.5 py-0.5 whitespace-nowrap border inline-flex items-center gap-1 bg-white text-[#34568a] border-[#cbd5e1] hover:bg-[#f1f5f9]">💬 Chats</a>
              : <span className="text-[11px] font-semibold rounded-full px-1.5 py-0.5 whitespace-nowrap border inline-flex items-center gap-1 bg-[#f1f5f9] text-[#94a3b8] border-[#e2e8f0]"
                  title="No GoHighLevel sub-account found for this business name">💬 Chats: —</span>)}
    </>
  );

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="h-full overflow-y-auto">
      {/* ── Header ── */}
      {/* Compact on phones — the header alone used to fill the first screen */}
      <div className="sticky top-0 z-10 px-3 sm:px-6 pt-3 sm:pt-5 pb-2.5 sm:pb-4 border-b border-[#e4ebf2] bg-[#eef2f7]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {/* Business name + copy beside the buttons; owner + local time on
                the full-width line below (owner 11/15/2026: 3 header lines on a
                phone, not 5). The ad-account name used to follow — nearly
                always the business name again, so it's gone (2026-09-13). */}
            <div className="flex items-center gap-1.5 min-w-0">
              <h2 className="text-xl font-bold text-[#1f3559] truncate min-w-[6rem]">{localClient.business_name || "—"}</h2>
              {localClient.business_name && <span className="shrink-0"><CopyButton value={String(localClient.business_name)} title="Copy business name" /></span>}
              <div className="hidden md:flex flex-wrap min-[1400px]:flex-nowrap min-[1400px]:shrink-0 items-center gap-x-1.5 gap-y-1 ml-2 min-w-0">
          <span className="text-sm text-[#697a91] inline-flex items-center gap-1.5 min-w-0 max-w-full">
            <span className="truncate">{localClient.owner_name || "—"}</span>
            {localClient.owner_name && <span className="shrink-0"><CopyButton value={String(localClient.owner_name)} title="Copy client full name" /></span>}
          </span>
          {tz && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#e6f7f5] text-[#0e8f88] border border-[#a7e3df] whitespace-nowrap"
              title={`Client time zone (from GoHighLevel): ${tz}${tzOffset ? ` (${tzOffset})` : ""}`}>
              <Clock size={11} />
              {tzTime ? <>{tzTime}<span className="hidden sm:inline"> local</span> · </> : null}
              {tz.split("/").pop()?.replace(/_/g, " ")}
              <span className="hidden sm:inline">{tzOffset ? ` (${tzOffset})` : ""}</span>
            </span>
          )}
          <AdAccountLink info={fbAcct} />
          {pageButtons}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {/* Desktop only. On a phone this opened the GHL website rather than the
                LeadConnector app — the deep link never took over reliably — so the
                button is hidden there instead of misleading (user, 2026-09-05). */}
            {ghlUrl && (
              <a href={ghlUrl} target="_blank" rel="noopener noreferrer"
                className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#e6f7f5] text-[#0e8f88] border border-[#a7e3df] hover:bg-[#e6f7f5] transition-colors">
                <MessageSquare size={12} /> Click To Chat
              </a>
            )}
            {(role === "admin" || role === "editor") && setupInfo && (setupInfo.eligible || setupInfo.card) && !editMode && (
              <button onClick={() => void startSetup()} disabled={setupBusy}
                title={setupInfo.card ? "Open this client's Onboarding card and setup run" : "No GoHighLevel account yet — open the Onboarding card, approve, and the dashboard + AI Agent set it up"}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#4f46e5] hover:bg-[#4338ca] text-white transition-colors disabled:opacity-60">
                {setupBusy ? <Loader2 size={12} className="animate-spin" /> : "🧩"}
                {/* Icon only on a phone — the words pushed the name onto extra lines. */}
                <span className="hidden sm:inline">{setupInfo.card ? (setupInfo.card.approved ? "Setup run" : "Continue setup") : "Set up account"}</span>
              </button>
            )}
            {canEdit && !editMode && (
              <button onClick={openEdit} title="Edit Profile" aria-label="Edit Profile"
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-[#e4ebf2] hover:bg-[#dbe5ef] text-[#1e2a3a] border border-[#d7e0ea] transition-colors">
                <Edit2 size={12} /> <span className="hidden sm:inline">Edit Profile</span>
              </button>
            )}
            {canEdit && editMode && (
              <>
                <button onClick={saveEdit} disabled={saving}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#1f3559] transition-colors disabled:opacity-60"
                  style={{ background: "#15B7AE" }}>
                  {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} {saving ? "Saving…" : "Save All"}
                </button>
                <button onClick={() => setEditMode(false)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#e4ebf2] hover:bg-[#dbe5ef] text-[#34568a] border border-[#d7e0ea] transition-colors">
                  <X size={12} /> Cancel
                </button>
              </>
            )}
          </div>
        </div>

        {/* Phone: owner + local time on their own full-width line. Desktop shows
           them beside the business name instead (owner 11/15/2026: one line). */}
        <div className="md:hidden flex items-center gap-x-2 gap-y-1 flex-wrap mt-0.5">
          <span className="text-sm text-[#697a91] inline-flex items-center gap-1.5 min-w-0 max-w-full">
            <span className="truncate">{localClient.owner_name || "—"}</span>
            {localClient.owner_name && <span className="shrink-0"><CopyButton value={String(localClient.owner_name)} title="Copy client full name" /></span>}
          </span>
          {tz && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#e6f7f5] text-[#0e8f88] border border-[#a7e3df] whitespace-nowrap"
              title={`Client time zone (from GoHighLevel): ${tz}${tzOffset ? ` (${tzOffset})` : ""}`}>
              <Clock size={11} />
              {tzTime ? <>{tzTime}<span className="hidden sm:inline"> local</span> · </> : null}
              {tz.split("/").pop()?.replace(/_/g, " ")}
              <span className="hidden sm:inline">{tzOffset ? ` (${tzOffset})` : ""}</span>
            </span>
          )}
          <AdAccountLink info={fbAcct} />
          {pageButtons}
        </div>

        {/* Status badges row — or edit panel */}
        {editMode ? (
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {EDIT_FIELDS.map(({ sheetKey, label }) => (
              <div key={sheetKey}>
                <label className="block text-xs text-[#697a91] mb-1">{label}</label>
                <input type="text" value={editValues[sheetKey] ?? ""}
                  onChange={(e) => setEditValues((v) => ({ ...v, [sheetKey]: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-[#d7e0ea] rounded-lg text-sm text-[#1f3559] focus:outline-none focus:border-[#15B7AE]" />
              </div>
            ))}
            <p className="sm:col-span-2 text-[11px] text-[#8595a8] -mt-1">Scroll down to edit the rest of the details, then click <strong>Save All</strong>.</p>
          </div>
        ) : (
          // One horizontally-scrollable chip line on phones (2-3 header lines
          // total, user request 2026-08-30); wraps normally on bigger screens.
          <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 sm:gap-2 mt-2 sm:mt-3 overflow-x-auto sm:overflow-visible pb-1 sm:pb-0 [&>*]:shrink-0">
            {canEdit ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="text-xs text-[#697a91]">Status:</span>
                {(() => { const c = statusColors(String(localClient.status ?? "")); return (
                  <ChipSelect
                    label={String(localClient.status || "—")}
                    value={STATUS_OPTIONS.includes(String(localClient.status ?? "")) ? String(localClient.status ?? "") : ""}
                    onChange={saveStatus}
                    disabled={statusSaving}
                    title="Change status — writes back to the Google Sheet"
                    style={{ background: c.bg, color: c.color, borderColor: c.border }}
                  >
                    {!STATUS_OPTIONS.includes(String(localClient.status ?? "")) && (
                      <option value="">{localClient.status || "—"}</option>
                    )}
                    {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </ChipSelect>
                ); })()}
                {statusSaving && <Loader2 size={12} className="animate-spin text-[#0e8f88]" />}
              </span>
            ) : (
              <Badge variant={statusVariant(String(localClient.status ?? ""))}>
                Status: <strong className="ml-1">{localClient.status || "—"}</strong>
              </Badge>
            )}
            {firstCycle?.open && (
              <span className="inline-flex items-center gap-1.5 flex-wrap text-xs">
                <label className="inline-flex items-center gap-1 cursor-pointer text-[#1f3559] font-semibold">
                  <input type="checkbox" checked={firstCycle.checked} onChange={(e) => setFirstCycle({ ...firstCycle, checked: e.target.checked })} className="accent-[#15B7AE]" />
                  Move to First Cycle &amp; text the logins
                </label>
                {firstCycle.checked && (firstCycle.loading ? <Loader2 size={12} className="animate-spin text-[#0e8f88]" /> : (
                  <>
                    <input value={firstCycle.email} onChange={(e) => setFirstCycle({ ...firstCycle, email: e.target.value })} placeholder="login email"
                      className="px-1.5 py-0.5 rounded border border-[#d7e0ea] text-xs w-44" />
                    <input value={firstCycle.password} onChange={(e) => setFirstCycle({ ...firstCycle, password: e.target.value })} placeholder="password"
                      className="px-1.5 py-0.5 rounded border border-[#d7e0ea] text-xs w-32" />
                    <input value={firstCycle.funnelUrl} onChange={(e) => setFirstCycle({ ...firstCycle, funnelUrl: e.target.value })} placeholder="funnel link (https://…)"
                      className="px-1.5 py-0.5 rounded border border-[#d7e0ea] text-xs w-56" />
                    <button onClick={() => void sendFirstCycle()} disabled={firstCycle.sending}
                      className="px-2 py-1 rounded-md text-xs font-bold bg-[#15B7AE] text-white disabled:opacity-60">
                      {firstCycle.sending ? "Sending…" : "Save & send"}
                    </button>
                  </>
                ))}
                <button onClick={() => setFirstCycle(null)} className="text-[#8595a8]">✕</button>
              </span>
            )}
            {/* One Version control only — the editable one, wearing the same
                per-version colours the Reports tab uses. */}
            {(() => {
              const v = String(localClient.version ?? "");
              const vs = versionStyle(v);
              if (!canEdit) {
                return (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border"
                    style={{ background: vs.bg, color: vs.text, borderColor: vs.border }}>
                    Version: <strong className="ml-1" title={isNotInterested(v) ? NOT_INTERESTED_TIP : undefined}>{isNotInterested(v) ? "V1" : v || "—"}</strong>
                  </span>
                );
              }
              return (
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-xs text-[#697a91]">Version:</span>
                  <ChipSelect
                    label={isNotInterested(v) ? "V1" : v || "—"}
                    value={VERSION_OPTIONS.includes(v) ? v : ""}
                    onChange={saveVersion}
                    disabled={versionSaving}
                    title={isNotInterested(v) ? NOT_INTERESTED_TIP : "Change version — writes back to the Google Sheet"}
                    style={{ background: vs.bg, color: vs.text, borderColor: vs.border }}
                  >
                    {!VERSION_OPTIONS.includes(v) && <option value="" disabled>{v || "—"}</option>}
                    {VERSION_OPTIONS.map((o) => <option key={o} value={o}>{isNotInterested(o) ? "V1 · not interested" : o}</option>)}
                  </ChipSelect>
                  {versionSaving && <Loader2 size={12} className="animate-spin text-[#0e8f88]" />}
                </span>
              );
            })()}
            {canEdit ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-xs text-[#697a91]">Assigned:</span>
                  <ChipSelect
                    label={String(localClient.assigned || "—")}
                    value={String(localClient.assigned ?? "")}
                    onChange={(v) => saveTeam("assigned", "Assigned", v)}
                    disabled={assignSaving === "Assigned"}
                    title="Assign a user — writes back to the Google Sheet"
                    style={teamColorStyle(localClient.assigned)}
                  >
                    <option value="">—</option>
                    {localClient.assigned && !assignedOptions.includes(String(localClient.assigned)) && <option value={String(localClient.assigned)}>{String(localClient.assigned)}</option>}
                    {assignedOptions.map((u) => <option key={u} value={u}>{u}</option>)}
                  </ChipSelect>
                  {assignSaving === "Assigned" && <Loader2 size={12} className="animate-spin text-[#0e8f88]" />}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-xs text-[#697a91]">Media Buyer:</span>
                  <ChipSelect
                    label={String(localClient.media_buyer || "—")}
                    value={String(localClient.media_buyer ?? "")}
                    onChange={(v) => saveTeam("media_buyer", "Media Buyer", v)}
                    disabled={assignSaving === "Media Buyer"}
                    title="Assign a media buyer — writes back to the Google Sheet"
                    style={teamColorStyle(localClient.media_buyer)}
                  >
                    <option value="">—</option>
                    {localClient.media_buyer && !mediaBuyerOptions.includes(String(localClient.media_buyer)) && <option value={String(localClient.media_buyer)}>{String(localClient.media_buyer)}</option>}
                    {mediaBuyerOptions.map((u) => <option key={u} value={u}>{u}</option>)}
                  </ChipSelect>
                  {assignSaving === "Media Buyer" && <Loader2 size={12} className="animate-spin text-[#0e8f88]" />}
                </span>
              </>
            ) : (
              <>
                <UserChip label="Assigned" name={String(localClient.assigned ?? "")} />
                <UserChip label="Media Buyer" name={String(localClient.media_buyer ?? "")} />
              </>
            )}
            {onebox !== undefined && (
              <Badge variant={onebox?.status === "live" ? "teal" : onebox ? "yellow" : "gray"}>
                One-box:{" "}
                <strong className="ml-1"
                  title={onebox ? `book.pmu-care.com/f/${onebox.slug}` : "No one-box funnel set up for this client"}>
                  {onebox?.status === "live" ? "Active" : onebox?.status === "paused" ? "Paused" : onebox ? onebox.status : "Not set up"}
                </strong>
              </Badge>
            )}
            <Badge variant={budget?.budget != null ? "teal" : "gray"}>
              Daily budget:{" "}
              <strong className="ml-1"
                title={budget === undefined ? "Loading…"
                  : budget.budget == null ? `No daily budget found${budget.why ? ` — ${budget.why}` : ""}`
                  : budget.source === "facebook"
                    ? `From Facebook, same as the Performance tab: daily budgets of our campaigns that are Active now or spent in the last 7 days${budget.campaigns && budget.campaigns > 1 ? ` (${budget.campaigns} campaigns added up)` : ""}${budget.paused ? " — all paused now" : ""}`
                    : "From the Google Sheet (Facebook has no budget for this client yet), same as the Performance tab"}>
                {budget === undefined ? "…" : budget.budget == null ? "—" : `$${+budget.budget.toFixed(2)}`}
              </strong>
              {budget?.source === "sheet" && <span className="ml-1 font-normal opacity-70">(sheet)</span>}
            </Badge>
            <CloseBotBadge owner={setupOwner} business={tzBusiness}
              version={String(localClient.version ?? "")} status={String(localClient.status ?? "")} />
            {(role === "admin" || role === "editor") && <LoginAccessBadge owner={setupOwner} business={tzBusiness} />}
            {/* Was "Campaign" (Campaign Status from the master sheet) — that
                column is empty for every client, so the badge only ever read
                "—". Replaced with the plan the client is actually on. */}
            <Badge variant={program === "PPS (Pay Per Show)" ? "blue" : program === "Standard" ? "purple" : "gray"}>
              Program:{" "}
              <strong className="ml-1"
                title={program
                  ? `From the financing sheet${payment?.month ? ` (${payment.month})` : ""}` +
                    `${payment?.payment_status ? ` — Payment Status: ${payment.payment_status}` : " — Payment Status blank, so a standard monthly plan"}`
                  : "No row for this client in the financing sheet"}>
                {program ?? "—"}
              </strong>
            </Badge>
            {payment ? (
              <div className="relative" ref={payRef}>
                <button
                  type="button"
                  onClick={() => setShowPayment((s) => !s)}
                  className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border bg-[#e6f7f5] text-[#0e8f88] border-[#a7e3df] hover:bg-[#d4f1ee] transition-colors cursor-pointer"
                >
                  Price: <strong className="ml-1" title={planNote || undefined}>{priceDisplay}</strong>
                  {payment.month && <span className="ml-1 font-normal opacity-70">({payment.month})</span>}
                  <ChevronDown size={12} className={`ml-1 transition-transform ${showPayment ? "rotate-180" : ""}`} />
                </button>

                {showPayment && (
                  <div className="absolute left-0 top-full mt-2 z-30 w-72 max-sm:fixed max-sm:inset-x-4 max-sm:top-auto max-sm:bottom-4 max-sm:w-auto max-sm:max-w-none max-sm:max-h-[70vh] max-sm:overflow-y-auto max-sm:z-50 bg-white border border-[#e4ebf2] rounded-xl p-3 text-left"
                    style={{ boxShadow: "var(--shadow-md)" }}>
                    <p className="text-xs font-semibold text-[#34568a] mb-2">
                      Payment{payment.month ? ` — ${payment.month}` : ""}
                    </p>
                    <div className="space-y-1.5 text-xs">
                      <PayRow label="Status">
                        <span className={`font-semibold ${paymentStatusColor(payment.payment_status)}`}>
                          {payment.payment_status || "—"}
                        </span>
                      </PayRow>
                      <PayRow label="Date of Payment">{payment.pay_day || "—"}</PayRow>
                      <PayRow label="Billing">{payment.billing_status || "—"}</PayRow>
                    </div>
                    <div className="mt-2 pt-2 border-t border-[#eef3f8]">
                      <p className="text-xs text-[#697a91] mb-1">Notes</p>
                      <p className="text-xs text-[#34568a] whitespace-pre-line">
                        {payment.notes && payment.notes.trim()
                          ? payment.notes
                          : <span className="text-[#a6b3c4]">No payment notes</span>}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <Badge variant="teal">Price: <strong className="ml-1">{priceDisplay}</strong></Badge>
            )}
          </div>
        )}
      </div>

      {/* ── Body ── */}
      <div className="px-3 sm:px-6 py-3 sm:py-4 space-y-3 sm:space-y-5">

        {/* Activity */}
        <Section icon={null} title="" actions={<RangePicker range={activityRange} onChange={setActivityRange} />}>
          <ActivityTabs
            clientName={String(localClient.business_name ?? "")}
            ownerName={String(localClient.owner_name ?? "")}
            deposits={deposits}
            bookings={bookings}
            leads={leads}
            calls={calls}
            range={activityRange}
            onRangeChange={setActivityRange}
          />
        </Section>

        {/* Performance stats */}
        {perfRecord && (
          <Section icon={<TrendingUp size={14} />} title="Performance">
            <div className="grid grid-cols-3 gap-3 mb-3">
              <StatCard label="Daily Budget" value={formatCurrency(String(perfRecord.daily_budget ?? ""))} />
              <StatCard label="Booking %" value={formatPercent(perfRecord.booking_pct as string | number | null | undefined)} />
              <StatCard label="Total Leads" value={String(perfRecord.leads ?? "—")} />
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[
                { label: "3-Day", val: perfRecord.leads_3day },
                { label: "7-Day", val: perfRecord.leads_7day },
                { label: "14-Day", val: perfRecord.leads_14day },
                { label: "30-Day", val: perfRecord.leads_30day },
              ].map(({ label, val }) => (
                <div key={label} className="bg-[#f1f5f9] rounded-lg px-2 py-2 text-center">
                  <p className="text-sm font-semibold text-[#0e8f88]">{String(val ?? "—")}</p>
                  <p className="text-xs text-[#8595a8]">{label} Leads</p>
                </div>
              ))}
            </div>
          </Section>
        )}

        {/* What the artist told us in her app after her appointments (hidden until she filled one in) */}
        <AppointmentFeedback owner={setupOwner} />

        {/* 7-Step tracker */}
        <Section icon={null} title="">
          <StepTracker
            data={(localClient as Record<string, unknown>)}
            canEdit={canEdit}
            onChange={(i, key, val) => saveStep(i, key, val)}
            igOn={igOn}
          />
        </Section>

        {/* All business & client details from the Master Sheet */}
        <ClientDetails
          client={localClient}
          editing={editMode}
          editValues={editValues}
          onEditChange={(sheetKey, value) => setEditValues((v) => ({ ...v, [sheetKey]: value }))}
        />

        {/* Notes */}
        {localClient.notes && String(localClient.notes).trim() && (
          <Section icon={null} title="Notes">
            <p className="text-sm text-[#34568a] whitespace-pre-line">{String(localClient.notes)}</p>
          </Section>
        )}

      </div>
    </div>
  );
}

/* Small coloured chip that opens the normal phone/desktop picker. The real
   <select> sits invisibly on top (its 16px phone font stops iOS zooming in),
   so the chip only shows the chosen value at a normal size (owner 12/14/2026:
   the big Status / Version boxes on phones). */
function ChipSelect({ label, value, onChange, disabled, title, style, children }: {
  label: string; value: string; onChange: (v: string) => void; disabled?: boolean;
  title?: string; style?: React.CSSProperties; children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-xs font-bold border whitespace-nowrap",
        "focus-within:ring-2 focus-within:ring-[#15B7AE]/30",
        disabled ? "opacity-60" : "cursor-pointer",
      )}
      style={style}
      title={title}
    >
      {label}
      <ChevronDown size={12} className="opacity-70" aria-hidden />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-label={title}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
      >
        {children}
      </select>
    </span>
  );
}

function Section({ icon, title, actions, children }: { icon: React.ReactNode; title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border border-[#e4ebf2] rounded-xl p-4 bg-white">
      {(title || actions) && (
        <h3 className="text-sm font-semibold text-[#34568a] mb-3 flex items-center gap-2 flex-wrap">
          {icon}
          {title}
          {actions && <span className="ml-auto">{actions}</span>}
        </h3>
      )}
      {children}
    </div>
  );
}

function UserChip({ label, name }: { label: string; name: string }) {
  const c = userColor(name);
  const style = c
    ? { background: c.bg, color: c.text, borderColor: c.border }
    : { background: "#ffffff", color: "#64748b", borderColor: "#d7e0ea" }; // empty = white
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border"
      style={style}
    >
      {label}: <strong className="ml-1">{name || "—"}</strong>
    </span>
  );
}

function PayRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[#697a91]">{label}</span>
      <span className="text-[#1f3559] text-right">{children}</span>
    </div>
  );
}

// The exact sheet columns shown in the details box, in order.
const DETAIL_FIELDS: { key: string; label: string }[] = [
  { key: "Owner Full Name", label: "Owner Full Name" },
  { key: "Ad account Name", label: "Ad Account Name" },
  { key: "Business Name", label: "Business Name" },
  { key: "Original Price", label: "Original Price" },
  { key: "Discounted Price", label: "Discounted Price" },
  { key: "PMU Services", label: "PMU Services" },
  { key: "Campaign Type", label: "Campaign Type" },
  { key: "Want V2.3?", label: "Want V2.3?" },
  { key: "Offer", label: "Offer" },
  { key: "Email", label: "Email" },
  { key: "Phone", label: "Phone" },
  { key: "Generate New Business Number?", label: "Generate New Business Number?" },
  { key: "Location (Full adress)", label: "Location (Full Address)" },
  { key: "FB Page link", label: "FB Page Link" },
  { key: "Content Source", label: "Content Source" },
  { key: "Languages", label: "Languages" },
  { key: "Ad Spent", label: "Ad Spent" },
  { key: "IG Page link", label: "IG Page Link" },
  { key: "IG Followers", label: "IG Followers" },
  { key: "Notes", label: "Notes" },
];

// Detail-box sheet keys that also have a normalized alias used elsewhere in the
// profile (header, notes), so an edit keeps both in sync.
const DETAIL_ALIAS: Record<string, string> = {
  "Business Name": "business_name",
  "Owner Full Name": "owner_name",
  "Ad account Name": "ad_account_name",
  "Email": "email",
  "Phone": "phone",
  "Notes": "notes",
};

// Fields that get a multi-line textarea (full width) when editing.
const DETAIL_LONG_KEYS = new Set(["Notes", "Offer", "PMU Services", "Location (Full adress)"]);
// Fields edited as a Yes/No toggle (stored as TRUE/FALSE in the sheet).
const DETAIL_BOOL_KEYS = new Set(["Generate New Business Number?"]);

function boolToSelect(v: unknown): "Yes" | "No" | "" {
  const s = String(v).toLowerCase();
  if (v === true || s === "true" || s === "yes") return "Yes";
  if (v === false || s === "false" || s === "no") return "No";
  return "";
}

function isEmptyVal(v: unknown): boolean {
  return v === null || v === undefined || String(v).trim() === "";
}

function DetailValue({ value }: { value: unknown }) {
  const s = String(value).trim();
  if (value === true || s === "true" || s === "TRUE") return <p className="text-sm text-[#0e8f88] font-medium">Yes</p>;
  if (value === false || s === "false" || s === "FALSE") return <p className="text-sm text-[#697a91]">No</p>;
  if (/^https?:\/\//i.test(s)) {
    return (
      <a href={s} target="_blank" rel="noopener noreferrer" className="text-sm text-[#0e8f88] underline break-all">
        {s}
      </a>
    );
  }
  return <p className="text-sm text-[#1f3559] break-words whitespace-pre-line">{s}</p>;
}

function ClientDetails({
  client, editing, editValues, onEditChange,
}: {
  client: ClientRecord;
  editing: boolean;
  editValues: Record<string, string>;
  onEditChange: (sheetKey: string, value: string) => void;
}) {
  const data = client as Record<string, unknown>;
  const contactId = String(data["Contact ID"] ?? "").trim();
  const [survey, setSurvey] = useState<Record<string, string>>({});
  useEffect(() => {
    setSurvey({});
    if (!contactId) return;
    let alive = true;
    fetch(`/api/clients/survey-answers?contactId=${encodeURIComponent(contactId)}`)
      .then((r) => (r.ok ? r.json() : { answers: {} }))
      .then((j: { answers?: Record<string, string> }) => { if (alive) setSurvey(j.answers ?? {}); })
      .catch(() => {});
    return () => { alive = false; };
  }, [contactId]);

  // Edit mode (entered via "Edit Profile"): every detail field becomes an input,
  // except the two name fields, which are edited at the top of the panel.
  if (editing) {
    const fields = DETAIL_FIELDS.filter((f) => !NAME_SHEET_KEYS.has(f.key));
    return (
      <div className="border border-[#e4ebf2] rounded-xl bg-white">
        <div className="px-4 py-3">
          <h3 className="text-sm font-semibold text-[#34568a]">
            Business &amp; client details
            <span className="block text-[11px] font-normal text-[#8595a8]">
              Change any field, then click <strong>Save All</strong> at the top.
            </span>
          </h3>
        </div>
        <div className="px-4 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
          {fields.map((f) => (
            <DetailEditField key={f.key} fieldKey={f.key} label={f.label}
              value={editValues[f.key] ?? ""} onChange={(v) => onEditChange(f.key, v)} />
          ))}
        </div>
      </div>
    );
  }

  // Read mode: only non-empty fields, read-only. Business hours and years
  // in business come live from the client's contact (not in the sheet).
  const readEntries = [
    ...DETAIL_FIELDS.map((f) => ({ key: f.key, label: f.label, value: data[f.key] })),
    { key: "survey_hours", label: "Business Hours", value: survey.business_hours },
    { key: "survey_years", label: "Years in Business", value: survey.years_in_business },
  ].filter((f) => !isEmptyVal(f.value));
  if (readEntries.length === 0) return null;

  return (
    <div className="border border-[#e4ebf2] rounded-xl bg-white">
      <div className="px-4 py-3">
        <h3 className="text-sm font-semibold text-[#34568a]">
          Business &amp; client details
        </h3>
      </div>
      <div className="px-4 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
        {readEntries.map((f) => (
          <div key={f.key} className="min-w-0">
            <p className="text-[11px] uppercase tracking-wide text-[#8595a8]">{f.label}</p>
            <DetailValue value={f.value} />
          </div>
        ))}
      </div>
    </div>
  );
}

function DetailEditField({
  fieldKey, label, value, onChange,
}: {
  fieldKey: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const isLong = DETAIL_LONG_KEYS.has(fieldKey);
  const isBool = DETAIL_BOOL_KEYS.has(fieldKey);
  const inputCls = "w-full px-2.5 py-1.5 bg-white border border-[#d7e0ea] rounded-lg text-sm text-[#1f3559] focus:outline-none focus:border-[#15B7AE]";

  return (
    <div className={cn("min-w-0", isLong && "sm:col-span-2")}>
      <label className="block text-[11px] uppercase tracking-wide text-[#8595a8] mb-0.5">{label}</label>
      {isBool ? (
        <select value={boolToSelect(value)}
          onChange={(e) => { const sel = e.target.value; onChange(sel === "Yes" ? "TRUE" : sel === "No" ? "FALSE" : ""); }}
          className={inputCls}>
          <option value="">—</option>
          <option value="Yes">Yes</option>
          <option value="No">No</option>
        </select>
      ) : isLong ? (
        <textarea rows={2} value={value} onChange={(e) => onChange(e.target.value)}
          className={cn(inputCls, "resize-y")} />
      ) : (
        <input type="text" value={value} onChange={(e) => onChange(e.target.value)}
          className={inputCls} />
      )}
    </div>
  );
}


function paymentStatusColor(status: string | undefined): string {
  const s = (status ?? "").toLowerCase();
  if (s.includes("paid")) return "text-[#0e8f88]";
  if (s.includes("pending") || s.includes("grace")) return "text-[#d97706]";
  if (s.includes("attention") || s.includes("overdue") || s.includes("late")) return "text-[#e11d48]";
  return "text-[#1f3559]";
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-[#f1f5f9] rounded-lg p-3 text-center">
      <p className="text-lg font-bold text-[#1f3559]">{value}</p>
      <p className="text-xs text-[#697a91] mt-0.5">{label}</p>
    </div>
  );
}

// Small inline "copy to clipboard" button with a brief check confirmation.
function CopyButton({ value, title }: { value: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Copied");
      setTimeout(() => setCopied(false), 1200);
    } catch {
      toast.error("Couldn't copy");
    }
  };
  return (
    <button type="button" onClick={copy} title={title}
      className="inline-flex items-center justify-center w-5 h-5 rounded text-[#94a3b8] hover:text-[#0e8f88] hover:bg-[#e6f7f5] transition-colors flex-shrink-0">
      {copied ? <Check size={12} className="text-[#0e8f88]" /> : <Copy size={12} />}
    </button>
  );
}
