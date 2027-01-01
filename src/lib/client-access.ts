import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppAgencyToken } from "@/lib/ghl-app";
import { PERM_LABELS } from "@/lib/onboarding-verify";

/* Client login Off / On (owner, 12/01/2026): when a client does not pay, the
   team switches off their GoHighLevel login (conversations, appointments,
   pipeline, contacts — everything) and switches it back on once they pay.
   Before, this was done by hand in GHL (Nyla Sheree, 10/18/2026).

   Why the Mac Mini and not the API (tested 12/01/2026 on Demo): GHL refuses
   a role change by API ("The company does not have access to this feature"),
   so an Admin client login can't be limited; and permissions + scopes rebuild
   each other on every save, so an API "on" never gives back exactly what the
   client had. The Mac Mini does it on the same Team screen a teammate uses.

   "The client's logins" = the sub-account's users that belong to that ONE
   sub-account only. Agency users and team users who work in several
   sub-accounts (coaches) are never touched, nor the setup template login.

   Off: GHL's own record of each login (role, permissions, scopes) is saved
   FIRST in app_settings "client_access:<location>", then the Mac Mini takes
   "before" pictures, sets role "User" and switches every permission off.
   The login is NOT deleted: the client can still sign in, but sees nothing.
   On: the Mac Mini switches back on exactly what the before pictures and the
   saved record show; a login with nothing saved (switched off by hand before
   this button) gets the team's standard client set (setup step 16).

   Task: agent_proposals row, conversation_id 'access:<location>:off|on'.
   The report's LAST line must be "ACCESS: OFF", "ACCESS: ON" or
   "ACCESS: STUCK — <why>". */

type Svc = SupabaseClient;
const GHL = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";
const TEMPLATE_USER_EMAIL = "mzrhynzh@gmail.com"; // "Demo Lastdemo" — the setup template (lib/ghl-claim)
const PROTECTED = new Set(["SfpNMJ5YU9lBkxss47lK", "asaIf2fxizaCNJ71iywk"]); // agency's own account; Demo (test)
const now = () => new Date().toISOString();
const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
const ghl = (loc: string, path: string) => `https://app.gohighlevel.com/v2/location/${loc}/${path}`;

export const ACCESS_PREFIX = "access:";
export type AccessKind = "off" | "on";
export const accessKey = (locationId: string) => `client_access:${locationId}`;
export const accessConvId = (locationId: string, kind: AccessKind) => `${ACCESS_PREFIX}${locationId}:${kind}`;
export function parseAccessConvId(conversationId: string | null | undefined): { locationId: string; kind: AccessKind } | null {
  if (!conversationId?.startsWith(ACCESS_PREFIX)) return null;
  const [, locationId, kind] = conversationId.split(":");
  return locationId && (kind === "off" || kind === "on") ? { locationId, kind } : null;
}

type GhlUser = {
  id: string; name?: string; email?: string;
  roles?: { type?: string; role?: string; locationIds?: string[] };
  permissions?: Record<string, boolean>;
  scopes?: string[];
};
export type SavedLogin = { id: string; name: string; email: string; role: string; permissions: Record<string, boolean>; scopes: string[] };
export type AccessRecord = { at: string; by: string; offTask: string | null; logins: SavedLogin[] };
export type LoginView = { name: string; email: string; role: string; on: number };
export type AccessTask = { id: string; kind: AccessKind; status: string; result: string | null; at: string };
export type AccessStatus = { state: "on" | "off" | "partly" | "no_logins"; logins: LoginView[]; task: AccessTask | null; savedAt: string | null };

export function accessAllowed(locationId: string): boolean { return !PROTECTED.has(locationId); }

async function headers(): Promise<{ h: Record<string, string>; companyId: string }> {
  const a = await getAppAgencyToken();
  const token = process.env.GHL_AGENCY_TOKEN || a?.token;
  if (!token || !a?.companyId) throw new Error("GoHighLevel is not connected (no agency token)");
  return { h: { Authorization: `Bearer ${token}`, Version: VERSION, Accept: "application/json" }, companyId: a.companyId };
}

async function getUser(id: string): Promise<GhlUser> {
  const { h } = await headers();
  const r = await fetch(`${GHL}/users/${id}`, { headers: h, cache: "no-store" });
  const t = await r.text();
  if (!r.ok) throw new Error(`users/${id} HTTP ${r.status}: ${t.slice(0, 150)}`);
  return JSON.parse(t) as GhlUser;
}

/** The sub-account's own client logins, as GHL has them now (read only). */
export async function clientLogins(locationId: string): Promise<GhlUser[]> {
  const { h, companyId } = await headers();
  const r = await fetch(`${GHL}/users/search?companyId=${encodeURIComponent(companyId)}&locationId=${encodeURIComponent(locationId)}&limit=100`, { headers: h, cache: "no-store" });
  const t = await r.text();
  if (!r.ok) throw new Error(`users/search HTTP ${r.status}: ${t.slice(0, 150)}`);
  const list = ((JSON.parse(t) as { users?: GhlUser[] }).users ?? [])
    .filter((u) => u.roles?.type !== "agency")
    .filter((u) => (u.roles?.locationIds ?? []).length === 1 && u.roles?.locationIds?.[0] === locationId)
    .filter((u) => (u.email ?? "").toLowerCase() !== TEMPLATE_USER_EMAIL);
  return Promise.all(list.map((u) => getUser(u.id)));
}

/* Old switches GHL still returns but no longer shows on the permissions
   screen, so nobody can turn them off there (seen 12/02/2026: a client
   after a full "Off" still read these 4 as on). They are not access. */
const HIDDEN_FLAGS = new Set(["customMenuLinkReadOnly", "customMenuLinkWrite", "adPublishingReadOnly", "affiliateManagerEnabled", "phoneCallEnabled", "reportingEnabled"]);
/* Same story for scopes (seen 12/16/2026, Beauty in the Brows): GHL now gives
   every login the Events and Restaurants scopes, and keeps "Attribution
   reporting" on, even after the Mac Mini read every switch OFF on the screen.
   They showed a switched-off login as "On". They are not access either. */
const HIDDEN_FLAGS_EXTRA = new Set(["attributionsReportingEnabled"]);
/* 12/17/2026 (Ibrow Tattoo Beauty Lab + all 8 other switched-off clients):
   GHL now also gives every login "meet.read" / "meet.write" (its video-meeting
   rooms). Not on the permissions screen, so the Mac Mini can't switch them
   off; they made every switched-off login read "On". Not access either. */
/* 12/21/2026 (B. By Lucky, Marie London Spa, Snow Belles, Beautifully Inked,
   Beauty in the Brows — all at 14:40, every permission switch still OFF):
   GHL now also gives every login 6 online-store items (store.readonly,
   store/funnel.write, store/shipping.*, store/website.write,
   products/collection.write). Not on the permissions screen either. */
/* 01/01/2027 (Nakkid Skinn Studio + the 6 other switched-off clients): GHL
   now also gives every login up to 22 "field-services" items (jobs, visits,
   timesheets…) and "meet/team-rooms". Not on the permissions screen either;
   they made every switched-off login read "On" again. */
const HIDDEN_SCOPE = /^(events-management\/|restaurants\/|meet[./]|store[./]|products\/collection\.|field-services[./])/;
export const onCount = (u: { permissions?: Record<string, boolean>; scopes?: string[] }) =>
  Object.entries(u.permissions ?? {}).filter(([k, v]) => v === true && !HIDDEN_FLAGS.has(k) && !HIDDEN_FLAGS_EXTRA.has(k)).length
  + (u.scopes ?? []).filter((s) => !HIDDEN_SCOPE.test(s)).length;
const view = (u: GhlUser): LoginView => ({ name: String(u.name ?? "").trim(), email: String(u.email ?? ""), role: String(u.roles?.role ?? ""), on: onCount(u) });

/* Plain names of what a login has on: GHL's permission switches, plus the
   newer modules that only show in its scopes list. */
const SCOPE_MODULES: Array<[RegExp, string]> = [
  [/^lc\.whatsapp/, "WhatsApp"], [/^loyalty/, "Loyalty"], [/^managed-agents/, "AI Agents"], [/^ai-studio/, "AI Studio"],
  [/^payments\/gift-cards/, "Gift Cards"], [/^payments\/integration/, "Payments integrations"], [/^qrcodes/, "QR codes"],
  [/^quizzes/, "Quizzes"], [/^surveys/, "Surveys"], [/^forms/, "Forms"], [/^knowledge-bases/, "Knowledge base"],
  [/^reputation/, "Reputation"], [/^integrations?/, "Integrations"], [/^social/, "Social planner"],
];
export function onNames(l: { permissions: Record<string, boolean>; scopes: string[] }): string[] {
  const out = Object.entries(l.permissions).filter(([k, v]) => v === true && !HIDDEN_FLAGS.has(k) && !HIDDEN_FLAGS_EXTRA.has(k)).map(([k]) => PERM_LABELS[k] ?? k);
  for (const s of l.scopes) for (const [re, name] of SCOPE_MODULES) if (re.test(s) && !out.includes(name)) out.push(name);
  return out;
}

async function loadRecord(svc: Svc, locationId: string): Promise<AccessRecord | null> {
  const { data } = await svc.from("app_settings").select("value").eq("key", accessKey(locationId)).maybeSingle();
  return (data?.value ?? null) as AccessRecord | null;
}

export async function latestAccessTask(svc: Svc, locationId: string): Promise<AccessTask | null> {
  const { data } = await svc.from("agent_proposals").select("id, status, result, created_at, conversation_id")
    .in("conversation_id", [accessConvId(locationId, "off"), accessConvId(locationId, "on")])
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const r = data as { id: string; status: string; result: string | null; created_at: string; conversation_id: string } | null;
  return r ? { id: r.id, kind: r.conversation_id.endsWith(":off") ? "off" : "on", status: r.status, result: r.result, at: r.created_at } : null;
}

/** Live from GHL: are this client's logins on or off? */
export async function readAccess(svc: Svc, locationId: string): Promise<AccessStatus> {
  const [logins, task, rec] = await Promise.all([clientLogins(locationId), latestAccessTask(svc, locationId), loadRecord(svc, locationId)]);
  const base = { task, savedAt: rec?.at ?? null };
  if (!logins.length) return { state: "no_logins", logins: [], ...base };
  const off = logins.filter((u) => onCount(u) === 0 && u.roles?.role !== "admin").length;
  return { state: off === logins.length ? "off" : off === 0 ? "on" : "partly", logins: logins.map(view), ...base };
}

/* ── The Mac Mini's steps ────────────────────────────────────────────────── */
const STAFF_STEPS = (L: string) =>
  `Open ${ghl(L, "settings/staff")} (Settings → My Staff). Edit each login below from that list (pencil icon) → "Roles & Permissions" (or "User Permissions").`;

export function offPlan(a: { locationId: string; business: string; logins: SavedLogin[] }): string[] {
  const L = a.locationId;
  const who = a.logins.map((l) => `${l.name || l.email} (${l.email})`).join("; ");
  return [
    `First open ${ghl(L, "dashboard")} and read the sub-account name at the top left. It should be "${a.business}". If it is another name, change nothing and end with "ACCESS: STUCK — account is named <name>".`,
    `This task switches OFF the client's own login(s) in this ONE sub-account because the client has not paid: ${who}. Never change any other user (team members, coaches, agency users), never delete a user, never change a password or email, and change nothing else in the account. Do not send any message to anyone.`,
    STAFF_STEPS(L),
    `BEFORE changing anything on a login: take screenshots of its role and of EVERY permission module, scrolled so all switches show ("before-<email>-1.png", "before-<email>-2.png", …). These pictures are how the "On" button gives the client back exactly what she had, so they must show every switch clearly.`,
    `Then set the role / user type to "User" (an Admin ignores permission switches). Turn EVERY permission module and every checkbox inside them OFF. Save.`,
    `Reload the page, open the same login again and confirm the role is "User" and every switch is OFF. Screenshot ("after-<email>.png"). If GHL will not save it, or a switch keeps coming back ON, end with "ACCESS: STUCK — <what happened>".`,
    `End your report with exactly one line: "ACCESS: OFF", or "ACCESS: STUCK — <what happened>".`,
  ];
}

const STANDARD_SET = `Contacts: "View & manage contacts" ON (bulk action OFF). Opportunities: "View & manage opportunities" + "View opportunities lead value" ON. Conversations: "View & manage conversation" ON. Calendars: "View Calendars" + "Manage appointments" ON. Dashboard: "View dashboard" ON. Reputations: "View & manage review" + "View & manage Listings" ON. Marketing: "View & manage marketing" + "View & manage social planner" ON. Medias: "View & manage media storage" ON. Integrations: "View & manage integrations" ON. Everything else OFF. Role "User".`;

export function onPlan(a: { locationId: string; business: string; logins: Array<{ name: string; email: string; saved: SavedLogin | null }>; before: Array<{ name: string; url: string }> }): string[] {
  const L = a.locationId;
  const lines = a.logins.map((l) => l.saved
    ? `• ${l.name || l.email} (${l.email}): role "${l.saved.role === "admin" ? "Admin" : "User"}"; it had ON: ${onNames(l.saved).join(", ") || "(nothing)"}.`
    : `• ${l.name || l.email} (${l.email}): nothing was saved for this login (it was switched off by hand before the button existed) — give it the team's standard client set: ${STANDARD_SET}`);
  const pics = a.before.length
    ? `The "before" pictures from when the login was switched off (open each link; they show every switch as it was): ${a.before.map((p) => `${p.name} ${p.url}`).join(" | ")}. Match them exactly — they win over the list above if the two differ.`
    : `There are no "before" pictures for this account; use the list above.`;
  return [
    `First open ${ghl(L, "dashboard")} and read the sub-account name at the top left. It should be "${a.business}". If it is another name, change nothing and end with "ACCESS: STUCK — account is named <name>".`,
    `This task switches the client's own login(s) in this ONE sub-account back ON (the client paid). Never change any other user, never delete a user, never change a password or email, and change nothing else in the account. Do not send any message to anyone.`,
    STAFF_STEPS(L),
    `Give each login back exactly what it had before it was switched off:\n${lines.join("\n")}`,
    pics,
    `Save each login, reload, open it again and confirm the role and the switches stuck. Screenshot each login's permissions ("after-<email>-1.png", …).`,
    `End your report with exactly one line: "ACCESS: ON", or "ACCESS: STUCK — <what happened>".`,
  ];
}

/* ── Queue ───────────────────────────────────────────────────────────────── */
async function openTask(svc: Svc, locationId: string): Promise<AccessTask | null> {
  const t = await latestAccessTask(svc, locationId);
  return t && ["queued_browser", "running"].includes(t.status) ? t : null;
}

async function insertTask(svc: Svc, a: { locationId: string; business: string; kind: AccessKind; by: string; plan: string[]; who: string }): Promise<string> {
  const conversationId = accessConvId(a.locationId, a.kind);
  const { count } = await svc.from("agent_proposals").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId);
  const word = a.kind === "off" ? "OFF (not paid)" : "back ON (paid)";
  const { data: ins, error } = await svc.from("agent_proposals").insert({
    conversation_id: conversationId,
    message_id: `${a.kind}#${(count ?? 0) + 1}`,
    contact_id: null,
    contact_name: a.business,
    channel: null,
    client_message: `Switch ${a.business}'s GoHighLevel login ${word}: ${a.who}. Clicked on the client profile by ${a.by} on ${usDate(now())}.`,
    summary: `Client login ${a.kind === "off" ? "OFF" : "ON"}: ${a.business}`.slice(0, 500),
    action_type: "account_change",
    proposed_reply: null,
    action_detail: `In sub-account ${a.locationId} (${a.business}), switch the client's own login(s) ${word}: ${a.who}. Settings → My Staff only. Change no other user and nothing else.`.slice(0, 1500),
    action_plan: a.plan.map((what) => ({ type: "manual", what })),
    location_id: a.locationId,
    status: "queued_browser",
    decided_by: `${a.by} (client login ${a.kind})`,
    decided_at: now(),
    executed_at: now(),
    result: `⏳ Waiting for the AI Agent (client login ${a.kind})`,
  }).select("id").maybeSingle();
  if (error || !ins) throw new Error(`could not queue the task: ${error?.message ?? "insert failed"}`);
  return (ins as { id: string }).id;
}

/* Which access to save before an "Off" (owner via Max, 12/16/2026). A login
   already saved before keeps that saved set when it holds more than what GHL
   shows now: a login that is off, or only partly back on (12/16: one
   "Dashboard" switch came back after her 12/02 Off), must never replace her
   full saved access with the small leftover, or "On" could not give it back. */
export function keepSaved(now: SavedLogin, prev: SavedLogin | undefined): SavedLogin {
  if (!prev) return now;
  const a = onCount(now), b = onCount(prev);
  const nowAdmin = now.role === "admin", prevAdmin = prev.role === "admin";
  if (nowAdmin && !prevAdmin) return now;
  if (prevAdmin && !nowAdmin) return prev;
  return a === 0 || b > a ? prev : now;
}

export async function queueAccessOff(svc: Svc, a: { locationId: string; business: string; by: string }): Promise<{ taskId: string; reused: boolean; logins: number }> {
  if (!accessAllowed(a.locationId)) throw new Error("This account is protected");
  const open = await openTask(svc, a.locationId);
  if (open?.kind === "off") return { taskId: open.id, reused: true, logins: 0 };
  if (open) throw new Error("The Mac Mini is still switching this login on. Wait for it to finish.");
  const users = await clientLogins(a.locationId);
  if (!users.length) throw new Error("No client login found in this account");
  const prev = await loadRecord(svc, a.locationId);
  const keep = new Map((prev?.logins ?? []).map((l) => [l.id, l]));
  // GHL's own record, saved first. See keepSaved: a second "Off" never wipes the way back.
  const logins: SavedLogin[] = users.map((u) => keepSaved({
    id: u.id, name: String(u.name ?? "").trim(), email: String(u.email ?? ""), role: String(u.roles?.role ?? "user"),
    permissions: { ...(u.permissions ?? {}) }, scopes: [...(u.scopes ?? [])],
  }, keep.get(u.id)));
  const taskId = await insertTask(svc, {
    ...a, kind: "off", plan: offPlan({ ...a, logins }),
    who: logins.map((l) => `${l.name || l.email} (${l.email})`).join("; "),
  });
  const rec: AccessRecord = { at: now(), by: a.by, offTask: taskId, logins };
  const { error } = await svc.from("app_settings").upsert({ key: accessKey(a.locationId), value: rec, updated_by: a.by, updated_at: now() });
  if (error) {
    await svc.from("agent_proposals").update({ status: "failed", result: "✗ Not sent: could not save the client's current access first" }).eq("id", taskId);
    throw new Error(`could not save the client's current access: ${error.message}`);
  }
  return { taskId, reused: false, logins: logins.length };
}

export async function queueAccessOn(svc: Svc, a: { locationId: string; business: string; by: string }): Promise<{ taskId: string; reused: boolean; logins: number }> {
  if (!accessAllowed(a.locationId)) throw new Error("This account is protected");
  const open = await openTask(svc, a.locationId);
  if (open?.kind === "on") return { taskId: open.id, reused: true, logins: 0 };
  if (open) throw new Error("The Mac Mini is still switching this login off. Wait for it to finish.");
  const users = await clientLogins(a.locationId);
  if (!users.length) throw new Error("No client login found in this account");
  const rec = await loadRecord(svc, a.locationId);
  const saved = new Map((rec?.logins ?? []).map((l) => [l.id, l]));
  let before: Array<{ name: string; url: string }> = [];
  if (rec?.offTask) {
    const { data } = await svc.from("agent_proposals").select("screenshots").eq("id", rec.offTask).maybeSingle();
    before = (((data as { screenshots?: Array<{ name: string; url: string }> } | null)?.screenshots) ?? []).filter((s) => /before/i.test(s.name ?? ""));
  }
  const logins = users.map((u) => ({ name: String(u.name ?? "").trim(), email: String(u.email ?? ""), saved: saved.get(u.id) ?? null }));
  const taskId = await insertTask(svc, {
    ...a, kind: "on", plan: onPlan({ ...a, logins, before }),
    who: logins.map((l) => `${l.name || l.email} (${l.email})`).join("; "),
  });
  return { taskId, reused: false, logins: logins.length };
}
