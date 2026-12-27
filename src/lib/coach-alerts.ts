import { findClientProgram, normBiz, type ProgramRow } from "@/lib/client-program";
import type { createServiceClient } from "@/lib/supabase/server";
import { loadTeamLookup } from "@/lib/alerts";

type Svc = ReturnType<typeof createServiceClient>;
/* Our own agency GHL account: a contact there is a client (or a sales lead). */
const AGENCY_LOC = process.env.GHL_LOCATION_ID || "SfpNMJ5YU9lBkxss47lK";
/* Box types about a CLIENT as a person on that account. Sales boxes (a lead
   who may be a former client coming back) are left out on purpose. */
const PERSON_TYPES = new Set(["bad_number", "onboarding", "upset_client"]);

/* Which alerts belong to the Client Success Coaches (owner, 12/04/2026:
   "those things should only alert the client success coaches, not me").
   A client problem the coach fixes with the artist goes to the coach's
   pop-up (lib → /api/alerts/mine), and on the admin Alerts tab it sits
   under "Coaches" — grouped by coach, then by client — instead of in the
   owner's own list. The owner's red alert for wrong booking-page words stays
   in both (owner rule 12/02).
   Same day: "too many declined" is not an alert at all (not the owner's,
   not the coaches' — it stays on the Reports tab), and a coach who is not on
   the team any more (no coach login) hands their clients' alerts to the
   admin's own list: someone has to check them. */
/* ad_problem (owner, 12/08/2026): "It shouldn't show up on my alerts main
   menu tab ... our CSMs take care of that" — a blocked / unpaid ad account or
   a rejected ad is the coach's to fix; the Performance tab shows it too. */
/* paused_spend (owner, 12/21/2026): "Our ads spend for a paused client" also
   goes to that client's coach (her pop-up), and stays on his own list too. */
const COACH_TYPES = new Set(["status", "sms_limit", "bad_number", "funnel_words", "ai_back_on", "rebook_sms", "still_sms", "ad_problem", "paused_spend"]);
const ALSO_OWNER = new Set(["funnel_words", "paused_spend"]);
/* Never on the owner's own list, even when no coach is found for it: it then
   sits under "Coaches → No coach" (owner 12/08/2026, Facebook ad problems). */
const NEVER_OWNER = new Set(["ad_problem"]);
export function neverOwnerAlert(a: AlertLike): boolean { return NEVER_OWNER.has(a.type); }

type AlertLike = { type: string; source_key?: string | null; title?: string | null; meta?: Record<string, unknown> | null };

export function isCoachAlert(a: AlertLike): boolean {
  return COACH_TYPES.has(a.type) || (a.type === "onboarding" && String(a.source_key ?? "").startsWith("first_cycle_blank:"));
}
/** On the owner's own list ("My alerts"). */
export function isOwnerAlert(a: AlertLike): boolean {
  return !isCoachAlert(a) || ALSO_OWNER.has(a.type);
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const firstName = (s: string) => {
  const f = s.split(/[\s·,/]+/)[0] ?? "";
  return f ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : "";
};

/** First names of the coaches who can see their pop-up (a coach login). */
export async function loadActiveCoaches(svc: Svc): Promise<Set<string>> {
  const out = new Set<string>();
  const { data } = await svc.from("user_roles").select("email, role").eq("role", "editor");
  for (const r of (data ?? []) as Array<{ email: string | null }>) {
    const n = String(r.email ?? "").split("@")[0].toLowerCase().replace(/[^a-z]/g, "");
    if (n) out.add(n);
  }
  return out;
}
export const coachKey = (name: string | null | undefined) => String(name ?? "").toLowerCase().replace(/[^a-z]/g, "");

/** Coach + client name for each alert. Older alerts carry no coach, so it is
 *  looked up: the alert's own coach, else the client's "Assigned" on Clients
 *  Master by owner / business name, else by the studio's GHL account. */
export async function loadCoachIndex(svc: Svc): Promise<(a: AlertLike) => { coach: string | null; client: string }> {
  const team = await loadTeamLookup(svc);
  const ownerOfLoc = new Map<string, string>();
  try {
    const { data } = await svc.from("ghl_sync_status").select("location_id, owner_key");
    for (const r of (data ?? []) as Array<{ location_id: string | null; owner_key: string | null }>) {
      if (r.location_id && r.owner_key) ownerOfLoc.set(r.location_id, r.owner_key);
    }
  } catch { /* names alone still work */ }
  return (a) => {
    const m = (a.meta ?? {}) as Record<string, unknown>;
    const title = str(a.title);
    const prefix = /^([^:]{2,70}):/.exec(title)?.[1]?.trim() ?? "";
    // Onboarding alerts sit on the agency account: there contact_name IS the client (elsewhere it is a lead).
    const onboardingClient = a.type === "onboarding" ? str(m.contact_name) : "";
    const client = str(m.business) || str(m.client_name) || onboardingClient || prefix || str(m.owner) || "Other";
    let coach = str(m.csm);
    if (!coach) {
      const loc = str(m.location_id);
      const tries = [str(m.owner), str(m.business), loc ? ownerOfLoc.get(loc) ?? "" : "", prefix.replace(/\s*\([^)]*\)\s*$/, ""), prefix];
      for (const n of tries) {
        if (!n) continue;
        const hit = team(n);
        if (hit?.assigned) { coach = hit.assigned; break; }
      }
    }
    return { coach: coach ? firstName(coach) : null, client };
  };
}

/* Paused clients (owner, 12/05/2026): "if it's paused, we shouldn't work."
   Their alerts stay in the table but wait off the board, and show again
   by themselves once the Clients sheet says the client is active again.
   The "getting leads but status is PAUSED" alert (type "status") is the
   one that must reach us while paused, so it always shows. */
/** Alert types whose whole point is a paused / off client: never held back. */
export const ABOUT_PAUSED = new Set(["paused_spend"]);

/** The client's status on the Clients sheet for one alert ("Live",
 *  "Paused", "Offboarded", …), or "" when the alert names no known client. */
export type StatusOf = (a: AlertLike, opts?: { byPerson?: boolean }) => string;
export async function loadClientStatusOf(svc: Svc): Promise<StatusOf> {
  const { data } = await svc.from("client_program_rows").select("sheet_row, business_name, version, owner_name, client_status");
  const rows = (data ?? []) as ProgramRow[];
  const ownerStatus = new Map<string, string>();
  for (const r of [...rows].sort((a, b) => a.sheet_row - b.sheet_row)) {
    const k = normBiz(String(r.owner_name ?? ""));
    if (k.length >= 6) ownerStatus.set(k, String(r.client_status ?? "").trim());
  }
  return (a, opts) => {
    const m = (a.meta ?? {}) as Record<string, unknown>;
    const prefix = /^([^:]{2,70}):/.exec(str(a.title))?.[1]?.trim() ?? "";
    /* "Vy Tatlock (VY Tatlock Beauty Studio) sounds unhappy" — the studio in brackets. */
    const bracket = opts?.byPerson ? /^[^(:]{2,60}\(([^)]{3,80})\)/.exec(str(a.title))?.[1]?.trim() ?? "" : "";
    for (const n of [str(m.business), str(m.client_name), prefix.replace(/\s*\([^)]*\)\s*$/, ""), prefix, bracket]) {
      if (!n) continue;
      const hit = findClientProgram(rows, n);
      if (hit) return hit.status ?? "";
    }
    const own = normBiz(str(m.owner));
    if (own.length >= 6) return ownerStatus.get(own) ?? "";
    /* Boxes tied to the client as a PERSON (owner 12/27/2026, INBOX #286:
       "Arnice Cox: texts are not arriving"): the contact sits on OUR agency
       account, where a contact is a client, so her own name is the match. */
    if (opts?.byPerson && PERSON_TYPES.has(a.type) && str(m.link).includes(`/location/${AGENCY_LOC}/`)) {
      for (const n of [str(m.contact_name), prefix]) {
        const k = normBiz(n);
        if (k.length >= 6 && ownerStatus.has(k)) return ownerStatus.get(k) ?? "";
      }
    }
    return "";
  };
}

export function pausedCheck(statusOf: StatusOf): (a: AlertLike) => boolean {
  return (a) => {
    if (a.type === "status") return false;
    /* Boxes ABOUT a paused client must show while she is paused (owner,
       12/19/2026: "You should bring it to my alerts main menu tab"). */
    if (ABOUT_PAUSED.has(a.type)) return false;
    return statusOf(a) === "Paused";
  };
}
export async function loadPausedCheck(svc: Svc): Promise<(a: AlertLike) => boolean> {
  return pausedCheck(await loadClientStatusOf(svc));
}

/* Offboarded clients (owner, 12/27/2026, INBOX #273: "I don't want to see
   that kind of errors about offboarded clients"): no client-problem box for a
   client the Clients sheet calls Offboarded — not on his list, not under
   Coaches, not in a coach's pop-up. Unlike paused clients they are not
   counted as "on hold": they are simply not shown. The boxes whose whole
   point is that an off client still gets leads or ad spend ("status",
   paused_spend) still show. */
export function offboardedCheck(statusOf: StatusOf): (a: AlertLike) => boolean {
  return (a) => {
    if (a.type === "status" || ABOUT_PAUSED.has(a.type)) return false;
    return statusOf(a, { byPerson: true }) === "Offboarded";
  };
}
