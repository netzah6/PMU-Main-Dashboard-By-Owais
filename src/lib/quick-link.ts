import { createHmac, timingSafeEqual } from "crypto";
import { getAppLocationToken } from "@/lib/ghl-app";

/* The artist's own link to the Quick Start video page (owner 01/02/2027,
   INBOX 475): book.pmu-care.com/<slug>?qs=<token>. It opens the video without
   the survey, for artists sent to a Quick Start Call only.
   The token names one contact and is signed, so nobody can make one for
   somebody else, and it holds no name, phone or email. The link is also kept
   on the contact ("Quick Start link") and works only while it is there: the
   page empties the field when she comes back and is sent to a Discovery Call.
   The messages read the same field: filled = this link, empty = the usual one. */

const GHL = "https://services.leadconnectorhq.com";
export const QUICK_LINK_KEY = "quick_start_link";
export const QUICK_PATH = "Quick Start Call";
const BASE = "https://book.pmu-care.com";

const sig = (payload: string, key: string) => createHmac("sha256", key).update(`quick:${payload}`).digest("base64url").slice(0, 22);

export function signQuickToken(contactId: string): string | null {
  const key = process.env.CRON_SECRET ?? "";
  if (!key || !/^[A-Za-z0-9]{8,40}$/.test(contactId)) return null;
  return `${contactId}.${sig(contactId, key)}`;
}

/** The contact id, or null when the token is not ours. */
export function readQuickToken(token: unknown): string | null {
  const key = process.env.CRON_SECRET ?? "";
  const m = /^([A-Za-z0-9]{8,40})\.([A-Za-z0-9_-]{22})$/.exec(String(token ?? ""));
  if (!key || !m) return null;
  return timingSafeEqual(Buffer.from(sig(m[1], key)), Buffer.from(m[2])) ? m[1] : null;
}

const H = (tok: string) => ({ Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" });

/* The field's id, looked up once per account (null = this account has no such field). */
const fieldIds = new Map<string, string>();
async function fieldId(tok: string, locationId: string): Promise<string | null> {
  const hit = fieldIds.get(locationId);
  if (hit) return hit;
  const r = await fetch(`${GHL}/locations/${encodeURIComponent(locationId)}/customFields`, { headers: H(tok), signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`custom fields ${r.status}`);
  const j = (await r.json()) as { customFields?: { id: string; fieldKey?: string }[] };
  const id = j.customFields?.find((f) => f.fieldKey === `contact.${QUICK_LINK_KEY}`)?.id ?? null;
  if (id) fieldIds.set(locationId, id);
  return id;
}

/** Fill the field for a Quick Start artist, empty it for everyone else. Never throws. */
export async function saveQuickLink(inp: { locationId: string; contactId: string; slug: string; path: string }): Promise<"filled" | "emptied" | "failed"> {
  const quick = inp.path === QUICK_PATH;
  try {
    const token = quick ? signQuickToken(inp.contactId) : "";
    if (token === null) throw new Error("no signing key");
    const tok = await getAppLocationToken(inp.locationId);
    if (!tok.token) throw new Error(tok.error ?? "no location token");
    const id = await fieldId(tok.token, inp.locationId);
    if (!id) throw new Error("no Quick Start link field");
    const value = quick ? `${BASE}/${inp.slug}?qs=${token}` : "";
    let status = 0;
    for (let i = 0; i < 2; i++) {
      if (i) await new Promise((s) => setTimeout(s, 1000));
      const r = await fetch(`${GHL}/contacts/${encodeURIComponent(inp.contactId)}`, {
        method: "PUT", headers: H(tok.token), body: JSON.stringify({ customFields: [{ id, field_value: value }] }), signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      if (r?.ok) return quick ? "filled" : "emptied";
      status = r?.status ?? 0;
    }
    throw new Error(`contact save ${status}`);
  } catch (e) {
    console.error("[quick-link] failed:", inp.contactId, e instanceof Error ? e.message : e);
    return "failed";
  }
}

export interface QuickLinkPerson { fullName: string; firstName: string; phone: string; email: string }

/** Who the link belongs to, while the link is still on her contact; null otherwise. */
export async function personForQuickToken(locationId: string, token: unknown): Promise<QuickLinkPerson | null> {
  const contactId = readQuickToken(token);
  if (!contactId) return null;
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) return null;
  const [id, r] = await Promise.all([
    fieldId(tok.token, locationId),
    fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}`, { headers: H(tok.token), signal: AbortSignal.timeout(10_000) }),
  ]);
  if (!id || !r.ok) return null;
  const c = ((await r.json()) as { contact?: { locationId?: string; firstName?: string; lastName?: string; phone?: string; email?: string; customFields?: { id: string; value?: unknown }[] } }).contact;
  if (!c?.phone || (c.locationId && c.locationId !== locationId)) return null;
  if (!String(c.customFields?.find((f) => f.id === id)?.value ?? "").endsWith(`?qs=${String(token)}`)) return null;
  const firstName = String(c.firstName ?? "").trim();
  const fullName = [firstName, String(c.lastName ?? "").trim()].filter(Boolean).join(" ");
  return fullName ? { fullName, firstName: firstName || fullName, phone: c.phone, email: String(c.email ?? "") } : null;
}
