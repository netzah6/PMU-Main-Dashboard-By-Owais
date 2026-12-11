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

/* "Watched" labels for the pay-per-appointment after-live emails (owner
   12/10/2026: an artist who already watched Tracey or Martha must not get
   that story email). When an interview first reaches WATCHED_PCT we add
   "watched tracey" / "watched martha" to her agency contact; the GHL series
   "Started stage->PPA Value Welcome Flow" checks the label before sending.
   Adding these labels starts no automation. Never throws. */
export async function addWatchedLabel(contactId: string, video: string): Promise<boolean> {
  try {
    const token = await agencyToken();
    if (!token) return false;
    const r = await fetch(`${GHL}/contacts/${contactId}/tags`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ tags: [`watched ${video}`] }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return r.ok;
  } catch {
    return false;
  }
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
export type LaunchCall = { at: string; end: string | null; zoom: string | null; booked: string | null };
export async function findLaunchCall(token: string, contactId: string): Promise<LaunchCall | null> {
  try {
    const r = await fetch(`${GHL}/contacts/${contactId}/appointments`, { headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const list = ((await r.json()) as { events?: Array<Record<string, unknown>> }).events ?? [];
    const live = list
      .filter((e) => String(e.calendarId ?? "") === LAUNCH_CALENDAR_ID)
      .filter((e) => !/cancel|invalid|noshow/i.test(String(e.appointmentStatus ?? e.status ?? "")) && !e.deleted)
      .map((e) => ({
        at: new Date(String(e.startTime ?? "")).toISOString(),
        end: e.endTime ? new Date(String(e.endTime)).toISOString() : null,
        zoom: /^https:\/\//.test(String(e.address ?? "")) ? String(e.address) : null,
        booked: e.dateAdded ? new Date(String(e.dateAdded)).toISOString() : null,
      }))
      .filter((e) => !Number.isNaN(Date.parse(e.at)))
      .sort((a, b) => b.at.localeCompare(a.at));
    return live[0] ?? null;
  } catch { return null; }
}


/* Step 3 lock (owner 12/10: "only after they finish to fill the form, they
   can click on next step"). The GHL survey sits in a frame we can't read and
   our GHL access can't list survey answers, so the proof is on her contact:
   the survey writes two REQUIRED answers ("CC - Payment Plans" and "how many
   followers on Instagram"). Checked live 12/10: clients who sent the form
   have both, a client who had not has neither. When the form went to another
   contact (other email/phone), her duplicates found by email/phone count too. */
const FORM_FIELDS = ["pcj5TeoA2JuyolndIIsM", "z40kB4bjYwrmdKM1qdje"];
function hasFormAnswers(c: Record<string, unknown>): boolean {
  const cf = Array.isArray(c.customFields) ? (c.customFields as Array<{ id?: string; value?: unknown }>) : [];
  return FORM_FIELDS.every((id) => cf.some((x) => x.id === id && String(x.value ?? "").trim() !== ""));
}
export async function formDone(token: string, contactId: string): Promise<boolean> {
  const h = { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" };
  try {
    const r = await fetch(`${GHL}/contacts/${contactId}`, { headers: h, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return false;
    const c = ((await r.json()) as { contact?: Record<string, unknown> }).contact;
    if (!c) return false;
    if (hasFormAnswers(c)) return true;
    for (const q of [String(c.email ?? ""), String(c.phone ?? "")].filter(Boolean)) {
      const s = await fetch(`${GHL}/contacts/?locationId=${AGENCY_LOCATION}&query=${encodeURIComponent(q)}&limit=10`, { headers: h, cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!s.ok) continue;
      const list = ((await s.json()) as { contacts?: Array<Record<string, unknown>> }).contacts ?? [];
      if (list.some((d) => String(d.id) !== contactId && hasFormAnswers(d))) return true;
    }
  } catch { /* not proven → stays locked */ }
  return false;
}

/* Mark a step done by the SERVER (steps 3 and 9 are only ever marked here,
   after the proof is seen in GHL). */
export async function markDone(svc: SupabaseClient, row: Pick<Row, "contact_id" | "steps">, step: number, extra: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  const steps = { ...(row.steps ?? {}) };
  const cur = { ...(steps[String(step)] ?? {}) };
  if (!cur.opened) cur.opened = now;
  if (!cur.done) cur.done = now;
  steps[String(step)] = cur;
  await svc.from("ppa_onboarding").update({ steps, ...extra }).eq("contact_id", row.contact_id);
  await svc.from("ppa_onboarding_events").insert({ contact_id: row.contact_id, kind: "done", step });
  return steps;
}
