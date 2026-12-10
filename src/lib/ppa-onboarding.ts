import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { AGENCY_LOCATION, LAUNCH_CALENDAR_ID, isContactId, type Row } from "@/lib/ppa-onboarding-config";

export * from "@/lib/ppa-onboarding-config";

// Server side of the PPA onboarding pages (GHL reads, rows). Client-safe parts: ppa-onboarding-config.ts.

const GHL = "https://services.leadconnectorhq.com";
export async function agencyToken(): Promise<string | null> {
  const t = await getAppLocationToken(AGENCY_LOCATION);
  return t.token ?? null;
}

export type Contact = { id: string; name: string; firstName: string; email: string; phone: string; tags: string[]; assignedTo: string | null };
export async function fetchContact(token: string, id: string): Promise<Contact | null> {
  try {
    const r = await fetch(`${GHL}/contacts/${id}`, { headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const c = ((await r.json()) as { contact?: Record<string, unknown> }).contact;
    if (!c || String(c.locationId ?? "") !== AGENCY_LOCATION) return null;
    const first = String(c.firstName ?? "").trim();
    const name = String(c.contactName ?? c.name ?? [c.firstName, c.lastName].filter(Boolean).join(" ")).trim();
    return {
      id, name, firstName: first || name.split(" ")[0] || "",
      email: String(c.email ?? ""), phone: String(c.phone ?? ""),
      tags: Array.isArray(c.tags) ? (c.tags as unknown[]).map(String) : [],
      assignedTo: c.assignedTo ? String(c.assignedTo) : null,
    };
  } catch { return null; }
}

export const looksTest = (c: Pick<Contact, "name" | "tags">) => /\btest\b/i.test(c.name) || c.tags.some((t) => /\btest\b/i.test(t));

/* The row for this link. Made on the first open, only for a real contact in
   the agency account (a made-up id never gets a row). */
export async function loadOrCreate(svc: SupabaseClient, id: string): Promise<{ row: Row; contact: Contact | null } | null> {
  if (!isContactId(id)) return null;
  const { data } = await svc.from("ppa_onboarding").select("*").eq("contact_id", id).maybeSingle();
  if (data) return { row: data as Row, contact: null };
  const tok = await agencyToken();
  if (!tok) return null;
  const c = await fetchContact(tok, id);
  if (!c) return null;
  const { data: made, error } = await svc.from("ppa_onboarding")
    .upsert({ contact_id: id, name: c.name, email: c.email, phone: c.phone, is_test: looksTest(c) }, { onConflict: "contact_id" })
    .select("*").single();
  if (error || !made) return null;
  return { row: made as Row, contact: c };
}

/* Her next launch call on the GHL Launch Call calendar (not cancelled), or null. */
export async function findLaunchCall(token: string, contactId: string): Promise<{ at: string; booked: string | null } | null> {
  try {
    const r = await fetch(`${GHL}/contacts/${contactId}/appointments`, { headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const list = ((await r.json()) as { events?: Array<Record<string, unknown>> }).events ?? [];
    const live = list
      .filter((e) => String(e.calendarId ?? "") === LAUNCH_CALENDAR_ID)
      .filter((e) => !/cancel|invalid|noshow/i.test(String(e.appointmentStatus ?? e.status ?? "")) && !e.deleted)
      .map((e) => ({ at: new Date(String(e.startTime ?? "")).toISOString(), booked: e.dateAdded ? new Date(String(e.dateAdded)).toISOString() : null }))
      .filter((e) => !Number.isNaN(Date.parse(e.at)))
      .sort((a, b) => b.at.localeCompare(a.at));
    return live[0] ?? null;
  } catch { return null; }
}

