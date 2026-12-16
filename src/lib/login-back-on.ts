import type { SupabaseClient } from "@supabase/supabase-js";
import { fileAlert } from "@/lib/alerts";
import { ACCESS_PREFIX, accessAllowed, clientLogins, onCount, parseAccessConvId } from "@/lib/client-access";

/* 🔓 Switched-off login came back (owner via Max, 12/16/2026).

   A client's login was switched off by the Mac Mini on 12/02 (0 switches
   on). By 12/16 her "Dashboard" switch was on again; nobody knew how (GHL's
   audit log keeps no user-permission changes) and the dashboard showed
   nothing. Daily, read-only: every client whose LAST login task is a finished
   "Off" is read live from GHL; a client login with any real switch on again
   (or back to Admin) becomes one red box on the Alerts tab. The box closes by
   itself once the login reads off again, or the team turns it back on.

   What makes this normal (see alert-rules):
     · the team pressed "Turn login back on" → the last task is "On", skipped;
     · old switches GHL returns but no longer shows (Events, Restaurants,
       Attribution…) → not counted (onCount, same as the Login chip);
     · protected / Demo accounts → skipped;
     · GHL gives no answer → nothing said, nothing closed. */

export const TYPE = "login_back_on" as const;
export const LOGIN_CHECK_STATUS_KEY = "login_back_on_status";
const keyFor = (loc: string) => `login_back_on:${loc}`;

export type OffClient = { loc: string; business: string; offAt: string };
export type BackOn = OffClient & { logins: Array<{ name: string; email: string; role: string; on: number }> };

/* Pure: a login reads "back on" when any real switch is on, or it is Admin again. */
export const isBackOn = (u: { role?: string; permissions?: Record<string, boolean>; scopes?: string[] }) =>
  u.role === "admin" || onCount(u) > 0;

/* Pure: the latest login task per account → accounts whose last task is a finished "Off". */
export function switchedOff(rows: Array<{ conversation_id: string; status: string; created_at: string; contact_name: string | null }>): OffClient[] {
  const latest = new Map<string, { kind: string; status: string; at: string; name: string }>();
  for (const r of [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    const p = parseAccessConvId(r.conversation_id);
    if (!p || latest.has(p.locationId)) continue;
    latest.set(p.locationId, { kind: p.kind, status: r.status, at: r.created_at, name: r.contact_name ?? "" });
  }
  return [...latest.entries()]
    .filter(([loc, t]) => t.kind === "off" && t.status === "done" && accessAllowed(loc))
    .map(([loc, t]) => ({ loc, business: t.name || loc, offAt: t.at }));
}

const usDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });

export function backOnCard(f: BackOn) {
  const who = f.logins.map((l) => `${l.name || l.email}${l.role === "admin" ? " (Admin again)" : ` (${l.on} switch${l.on === 1 ? "" : "es"} on)`}`).join(", ");
  return {
    title: `${f.business}: a switched-off login is on again`,
    detail: `The Mac Mini switched this client's GoHighLevel login off on ${usDate(f.offAt)}. Today GHL shows it partly on again: ${who}. Nobody pressed "Turn login back on" on the dashboard.\n\nIf the client still has not paid: press "Turn login off (not paid)" on her profile (Clients tab) — the Mac Mini switches it off again and keeps her full saved access for later.\nIf she paid: press "Turn login back on (paid)" instead.\n\nThis box closes by itself once the login reads off again.`,
    meta: { location_id: f.loc, business: f.business, off_at: f.offAt, logins: f.logins, link: `https://app.gohighlevel.com/v2/location/${f.loc}/settings/staff` },
  };
}

export async function scanLoginBackOn(svc: SupabaseClient, opts: { dryRun?: boolean } = {}): Promise<{ off: number; checked: number; back: BackOn[]; notChecked: Array<{ business: string; why: string }>; filed: number; resolved: number }> {
  const { data, error } = await svc.from("agent_proposals").select("conversation_id, status, created_at, contact_name").like("conversation_id", `${ACCESS_PREFIX}%`);
  if (error) throw new Error(error.message);
  const offList = switchedOff((data ?? []) as Array<{ conversation_id: string; status: string; created_at: string; contact_name: string | null }>);
  const checked = new Set<string>();
  const back: BackOn[] = [];
  const notChecked: Array<{ business: string; why: string }> = [];
  for (const c of offList) {
    try {
      const users = await clientLogins(c.loc);
      checked.add(c.loc);
      const on = users.filter((u) => isBackOn({ role: u.roles?.role, permissions: u.permissions, scopes: u.scopes }));
      if (on.length) back.push({ ...c, logins: on.map((u) => ({ name: String(u.name ?? "").trim(), email: String(u.email ?? ""), role: String(u.roles?.role ?? ""), on: onCount(u) })) });
    } catch (e) {
      notChecked.push({ business: c.business, why: String(e instanceof Error ? e.message : e).slice(0, 100) });
    }
  }
  if (opts.dryRun) return { off: offList.length, checked: checked.size, back, notChecked, filed: 0, resolved: 0 };

  const { data: open } = await svc.from("alerts").select("id, source_key, detail").eq("type", TYPE).eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: string; source_key: string; detail: string | null }>).map((o) => [o.source_key, o]));
  let filed = 0;
  for (const f of back) {
    const c = backOnCard(f);
    const twin = openByKey.get(keyFor(f.loc));
    if (twin) {
      if (twin.detail !== c.detail) await svc.from("alerts").update({ title: c.title, detail: c.detail, meta: c.meta }).eq("id", twin.id);
      continue;
    }
    if (await fileAlert(svc, { type: TYPE, severity: "high", ...c, source_key: keyFor(f.loc), resurfaceAfterDays: 1 })) filed++;
  }
  // Close: read off again, or no longer a switched-off client (turned back on by the team).
  const flagged = new Set(back.map((f) => keyFor(f.loc)));
  const offLocs = new Set(offList.map((c) => c.loc));
  const toClose = [...openByKey.values()].filter((o) => {
    const loc = o.source_key.replace(/^login_back_on:/, "");
    return !flagged.has(o.source_key) && (checked.has(loc) || !offLocs.has(loc));
  }).map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (login off again)", resolved_at: new Date().toISOString() }).in("id", toClose);
  }
  return { off: offList.length, checked: checked.size, back, notChecked, filed, resolved: toClose.length };
}
