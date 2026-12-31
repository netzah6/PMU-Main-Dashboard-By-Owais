import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { fileAlert } from "@/lib/alerts";
import { REMOVED_TAG } from "@/lib/ai-hold-cleanup";
import { clientHookUrl, isValidHookUrlForLocation } from "@/lib/payment-router";

/* ── Paid on our page, never reached her GHL account (owner, 12/30/2026, #391) ──
   A woman paid her deposit on Envy Beauty PMU's booking page (12/28). Our
   page booked her and sent our own confirmation email, but the payment
   never reached the studio's GHL account: the studio's payment link in our
   settings held only the account number, so the payment was skipped. With
   no paid label on her contact, nothing of the paid flow ran — no
   confirmation text, no reminders, her appointment stayed the AI's
   unconfirmed hold and the AI kept chatting. The existing safety net
   (paid-tag-heal) starts from the Deposits list, and her payment was never
   on it, so nobody saw it.

   This check starts from OUR side instead: every lead our page marked paid
   (onebox_leads.paid_at) in the last 7 days. 30 minutes after she paid —
   time for the normal flow and the 10-minute safety net — her contact must
   carry a paid label OR her appointment must be confirmed (some studios,
   e.g. Brows by Kali, confirm without the label). If neither, one Alerts
   box per woman. It closes by itself the moment either is true. Read-only: it never tags, books or texts. */

export const PAID_TAGS = ["fanbasis buyer", "deposit collected"];
export const GRACE_MS = 30 * 60_000;
export const LOOKBACK_MS = 7 * 86_400_000;
const OK_KEY = "paid_ghl_ok";
const MAX_READS = 40;

export type PaidLead = {
  slug: string; full_name: string | null; ghl_contact_id: string | null; paid_at: string | null; slot_iso: string | null;
};
export type Studio = { slug: string; location_id: string; status?: string | null; config: Record<string, unknown> | null; extras: Record<string, unknown> | null };

/** Which paid leads still need a look: paid in the window, past the grace
 *  time, with a contact, not a test, not B2B, not already seen labelled. */
export function leadsToCheck(leads: PaidLead[], studios: Map<string, Studio>, okIds: Set<string>, now: number): PaidLead[] {
  return leads.filter((l) => {
    if (!l.ghl_contact_id || !l.paid_at) return false;
    const t = Date.parse(l.paid_at);
    if (!(t <= now - GRACE_MS && t >= now - LOOKBACK_MS)) return false;
    if (/test\s*ignore/i.test(l.full_name ?? "")) return false;
    const s = studios.get(l.slug);
    if (!s || (s.extras ?? {}).b2b) return false;
    return !okIds.has(l.ghl_contact_id);
  });
}

export const hasPaidTag = (tags: string[] | undefined) => (tags ?? []).some((t) => PAID_TAGS.includes(String(t).toLowerCase()));

/** false = the studio HAS a payment link in our settings but it is not a
 *  valid link to its own account (the Envy gap: only the account number).
 *  An empty link is not judged: older studios are still routed by Make. */
export function studioLinkOk(s: Studio): boolean {
  const url = clientHookUrl(s.config, s.extras);
  return !url || isValidHookUrlForLocation(url, s.location_id);
}

/** Her appointment at the paid time (±2 min), or else her latest one. */
export function apptAtPaidTime(events: { startTime?: string; appointmentStatus?: string; deleted?: boolean }[], slotIso: string | null) {
  const live = events.filter((e) => !e.deleted);
  if (slotIso) {
    // GHL gives "YYYY-MM-DD HH:mm:ss" in the studio's own time: compare wall clocks.
    const wall = slotIso.slice(0, 16).replace("T", " ");
    const hit = live.find((e) => String(e.startTime ?? "").slice(0, 16) === wall);
    if (hit) return hit;
  }
  return live.sort((a, b) => String(b.startTime).localeCompare(String(a.startTime)))[0] ?? null;
}
/** Confirmed (or already showed) = the studio's own flow booked her for real:
 *  some studios confirm without the paid label (Brows by Kali, 12/30). */
export const isRealBooking = (status: string | undefined) => ["confirmed", "showed"].includes(String(status ?? "").toLowerCase());
/** A person already acted on her booking: confirmed/showed, or cancelled /
 *  no-show by the studio (Blossom Beauty 12/30: the artist cancelled to
 *  move the date; her payment had landed on her second contact, another
 *  email). A cancel by OUR hold cleanup does not count — that is the AI's
 *  unpaid hold being removed, the exact gap this box is for. */
export function bookingHandled(status: string | undefined, tags: string[] | undefined): boolean {
  const st = String(status ?? "").toLowerCase();
  if (isRealBooking(st)) return true;
  if (st === "cancelled" || st === "noshow") return !(tags ?? []).some((t) => String(t).toLowerCase() === REMOVED_TAG.toLowerCase());
  return false;
}

export const alertKey = (slug: string, contactId: string) => `paid-not-in-ghl:${slug}:${contactId}`;

const usDateTime = (iso: string) => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return iso;
  const h = +m[4]; const ap = h >= 12 ? "PM" : "AM";
  return `${m[2]}/${m[3]}/${m[1]} ${((h + 11) % 12) + 1}:${m[5]} ${ap}`;
};

export function alertText(l: PaidLead, studioName: string, linkOk: boolean, apptStatus: string | null = null) {
  const name = (l.full_name ?? "").trim() || "A client";
  const slot = l.slot_iso ? ` for ${usDateTime(l.slot_iso)} (studio time)` : "";
  const why = linkOk
    ? "Her GHL account never got the paid label."
    : "This studio's payment link in our settings is missing or wrong, so every payment there is lost this way (fix it on the Funnels tab).";
  const appt = apptStatus ? ` Her appointment in GHL is "${apptStatus === "invalid" ? "unconfirmed hold" : apptStatus}".` : " She has no appointment in GHL.";
  return {
    title: `${name} paid ${studioName}'s deposit, but her GHL account never heard of it`,
    detail: `She paid on our booking page on ${usDateTime(new Date(l.paid_at!).toISOString())} UTC${slot}. ${why}${appt}\n\n` +
      "What this means: no confirmation text, no reminders, her appointment stays unconfirmed, the AI keeps chatting with her, and the deposit is missing from the Deposits list and the bills.\n\n" +
      "What to do: check the payment, then confirm her appointment in GHL and add the label \"fanbasis buyer\" (this sends her the normal confirmation text). This box closes by itself once her contact has the paid label.",
  };
}

type Svc = SupabaseClient;

/** dryRun: read GHL, write nothing (no boxes, no memory) — returns what it would do. */
export async function checkPaidReachedGhl(svc: Svc, now = Date.now(), opts: { dryRun?: boolean; token?: (locationId: string) => Promise<string | null>; maxReads?: number } = {}): Promise<{ checked: number; open: string[]; closed: number; labelled: string[]; errors: string[]; wouldFile: { key: string; title: string; detail: string }[] }> {
  const out = { checked: 0, open: [] as string[], closed: 0, labelled: [] as string[], errors: [] as string[], wouldFile: [] as { key: string; title: string; detail: string }[] };
  const since = new Date(now - LOOKBACK_MS).toISOString();
  const { data: leads, error } = await svc.from("onebox_leads")
    .select("slug, full_name, ghl_contact_id, paid_at, slot_iso")
    .gte("paid_at", since).not("ghl_contact_id", "is", null).order("paid_at", { ascending: false }).limit(500);
  if (error) { out.errors.push(`leads: ${error.message}`); return out; }
  const slugs = [...new Set((leads ?? []).map((l) => l.slug))];
  if (!slugs.length) return out;
  const { data: studioRows } = await svc.from("onebox_clients").select("slug, location_id, status, config, extras, client_name").in("slug", slugs);
  const studios = new Map((studioRows ?? []).map((s) => [s.slug, s as Studio & { client_name?: string }]));
  const { data: okRow } = await svc.from("app_settings").select("value").eq("key", OK_KEY).maybeSingle();
  const okMap = ((okRow?.value ?? {}) as { ids?: Record<string, string> }).ids ?? {};
  // Forget labelled contacts that left the window.
  for (const [id, at] of Object.entries(okMap)) if (Date.parse(at) < now - LOOKBACK_MS) delete okMap[id];

  const todo = leadsToCheck((leads ?? []) as PaidLead[], studios, new Set(Object.keys(okMap)), now).slice(0, opts.maxReads ?? MAX_READS);
  const tokens = new Map<string, string | null>();
  for (const l of todo) {
    const s = studios.get(l.slug)!;
    if (!tokens.has(s.location_id)) tokens.set(s.location_id, opts.token ? await opts.token(s.location_id) : (await getAppLocationToken(s.location_id).catch(() => ({ token: undefined }))).token ?? null);
    const tok = tokens.get(s.location_id);
    if (!tok) { out.errors.push(`${l.slug}: no GHL token`); continue; }
    const r = await fetch(`https://services.leadconnectorhq.com/contacts/${l.ghl_contact_id}`, {
      headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" },
    }).catch(() => null);
    if (!r || !r.ok) { out.errors.push(`${l.slug}/${l.ghl_contact_id}: contact read ${r?.status ?? "failed"}`); continue; }
    out.checked++;
    const c = ((await r.json().catch(() => ({}))) as { contact?: { tags?: string[] } }).contact;
    const key = alertKey(l.slug, l.ghl_contact_id!);
    if (hasPaidTag(c?.tags)) {
      okMap[l.ghl_contact_id!] = new Date(now).toISOString();
      out.labelled.push(key);
      if (opts.dryRun) continue;
      const { data: closed } = await svc.from("alerts")
        .update({ status: "resolved", resolved_by: "system (paid label now on her GHL contact)", resolved_at: new Date(now).toISOString() })
        .eq("type", "paid_not_synced").eq("source_key", key).eq("status", "open").select("id");
      out.closed += closed?.length ?? 0;
      continue;
    }
    /* No paid label. Normal for a studio whose flow confirms the
       appointment without it — the harm (#391) is a paid woman left on an
       unconfirmed hold. Read her appointments before judging. */
    const ar = await fetch(`https://services.leadconnectorhq.com/contacts/${l.ghl_contact_id}/appointments`, {
      headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", Accept: "application/json" },
    }).catch(() => null);
    if (!ar || !ar.ok) { out.errors.push(`${l.slug}/${l.ghl_contact_id}: appointments read ${ar?.status ?? "failed"}`); continue; }
    const events = (((await ar.json().catch(() => ({}))) as { events?: { startTime?: string; appointmentStatus?: string; deleted?: boolean }[] }).events) ?? [];
    const appt = apptAtPaidTime(events, l.slot_iso);
    if (appt && bookingHandled(appt.appointmentStatus, c?.tags)) {
      okMap[l.ghl_contact_id!] = new Date(now).toISOString();
      out.labelled.push(key);
      if (opts.dryRun) continue;
      const { data: closed } = await svc.from("alerts")
        .update({ status: "resolved", resolved_by: "system (her booking was confirmed or handled by the studio)", resolved_at: new Date(now).toISOString() })
        .eq("type", "paid_not_synced").eq("source_key", key).eq("status", "open").select("id");
      out.closed += closed?.length ?? 0;
      continue;
    }
    const t = alertText(l, s.client_name || l.slug, studioLinkOk(s), appt?.appointmentStatus ?? null);
    out.open.push(key);
    if (opts.dryRun) { out.wouldFile.push({ key, ...t }); continue; }
    await fileAlert(svc, {
      type: "paid_not_synced", severity: "high", title: t.title, detail: t.detail, source_key: key,
      meta: { slug: l.slug, contactId: l.ghl_contact_id, paidAt: l.paid_at, slot: l.slot_iso, linkOk: studioLinkOk(s) },
    }).catch((e) => out.errors.push(`${key}: ${e instanceof Error ? e.message : "alert failed"}`));
  }
  if (!opts.dryRun) await svc.from("app_settings").upsert({ key: OK_KEY, value: { ids: okMap }, updated_by: "cron paid-tag-heal", updated_at: new Date(now).toISOString() });
  return out;
}
