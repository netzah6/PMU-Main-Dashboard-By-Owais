import { createServiceClient } from "@/lib/supabase/server";
import { collapseClients, findTwiceShown } from "@/lib/client-list-collapse";
import { cancelAppointmentQuietly } from "@/lib/appointment-cancel";
import { getV3Accounts, type V3Account } from "@/lib/ghl-ingest";
import { getAppLocationToken } from "@/lib/ghl-app";
import { getThread } from "@/lib/ghl-conversations";
import { normalizeOwnerKey } from "@/lib/normalizers";
import { makeFinancingMatcher } from "@/lib/financing-match";
import { mentionsBrowStyle } from "@/lib/treated-area";
import { offerHasNote, offerOnly } from "@/lib/offer-text";
import { loadNormalRules } from "@/lib/alert-rules";

/** Internal test contacts: the Sales tab's test-name rule (test / testing / ignore) + "Demo". */
export const isTestContact = (name: string) => /\b(test|testing|ignore|demo)\b/i.test(name);

// ── Alerts center ────────────────────────────────────────────────────────────
// High-signal problems the CEO wants pushed at him instead of hunted for:
//   compliance_text — a client's account is appending carrier opt-out footers
//                     ("Reply STOP to unsubscribe") to lead texts, which makes
//                     the outreach look like a bot. Root cause is the
//                     sub-account's Phone → Advanced → SMS compliance toggles.
//   upset_client    — an agency client sounds like they want to leave / wants
//                     a refund / is repeatedly frustrated (filed by the CEO
//                     agent scan, see src/lib/agent.ts).
//   make_scenario   — a Make.com scenario is switched off or has incomplete
//                     executions piling up.
// Everything lands in the `alerts` table; the Alerts tab shows open ones.

export type AlertRow = {
  id: string;
  created_at: string;
  type: string;
  severity: string;
  title: string;
  detail: string | null;
  source_key: string;
  status: string;
  resolved_by: string | null;
  resolved_at: string | null;
  meta: Record<string, unknown> | null;
  /* "Don't show again": resolved AND never re-filed for this source_key,
     whatever resurfaceAfterDays says (owner request 2026-09-16). */
  muted?: boolean;
};

type Svc = ReturnType<typeof createServiceClient>;

export type NewAlert = {
  type: "compliance_text" | "upset_client" | "make_scenario" | "onboarding" | "data_quality" | "agreement" | "status" | "coach_tracker" | "silent_leads" | "paid_not_synced" | "paid_not_booked" | "double_booking" | "ig_drop" | "closebot_missing" | "closebot_not_v3" | "closebot_ai_name" | "high_declining" | "closebot_check" | "agent_logins" | "funnel_widgets" | "pay_date" | "onebox_notify" | "discovery_no_call" | "sms_limit" | "ai_back_on" | "rebook_sms" | "still_sms" | "apify_limit" | "service_down" | "address_fix" | "client_change" | "knowledge_box" | "bad_number" | "funnel_words" | "missed_booking" | "funnel_pixel" | "fb_no_access" | "ig_link" | "ad_problem" | "pay_link" | "ab_zero" | "low_open_times" | "texting_blocked" | "login_back_on" | "campaign_pause" | "client_guard" | "paused_spend" | "ad_no_spend" | "pps_billing_gap" | "ppa_facts_gap" | "cleanup_leftovers" | "cleanup_closebot" | "ppa_agreement" | "ltv_guard";
  severity?: "high" | "medium";
  title: string;
  detail?: string;
  source_key: string;
  meta?: Record<string, unknown>;
  /** When set, a RESOLVED alert with the same key re-fires after this many
   *  days if the problem is still detected. Unset = one alert per key, ever
   *  (used for per-message keys that can never legitimately recur). */
  resurfaceAfterDays?: number;
  /** "waiting" = filed but hidden until a later check decides (lib/reply-wait). */
  status?: "open" | "waiting";
};

// File an alert unless the same problem is already on the board. Dedupe is by
// (type, source_key): an OPEN twin always suppresses; a RESOLVED twin
// suppresses unless it's older than resurfaceAfterDays. The read-then-insert
// is additionally backstopped by the alerts_open_uniq partial unique index —
// a conflict there means the alert already exists, not a failure.
export async function fileAlert(svc: Svc, a: NewAlert): Promise<boolean> {
  const { data: existing } = await svc
    .from("alerts")
    .select("id, status, resolved_at, created_at, muted")
    .eq("type", a.type)
    .eq("source_key", a.source_key)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) {
    if (existing.status === "open" || existing.status === "waiting") return false;
    if (existing.muted) return false; // "don't show again" — stays quiet until reopened
    if (!a.resurfaceAfterDays) return false;
    const ref = existing.resolved_at ?? existing.created_at;
    if (Date.now() - new Date(ref).getTime() < a.resurfaceAfterDays * 86400_000) return false;
  }
  const { error } = await svc.from("alerts").insert({
    type: a.type,
    severity: a.severity ?? "high",
    title: a.title.slice(0, 300),
    detail: a.detail?.slice(0, 2000) ?? null,
    source_key: a.source_key,
    meta: a.meta ?? null,
    ...(a.status === "waiting" ? { status: "waiting" } : {}),
  });
  return !error;
}

// One box per client: like fileAlert, but when an OPEN twin exists the new
// complaint is APPENDED to that box as a dated note instead of a second alert
// (user request 2026-09-01 — "one notification for one client"). `appendNote`
// is skipped when the box already contains it (same message seen twice).
export async function fileOrAppendAlert(
  svc: Svc,
  a: NewAlert,
  appendNote?: string
): Promise<"filed" | "appended" | "skipped"> {
  const { data: twin } = await svc
    .from("alerts")
    .select("id, detail")
    .eq("type", a.type)
    .eq("source_key", a.source_key)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (twin) {
    const note = (appendNote ?? "").trim();
    // Dedupe on the note's first quoted line — the message body itself.
    const probe = note.split("\n").find((l) => l.includes("“") || l.includes('"')) ?? note;
    if (!note || (probe && (twin.detail ?? "").includes(probe))) return "skipped";
    const detail = `${twin.detail ?? ""}\n\n${note}`.trim().slice(0, 2000);
    const { error } = await svc.from("alerts").update({ detail }).eq("id", twin.id);
    return error ? "skipped" : "appended";
  }
  return (await fileAlert(svc, a)) ? "filed" : "skipped";
}

// One-click deep link to a contact inside a GHL (sub-)account.
export function ghlContactUrl(locationId: string, contactId: string): string {
  return `https://app.gohighlevel.com/v2/location/${locationId}/contacts/detail/${contactId}`;
}

// Who takes care of a client — "Assigned · Media buyer" from the Performance
// data, matched loosely by owner or business name. Loaded once per scan.
export type TeamOwners = { assigned: string | null; mediaBuyer: string | null };

export async function loadTeamLookup(svc: Svc): Promise<(name: string | null | undefined) => TeamOwners | null> {
  type Row = { owner_name: string | null; business_name: string | null; assigned: string | null; media_buyer: string | null };
  let rows: Row[] = [];
  try {
    const { data } = await svc.from("performance_overview").select("owner_name, business_name, assigned, media_buyer");
    rows = (data as Row[]) ?? [];
  } catch { /* alerts still file without the team chip */ }
  // performance_overview only covers LIVE clients, so onboarding alerts — the
  // ones most in need of a name to chase — had nobody on them. Clients Master
  // carries Assigned/Media Buyer for every client, launched or not.
  try {
    const { data: cm } = await svc.from("clients_master").select("data");
    for (const r of (cm ?? []) as Array<{ data: Record<string, unknown> }>) {
      const d = r.data ?? {};
      rows.push({
        owner_name: String(d["Owner Full Name"] ?? "") || null,
        business_name: String(d["Business Name"] ?? "") || null,
        assigned: String(d["Assigned"] ?? "") || null,
        media_buyer: String(d["Media Buyer"] ?? "") || null,
      });
    }
  } catch { /* the performance rows above are enough */ }
  return (name) => {
    const want = String(name ?? "").trim();
    if (!want || !rows.length) return null;
    const usable = (r: Row) => (r.assigned ?? "").trim() || (r.media_buyer ?? "").trim();
    const hit =
      rows.find((r) => usable(r) && nameMatches(r.owner_name ?? "", want)) ??
      rows.find((r) => usable(r) && nameMatches(r.business_name ?? "", want));
    if (!hit) return null;
    const assigned = (hit.assigned ?? "").trim() || null;
    const mediaBuyer = (hit.media_buyer ?? "").trim() || null;
    if (!assigned && !mediaBuyer) return null;
    return { assigned, mediaBuyer: mediaBuyer && mediaBuyer !== assigned ? mediaBuyer : null };
  };
}

// The footer GHL appends when a sub-account's SMS-compliance toggles are on.
const COMPLIANCE_RE = /(reply|txt|text)\s+"?stop"?\s+to\s+(unsubscribe|opt[\s-]*out|cancel)/i;

// A footer older than this is history, not a live setting: the account was
// probably already fixed. Both scans only look this far back.
const COMPLIANCE_FRESH_DAYS = 7;

const COMPLIANCE_FIX =
  "Open the sub-account in GHL → Settings → Phone Numbers → Advanced Settings → " +
  "turn OFF the SMS compliance / opt-out language toggles, so texts stop carrying the bot-looking footer.";

// ── Layer 1: cheap scan of already-synced conversations ─────────────────────
// Catches accounts where a recent conversation ENDED on the footer message.
export async function scanComplianceSynced(svc: Svc): Promise<number> {
  const since = new Date(Date.now() - COMPLIANCE_FRESH_DAYS * 86400_000).toISOString();
  const { data } = await svc
    .from("ghl_conversations")
    .select("owner_key, location_id, last_message_body, last_message_date, contact_id")
    .eq("last_message_direction", "outbound")
    .gte("last_message_date", since)
    .or(
      "last_message_body.ilike.%stop to unsubscribe%," +
      "last_message_body.ilike.%stop to opt out%," +
      "last_message_body.ilike.%stop to opt-out%," +
      "last_message_body.ilike.%stop to cancel%"
    )
    .limit(2000);
  const byOwner = new Map<string, { loc: string; n: number; sample: string; latest: string; contactId: string | null }>();
  for (const r of (data ?? []) as Array<{ owner_key: string; location_id: string; last_message_body: string; last_message_date: string; contact_id: string | null }>) {
    if (!COMPLIANCE_RE.test(r.last_message_body ?? "")) continue;
    const cur = byOwner.get(r.owner_key);
    if (cur) {
      cur.n++;
      if (r.last_message_date > cur.latest) { cur.latest = r.last_message_date; cur.sample = r.last_message_body; cur.contactId = r.contact_id ?? null; }
    } else {
      byOwner.set(r.owner_key, { loc: r.location_id, n: 1, sample: r.last_message_body, latest: r.last_message_date, contactId: r.contact_id ?? null });
    }
  }
  let filed = 0;
  for (const [owner, v] of byOwner) {
    let leadName = "";
    if (v.contactId) {
      const { data: ct } = await svc.from("ghl_contacts").select("contact_name").eq("id", v.contactId).maybeSingle();
      leadName = String((ct as { contact_name?: string } | null)?.contact_name ?? "").trim();
    }
    const ok = await fileAlert(svc, {
      type: "compliance_text",
      title: `${owner}: "Reply STOP" opt-out footer going to leads (${v.n} recent text${v.n === 1 ? "" : "s"})`,
      detail: `Latest, sent to ${leadName || "a lead"} on ${new Date(v.latest).toLocaleDateString()}: "${v.sample.slice(0, 400)}"\n\nFix: ${COMPLIANCE_FIX}`,
      source_key: `loc:${v.loc}`,
      meta: {
        owner_key: owner, location_id: v.loc, count: v.n, latest: v.latest, via: "synced",
        contact_id: v.contactId, contact_name: leadName || null,
        link: v.contactId ? ghlContactUrl(v.loc, v.contactId) : null,
      },
      resurfaceAfterDays: 7, // still on a week after "resolved" → say it again
    });
    if (ok) filed++;
  }
  return filed;
}

// ── Layer 2: deep scan — read actual threads round-robin ────────────────────
// The footer rides on the FIRST outbound SMS of a thread, so once the workflow
// sends message #2 the synced last-message view no longer shows it. This layer
// opens the newest few threads of a rotating batch of accounts and greps the
// early outbound messages, so the whole fleet gets covered every ~1-2 days.
const DEEP_ACCOUNTS_PER_RUN = 12;
const DEEP_CONVS_PER_ACCOUNT = 4;

export async function scanComplianceDeep(svc: Svc): Promise<{ accounts: number; filed: number }> {
  let accounts: V3Account[] = [];
  try { accounts = (await getV3Accounts()).sort((a, b) => a.ownerKey.localeCompare(b.ownerKey)); } catch { return { accounts: 0, filed: 0 }; }
  if (!accounts.length) return { accounts: 0, filed: 0 };

  const { data: st } = await svc.from("alert_scan_state").select("compliance_cursor").eq("id", 1).maybeSingle();
  const cursor = (st?.compliance_cursor ?? 0) % accounts.length;
  const batch: V3Account[] = [];
  for (let i = 0; i < Math.min(DEEP_ACCOUNTS_PER_RUN, accounts.length); i++) {
    batch.push(accounts[(cursor + i) % accounts.length]);
  }
  await svc.from("alert_scan_state").upsert({
    id: 1,
    compliance_cursor: (cursor + batch.length) % accounts.length,
    updated_at: new Date().toISOString(),
  });

  let filed = 0;
  for (const acct of batch) {
    try {
      // Newest conversations from the synced table (no extra API call).
      const { data: convs } = await svc
        .from("ghl_conversations")
        .select("id, last_message_date, contact_id")
        .eq("location_id", acct.locationId)
        .order("last_message_date", { ascending: false })
        .limit(DEEP_CONVS_PER_ACCOUNT);
      if (!convs?.length) continue;

      // Always prefer the marketplace-app token: keys-sheet private tokens
      // often lack conversations/message.readonly, and getThread then returns
      // [] — the account would look clean while sending footers all day.
      const app = await getAppLocationToken(acct.locationId);
      const token = app.token ?? (acct.viaAgency ? null : acct.token);
      if (!token) continue;
      for (const c of convs as Array<{ id: string; contact_id?: string | null }>) {
        const thread = await getThread({ locationId: acct.locationId, token }, c.id);
        // Only a RECENT footer proves the toggle is still on. Scanning whole
        // threads with no date check re-raised an August message weeks after
        // the account was fixed (linda deleon, user report 2026-09-06).
        const hit = thread.find(
          (m) =>
            m.direction === "outbound" &&
            COMPLIANCE_RE.test(m.body) &&
            !!m.dateAdded &&
            Date.now() - new Date(m.dateAdded).getTime() <= COMPLIANCE_FRESH_DAYS * 86400_000
        );
        if (!hit) continue;
        // Name the lead who actually received it — "which contact?" was the
        // first question this alert raised (user, 2026-09-05).
        let leadName = "";
        if (c.contact_id) {
          const { data: ct } = await svc.from("ghl_contacts").select("contact_name").eq("id", c.contact_id).maybeSingle();
          leadName = String((ct as { contact_name?: string } | null)?.contact_name ?? "").trim();
        }
        await fileAlert(svc, {
          type: "compliance_text",
          title: `${acct.ownerKey}: "Reply STOP" opt-out footer going to leads`,
          detail: `Sent to ${leadName || "a lead"} on ${new Date(hit.dateAdded!).toLocaleDateString()}: "${hit.body.slice(0, 400)}"\n\nFix: ${COMPLIANCE_FIX}`,
          source_key: `loc:${acct.locationId}`,
          meta: {
            owner_key: acct.ownerKey, location_id: acct.locationId, via: "deep", conversation_id: c.id,
            contact_id: c.contact_id ?? null,
            contact_name: leadName || null,
            link: c.contact_id ? ghlContactUrl(acct.locationId, c.contact_id) : null,
          },
          resurfaceAfterDays: 7,
        });
        filed++;
        break; // one alert per account is enough
      }
    } catch { /* one bad account never stops the sweep */ }
  }
  return { accounts: batch.length, filed };
}

// ── Duplicate leads ─────────────────────────────────────────────────────────
// Leads arrive twice — once by webhook, once by the sheet — and are reconciled
// by identityKeys(). That reconciliation silently broke once (a blank phone on
// one side split every lead in two, inflating 147 clients' lead counts for
// weeks before anyone noticed). This watchdog counts duplicates directly, so a
// regression shows up on the board within a day instead of by eye.
export async function scanDuplicateLeads(svc: Svc): Promise<number> {
  const { data, error } = await svc.rpc("duplicate_lead_count", { days: 7 });
  if (error) return 0;
  const rows = (data ?? []) as Array<{ biz: string; extra: number }>;
  const worst = rows.filter((r) => Number(r.extra) > 0).sort((a, b) => Number(b.extra) - Number(a.extra));
  const extra = worst.reduce((t, r) => t + Number(r.extra), 0);
  // A couple of stragglers is normal timing between the two writers; a real
  // regression shows up across many clients at once.
  if (worst.length < 5 || extra < 20) return 0;
  const ok = await fileAlert(svc, {
    type: "data_quality",
    severity: "high",
    title: `Duplicate leads are back — ${extra} extra rows across ${worst.length} clients (last 7 days)`,
    detail:
      `Lead counts on Performance and Cost/Deposit read high while this is happening.\n\n` +
      `Worst affected: ${worst.slice(0, 8).map((r) => `${r.biz} (+${r.extra})`).join(", ")}.\n\n` +
      `Cause to check first: the webhook copy and the sheet copy of a lead are no longer ` +
      `matching in identityKeys() — usually a field present on one side and blank on the other.`,
    source_key: "dupe-leads",
    resurfaceAfterDays: 3,
  });
  return ok ? 1 : 0;
}

// ── Ingestion health ────────────────────────────────────────────────────────
// The Google Sheets step was removed from both Make scenarios on 2026-09-08,
// so GHL -> Make -> /api/webhooks is now the ONLY path for leads and calls.
// If it stops, nothing else catches the data, so silence has to be loud.
//
// The rule needs no historical baseline: alert when a window is completely
// empty AND the previous day proves the pipeline was working. That cannot fire
// on a quiet night unless delivery has genuinely stopped.
const INGEST_WINDOW_HOURS = 6;
const INGEST_PROOF_OF_LIFE = 20; // rows in the prior 24h before we trust silence

export async function scanIngestHealth(svc: Svc): Promise<number> {
  const { data, error } = await svc.rpc("ingest_health", { hours: INGEST_WINDOW_HOURS });
  if (error) return 0;
  const rows = (data ?? []) as Array<{ source: string; recent: number; prior_24h: number }>;
  let filed = 0;
  // Calls are made in studio hours only: every night has 6+ empty hours
  // (10/30/2026: 9 PM - 5 AM Pacific was flagged as an outage). Judge calls
  // only while the whole window sits in the calling day (18:00-03:00 UTC).
  const utcHour = new Date().getUTCHours();
  const callsWindowIsDaytime = utcHour >= 18 || utcHour < 3;
  for (const r of rows) {
    const recent = Number(r.recent), prior = Number(r.prior_24h);
    if (recent > 0) {
      // Data is arriving again: the box has nothing left to say.
      await svc.from("alerts")
        .update({ status: "resolved", resolved_by: `system (${r.source} are arriving again)`, resolved_at: new Date().toISOString() })
        .eq("type", "data_quality").eq("source_key", `ingest-stopped:${r.source}`).eq("status", "open");
      continue;
    }
    if (prior < INGEST_PROOF_OF_LIFE) continue;
    if (r.source === "calls" && !callsWindowIsDaytime) continue;
    const label = r.source === "calls" ? "Calls" : "Leads";
    const ok = await fileAlert(svc, {
      type: "data_quality",
      severity: "high",
      title: `${label} have stopped reaching the dashboard — nothing for ${INGEST_WINDOW_HOURS} hours`,
      detail:
        `${prior} ${r.source} arrived in the 24 hours before this window, then nothing.\n\n` +
        `Since the Google Sheet step was removed, GoHighLevel \u2192 Make \u2192 dashboard is the only ` +
        `path, so anything not delivered now is not recorded anywhere else.\n\n` +
        `Check the Make scenario (${r.source === "calls" ? "CC - Outgoing Call, 1227003" : "CC- Funnel Survey, 1250213"}): ` +
        `is it still Active, and does its "Incomplete executions" tab have items to replay?`,
      source_key: `ingest-stopped:${r.source}`,
      resurfaceAfterDays: 1,
    });
    if (ok) filed++;
  }
  return filed;
}

// ── Make.com: scenarios switched off or with incomplete executions ──────────
export async function scanMakeScenarios(svc: Svc): Promise<{ checked: number; filed: number; error?: string }> {
  const token = process.env.MAKE_API_TOKEN;
  if (!token) return { checked: 0, filed: 0, error: "MAKE_API_TOKEN not set" };
  const zones = process.env.MAKE_ZONE ? [process.env.MAKE_ZONE] : ["us1", "us2", "eu1", "eu2"];
  let zone = zones[0];
  const mk = async (path: string) => {
    const r = await fetch(`https://${zone}.make.com/api/v2${path}`, {
      headers: { Authorization: `Token ${token}`, Accept: "application/json" },
    });
    return { ok: r.ok, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  };

  type Scenario = Record<string, unknown>;
  const scenarios: Scenario[] = [];
  const teamIds: string[] = [];
  for (const z of zones) {
    zone = z;
    const orgs = await mk(`/organizations`);
    const orgList = (orgs.json.organizations as Array<Record<string, unknown>> | undefined) ?? [];
    if (!orgs.ok || !orgList.length) continue;
    for (const o of orgList) {
      const teams = await mk(`/teams?organizationId=${o.id}`);
      for (const t of ((teams.json.teams as Array<Record<string, unknown>> | undefined) ?? [])) {
        teamIds.push(String(t.id));
        const sc = await mk(`/scenarios?teamId=${t.id}`);
        for (const s of ((sc.json.scenarios as Array<Record<string, unknown>> | undefined) ?? [])) scenarios.push(s);
      }
    }
    if (scenarios.length) break;
  }
  if (!scenarios.length) return { checked: 0, filed: 0, error: "no scenarios visible via the Make API" };

  let filed = 0;
  for (const s of scenarios) {
    const id = String(s.id ?? "");
    const name = String(s.name ?? `scenario ${id}`);
    // Off = automations silently not running. Make flips isActive/isPaused
    // depending on API version, so treat either signal as "off".
    const active = s.isActive === true && s.isPaused !== true;
    if (!active) {
      const ok = await fileAlert(svc, {
        type: "make_scenario",
        title: `Make.com: "${name}" is turned OFF`,
        detail: "The scenario is not running — anything it automates (deposits to the sheet, lead routing, notifications) is silently stopped. Turn it back on in the Make editor, or resolve this alert if it is off on purpose.",
        source_key: `make-off:${id}`,
        meta: { scenario_id: id, name, zone },
        // No resurface: resolving means "off on purpose" — many scenarios
        // (Make's auto-created Integration testers, retired experiments) stay
        // off forever and must not nag weekly. A scenario that gets turned ON
        // and later OFF again is a new problem, but a rare one; the DLQ alert
        // below still catches anything that breaks while running.
      });
      if (ok) filed++;
    }
  }

  // Incomplete executions (DLQ) = runs that ERRORED and are waiting. A few is
  // normal noise; alert when a scenario has a pile.
  const dlqByScenario = new Map<string, { name: string; n: number; reason: string }>();
  for (const tid of teamIds) {
    const dlq = await mk(`/dlqs?teamId=${tid}&pg%5Blimit%5D=100`);
    for (const d of ((dlq.json.dlqs as Array<Record<string, unknown>> | undefined) ?? [])) {
      const sc = (d.scenario as Record<string, unknown> | undefined) ?? {};
      const sid = String(d.scenarioId ?? sc.id ?? "");
      if (!sid) continue;
      const cur = dlqByScenario.get(sid) ?? { name: String(sc.name ?? `scenario ${sid}`), n: 0, reason: "" };
      cur.n++;
      if (!cur.reason && typeof d.reason === "string") cur.reason = d.reason;
      dlqByScenario.set(sid, cur);
    }
  }
  for (const [sid, v] of dlqByScenario) {
    if (v.n < 3) continue; // ignore one-off hiccups
    const ok = await fileAlert(svc, {
      type: "make_scenario",
      severity: "medium",
      title: `Make.com: "${v.name}" has ${v.n}+ failed runs waiting`,
      detail: `Incomplete executions are piling up${v.reason ? ` (latest error: ${v.reason.slice(0, 200)})` : ""}. Open the scenario's incomplete-executions list in Make to see what broke. Do NOT bulk-retry while the database is slow.`,
      source_key: `make-dlq:${sid}`,
      meta: { scenario_id: sid, name: v.name, count: v.n },
      resurfaceAfterDays: 2,
    });
    if (ok) filed++;
  }
  return { checked: scenarios.length, filed };
}

// ── Onboarding pipeline alerts (main sub-account) ───────────────────────────
// 1. onboarding_overdue: launch call happened 3+ BUSINESS days ago and the
//    client still isn't Live in Clients Master.
// 2. launch_call_missing: moved into 🎉 Closed Paying Client / 🧾 Pay Per
//    Appointment 7+ days ago with NO launch call on the 🚀 Launch Call
//    calendar (past or future).
const MAIN_LOC = "SfpNMJ5YU9lBkxss47lK";
const LAUNCH_CAL_ID = "cxvzMMBnJvcp0LK6CYsy";
const SALES_PIPELINE_ID = "YA9eFBz6BVKNN8381dbx";
const STAGE_CLOSED_PAYING = "7b9d4113-8bbb-4394-a736-024dea2c11bb";
const STAGE_PAY_PER_APPT = "867aa647-7ce0-48e1-90a9-c7d3674544c5";

/* Owner 11/06: a deal at "First Cycle" or any later stage of the Client Journey
   pipeline has gone live, whatever the sheet status says (Jennifer Montoya: a
   blank duplicate row kept her "not LIVE"). A failed read returns false, so the
   alert stays rather than clearing by mistake. */
export async function wentLiveStageIds(tok: string): Promise<Set<string>> {
  const r = await fetch(`${GHL}/opportunities/pipelines?locationId=${MAIN_LOC}`, { headers: ghlHeaders(tok, "2021-07-28") }).catch(() => null);
  if (!r?.ok) return new Set();
  const j = (await r.json()) as { pipelines?: Array<{ stages?: Array<{ id: string; name: string }> }> };
  for (const p of j.pipelines ?? []) {
    const stages = p.stages ?? [];
    const at = stages.findIndex((t) => /first\s*cycle/i.test(t.name));
    if (at >= 0) return new Set(stages.slice(at).map((t) => t.id));
  }
  return new Set();
}
export async function dealWentLive(contactId: string, tok: string, stageIds: Set<string>): Promise<boolean> {
  if (!contactId || !stageIds.size) return false;
  const r = await fetch(`${GHL}/opportunities/search?location_id=${MAIN_LOC}&contact_id=${encodeURIComponent(contactId)}&limit=20`, { headers: ghlHeaders(tok, "2021-07-28") }).catch(() => null);
  if (!r?.ok) return false;
  const j = (await r.json()) as { opportunities?: Array<{ pipelineStageId?: string }> };
  return (j.opportunities ?? []).some((o) => stageIds.has(String(o.pipelineStageId)));
}

const nameNorm = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();
function nameMatches(a: string, b: string): boolean {
  const at = nameNorm(a).split(" ").filter((t) => t.length >= 2);
  const bt = nameNorm(b).split(" ").filter((t) => t.length >= 2);
  if (!at.length || !bt.length) return false;
  const [small, big] = at.length <= bt.length ? [at, bt] : [bt, at];
  const hits = small.filter((t) => big.includes(t)).length;
  return hits >= Math.min(2, small.length);
}
function businessDaysSince(iso: string): number {
  let n = 0;
  const cur = new Date(iso);
  const now = new Date();
  while (cur < now) {
    cur.setDate(cur.getDate() + 1);
    const w = cur.getDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

const GHL = "https://services.leadconnectorhq.com";
const ghlHeaders = (token: string, v: string) => ({ Authorization: `Bearer ${token}`, Version: v, Accept: "application/json" });

export async function scanOnboardingPipeline(svc: Svc): Promise<{ overdue: number; missingCall: number; resolved?: number; error?: string }> {
  const app = await getAppLocationToken(MAIN_LOC);
  if (!app.token) return { overdue: 0, missingCall: 0, error: `main token: ${app.error}` };
  const tok = app.token;
  const now = Date.now();
  const teamFor = await loadTeamLookup(svc);

  // Launch-call events: past 45d (for overdue checks) + next 60d (scheduled).
  const evR = await fetch(
    `${GHL}/calendars/events?locationId=${MAIN_LOC}&calendarId=${LAUNCH_CAL_ID}&startTime=${now - 90 * 86400_000}&endTime=${now + 60 * 86400_000}`,
    { headers: ghlHeaders(tok, "2021-04-15") }
  );
  const events = evR.ok
    ? (((await evR.json()).events ?? []) as Array<Record<string, unknown>>).filter(
        (e) => !/cancel/i.test(String(e.appointmentStatus ?? ""))
      )
    : [];
  // A dead or empty calendar read must not be mistaken for "nobody has a
  // launch call" — on 2026-09-19 one such blip filed 7 false "no launch call"
  // alerts (incl. clients who were long Live). Only trust a non-empty list.
  const eventsTrusted = evR.ok && events.length > 0;

  // Clients Master snapshot (owner -> status), for the "is it Live yet" check.
  const { data: cm } = await svc.from("clients_master").select("data");
  const clients = ((cm ?? []) as Array<{ data: Record<string, unknown> }>).map((r) => ({
    owner: String(r.data?.["Owner Full Name"] ?? "").trim(),
    status: String(r.data?.["col_1"] ?? "").trim().toLowerCase(),
  })).filter((c) => c.owner);

  // Match by 2-token overlap first; fall back to a UNIQUE long-token match
  // (handles GHL-vs-sheet name drift like "Henry Nordenflycht" vs
  // "Henry Von Norden").
  const findClient = (cname: string) => {
    let match = clients.find((c) => nameMatches(c.owner, cname));
    if (!match) {
      const toks = nameNorm(cname).split(" ").filter((t) => t.length >= 4);
      for (const t of toks) {
        const hits = clients.filter((c) => nameNorm(c.owner).split(" ").includes(t));
        if (hits.length === 1) { match = hits[0]; break; }
      }
    }
    return match;
  };
  // Any non-blank status (live/paused/offboarded/lost) means the account
  // was set up at some point — only blank/"onboarding" is truly stuck.
  const isStuck = (match: { status: string } | undefined) =>
    !match || match.status === "" || match.status === "onboarding";
  // The dashboard's own setup run is the first to know a client went live —
  // the sheet status is typed by hand and lags (a client took leads for two
  // days while her row still said "Onboarding", 11/05).
  const { data: obs } = await svc.from("onboardings").select("form, setup");
  const liveOwners = ((obs ?? []) as Array<{ form: Record<string, unknown> | null; setup: Record<string, unknown> | null }>)
    .filter((o) => String(o.setup?.status ?? "") === "done")
    .map((o) => String(o.form?.owner_name ?? "").trim()).filter(Boolean);
  const setupDone = (cname: string) => !!cname && liveOwners.some((o) => nameMatches(o, cname));

  const liveStages = await wentLiveStageIds(tok);

  // 1. Overdue onboarding: confirmed launch call 3+ business days past, client not Live.
  let overdue = 0;
  const seenContacts = new Set<string>();
  for (const e of events) {
    const start = String(e.startTime ?? "");
    if (!start || new Date(start).getTime() > now) continue;
    // Only recent launches (21 days): an old call belongs to a client who
    // already launched and later paused/offboarded — not an onboarding case.
    if (now - new Date(start).getTime() > 21 * 86400_000) continue;
    const bd = businessDaysSince(start);
    // They get THREE FULL business days (Mon–Fri) after the launch call — the
    // alert fires on business day 4, not during day 3 (user request 2026-09-01).
    if (bd < 4) continue;
    const contactId = String(e.contactId ?? "");
    if (!contactId || seenContacts.has(contactId)) continue;
    seenContacts.add(contactId);
    // Resolve the contact's name for the clients-master match.
    let cname = String(e.title ?? "").replace(/launch call( with)?( -)?/i, "").trim();
    try {
      const cr = await fetch(`${GHL}/contacts/${contactId}`, { headers: ghlHeaders(tok, "2021-07-28") });
      if (cr.ok) {
        const cj = (await cr.json()) as { contact?: { firstName?: string; lastName?: string } };
        const full = `${cj.contact?.firstName ?? ""} ${cj.contact?.lastName ?? ""}`.trim();
        if (full) cname = full;
      }
    } catch { /* fall back to the event title */ }
    // Internal test contacts ("Test Ignore", Demo …) never launch — not an onboarding case (owner 12/21/2026).
    if (isTestContact(cname)) continue;
    const match = findClient(cname);
    if (!isStuck(match) || setupDone(cname) || await dealWentLive(contactId, tok, liveStages)) continue;
    const ok = await fileAlert(svc, {
      type: "onboarding",
      title: `${cname}: not LIVE ${bd} business days after the launch call`,
      detail: `Launch call was ${start.slice(0, 10)}. The 3-business-day launch window has passed and Clients Master ${match ? `still shows status "${match.status || "(blank)"}"` : "has no row for them"}. Get the account live or update the status.`,
      source_key: `launch-overdue:${contactId}`,
      meta: {
        contact_id: contactId, contact_name: cname, launch_call: start,
        clients_master_status: match?.status ?? null,
        link: ghlContactUrl(MAIN_LOC, contactId),
        ...(() => { const t = teamFor(cname); return t ? { csm: t.assigned, media_buyer: t.mediaBuyer } : {}; })(),
      },
      resurfaceAfterDays: 3, // nags every few days until they're Live
    });
    if (ok) overdue++;
  }

  // 2. Missing launch call: 7+ days in Closed Paying Client / Pay Per Appointment, no launch call at all.
  let missingCall = 0;
  const eventContactIds = new Set(events.map((e) => String(e.contactId ?? "")));
  let page: string | null = `${GHL}/opportunities/search?location_id=${MAIN_LOC}&pipeline_id=${SALES_PIPELINE_ID}&limit=100`;
  const opps: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 5 && page; i++) {
    const r = await fetch(page, { headers: ghlHeaders(tok, "2021-07-28") });
    if (!r.ok) break;
    const j = (await r.json()) as { opportunities?: Array<Record<string, unknown>>; meta?: { nextPageUrl?: string } };
    opps.push(...(j.opportunities ?? []));
    page = j.meta?.nextPageUrl ?? null;
  }
  for (const o of opps) {
    if (!eventsTrusted) break; // can't tell who has a call — file nothing
    const stageId = String(o.pipelineStageId ?? "");
    if (stageId !== STAGE_CLOSED_PAYING && stageId !== STAGE_PAY_PER_APPT) continue;
    const entered = String(o.lastStageChangeAt ?? o.updatedAt ?? "");
    if (!entered) continue;
    const daysIn = (now - new Date(entered).getTime()) / 86400_000;
    // Only entries the 90-day event window fully covers: >7d overdue but
    // <45d old (older entries' launch calls can predate the window).
    if (daysIn < 7 || daysIn > 45) continue;
    const contactId = String(o.contactId ?? (o.contact as Record<string, unknown> | undefined)?.id ?? "");
    if (contactId && eventContactIds.has(contactId)) continue;
    const oname = String(o.name ?? (o.contact as Record<string, unknown> | undefined)?.name ?? "unknown");
    if (/test/i.test(oname) || isTestContact(oname)) continue; // internal test contacts
    // Name-level fallback (launch call sometimes booked under a second contact record).
    const byName = events.some((e) => nameMatches(String(e.title ?? ""), oname));
    if (byName) continue;
    const stageName = stageId === STAGE_CLOSED_PAYING ? "🎉 Closed Paying Client" : "🧾 Pay Per Appointment";
    const ok = await fileAlert(svc, {
      type: "onboarding",
      title: `${oname}: no launch call ${Math.floor(daysIn)} days after moving to ${stageName}`,
      detail: `They entered "${stageName}" on ${entered.slice(0, 10)} and there is NO 🚀 Launch Call booked for them (past or upcoming). Get their launch call scheduled.`,
      source_key: `launch-missing:${contactId || oname}`,
      meta: {
        contact_id: contactId, contact_name: oname, stage: stageName, entered,
        link: contactId ? ghlContactUrl(MAIN_LOC, contactId) : null,
        ...(() => { const t = teamFor(oname); return t ? { csm: t.assigned, media_buyer: t.mediaBuyer } : {}; })(),
      },
      resurfaceAfterDays: 7,
    });
    if (ok) missingCall++;
  }

  // 3. Clear alerts that stopped being true (owner request 2026-09-21: "at the
  //    moment their status went live it should remove those alerts").
  //    launch-overdue → the client now has a real status in Clients Master.
  //    launch-missing → a launch call exists for them now, or they're already
  //    set up (status not blank/onboarding) so the call no longer matters.
  let resolved = 0;
  const { data: open } = await svc.from("alerts").select("id, source_key, meta").eq("type", "onboarding").eq("status", "open");
  const toClose: Array<{ id: string; why: string }> = [];
  for (const a of (open ?? []) as Array<{ id: string; source_key: string; meta: Record<string, unknown> | null }>) {
    const cname = String(a.meta?.contact_name ?? "").trim();
    const contactId = String(a.meta?.contact_id ?? "").trim();
    const client = cname ? findClient(cname) : undefined;
    const setUp = !isStuck(client);
    if (isTestContact(cname)) toClose.push({ id: a.id, why: "test contact" });
    else if (a.source_key.startsWith("launch-overdue:")) {
      if (setUp) toClose.push({ id: a.id, why: `status is ${client!.status}` });
      else if (setupDone(cname)) toClose.push({ id: a.id, why: "setup finished on the dashboard" });
      else if (await dealWentLive(contactId, tok, liveStages)) toClose.push({ id: a.id, why: "deal reached First Cycle" });
    } else if (a.source_key.startsWith("launch-missing:")) {
      const hasCall = eventsTrusted && (
        (!!contactId && eventContactIds.has(contactId)) ||
        (!!cname && events.some((e) => nameMatches(String(e.title ?? ""), cname)))
      );
      if (hasCall) toClose.push({ id: a.id, why: "launch call booked" });
      else if (setUp) toClose.push({ id: a.id, why: `status is ${client!.status}` });
    }
  }
  for (const c of toClose) {
    const { error } = await svc.from("alerts")
      .update({ status: "resolved", resolved_by: `system (${c.why})`, resolved_at: new Date().toISOString() })
      .eq("id", c.id).eq("status", "open");
    if (!error) resolved++;
  }
  return { overdue, missingCall, resolved };
}

/* ── Agreement not signed ──────────────────────────────────────────────
   A Standard-program client who goes LIVE from now on without a signed
   agreement gets an alert that stays open until it's signed (user request
   2026-09-14). "From now on" is real: the first run seeds every client
   already live as baseline and never alerts on them; only owners who turn
   Live after that are checked. Signed = Clients Master "Agreement" is
   true / a date, or a matching row in the Signed Agreements sheet. Program
   = the financing sheet's Payment Status (PPS/PPA → PPS; anything else,
   including no row, is Standard). */
export async function scanAgreementMissing(svc: Svc): Promise<{ seeded: number; newlyLive: number; filed: number; resolved: number }> {
  const [{ data: cm }, { data: seen }, { data: pay }, { data: signed }] = await Promise.all([
    svc.from("clients_master").select("data"),
    svc.from("client_live_seen").select("owner_key, baseline, first_seen_live_at"),
    svc.from("client_payments").select("owner_key, payment_status"),
    svc.from("signed_agreements").select("data"),
  ]);
  const live = ((cm ?? []) as Array<{ data: Record<string, unknown> }>)
    .map((r) => {
      const owner = String(r.data?.["Owner Full Name"] ?? "").trim();
      const agreement = String(r.data?.["Agreement"] ?? "").trim().toLowerCase();
      return {
        owner, key: normalizeOwnerKey(owner),
        business: String(r.data?.["Business Name"] ?? "").trim(),
        status: String(r.data?.["col_1"] ?? "").trim().toLowerCase(),
        assigned: String(r.data?.["Assigned"] ?? "").trim(),
        // "true" or a date = signed; "false" / blank = not signed.
        agreementSigned: agreement === "true" || /\d{1,2}\/\d{1,2}\/\d{4}/.test(agreement),
      };
    })
    .filter((c) => c.key && c.status === "live");

  const signedNames = ((signed ?? []) as Array<{ data: Record<string, unknown> }>)
    .map((r) => String(r.data?.["Full Name"] ?? "").trim()).filter(Boolean);
  const pps = new Set(((pay ?? []) as Array<{ owner_key: string; payment_status: string | null }>)
    .filter((p) => /pps|ppa/i.test(String(p.payment_status ?? ""))).map((p) => p.owner_key));
  const seenMap = new Map(((seen ?? []) as Array<{ owner_key: string; baseline: boolean; first_seen_live_at: string }>).map((r) => [r.owner_key, r]));

  // First run: everyone live today is the baseline — no alerts for them, ever.
  const firstRun = seenMap.size === 0;
  const unseen = live.filter((c) => !seenMap.has(c.key));
  if (unseen.length) {
    await svc.from("client_live_seen").upsert(
      unseen.map((c) => ({ owner_key: c.key, owner_name: c.owner, baseline: firstRun })),
      { onConflict: "owner_key" }
    );
  }
  if (firstRun) return { seeded: unseen.length, newlyLive: 0, filed: 0, resolved: 0 };

  let filed = 0, resolved = 0, newlyLive = 0;
  for (const c of live) {
    const rec = seenMap.get(c.key);
    if (rec?.baseline) continue; // was live before this check existed
    newlyLive++;
    const isSigned = c.agreementSigned || signedNames.some((n) => nameMatches(n, c.owner));
    const key = `agreement-missing:${c.key}`;
    if (isSigned || pps.has(c.key)) {
      // Signed since (or turned out to be PPS): close the open alert quietly.
      const { data: open } = await svc.from("alerts").select("id").eq("type", "agreement").eq("source_key", key).eq("status", "open");
      if (open?.length) {
        await svc.from("alerts").update({ status: "resolved", resolved_by: "system (agreement signed)", resolved_at: new Date().toISOString() })
          .in("id", open.map((o) => o.id));
        resolved += open.length;
      }
      continue;
    }
    const liveSince = String(rec?.first_seen_live_at ?? "").slice(0, 10);
    const ok = await fileAlert(svc, {
      type: "agreement",
      severity: "high",
      title: `${c.owner}${c.business ? ` — ${c.business}` : ""}: LIVE on Standard with NO signed agreement`,
      detail: `Went Live ${liveSince || "recently"} on the Standard program and the agreement is not signed (Clients Master "Agreement" is not true and no row in Signed Agreements). Get it signed — this alert clears itself once it is.`,
      source_key: key,
      meta: { owner: c.owner, business: c.business, live_since: liveSince, csm: c.assigned || null },
      resurfaceAfterDays: 3,
    });
    if (ok) filed++;
  }
  return { seeded: 0, newlyLive, filed, resolved };
}


/* Live client with no expected payment date on the Financing sheet's latest
   month tab (owner, 11/02): no DAY OF PAYMENT, or no row at all. PPS/PPA
   clients pay per show, so they never need one; "Need More Bookings" clients
   aren't charged until they get more bookings. One alert per client; it
   clears itself once a date is filled in or the client stops being Live.
   Name matching lives in financing-match.ts (shared with the Coach Report). */
// A real expected date: a day of month (1–31), a sheet date serial, or a month name.
// "0", "HOLD", "Didn't start yet" and blanks are not.
function hasPayDate(v: string | null): boolean {
  const t = String(v ?? "").trim().toLowerCase();
  if (!t) return false;
  if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.test(t)) return true;
  return /\b([1-9]|[12]\d|3[01])(st|nd|rd|th)?\b/.test(t) || /\b4\d{4}\b/.test(t);
}
export async function scanLiveNoPayDate(svc: Svc): Promise<{ live: number; filed: number; resolved: number; error?: string }> {
  const [{ data: cm, error: e1 }, { data: pay, error: e2 }] = await Promise.all([
    svc.from("clients_master").select("data"),
    svc.from("client_payments").select("client_name, payment_status, billing_status, pay_day, month"),
  ]);
  if (e1 || e2) return { live: 0, filed: 0, resolved: 0, error: (e1 ?? e2)!.message };
  // An empty read means the sync failed, not that nobody has a date.
  if (!cm?.length || !pay?.length) return { live: 0, filed: 0, resolved: 0, error: "clients or financing rows empty — skipped" };

  type Fin = { client_name: string; payment_status: string | null; billing_status: string | null; pay_day: string | null; month: string | null };
  const findRow = makeFinancingMatcher(pay as Fin[]);

  const live = (cm as Array<{ data: Record<string, unknown> }>)
    .map((r) => ({
      owner: String(r.data?.["Owner Full Name"] ?? "").trim(),
      business: String(r.data?.["Business Name"] ?? "").trim(),
      status: String(r.data?.["col_1"] ?? "").trim().toLowerCase(),
      assigned: String(r.data?.["Assigned"] ?? "").trim(),
    }))
    .filter((c) => c.owner && c.status === "live");

  const flagged = new Set<string>();
  let filed = 0;
  for (const c of live) {
    const row = findRow(c.owner, c.business);
    if (row && /pps|ppa/i.test(String(row.payment_status ?? ""))) continue;
    // Owner 11/06: we get them more bookings first, then charge again.
    if (row && /need more bookings/i.test(String(row.payment_status ?? ""))) continue;
    if (row && hasPayDate(row.pay_day)) continue;
    const key = `pay-date:${normalizeOwnerKey(c.owner)}`;
    flagged.add(key);
    const ok = await fileAlert(svc, {
      type: "pay_date",
      severity: "high",
      // Owner 11/22/2026: short and to the point.
      title: `${c.owner}${c.business ? ` — ${c.business}` : ""}: ${row ? "no payment day on the Financing sheet" : "missing on the Financing sheet"}`,
      detail: row
        ? `Row “${row.client_name}” (${row.month ?? "latest month"}) has no DAY OF PAYMENT. Closes once it's filled.`
        : "Add the client to the latest month tab with the payment day. Closes once it's there.",
      source_key: key,
      meta: { owner: c.owner, business: c.business, sheet_name: row?.client_name ?? null, pay_day: row?.pay_day ?? null, csm: c.assigned || null },
      resurfaceAfterDays: 3,
    });
    if (ok) filed++;
  }

  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "pay_date").eq("status", "open");
  const toClose = (open ?? []).filter((o) => !flagged.has(o.source_key)).map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (payment date filled / no date needed / not Live)", resolved_at: new Date().toISOString() }).in("id", toClose);
  }
  return { live: live.length, filed, resolved: toClose.length };
}

/* A studio shown twice in the Clients list (owner 12/30/2026, INBOX 390/382:
   "Only show one per client, no duplicates" + a box that closes by itself).
   Same folding as the Clients page (lib/client-list-collapse.ts); what is
   still twice after folding opens one box per pair. Normal, skipped: all rows
   Offboarded/VOID, placeholder business names, test/Demo rows. DB read only. */
export async function scanClientShownTwice(svc: Svc): Promise<{ shown: number; filed: number; resolved: number; error?: string }> {
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await svc.from("clients_master").select("data").range(i, i + 999);
    if (error) return { shown: 0, filed: 0, resolved: 0, error: error.message };
    rows.push(...((data ?? []) as Array<{ data: Record<string, unknown> }>).map((r) => r.data ?? {}));
    if (!data || data.length < 1000) break;
  }
  // An empty read means the sync failed, not that the list is clean.
  if (!rows.length) return { shown: 0, filed: 0, resolved: 0, error: "clients_master empty — skipped" };
  const shown = collapseClients(rows.filter((r) => String(r.col_1 ?? "").toUpperCase() !== "VOID"));
  const twice = findTwiceShown(shown);
  const flagged = new Set<string>();
  let filed = 0;
  for (const t of twice) {
    flagged.add(t.key);
    const ok = await fileAlert(svc, {
      type: "data_quality",
      severity: "medium",
      title: `Clients list shows ${t.business} twice`,
      detail: `${t.rows.map((r) => `${r.business} — ${r.owner} (${r.status || "no status"}, sheet row ${r.row})`).join("; ")}. Same studio by ${t.why}. Merge the rows (Clients tab, Merge) or fix the sheet. Closes by itself once it shows once.`,
      source_key: t.key,
      meta: { rows: t.rows, why: t.why },
      resurfaceAfterDays: 3,
    });
    if (ok) filed++;
  }
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "data_quality").eq("status", "open").like("source_key", "client-twice:%");
  const toClose = (open ?? []).filter((o) => !flagged.has(o.source_key)).map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (studio shows once now)", resolved_at: new Date().toISOString() }).in("id", toClose);
  }
  return { shown: shown.length, filed, resolved: toClose.length };
}

/* A live one-box client whose GHL account has no published "CC - One-Box
   Booking -> Notify Artist" workflow: the dashboard tags every booking
   `onebox-booked`, but nothing in the account listens, so the artist never
   hears about it. Snapshot loads carry the workflow; accounts switched to
   the one-box on their existing sub-account do not (9 found 2026-11-03,
   L.Taño first). Checked every 3 hours; clears itself once it's published.
   An account whose workflows can't be read is skipped, never flagged. */
export async function scanOneboxNotifyMissing(svc: Svc): Promise<{ checked: number; filed: number; resolved: number; skipped?: boolean; error?: string }> {
  const now = new Date();
  if (now.getUTCHours() % 3 !== 0 || now.getUTCMinutes() >= 30) return { checked: 0, filed: 0, resolved: 0, skipped: true };
  const { data: rows, error } = await svc.from("onebox_clients").select("slug, location_id, client_name, extras").eq("status", "live");
  if (error) return { checked: 0, filed: 0, resolved: 0, error: error.message };
  /* What makes this normal (lib/alert-rules): a V1 studio's page is survey →
     thank-you only, so it never makes a booking and needs no notify workflow
     (owner 12/11/2026: Maoli + Daisi were false alerts). Without the Clients
     Master copy we can't tell V1 from V3 → file nothing this run. */
  let rules: Awaited<ReturnType<typeof loadNormalRules>>;
  try { rules = await loadNormalRules(svc); } catch (e) { return { checked: 0, filed: 0, resolved: 0, error: e instanceof Error ? e.message : "rules" }; }
  const accounts = new Map<string, { slug: string; name: string }>();
  for (const r of (rows ?? []) as Array<{ slug: string; location_id: string | null; client_name: string | null; extras: Record<string, unknown> | null }>) {
    if (!r.location_id || r.extras?.b2b || accounts.has(r.location_id)) continue; // B2B funnels live on the agency account
    if (rules.isV1(r.client_name || r.slug)) continue; // no booking step → nothing to notify about
    accounts.set(r.location_id, { slug: r.slug, name: r.client_name || r.slug });
  }

  const checked = new Set<string>();
  const missing: Array<{ loc: string; slug: string; name: string; draft: boolean }> = [];
  const list = [...accounts.entries()];
  for (let i = 0; i < list.length; i += 6) {
    await Promise.all(list.slice(i, i + 6).map(async ([loc, a]) => {
      const tok = await getAppLocationToken(loc).catch(() => ({ token: undefined }));
      if (!tok.token) return;
      const r = await fetch(`https://services.leadconnectorhq.com/workflows/?locationId=${loc}`, {
        headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json" },
      }).catch(() => null);
      if (!r?.ok) return;
      const wfs = (((await r.json().catch(() => ({}))) as { workflows?: Array<{ name?: string; status?: string }> }).workflows ?? []);
      checked.add(loc);
      const notify = wfs.filter((w) => /one-box booking/i.test(String(w.name ?? "")));
      if (notify.some((w) => w.status === "published")) return;
      missing.push({ loc, slug: a.slug, name: a.name, draft: notify.length > 0 });
    }));
  }

  let filed = 0;
  for (const m of missing) {
    const { count } = await svc.from("onebox_leads").select("id", { count: "exact", head: true })
      .eq("location_id", m.loc).not("ghl_appointment_id", "is", null);
    const ok = await fileAlert(svc, {
      type: "onebox_notify",
      severity: "high",
      title: `${m.name}: artist gets NO text for one-box bookings`,
      detail: `${m.draft ? "The \"CC - One-Box Booking -> Notify Artist\" workflow exists but is not published" : "The account has no \"CC - One-Box Booking -> Notify Artist\" workflow"}, so bookings are tagged onebox-booked and nobody is told. ${count ? `${count} one-box booking${count === 1 ? "" : "s"} so far. ` : ""}Fix: build it like Demo (V3) — Contact Tag added "onebox-booked" → Internal Notification SMS to Contact owner → Remove tag onebox-booked → Publish. Then re-add the tag on upcoming bookings so the artist hears about them. Clears itself once published.`,
      source_key: `onebox-notify:${m.loc}`,
      meta: { location_id: m.loc, slug: m.slug, draft: m.draft, bookings: count ?? 0, link: `https://app.gohighlevel.com/v2/location/${m.loc}/automation/workflows` },
      resurfaceAfterDays: 1,
    });
    if (ok) filed++;
  }

  const flagged = new Set(missing.map((m) => `onebox-notify:${m.loc}`));
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "onebox_notify").eq("status", "open");
  const toClose = (open ?? [])
    .filter((o) => {
      const loc = o.source_key.replace(/^onebox-notify:/, "");
      return !flagged.has(o.source_key) && (checked.has(loc) || !accounts.has(loc)); // fixed, V1, or no longer live
    })
    .map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (notify workflow published / V1 page has no booking step / not live)", resolved_at: new Date().toISOString() }).in("id", toClose);
  }
  return { checked: checked.size, filed, resolved: toClose.length };
}


/* 🔴 Wrong words on a live booking page (owner, 12/02/2026): "the potential
   clients don't know what ombre brows, microblading, nano brows are — we
   should only say eyebrows, lips, eyeliner. If that happens it's a red alert:
   let me or the client success coach know." Same for an offer that carries
   the sign-up form's "(Best for services over $500)" note. Reads the stored
   page settings only (no outside calls), every scan. The page already SHOWS
   the clean words where it can (lib/onebox-page), but the studio's saved
   text — which the AI and the texts also read — must be fixed by the team. Goes to
   the assigned coach (meta.csm); closes itself once the saved text is clean. */
export async function scanFunnelWords(svc: Svc): Promise<{ checked: number; filed: number; resolved: number; error?: string }> {
  // Only the few values read here — the full config/extras JSON is megabytes per scan.
  const { data: rows, error } = await svc.from("onebox_clients")
    .select("slug, client_name, survey:config->>surveyRaw, offer:config->>offer, b2b:extras->b2b->>tag, frozen_engine, fsurvey:frozen_page->cfg->>surveyRaw, foffer:frozen_page->cfg->>offer")
    .eq("status", "live");
  if (error) return { checked: 0, filed: 0, resolved: 0, error: error.message };
  let teamFor: Awaited<ReturnType<typeof loadTeamLookup>> | null = null; // loaded only when something is wrong
  const flagged = new Set<string>();
  let checked = 0;
  let filed = 0;
  type Row = { slug: string; client_name: string | null; survey: string | null; offer: string | null; b2b: unknown; frozen_engine: unknown; fsurvey: string | null; foffer: string | null };
  for (const r of (rows ?? []) as unknown as Row[]) {
    if (r.b2b) continue; // B2B funnels (agency's own pages) are not studio booking pages
    checked++;
    /* The saved settings, and — on a frozen page (Freeze, Timeline "Go back")
       — the frozen copy leads really see. */
    const sources: Array<[string, string, string]> = [["", r.survey ?? "", r.offer ?? ""]];
    if (r.frozen_engine != null && (r.fsurvey != null || r.foffer != null)) sources.push([" (frozen copy)", r.fsurvey ?? "", r.foffer ?? ""]);
    const problems: string[] = [];
    const styleWords = new Set<string>();
    let badOffer = "";
    for (const [where, survey, offer] of sources) {
      for (const line of survey.split(/\r?\n/)) {
        const bar = line.indexOf("|");
        if (bar < 0 || /^\s*\/\//.test(line)) continue; // a paused question is never shown
        const styles = line.slice(bar + 1).split(";").map((o) => o.trim()).filter(mentionsBrowStyle);
        if (!styles.length) continue;
        styles.forEach((w) => styleWords.add(w));
        const q = line.slice(0, bar).trim();
        problems.push(/which\s*area/i.test(q)
          ? `the question "${q}"${where} lists brow styles (${styles.join(", ")}) — leads don't know these words; it must say Eyebrows (or Lips, Eyeliner…)`
          : `the question "${q}"${where} lists brow styles (${styles.join(", ")}) — leads don't know these words; change them by hand to plain words`);
      }
      if (offerHasNote(offer)) {
        badOffer = offer;
        problems.push(`the offer${where} carries a note for the client, not the lead: "${offer}" — it must be the offer only ("${offerOnly(offer)}")`);
      }
    }
    if (!problems.length) continue;
    const key = `funnel-words:${r.slug}`;
    flagged.add(key);
    const name = r.client_name || r.slug;
    teamFor ??= await loadTeamLookup(svc);
    const team = teamFor(name);
    const ok = await fileAlert(svc, {
      type: "funnel_words",
      severity: "high",
      title: `🔴 ${name}: wrong words on the booking page`,
      detail: `On ${name}'s booking page, ${[...new Set(problems)].join("; and ")}. Open Funnels → ${name} → fix it → Save (a frozen page: Freeze screen → take the new values). The AI and the texts read the same saved words. This box closes by itself once it is clean.`,
      source_key: key,
      // ?preview: the team's look never fires the studio's pixel or joins a page test.
      meta: { slug: r.slug, styles: [...styleWords], offer: badOffer || null, link: `https://book.pmu-care.com/f/${r.slug}?preview=booking`, ...(team ? { csm: team.assigned, media_buyer: team.mediaBuyer } : {}) },
      resurfaceAfterDays: 1,
    });
    if (ok) filed++;
  }
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "funnel_words").eq("status", "open");
  const toClose = (open ?? []).filter((o) => !flagged.has(o.source_key)).map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (page words fixed)", resolved_at: new Date().toISOString() }).in("id", toClose);
  }
  return { checked, filed, resolved: toClose.length };
}


/* Leads arriving for a client whose Clients-sheet status is NOT Live
   (Paused, blank, Offboarded): ads are running but nobody flipped the
   status, so the client is invisible to billing, coaching and the
   dashboards. Alert once leads have been coming in for 2+ days with the
   status unchanged (owner, 2026-09-21); clears itself when the status
   turns Live. Lead dates come from the sheet's own Date column — synced_at
   is not a lead date (the Sep-19 migration re-stamped it).
   3-day grace (owner, 11/11/2026): a coach who just paused a client saw the
   alert the same day because the leads from BEFORE the pause still counted.
   client_status_since remembers when the scan first saw the current status;
   the alert only fires when a lead is dated 3+ days after that — the ads are
   really still running. It goes to the assigned coach (meta.csm). */
// Test sign-ups don't count as leads (owner, 11/22/2026: Jacklyn Beauty & Spa
// was Paused and her only "leads" were 4 "testing" rows from one phone).
// "test"/"ignore" must start a word: Signorelli and Dartest are real names.
export async function scanLeadsWhileNotLive(svc: Svc): Promise<{ checked: number; filed: number; resolved: number; error?: string }> {
  const { data: rows, error } = await svc.rpc("ask_ai_query", {
    q: `WITH cm AS (
           SELECT trim(data->>'Business Name') AS biz,
                  coalesce(nullif(trim(data->>'col_1'), ''), '(blank)') AS status,
                  trim(data->>'Owner Full Name') AS owner,
                  trim(data->>'Assigned') AS assigned
           FROM clients_master),
         l AS (
           SELECT trim(data->>'Business Name') AS biz, to_date(data->>'Date', 'DD/MM/YYYY') AS d
           FROM leads_master
           WHERE data->>'Date' ~ '^\\d{1,2}/\\d{1,2}/\\d{4}'
             AND coalesce(data->>'Full Name', '') !~* '(^|[^a-z])(test|ignore)'),
         a AS (
           SELECT biz,
                  count(*) FILTER (WHERE d > current_date - 7)::int AS n7,
                  min(d) FILTER (WHERE d > current_date - 7) AS first7,
                  max(d) AS last
           FROM l GROUP BY biz)
         SELECT cm.status, cm.biz, cm.owner, cm.assigned, a.n7, a.first7::text AS first7, a.last::text AS last
         FROM cm JOIN a ON lower(a.biz) = lower(cm.biz)
         WHERE cm.status NOT IN ('Live', 'Onboarding') AND a.n7 > 0`,
  });
  if (error) return { checked: 0, filed: 0, resolved: 0, error: error.message };
  type R = { status: string; biz: string; owner: string; assigned: string; n7: number; first7: string; last: string };
  const list = (rows ?? []) as R[];
  let filed = 0, resolved = 0;
  const DAY = 86_400_000;
  const GRACE_DAYS = 3;

  // When did each client get its current non-Live status? Start the clock the
  // first time the scan sees a status; a new status restarts it; going Live
  // (or Onboarding) forgets it so the next pause starts fresh.
  const { data: cmRows, error: cmErr } = await svc.from("clients_master").select("data");
  if (cmErr) return { checked: 0, filed: 0, resolved: 0, error: cmErr.message };
  const nowStatus = new Map<string, string>();
  for (const c of (cmRows ?? []) as Array<{ data: Record<string, unknown> }>) {
    const biz = String(c.data?.["Business Name"] ?? "").trim().toLowerCase();
    if (!biz) continue;
    const st = String(c.data?.["col_1"] ?? "").trim() || "(blank)";
    if (st === "Live" || st === "Onboarding") continue;
    nowStatus.set(biz, st);
  }
  const { data: seenRows, error: seenErr } = await svc.from("client_status_since").select("biz_key, status, since");
  if (seenErr) return { checked: 0, filed: 0, resolved: 0, error: seenErr.message };
  const since = new Map<string, number>();
  const stamp = new Date().toISOString();
  const fresh: Array<{ biz_key: string; status: string; since: string; updated_at: string }> = [];
  const seen = new Map(((seenRows ?? []) as Array<{ biz_key: string; status: string; since: string }>).map((r) => [r.biz_key, r]));
  for (const [biz, st] of nowStatus) {
    const old = seen.get(biz);
    if (old && old.status === st) since.set(biz, new Date(old.since).getTime());
    else { fresh.push({ biz_key: biz, status: st, since: stamp, updated_at: stamp }); since.set(biz, Date.parse(stamp)); }
  }
  if (fresh.length) {
    const { error: upErr } = await svc.from("client_status_since").upsert(fresh, { onConflict: "biz_key" });
    if (upErr) return { checked: 0, filed: 0, resolved: 0, error: upErr.message };
  }
  const gone = [...seen.keys()].filter((k) => !nowStatus.has(k));
  if (gone.length) await svc.from("client_status_since").delete().in("biz_key", gone);
  const flagged = new Set<string>();
  for (const r of list) {
    const key = `leads-not-live:${r.biz.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    const daysRunning = Math.floor((Date.now() - new Date(r.first7).getTime()) / DAY);
    const stale = Date.now() - new Date(r.last).getTime() > 3 * DAY; // leads stopped → nothing to chase
    if (daysRunning < 2 || stale) continue;
    // Grace: the newest lead must be dated 3+ days after the status was set.
    // Lead dates are whole days, so compare against the day the status began.
    const from = since.get(r.biz.toLowerCase());
    if (from == null) continue;
    const graceEnds = new Date(from); graceEnds.setUTCHours(0, 0, 0, 0);
    if (new Date(r.last).getTime() < graceEnds.getTime() + GRACE_DAYS * DAY) continue;
    flagged.add(key);
    const ok = await fileAlert(svc, {
      type: "status",
      severity: "high",
      title: `${r.biz}: getting leads but status is ${r.status === "(blank)" ? "EMPTY" : r.status.toUpperCase()}`,
      detail: `${r.n7} lead${r.n7 === 1 ? "" : "s"} in the last 7 days (since ${r.first7}, latest ${r.last}) — still coming in ${GRACE_DAYS}+ days after the status became "${r.status}" (${new Date(from).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" })}). Ads are running for a client nobody marked Live — set the status on the Clients tab (or pause the ads). Clears itself once the status is Live.`,
      source_key: key,
      meta: { business: r.biz, owner: r.owner || null, status: r.status, leads_7d: r.n7, first_lead: r.first7, last_lead: r.last, csm: r.assigned || null },
      resurfaceAfterDays: 7,
    });
    if (ok) filed++;
  }
  // Status turned Live (or leads stopped): close the open alerts quietly.
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "status").eq("status", "open");
  const toClose = (open ?? []).filter((o) => !flagged.has(String(o.source_key))).map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (status is Live / leads stopped)", resolved_at: new Date().toISOString() }).in("id", toClose);
    resolved = toClose.length;
  }
  return { checked: list.length, filed, resolved };
}

/* ── Silent new leads ──────────────────────────────────────────────────────
   A one-box lead who signed up hours ago and never received a single text
   is a dead lead: either the account's "CC- Funnel Survey" workflow is
   missing the onebox-survey trigger (Marie London Spa / Revive MED INK,
   2026-10-05 — every lead silent) or the individual send failed. Checks
   leads aged 2-26h (small rolling window keeps the GHL calls cheap) and
   files ONE alert per account listing the silent leads; it resolves itself
   once the window is clean.

   The 2h clock counts DAYTIME hours in the account's own timezone, not
   wall-clock: workflows hold texts overnight, so a lead who signs up at
   11pm legitimately has no text until morning — wall-clock age flagged
   exactly those (every open alert on Oct 9 was an 11pm-2am lead, and past
   alerts self-cleared within hours once morning sends went out). */
const SEND_WINDOW = { start: 8, end: 21 }; // local hours texts actually go out
function daytimeHoursSince(sinceMs: number, nowMs: number, tz: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" });
  let mins = 0;
  for (let t = sinceMs; t < nowMs; t += 15 * 60_000) {
    const h = Number(fmt.format(new Date(t)));
    if (h >= SEND_WINDOW.start && h < SEND_WINDOW.end) mins += 15;
  }
  return mins / 60;
}

/* A GHL lookup that failed is NOT "no text" (owner, 11/22/2026: House Of
   Elegance, Lydia Hogan was texted and replied, but one failed GHL answer
   made the sweep file "got NO text"). Failed lookups are retried a few
   seconds later; a lead still unreadable is carried to the next sweep
   (30 min later) and checked again; only a lead that fails on two sweeps in
   a row is reported — as "could not check", never as "no text". */
export class GhlLookupError extends Error {
  /** GHL said the contact does not exist (deleted or merged): 400 "not found". */
  notFound = false;
}
const UNCHECKED_KEY = "silent_leads_unchecked";
const TEXTED_KEY = "silent_leads_texted";
export async function ghlJson<T>(url: string, headers: Record<string, string>, budget: { retries: number }): Promise<T> {
  let last = "no answer";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) {
      if (budget.retries <= 0) break; // GHL down for everyone: don't burn the cron's 5 minutes waiting
      budget.retries--;
      await new Promise((r) => setTimeout(r, attempt === 1 ? 2000 : 6000));
    }
    try {
      const r = await fetch(url, { headers });
      if (r.ok) return (await r.json()) as T;
      last = `GHL ${r.status}`;
      if (r.status !== 429 && r.status < 500) {
        // a 4xx other than "too many requests" won't fix itself in seconds
        const body = await r.text().catch(() => "");
        const err = new GhlLookupError(last);
        err.notFound = (r.status === 400 || r.status === 404) && /contact[^"]{0,40}not found|CONTACT_NOT_FOUND/i.test(body);
        throw err;
      }
    } catch (e) {
      if (e instanceof GhlLookupError) throw e;
      last = String((e as Error).message ?? e).slice(0, 80);
    }
  }
  throw new GhlLookupError(last);
}

/* Disqualified-by-design is NOT silent: seriousness 0-2 or "can't commute"
   ends the survey workflow on purpose with no text (owner, Oct 5). The
   funnel marks those answers.disqualified; the two raw answers are the
   fallback for older rows. Oct 6: all 5 flagged leads were exactly this. */
export function isDisqualifiedLead(answers: Record<string, unknown> | null): boolean {
  const a = answers ?? {};
  return a.disqualified === true
    || /^0-2/.test(String(a.seriousness ?? ""))
    || String(a.commutable ?? "").trim().toLowerCase() === "no";
}

type GhlHeaders = { H4: Record<string, string>; H7: Record<string, string> };
/** GHL headers for one client account, one retry after 3 s. */
export async function accountHeaders(locationId: string): Promise<GhlHeaders | { error: string }> {
  let tok = await getAppLocationToken(locationId);
  if (!tok.token) { await new Promise((r) => setTimeout(r, 3000)); tok = await getAppLocationToken(locationId); }
  if (!tok.token) return { error: String(tok.error ?? "token").slice(0, 60) };
  const H4 = { Authorization: `Bearer ${tok.token}`, Version: "2021-04-15", Accept: "application/json" };
  return { H4, H7: { ...H4, Version: "2021-07-28" } };
}

/* America/Los_Angeles fallback is the western-most client timezone, so a
   missing/bad GHL timezone can only delay a flag, never fire it early. */
async function accountTz(locationId: string, H7: Record<string, string>): Promise<string> {
  try {
    const loc = (await (await fetch(`https://services.leadconnectorhq.com/locations/${locationId}`, { headers: H7 })).json()) as { location?: { timezone?: string } };
    if (loc.location?.timezone) {
      new Intl.DateTimeFormat("en-US", { timeZone: loc.location.timezone }); // throws on junk
      return loc.location.timezone;
    }
  } catch { /* keep fallback */ }
  return "America/Los_Angeles";
}

/** A lead is "ready" to be judged once 2 daytime hours passed. Any 24 h
    holds 13 daytime hours, so older leads skip the 15-minute walk. */
function readyToJudge(createdAt: string, now: number, tz: string): boolean {
  const t = Date.parse(createdAt);
  return now - t >= 24 * 3600_000 || daytimeHoursSince(t, now, tz) >= 2;
}

type LeadRef = { full_name: string; ghl_contact_id: string; created_at: string };
/** Did this lead get a text? "texted" = at least one outbound message (or our
    synced copy saw the thread after signup); "optout" = texts blocked on
    purpose; "silent" = nothing went out. Throws GhlLookupError when GHL
    could not be read: that is "unknown", never "silent". "gone" = GHL says
    the contact no longer exists (the artist deleted or merged it): there is
    no one left to text, so it is not a silent lead. */
export async function leadTextStatus(svc: Svc, locationId: string, l: LeadRef, h: GhlHeaders, budget: { retries: number }): Promise<"texted" | "optout" | "silent" | "gone"> {
  const gone = (e: unknown) => { if (e instanceof GhlLookupError && e.notFound) return "gone" as const; throw e; };
  let conv: { conversations?: { id: string }[] };
  try {
    conv = await ghlJson<{ conversations?: { id: string }[] }>(`https://services.leadconnectorhq.com/conversations/search?locationId=${locationId}&contactId=${l.ghl_contact_id}`, h.H4, budget);
  } catch (e) { return gone(e); }
  const c0 = conv.conversations?.[0];
  if (c0) {
    const msgs = await ghlJson<{ messages?: { messages?: { direction?: string }[] } | { direction?: string }[] }>(`https://services.leadconnectorhq.com/conversations/${c0.id}/messages?limit=20`, h.H7, budget);
    const list = Array.isArray(msgs.messages) ? msgs.messages : msgs.messages?.messages ?? [];
    if (list.some((m) => m.direction === "outbound")) return "texted";
  } else {
    /* No thread in GHL is not proof of silence: the artist can delete a
       conversation. Basic Beige Brows, 11/07/2026: Carolina Betancourt got
       the texts, the artist wrote "Ignore the automatic response", then
       deleted the thread — our synced copy still had it. Every one of the
       account's 8 "no text" alerts since 10/08 was this. So a missing
       thread counts as texted when our copy saw activity after signup. */
    const { data: seen, error: seenErr } = await svc.from("ghl_conversations").select("id")
      .eq("contact_id", l.ghl_contact_id).gte("last_message_date", l.created_at).limit(1);
    if (seenErr) throw new GhlLookupError(`our copy: ${seenErr.message}`.slice(0, 80));
    if (seen?.length) return "texted";
  }
  /* Opted out = GHL blocks every text on purpose, not a silent lead
     (owner, 11/22/2026: Basic Beige Brows, Nancy Flores had SMS
     DND "STOP_KEYWORD", permanent; the workflow ran, texts were blocked). */
  type Ct = { contact?: { dnd?: boolean; dndSettings?: { SMS?: { status?: string } } } };
  let ct: Ct;
  try {
    ct = await ghlJson<Ct>(`https://services.leadconnectorhq.com/contacts/${l.ghl_contact_id}`, h.H7, budget);
  } catch (e) { return gone(e); }
  if (!ct.contact) throw new GhlLookupError("GHL sent no contact");
  const sms = ct.contact.dndSettings?.SMS?.status;
  if (ct.contact.dnd || sms === "active" || sms === "permanent") return "optout";
  return "silent";
}

/* One box per account (owner, 12/05/2026 — Maoli Permanent Makeup). Before,
   a closed box stayed quiet for 2 days, so a WRONG self-close hid a silent
   lead for 18 hours. Now:
   - a box still open is kept current: leads that went silent later are added;
   - a box the SYSTEM closed comes back at once (the close was wrong, or a
     new lead went silent);
   - leads in a box a PERSON closed stay quiet for 2 days (every such box of
     the account counts, not just the newest), but a NEW silent lead always
     shows; "don't show again" (muted) stays quiet.
   Any failed read here files nothing this sweep; the account stays flagged,
   so its open box cannot close either. */
export async function fileSilentLeadsAlert(svc: Svc, key: string, c: { slug: string; client_name: unknown }, silent: LeadRef[], eligibleCount: number, tz: string, now: number): Promise<boolean> {
  const [{ data: twin, error: twinErr }, { data: closed, error: closedErr }] = await Promise.all([
    svc.from("alerts")
      .select("id, status, muted, meta")
      .eq("type", "silent_leads").eq("source_key", key)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    svc.from("alerts")
      .select("resolved_by, meta")
      .eq("type", "silent_leads").eq("source_key", key).eq("status", "resolved")
      .gte("resolved_at", new Date(now - 2 * 86400_000).toISOString()),
  ]);
  if (twinErr || closedErr) return false;
  const handledIds = new Set<string>(), handledNames = new Set<string>();
  for (const r of closed ?? []) {
    if (/^system/i.test(String(r.resolved_by ?? ""))) continue;
    const m = (r.meta ?? {}) as { silentIds?: unknown; silent?: unknown };
    if (Array.isArray(m.silentIds)) for (const id of m.silentIds as string[]) handledIds.add(id);
    else if (Array.isArray(m.silent)) for (const n of m.silent as string[]) handledNames.add(n); // older box: names only
  }
  const show = silent.filter((l) => !handledIds.has(l.ghl_contact_id) && !handledNames.has(l.full_name));
  if (!show.length) return false;
  const prev = (twin?.meta ?? {}) as { silentIds?: unknown; silent?: unknown };
  const prevIds = Array.isArray(prev.silentIds) ? (prev.silentIds as string[]) : null;
  const box = (ids: string[], names: string[]) => ({
    severity: (names.length >= Math.max(2, eligibleCount) ? "high" : "medium") as "high" | "medium",
    title: `${c.client_name}: ${names.length} new lead${names.length === 1 ? "" : "s"} got NO text`,
    detail: `${names.join(", ")} signed up through the funnel ${names.length === 1 ? "hours" : "in the last day"} and never received a single message. If EVERY new lead is silent, the account's "CC- Funnel Survey" workflow is probably missing the onebox-survey tag trigger (same as Marie London Spa / Revive MED INK, Oct 5; Maoli Permanent Makeup, Dec 5) — add the trigger, then add these contacts to the workflow manually. A single silent lead is usually a failed first send — check the contact. This box closes itself only after these leads are checked again and got a text.`,
    meta: { slug: c.slug, business: c.client_name, silent: names, silentIds: ids, window: "2 daytime hours, 26h max", tz },
  });
  if (twin && twin.status !== "resolved") {
    const fresh = show.filter((l) => !prevIds?.includes(l.ghl_contact_id));
    if (!fresh.length) return false;
    const ids = prevIds ? [...prevIds, ...fresh.map((l) => l.ghl_contact_id)] : show.map((l) => l.ghl_contact_id);
    const names = prevIds && Array.isArray(prev.silent) ? [...(prev.silent as string[]), ...fresh.map((l) => l.full_name)] : show.map((l) => l.full_name);
    const b = box(ids, names);
    await svc.from("alerts").update({ severity: b.severity, title: b.title.slice(0, 300), detail: b.detail.slice(0, 2000), meta: b.meta }).eq("id", twin.id);
    return false;
  }
  if (twin?.muted) return false;
  const b = box(show.map((l) => l.ghl_contact_id), show.map((l) => l.full_name));
  const { error } = await svc.from("alerts").insert({
    type: "silent_leads", severity: b.severity, title: b.title.slice(0, 300), detail: b.detail.slice(0, 2000), source_key: key, meta: b.meta,
  });
  return !error;
}

export async function scanSilentLeads(svc: Svc): Promise<{ checked: number; filed: number; resolved: number; unchecked?: number; kept?: number; error?: string }> {
  const now = Date.now();
  const lo = new Date(now - 26 * 3600_000).toISOString();
  const hi = new Date(now - 2 * 3600_000).toISOString();
  type Lead = LeadRef & { slug: string; answers: Record<string, unknown> | null };
  const leads: Lead[] = [];
  for (let i = 0; ; i += 1000) {
    const { data: page, error } = await svc
      .from("onebox_leads")
      .select("slug, full_name, ghl_contact_id, created_at, answers")
      .gte("created_at", lo).lte("created_at", hi)
      .not("ghl_contact_id", "is", null)
      .order("id").range(i, i + 999);
    if (error) return { checked: 0, filed: 0, resolved: 0, error: error.message };
    if (!page?.length) break;
    leads.push(...(page as typeof leads));
    if (page.length < 1000) break;
  }
  const { data: clients, error: clientsErr } = await svc.from("onebox_clients").select("slug, client_name, location_id, extras").eq("status", "live");
  /* Unknown is not clean: without the client list every box would look like
     "funnel no longer live" and close. Stop before any write instead. */
  if (clientsErr || !clients?.length) return { checked: 0, filed: 0, resolved: 0, error: `onebox_clients: ${clientsErr?.message ?? "no live clients read"}` };
  const locBySlug = new Map((clients ?? []).filter((c) => (c.extras as { template?: string } | null)?.template !== "b2b").map((c) => [c.slug, c]));
  const bySlug = new Map<string, Lead[]>();
  for (const l of leads) {
    if (!locBySlug.has(l.slug)) continue;
    if (isDisqualifiedLead(l.answers)) continue;
    bySlug.set(l.slug, [...(bySlug.get(l.slug) ?? []), l]);
  }
  let checked = 0, filed = 0, resolved = 0, kept = 0;
  const flagged = new Set<string>();
  /* What this sweep really saw (owner, 12/05/2026 — Maoli Permanent Makeup):
     one sweep did not read her account, and the open box closed itself as
     "texts again" while the lead was still silent. A box now closes only
     when ITS OWN leads were checked again and found texted. */
  const troubled = new Set<string>(); // accounts not fully read this sweep
  const okIds = new Set<string>();    // leads known fine this sweep (texted or opted out)
  const silentNow = new Set<string>(); // leads seen silent this sweep
  const lastTextedAt = new Map<string, number>(); // per account: newest lead found texted
  const sawTexted = (slug: string, l: LeadRef) => { const t = Date.parse(l.created_at); if (t > (lastTextedAt.get(slug) ?? 0)) lastTextedAt.set(slug, t); };
  const budget = { retries: 6 }; // worst case ~24s of waiting per sweep; the whole alerts cron has 300s
  type Unchecked = { since: string; slug: string; name: string; err: string };
  const { data: prevRow, error: prevErr } = await svc.from("app_settings").select("value").eq("key", UNCHECKED_KEY).maybeSingle();
  /* Unknown is not clean: an unread list would reset every "could not check"
     clock and close those boxes. Stop before any write instead. */
  if (prevErr) return { checked: 0, filed: 0, resolved: 0, error: `app_settings unchecked: ${prevErr.message}` };
  const prevUnchecked = ((prevRow?.value ?? {}) as Record<string, Unchecked>);
  const unchecked: Record<string, Unchecked> = {};
  const markUnchecked = (slug: string, l: LeadRef, err: string) => {
    troubled.add(slug);
    unchecked[l.ghl_contact_id] = { since: prevUnchecked[l.ghl_contact_id]?.since ?? new Date(now).toISOString(), slug, name: l.full_name, err };
  };
  /* Speed (owner, 11/22/2026: this sweep took 177 s of the cron's 300 s). A
     lead that already got a text can never become "got NO text", so it is
     remembered and not looked up again on the next sweeps (kept 30 h, longer
     than the 26 h window). Accounts are checked 4 at a time. */
  const { data: textedRow, error: textedErr } = await svc.from("app_settings").select("value").eq("key", TEXTED_KEY).maybeSingle();
  if (textedErr) return { checked: 0, filed: 0, resolved: 0, error: `app_settings texted: ${textedErr.message}` };
  const texted: Record<string, string> = {};
  for (const [id, at] of Object.entries((textedRow?.value ?? {}) as Record<string, string>)) {
    if (now - Date.parse(at) < 30 * 3600_000) texted[id] = at;
  }
  const remember = (l: LeadRef) => { texted[l.ghl_contact_id] = l.created_at; };
  const isTestName = (l: LeadRef) => /test|ignore/i.test(l.full_name ?? "");
  const checkAccount = async ([slug, ls]: [string, Lead[]]) => {
    const c = locBySlug.get(slug)!;
    const h = await accountHeaders(c.location_id as string);
    if ("error" in h) {
      // No GHL access to the account at all: every lead in it is unchecked (not skipped).
      troubled.add(slug);
      for (const l of ls) if (!texted[l.ghl_contact_id] && !isTestName(l)) markUnchecked(slug, l, `no GHL access (${h.error})`);
      return;
    }
    const tz = await accountTz(c.location_id as string, h.H7);
    const eligible = ls.filter((l) => readyToJudge(l.created_at, now, tz));
    const silent: Lead[] = [];
    for (const l of eligible) {
      checked++;
      if (texted[l.ghl_contact_id]) { okIds.add(l.ghl_contact_id); sawTexted(slug, l); continue; }
      try {
        const st = await leadTextStatus(svc, c.location_id as string, l, h, budget);
        if (st === "texted") { remember(l); sawTexted(slug, l); }
        if (st !== "silent") { okIds.add(l.ghl_contact_id); continue; }
        if (!isTestName(l)) silent.push(l);
      } catch (e) {
        // One flaky lookup must not kill the sweep — and must not be skipped either.
        if (!isTestName(l)) markUnchecked(slug, l, e instanceof GhlLookupError ? e.message : String((e as Error).message ?? e).slice(0, 80));
      }
    }
    if (!silent.length) return;
    for (const l of silent) silentNow.add(l.ghl_contact_id);
    const key = `silent-leads:${slug}`;
    flagged.add(key);
    if (await fileSilentLeadsAlert(svc, key, c, silent, eligible.length, tz, now)) filed++;
  };
  const queue = [...bySlug.entries()];
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [slug, ls] = job;
      await checkAccount(job).catch((e) => {
        /* One account must not stop the others — but it was NOT fully read,
           so its open box must not close, and its unread leads are carried
           to the next sweep like any failed lookup. */
        troubled.add(slug);
        for (const l of ls) if (!texted[l.ghl_contact_id] && !okIds.has(l.ghl_contact_id) && !isTestName(l)) markUnchecked(slug, l, `sweep error: ${String((e as Error)?.message ?? e).slice(0, 60)}`);
      });
    }
  }));
  await svc.from("app_settings").upsert({ key: TEXTED_KEY, value: texted, updated_by: "silent-leads sweep", updated_at: new Date(now).toISOString() });
  /* Unchecked leads: report only those that also failed on an earlier sweep
     (>= 25 min ago), one box per account; it closes itself once a sweep can
     read them again. */
  await svc.from("app_settings").upsert({ key: UNCHECKED_KEY, value: unchecked, updated_by: "silent-leads sweep", updated_at: new Date(now).toISOString() });
  const stuck = new Map<string, Unchecked[]>();
  for (const u of Object.values(unchecked)) {
    if (now - Date.parse(u.since) < 25 * 60_000) continue;
    stuck.set(u.slug, [...(stuck.get(u.slug) ?? []), u]);
  }
  for (const [slug, us] of stuck) {
    const c = locBySlug.get(slug)!;
    const key = `silent-leads-unchecked:${slug}`;
    flagged.add(key);
    const ok = await fileAlert(svc, {
      type: "silent_leads",
      severity: "medium",
      title: `${c.client_name}: could not check ${us.length} new lead${us.length === 1 ? "" : "s"} (GHL error)`,
      detail: `GoHighLevel did not answer correctly for ${us.map((u) => u.name).join(", ")} on two checks in a row (${[...new Set(us.map((u) => u.err))].join("; ")}), so we do NOT know if ${us.length === 1 ? "this lead" : "these leads"} got a text. Open the contact in GHL and look at the conversation. This box closes itself once a check works again.`,
      source_key: key,
      meta: { slug, business: c.client_name, unchecked: us.map((u) => u.name), errors: us.map((u) => u.err), since: us.map((u) => u.since) },
      resurfaceAfterDays: 1,
    });
    if (ok) filed++;
  }
  const { data: open, error: openErr } = await svc.from("alerts").select("id, source_key, meta, created_at").eq("type", "silent_leads").eq("status", "open");
  if (openErr) return { checked, filed, resolved, kept, unchecked: Object.keys(unchecked).length, error: `open alerts: ${openErr.message}` };
  const notFlagged = (open ?? []).filter((o) => !flagged.has(String(o.source_key)));
  const closeUnchecked = notFlagged.filter((o) => String(o.source_key).startsWith("silent-leads-unchecked:")).map((o) => o.id);
  const closeTexted: string[] = [], closeNotLive: string[] = [], closeNewer: string[] = [];
  /* Boxes with lead ids are judged on THEIR OWN leads only, flagged account
     or not: a lead a person already dismissed may keep the account flagged,
     but must not hold open a box whose own leads all got their texts. */
  for (const o of open ?? []) {
    const sk = String(o.source_key);
    if (!sk.startsWith("silent-leads:")) continue;
    const slug = sk.slice("silent-leads:".length);
    const ids = (o.meta as { silentIds?: unknown } | null)?.silentIds;
    if (!Array.isArray(ids)) {
      // Older box without lead ids: close only when the account was not flagged and its whole window was read and is clean.
      if (flagged.has(sk)) continue;
      if (!locBySlug.has(slug)) closeNotLive.push(o.id);
      else if (bySlug.has(slug) && !troubled.has(slug)) closeTexted.push(o.id); else kept++;
      continue;
    }
    if ((ids as string[]).some((id) => silentNow.has(id))) continue; // one of its own leads is silent right now
    const c = locBySlug.get(slug);
    if (!c) { closeNotLive.push(o.id); continue; }
    /* Newer leads at this studio got their texts (owner, 12/27/2026, INBOX
       #287 — Blossom Beauty: Laverne Taylor's box stayed 19 days while every
       newer lead was texted). The studio works; the old lead was a one-off,
       so the box closes. Its own leads are already out of the 26 h window
       here (a lead still in it is checked above and keeps the box open). */
    if ((lastTextedAt.get(slug) ?? 0) > Date.parse(String((o as { created_at?: string }).created_at ?? ""))) { closeNewer.push(o.id); continue; }
    /* Its own leads: those this sweep did not see as fine (account not read,
       lookup failed, aged out of the window, not ready yet) are checked now;
       any one still silent or unreadable keeps the box open. */
    const todo = (ids as string[]).filter((id) => !okIds.has(id));
    let fine = true;
    if (todo.length) {
      try {
        const h = await accountHeaders(c.location_id as string);
        if ("error" in h) throw new GhlLookupError(h.error);
        const { data: rows, error } = await svc.from("onebox_leads").select("full_name, ghl_contact_id, created_at").in("ghl_contact_id", todo);
        if (error) throw new GhlLookupError(`our copy: ${error.message}`.slice(0, 80));
        // A lead row removed from our list on purpose (test clean-up) has nothing left to check.
        for (const l of (rows ?? []) as LeadRef[]) {
          if ((await leadTextStatus(svc, c.location_id as string, l, h, budget)) === "silent") { fine = false; break; }
        }
      } catch { fine = false; }
    }
    if (fine) closeTexted.push(o.id); else kept++;
  }
  for (const [ids, why] of [
    [closeTexted, "system (its leads got texts — checked again)"],
    [closeNewer, "system (newer leads at this studio got texts)"],
    [closeNotLive, "system (funnel no longer live)"],
    [closeUnchecked, "system (GHL answers again — leads checked)"],
  ] as const) {
    if (!ids.length) continue;
    await svc.from("alerts").update({ status: "resolved", resolved_by: why, resolved_at: new Date().toISOString() }).in("id", ids);
    resolved += ids.length;
  }
  return { checked, filed, resolved, kept, unchecked: Object.keys(unchecked).length };
}

/* Go-live check "Welcome text" for a funnel that is ALREADY live (owner,
   12/05/2026 — Maoli Permanent Makeup): it used to pass without looking
   ("real leads are watched by the alert"), so a live funnel whose leads got
   no text still showed all ✓. Now it reads the last real leads (up to 5,
   14 days, 2 daytime hours old, disqualified and test leads left out) and
   fails if any of them got no text. No test lead is sent: the artist would
   get a text about a fake lead on every check. */
export async function liveFunnelTextCheck(svc: Svc, slug: string, locationId: string, now = Date.now()): Promise<{ ok: boolean; note: string }> {
  const { data: rows, error } = await svc.from("onebox_leads")
    .select("full_name, ghl_contact_id, created_at, answers")
    .eq("slug", slug).not("ghl_contact_id", "is", null)
    .gte("created_at", new Date(now - 14 * 86400_000).toISOString())
    .lte("created_at", new Date(now - 2 * 3600_000).toISOString())
    .order("created_at", { ascending: false }).limit(40);
  if (error) return { ok: false, note: `could not read the leads (${error.message.slice(0, 60)}) — run the checks again` };
  type Row = LeadRef & { answers: Record<string, unknown> | null };
  const real = ((rows ?? []) as Row[]).filter((l) => !isDisqualifiedLead(l.answers) && !/test|ignore/i.test(l.full_name ?? ""));
  if (!real.length) return { ok: true, note: "funnel already live — no real leads in the last 14 days to check yet; the \"got NO text\" alert watches the next one" };
  const h = await accountHeaders(locationId);
  if ("error" in h) return { ok: false, note: `could not open the GHL account (${h.error}) — run the checks again` };
  const tz = await accountTz(locationId, h.H7);
  const ready = real.filter((l) => readyToJudge(l.created_at, now, tz)).slice(0, 5);
  if (!ready.length) return { ok: true, note: "funnel already live — the newest real leads are less than 2 daytime hours old; run the checks again later" };
  const budget = { retries: 3 };
  let texted = 0, optout = 0;
  const silent: string[] = [], unknown: string[] = [];
  for (const l of ready) {
    try {
      const st = await leadTextStatus(svc, locationId, l, h, budget);
      if (st === "silent") silent.push(l.full_name); else if (st === "optout") optout++; else texted++;
    } catch { unknown.push(l.full_name); }
  }
  if (silent.length) return { ok: false, note: `${silent.length} of the last ${ready.length} real lead${ready.length === 1 ? "" : "s"} got NO text (${silent.join(", ")}) — check that the account's survey workflow starts on the "onebox-survey" tag` };
  if (!texted && unknown.length) return { ok: false, note: `could not read GHL for ${unknown.length} of the last ${ready.length} real lead${ready.length === 1 ? "" : "s"} — run the checks again` };
  if (!texted) return { ok: true, note: `funnel already live — the last ${ready.length} real lead${ready.length === 1 ? "" : "s"} opted out of texts, nothing to judge yet` };
  return { ok: true, note: `funnel already live — ${texted} of the last ${ready.length} real lead${ready.length === 1 ? "" : "s"} got a text${optout ? `, ${optout} opted out` : ""}${unknown.length ? `, ${unknown.length} could not be read` : ""}` };
}


// ── Paid but not booked (owner, 2026-10-12) ──────────────────────────────────
// G Kelly (Framed Brow Studio) and Tracy Murphy (Beauty By Size) paid their
// deposit, but the appointment call to GHL was refused, and nobody knew: the
// contact got an "onebox-booking-failed" tag and the lead sat paid-not-booked
// for days. Every booking failure now lands on the Alerts tab, one box per
// lead, with GHL's reason; it closes itself once the appointment exists.
export async function filePaidNotBookedAlert(
  svc: Svc,
  a: {
    slug: string; locationId: string; contactId: string | null; name: string; slotIso: string; error: string; business?: string | null;
    /** What went wrong, in a few words. Default: GoHighLevel refused the booking. */
    what?: string;
    /** false = no automatic retry will follow (a person has to decide). */
    retrying?: boolean;
    /** She IS on the calendar, but at another time than the one she picked and paid for. */
    otherTime?: boolean;
  },
): Promise<"filed" | "appended" | "skipped"> {
  /* The studio's wall clock, straight off the ISO text ("2026-11-18T13:00:00-06:00"
     → Nov 18, 1:00 PM). Formatting the instant on the server printed UTC:
     Rosario Ramos's 10:00 AM Hawaii appointment read "8:00 PM" on the card
     (11/15/2026). Every one-box slot carries the studio's offset. */
  const when = (() => {
    const m = a.slotIso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m
      ? `${new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${((+m[4] + 11) % 12) + 1}:${m[5]} ${+m[4] < 12 ? "AM" : "PM"} studio time`
      : a.slotIso;
  })();
  const biz = a.business ?? a.slug;
  const person = a.retrying === false;
  const next = person
    ? "It will NOT be booked automatically: check with the artist which time is right, then fix the calendar by hand."
    : "The dashboard retries every 30 min; if this box is still open, book her by hand on the calendar at that time.";
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  return fileOrAppendAlert(svc, {
    type: "paid_not_booked", severity: "high",
    title: a.otherTime
      ? `${a.name} paid ${biz} for ${when}, but her appointment is at another time`
      : `${a.name} paid ${biz} but is NOT on the calendar (${when})`,
    detail: `${a.what ?? "GoHighLevel refused the booking"}: "${a.error}". She paid the deposit and picked ${when}. ${next}`,
    source_key: `paid-not-booked:${a.slug}:${a.contactId ?? a.name}`,
    meta: { slug: a.slug, location_id: a.locationId, contact_id: a.contactId, slot_iso: a.slotIso, link: a.contactId ? ghlContactUrl(a.locationId, a.contactId) : null },
    /* A box someone closed must come back if she is still not booked a day
       later (without this a closed box silenced that lead for good). A
       "needs a person" box is filed once per case (her rows are closed to
       retries as soon as it is on the board), so an old closed box for the
       same lead must not swallow it. */
    resurfaceAfterDays: person ? 0.001 : 1,
    /* The error goes on its own line: fileOrAppendAlert skips a note whose
       quoted line is already in the box, so the same error is written once
       and only a NEW error adds a line (the old one-line note carried the
       minute, so every retry added a line until the box was full). A "needs
       a person" note replaces the promise of retries in an open box. */
  }, person
    ? `— Needs a person now (${stamp} UTC). Automatic retries have stopped:\n"${a.error}"`
    : `— Still failing (${stamp} UTC):\n"${a.error}"`);
}

/* Is a "Paid but not booked" box for her really in front of people: open,
   or switched off on purpose ("don't show again")? A box closed a moment ago
   does not count — the next run files it again. */
export async function paidCardOnBoard(svc: Svc, slug: string, contactId: string | null, name: string): Promise<boolean> {
  const { data } = await svc.from("alerts").select("status, muted")
    .eq("type", "paid_not_booked").eq("source_key", `paid-not-booked:${slug}:${contactId ?? name}`)
    .order("created_at", { ascending: false }).limit(5);
  return ((data ?? []) as Array<{ status: string; muted: boolean | null }>).some((r) => r.status === "open" || r.muted === true);
}

/* Watch the two paid-booking safety nets themselves (11/17/2026: the first
   one had been dead for ten days and nothing said so). Each run saves when
   it finished in app_settings; a net that has not finished a run for far
   longer than its schedule gets a card. Runs first in the 30-minute alerts
   scan. Before the nets' first run after a deploy there is nothing to read
   and nothing is filed. */
export async function scanPaidNets(svc: Svc): Promise<{ checked: number; stalled: string[] }> {
  const { data } = await svc.from("app_settings").select("key, value").in("key", ["paid_heal_status", "paid_retry_status"]);
  const stalled: string[] = [];
  const nets = [
    { key: "paid_heal_status", label: "10-minute paid-deposit check", every: 10, limit: 45 },
    { key: "paid_retry_status", label: "30-minute paid-lead retry", every: 30, limit: 100 },
  ];
  let checked = 0;
  for (const n of nets) {
    const v = (((data ?? []) as Array<{ key: string; value: unknown }>).find((r) => r.key === n.key)?.value ?? null) as { at?: string } | null;
    const at = Date.parse(String(v?.at ?? ""));
    if (!Number.isFinite(at)) continue;
    checked++;
    const source_key = `paid-not-booked:net-stalled:${n.key}`;
    const mins = Math.round((Date.now() - at) / 60_000);
    if (mins > n.limit) {
      stalled.push(`${n.label}: ${mins} min`);
      await fileOrAppendAlert(svc, {
        type: "paid_not_booked", severity: "high",
        title: `The ${n.label} has not finished a run for ${mins >= 120 ? `${Math.round(mins / 60)} hours` : `${mins} minutes`}`,
        detail: `It should run every ${n.every} minutes; its last finished run was at ${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC. While it is down, a lead who pays but whose page never sends the booking is not booked by it and gets no card. Check the cron in Vercel (is it running, does it time out). This box closes by itself when a run finishes again.`,
        source_key, meta: { key: n.key, last_run: v?.at ?? null },
        resurfaceAfterDays: 0.02,
      });
    } else {
      await svc.from("alerts")
        .update({ status: "resolved", resolved_by: "system (the job runs again)", resolved_at: new Date().toISOString() })
        .eq("type", "paid_not_booked").eq("source_key", source_key).eq("status", "open");
    }
  }
  return { checked, stalled };
}

// Close the box once the lead has an appointment (retry healed it, or the
// team booked her by hand).
export async function resolvePaidNotBookedAlert(svc: Svc, slug: string, contactId: string | null, name: string): Promise<void> {
  await svc.from("alerts")
    .update({ status: "resolved", resolved_by: "system (appointment now on the calendar)", resolved_at: new Date().toISOString() })
    .eq("type", "paid_not_booked").eq("source_key", `paid-not-booked:${slug}:${contactId ?? name}`).eq("status", "open");
}

// ── Double booking (owner, 2026-10-19) ───────────────────────────────────────
// Cheryl Fredieu and Estrella Fernandez (The Aesthetic Couture) each had TWO
// confirmed appointments at the same time on the same calendar — the AI's
// chat booking plus the one-box's post-deposit booking — so every
// confirmation and reminder went out twice. 13 contacts in 11 accounts
// since Oct 3. The book route guards against it, but a failed lookup used
// to look like "no appointments" and book anyway; now that failure is
// retried, re-checked after booking, and reported here, and the sweep
// below catches the ones the AI books AFTER the one-box did.
export async function fileDoubleBookingAlert(
  svc: Svc,
  // otherTimes: the extra appointment(s) sit at a DIFFERENT time than the
  // paid one (startIso) — booked in the chat, not paid for.
  a: { slug?: string | null; business?: string | null; locationId: string; contactId: string; name: string; startIso: string; ids: string[]; note?: string; otherTimes?: string[] },
): Promise<"filed" | "appended" | "skipped"> {
  // The studio's wall clock, straight off the ISO text (GHL stores and shows
  // appointments in the location's time; ghl_appointments.start_time holds
  // that wall clock too). Never convert — a viewer in another zone would
  // see a time nobody at the studio recognises.
  const studioTime = (iso: string) => {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m
      ? `${new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${((+m[4] + 11) % 12) + 1}:${m[5]} ${+m[4] < 12 ? "AM" : "PM"}`
      : iso;
  };
  const when = `${studioTime(a.startIso)} studio time`;
  const biz = a.business || a.slug || a.locationId;
  const others = (a.otherTimes ?? []).map(studioTime);
  const meta = { slug: a.slug ?? null, location_id: a.locationId, contact_id: a.contactId, start_iso: a.startIso, other_times: a.otherTimes ?? null, appointment_ids: a.ids, link: ghlContactUrl(a.locationId, a.contactId) };
  // A box closed while the duplicate is still there comes back after a day.
  const base = { type: "double_booking" as const, severity: "medium" as const, meta, resurfaceAfterDays: 1 };
  if (others.length) {
    return fileOrAppendAlert(svc, {
      ...base,
      title: `${a.name} has an extra appointment at ${biz} (paid ${when}; also ${others.join(" + ")})`,
      detail: `She paid for ${when}, but she also has ${others.join(" and ")} on the same calendar — she gets confirmations and reminders for both. Open the contact and cancel the one she did NOT pay for (keep ${when}); the appointment ids are ${a.ids.join(", ")}.${a.note ? ` ${a.note}` : ""}`,
      source_key: `double-booking-other:${a.locationId}:${a.contactId}:${a.startIso.slice(0, 16)}`,
    });
  }
  if (a.ids.length < 2) {
    return fileOrAppendAlert(svc, {
      ...base,
      title: `${a.name}'s booking at ${biz} needs a check (${when})`,
      detail: `${a.note || "Check the contact's calendar by hand."} The appointment id is ${a.ids.join(", ") || "unknown"}.`,
      source_key: `double-booking:${a.locationId}:${a.contactId}:${a.startIso.slice(0, 16)}`,
    });
  }
  return fileOrAppendAlert(svc, {
    ...base,
    title: `${a.name} has ${a.ids.length} appointments at the same time at ${biz} (${when})`,
    detail: `${a.ids.length} appointments on the same calendar at ${when} — the AI's chat booking and the one-box's post-deposit booking. She gets every confirmation and reminder twice. Open the contact and cancel the extra one (keep the earliest / the one the AI named); the appointment ids are ${a.ids.join(", ")}.${a.note ? ` ${a.note}` : ""}`,
    source_key: `double-booking:${a.locationId}:${a.contactId}:${a.startIso.slice(0, 16)}`,
  });
}

/* Sweep the synced calendars (ghl_appointments) for a contact with two
   appointments that will both send confirmations and reminders:
   - two or more at the same minute on one calendar, at least one confirmed
     (an AI hold there gets confirmed by the workflow once she pays);
   - a paid one-box booking plus another confirmed appointment at a
     different time that was booked BEFORE it (the AI's hold from the chat,
     confirmed by the "Invalid -> Confirm" workflow when the deposit landed).
     Appointments booked after the paid one are left alone — that's how a
     touch-up looks.
   Catches what the book route can't see (the AI booking after the deposit,
   a hold confirmed later). The sync only covers the pay-per-show roster;
   every other account relies on the book route's own check. Open boxes
   close only after a LIVE re-read of the contact's calendar shows one
   appointment left — never because a sync or a read came back short. */
const AUTO_CANCEL_SINCE = Date.parse("2026-11-05T18:00:00Z");
export async function scanDoubleBookings(svc: Svc): Promise<{ checked: number; filed: number; resolved: number } | { error: string }> {
  // "invalid" = the AI's unpaid hold (AI_HOLD_STATUS in lib/onebox).
  const { data, error } = await svc.from("ghl_appointments")
    .select("id, location_id, contact_id, calendar_id, start_time, status, raw, synced_at")
    .in("status", ["confirmed", "new", "invalid"]).gt("start_time", new Date().toISOString()).limit(5000);
  if (error) return { error: `ghl_appointments: ${error.message}` };
  type Row = { id: string; location_id: string; contact_id: string; calendar_id: string; start_time: string; status: string; raw: Record<string, unknown> | null; synced_at: string };
  const all = ((data ?? []) as Row[]).filter((r) => r.contact_id && r.calendar_id && r.raw?.deleted !== true);
  /* The sync upserts what GHL returns and never marks what it stopped
     returning, so a deleted appointment lingers as "confirmed". Keep only
     rows from the contact's latest pull, and only pulls from the last
     36 h (the sync runs every 12 h; an empty answer refreshes nothing). */
  const lastPull = new Map<string, number>();
  for (const r of all) lastPull.set(r.contact_id, Math.max(lastPull.get(r.contact_id) ?? 0, Date.parse(r.synced_at)));
  const rows = all.filter((r) => Date.parse(r.synced_at) >= (lastPull.get(r.contact_id) ?? 0) - 5 * 60_000
    && Date.parse(r.synced_at) >= Date.now() - 36 * 3600_000);
  // dateAdded is the studio wall clock ("2026-10-20 10:28:06"); only ever compared with itself.
  const addedMs = (r: Row) => Date.parse(String(r.raw?.dateAdded ?? "").replace(" ", "T").slice(0, 19) + "Z");
  const minuteMs = (r: Row) => Date.parse(r.start_time);
  const paid = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data: ob, error: obErr } = await svc.from("onebox_leads").select("ghl_appointment_id").not("ghl_appointment_id", "is", null).range(from, from + 999);
    if (obErr) return { error: `onebox_leads: ${obErr.message}` };
    for (const o of ob ?? []) paid.add(String(o.ghl_appointment_id));
    if ((ob ?? []).length < 1000) break;
  }
  const byCal = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.location_id}|${r.contact_id}|${r.calendar_id}`;
    byCal.set(k, [...(byCal.get(k) ?? []), r]);
  }
  // keep = the appointment the box is about (paid / earliest); extra = the ones to cancel.
  const found: Array<{ keep: Row; extra: Row[]; otherTime: boolean }> = [];
  for (const g of byCal.values()) {
    if (g.length < 2) continue;
    const byMinute = new Map<string, Row[]>();
    for (const r of g) byMinute.set(r.start_time.slice(0, 16), [...(byMinute.get(r.start_time.slice(0, 16)) ?? []), r]);
    for (const at of byMinute.values()) {
      // A hold the workflow gave up on (3 days, no deposit) never confirms.
      const m = at.filter((r) => r.status !== "invalid" || addedMs(r) >= Date.now() - 4 * 86400_000);
      if (m.length < 2 || !m.some((r) => r.status === "confirmed")) continue;
      found.push({ keep: m[0], extra: m.slice(1), otherTime: false });
    }
    for (const x of g.filter((r) => paid.has(r.id) && r.status === "confirmed")) {
      const extra = g.filter((r) => r.id !== x.id && !paid.has(r.id) && r.status === "confirmed"
        && Math.abs(minuteMs(r) - minuteMs(x)) >= 60_000
        && addedMs(r) <= addedMs(x) && addedMs(r) >= addedMs(x) - 30 * 86400_000);
      if (extra.length) found.push({ keep: x, extra, otherTime: true });
    }
  }
  const names = new Map<string, string>();
  const bizByLoc = new Map<string, string>();
  if (found.length) {
    const cids = [...new Set(found.map((f) => f.keep.contact_id))];
    const { data: cs } = await svc.from("ghl_contacts").select("id, contact_name").in("id", cids);
    for (const c of cs ?? []) names.set(String(c.id), String(c.contact_name ?? ""));
    const { data: ob } = await svc.from("onebox_clients").select("location_id, client_name").in("location_id", [...new Set(found.map((f) => f.keep.location_id))]);
    for (const o of ob ?? []) bizByLoc.set(String(o.location_id), String(o.client_name ?? ""));
  }
  let filed = 0;
  // start_time holds the studio wall clock (stored as if UTC) — keep it as text.
  const wall = (r: Row) => new Date(r.start_time).toISOString().slice(0, 16);
  for (const f of found) {
    const r = f.keep;
    const name = (names.get(r.contact_id) || "A lead").replace(/\b\w/g, (c) => c.toUpperCase());
    const res = await fileDoubleBookingAlert(svc, {
      locationId: r.location_id, contactId: r.contact_id, name, startIso: wall(r), business: bizByLoc.get(r.location_id) ?? null,
      ids: [r, ...f.extra].map((x) => x.id).sort(),
      otherTimes: f.otherTime ? f.extra.map(wall) : undefined,
    });
    if (res === "filed") filed++;
  }
  /* Close a box once a live read of her calendar shows at most one of its
     appointments still on (cancelled, deleted, or past). Single-appointment
     "check by hand" boxes wait for a person. A failed read leaves it open. */
  const { data: open } = await svc.from("alerts").select("id, created_at, meta").eq("type", "double_booking").eq("status", "open");
  let resolved = 0;
  for (const a of open ?? []) {
    const m = (a.meta ?? {}) as { location_id?: string; contact_id?: string; appointment_ids?: string[] };
    const ids = m.appointment_ids ?? [];
    if (!m.location_id || !m.contact_id || ids.length < 2) continue;
    if (Date.now() - Date.parse(String(a.created_at)) < 10 * 60_000) continue;
    const tok = await getAppLocationToken(m.location_id);
    if (!tok.token) continue;
    const r = await fetch(`https://services.leadconnectorhq.com/contacts/${encodeURIComponent(m.contact_id)}/appointments`, {
      headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json" },
    }).catch(() => null);
    if (!r?.ok) continue;
    const events = (((await r.json().catch(() => null)) as { events?: Array<Record<string, unknown>> } | null)?.events) ?? null;
    if (!events) continue;
    const today = new Date().toISOString().slice(0, 10);
    const stillOn = events.filter((e) => ids.includes(String(e.id)) && e.deleted !== true
      && String(e.startTime ?? "").slice(0, 10) >= today // wall-clock date; a day of slack is fine here
      && !["cancelled", "noshow", "showed"].includes(String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase())
      && !(String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase() === "invalid"
        && Date.parse(String(e.dateAdded ?? "").replace(" ", "T").slice(0, 19) + "Z") < Date.now() - 4 * 86400_000));
    if (stillOn.length > 1) {
      /* The last booking wins — cancel the older one(s) ourselves, once per
         box. Keep the paid appointment; with none paid (the AI booked twice)
         keep the one booked last. A paid appointment is never cancelled.
         Boxes from before this rule stay for a person (owner, 11/05). */
      const mm = (a.meta ?? {}) as Record<string, unknown>;
      if (mm.auto_cancel_at || Date.parse(String(a.created_at)) < AUTO_CANCEL_SINCE) continue;
      const { data: paidRows } = await svc.from("onebox_leads").select("ghl_appointment_id").in("ghl_appointment_id", stillOn.map((e) => String(e.id)));
      const paidOn = new Set((paidRows ?? []).map((p) => String(p.ghl_appointment_id)));
      if (paidOn.size > 1) continue;
      const added = (e: Record<string, unknown>) => Date.parse(String(e.dateAdded ?? "").replace(" ", "T").slice(0, 19) + "Z") || 0;
      const keep = stillOn.find((e) => paidOn.has(String(e.id))) ?? [...stillOn].sort((x, y) => added(y) - added(x))[0];
      const results: Record<string, boolean> = {};
      for (const e of stillOn) {
        if (e.id === keep.id) continue;
        results[String(e.id)] = await cancelAppointmentQuietly(tok.token, m.location_id, m.contact_id, String(e.id));
      }
      await svc.from("alerts").update({ meta: { ...mm, auto_cancel_at: new Date().toISOString(), auto_cancel_kept: String(keep.id), auto_cancel: results } }).eq("id", a.id);
      continue; // the next scan's live read closes the box if the cancel held
    }
    const { error: upErr } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (only one appointment left)", resolved_at: new Date().toISOString() }).eq("id", a.id);
    if (!upErr) resolved++;
  }
  return { checked: rows.length, filed, resolved };
}
