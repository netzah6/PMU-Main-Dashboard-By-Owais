import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { findArtistUser } from "@/lib/artist-notify";

/* "Paid but not booked" must reach a person the same day (owner, 12/31/2026, #423).
   The Alerts box opened one minute after a lead paid for a time that was no
   longer open (12/29), and then nobody acted for two days: the artist never
   knew she had a paid client with no appointment. Now the artist hears about
   it the same way she hears "New appointment secured": a text from the
   studio's own number to the studio's own account user, with the client's
   name, time and phone.

   When: a time that is taken (or a case that needs a person) → at the next
   10-minute run; any other booking failure → only if the box is still open
   after 45 minutes (the automatic retries fix most of those, and a false
   alarm would teach the artist to ignore these). Daytime only, 8 AM–9 PM by
   the studio's clock. One text per box, ever. Only boxes opened after the
   switch went on (no texts about old boxes on day one).

   Switch: app_settings "paid_not_booked_artist_text" = { enabled, startAt }.
   Missing or enabled=false → nothing is sent (dry run still reports). */

export const SWITCH_KEY = "paid_not_booked_artist_text";
export const WAIT_MS = 45 * 60_000;
const MAX_PER_RUN = 5;

export type PaidBox = { id: string; created_at: string; title: string; detail: string | null; meta: Record<string, unknown> | null };

/** The time she paid for was taken (GHL: "no longer available"). */
export const timeTaken = (detail: string | null) => /no longer available/i.test(detail ?? "");
/** A taken time or "needs a person": no retry will fix it, so tell her now. */
export const noRetryCanFix = (detail: string | null) => /no longer available|needs a person|NOT be booked automatically|not booked automatically/i.test(detail ?? "");
/** The box for "she IS booked, but at another time" — not this text. */
export const isOtherTime = (b: PaidBox) => b.meta?.other_time === true || /at another time/i.test(b.title);

/** The studio's wall clock hour at `now`, from the offset on her slot ("…-05:00"). */
export function studioHour(slotIso: string, now: number): number | null {
  const m = slotIso.match(/([+-])(\d{2}):?(\d{2})$/);
  if (!m) return null;
  const off = (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +m[3]);
  return new Date(now + off * 60_000).getUTCHours();
}

export function whenText(slotIso: string): string {
  const m = slotIso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return slotIso;
  const day = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return `${day} at ${((+m[4] + 11) % 12) + 1}:${m[5]} ${+m[4] < 12 ? "AM" : "PM"}`;
}

const prettyPhone = (p: string) => {
  const d = p.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
};

export const REASON_TAKEN = "that time was no longer open when she paid";
export const REASON_OTHER = "our system could not book her";

/** "$50" from a Deposits row's Amount ("$50", "50", "50.00"); "" when unknown. */
export function amountText(raw: unknown): string {
  const n = Number(String(raw ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? `$${Number.isInteger(n) ? n : n.toFixed(2)}` : "";
}

/** The owner-approved words (12/31/2026, #423), signed Nicolas. */
export function artistText(p: { artistName: string; leadName: string; slotIso: string; phone: string; taken: boolean; amount: string }): string {
  const first = p.artistName.trim().split(/\s+/)[0] || "there";
  const dep = p.amount ? `her ${p.amount} deposit` : "her deposit";
  return `Hi ${first}, it's Nicolas from PMU Care. ${p.leadName} paid ${dep} for ${whenText(p.slotIso)}, but she is NOT on your calendar: ` +
    `${p.taken ? REASON_TAKEN : REASON_OTHER}. Nobody has told her yet. Please reach out to her today to set her time: ${prettyPhone(p.phone)}. Thank you!`;
}

/** Which open boxes get a text in this run (pure: no reads, no writes). */
export function boxesDue(boxes: PaidBox[], now: number, startAt: number): PaidBox[] {
  return boxes.filter((b) => {
    const opened = Date.parse(b.created_at);
    if (!(opened >= startAt)) return false;
    if (b.meta?.artist_texted_at) return false;
    if (isOtherTime(b)) return false;
    const slot = String(b.meta?.slot_iso ?? "");
    if (!slot || !b.meta?.location_id) return false;
    if (Date.parse(slot) < now) return false; // her time has passed: a person handles it from the box
    if (!noRetryCanFix(b.detail) && now - opened < WAIT_MS) return false;
    const h = studioHour(slot, now);
    return h !== null && h >= 8 && h < 21;
  });
}

type Svc = SupabaseClient;

export async function textArtistsForPaidBoxes(svc: Svc, now = Date.now(), opts: { dryRun?: boolean } = {}): Promise<{ enabled: boolean; due: number; sent: string[]; wouldSend: { box: string; to: string; text: string }[]; errors: string[] }> {
  const out = { enabled: false, due: 0, sent: [] as string[], wouldSend: [] as { box: string; to: string; text: string }[], errors: [] as string[] };
  const { data: sw } = await svc.from("app_settings").select("value").eq("key", SWITCH_KEY).maybeSingle();
  const v = (sw?.value ?? {}) as { enabled?: boolean; startAt?: string };
  out.enabled = v.enabled === true;
  const dry = opts.dryRun || !out.enabled;
  // Dry run with no switch yet: look at the last 7 days so it shows something.
  const startAt = Date.parse(String(v.startAt ?? "")) || (dry ? now - 7 * 86_400_000 : now);
  const { data: rows, error } = await svc.from("alerts").select("id, created_at, title, detail, meta")
    .eq("type", "paid_not_booked").eq("status", "open").order("created_at", { ascending: false }).limit(50);
  if (error) { out.errors.push(`alerts: ${error.message}`); return out; }
  const due = boxesDue((rows ?? []) as PaidBox[], now, startAt).slice(0, MAX_PER_RUN);
  out.due = due.length;
  for (const b of due) {
    const m = b.meta ?? {};
    const loc = String(m.location_id), cid = String(m.contact_id ?? ""), slug = String(m.slug ?? ""), slot = String(m.slot_iso);
    try {
      const { data: lead } = await svc.from("onebox_leads").select("full_name, phone, answers")
        .eq("slug", slug).eq("ghl_contact_id", cid).order("created_at", { ascending: false }).limit(1).maybeSingle();
      const l = lead as { full_name: string | null; phone: string | null; answers: { email?: string } | null } | null;
      // Her payment on the Deposits list (by her email, newest first) gives the amount.
      const email = String(l?.answers?.email ?? "").trim();
      let amount = "";
      if (email) {
        const { data: dep } = await svc.from("deposits").select("data").ilike("data->>Email", email.replace(/[\\%_]/g, "\\$&"))
          .order("synced_at", { ascending: false }).limit(1).maybeSingle();
        amount = amountText((dep as { data?: Record<string, unknown> } | null)?.data?.["Amount"]);
      }
      const name = (l?.full_name ?? "").trim() || b.title.split(" paid ")[0];
      const phone = String(l?.phone ?? "");
      if (phone.replace(/\D/g, "").length < 10) { out.errors.push(`${b.id}: no client phone`); continue; }
      const artist = await findArtistUser(loc);
      if (!artist) { out.errors.push(`${b.id}: no studio user with a phone`); continue; }
      const text = artistText({ artistName: artist.name, leadName: name, slotIso: slot, phone, taken: timeTaken(b.detail), amount });
      if (dry) { out.wouldSend.push({ box: b.id, to: artist.name || artist.phone, text }); continue; }
      // Mark first: a crash after the send must never text her twice.
      const { error: mErr } = await svc.from("alerts").update({ meta: { ...m, artist_texted_at: new Date(now).toISOString() } }).eq("id", b.id);
      if (mErr) { out.errors.push(`${b.id}: mark ${mErr.message}`); continue; }
      const tok = await getAppLocationToken(loc);
      if (!tok.token) { out.errors.push(`${b.id}: ${tok.error ?? "no token"}`); continue; }
      // Same path as the "New appointment secured" text: the artist as a contact in her own account.
      const up = await fetch("https://services.leadconnectorhq.com/contacts/upsert", {
        method: "POST",
        headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ locationId: loc, name: artist.name, phone: artist.phone }),
      });
      const artistContact = ((await up.json().catch(() => ({}))) as { contact?: { id?: string } }).contact?.id;
      if (!artistContact) { out.errors.push(`${b.id}: artist contact ${up.status}`); continue; }
      const sr = await fetch("https://services.leadconnectorhq.com/conversations/messages", {
        method: "POST",
        headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ type: "SMS", contactId: artistContact, message: text }),
      });
      if (!sr.ok) { out.errors.push(`${b.id}: SMS ${sr.status}`); continue; }
      const stamp = new Date(now).toISOString().slice(0, 16).replace("T", " ");
      await svc.from("alerts").update({ detail: `${b.detail ?? ""}\n\n— Artist texted (${stamp} UTC): "${text}"`.slice(0, 2000) }).eq("id", b.id);
      out.sent.push(b.id);
    } catch (e) {
      out.errors.push(`${b.id}: ${e instanceof Error ? e.message.slice(0, 100) : "failed"}`);
    }
  }
  return out;
}
