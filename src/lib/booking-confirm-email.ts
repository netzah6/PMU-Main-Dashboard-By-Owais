import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { INTERNAL_FUNNELS } from "@/lib/funnel-freeze-server";
import { googleUrlFor, loadCalendarEntryByAppointment, type CalEntry } from "@/lib/add-to-calendar";
import { signCalToken } from "@/lib/cal-token";
import { loadStudioLogo } from "@/lib/cal-page-extras";
import { firstName, readContact } from "@/lib/pick-email";
import { fitInside, imageSize } from "@/lib/image-size";

type Svc = ReturnType<typeof createServiceClient>;

/* Booking confirmation email (owner, 11/29/2026).

   ONE email to the client right after she books on the funnel: what, when,
   where, and the two calendar buttons. Owner: "one confirmation email yes,
   reminder emails no" — reminders stay by text (they reach ~94%).

   - Sent from the studio's own GHL sub-account (the artist's name, domain
     booking.pmu-care.com), so a reply reaches the artist.
   - Read live from the EXACT appointment she just booked; a cancelled or
     missing appointment sends nothing.
   - One per appointment: the row in booking_confirm_emails is claimed
     before the send. A failed send is never retried after a 5xx (it may
     have gone out anyway).
   - Off until the owner approves (app_settings booking_confirm_email);
     never for B2B pages, free-booking funnels, video consultations, the
     agency's own funnels, a funnel with extras.noConfirmEmail, or a studio
     on the do-not-change list (address_check_skip) or the no-email list
     (confirm_email_skip).
   - Called by the booking page's route and by the 30-minute retry job (a
     paid client it books later gets the same one email).
   - The calendar and directions links are signed (src/lib/cal-token.ts) and
     carry the funnel she booked on, never her contact id; on an account with
     two studios the funnel decides which address she sees. */

const GHL = "https://services.leadconnectorhq.com";
const SITE = "https://book.pmu-care.com";
const SETTINGS_KEY = "booking_confirm_email";
const SKIP_KEYS = ["address_check_skip", "confirm_email_skip"];

// ─── The email ──────────────────────────────────────────────────────────────

export type ConfirmVars = {
  first: string;      // "Ana" or "there"
  entry: CalEntry;
  logo: string | null; // absolute https URL or null
  logoSize?: { w: number; h: number } | null; // drawn size (fits 200 × 56); null = unknown
  icsUrl: string;     // Apple Calendar file
  googleUrl: string;  // Google Calendar "add event"
  mapUrl: string | null;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));

/** "Tuesday, December 1" and "2:00 PM" in the studio's time zone. */
export function dayAndTime(e: CalEntry): { day: string; time: string } {
  const d = new Date(e.startMs);
  return {
    day: new Intl.DateTimeFormat("en-US", { timeZone: e.tz, weekday: "long", month: "long", day: "numeric" }).format(d),
    time: new Intl.DateTimeFormat("en-US", { timeZone: e.tz, hour: "numeric", minute: "2-digit" }).format(d),
  };
}

/* The Apple / Google marks on the two buttons, like the calendar page (owner,
   11/29/2026). Pictures, not drawings: most email apps don't show drawings.
   Served from the site's own public folder; an app that blocks pictures just
   shows the words (empty alt). */
const ICON = { apple: `${SITE}/email/apple-white.png`, google: `${SITE}/email/google-g.png` };
const button = (href: string, label: string, dark: boolean, icon: string) =>
  `<tr><td style="padding:0 0 10px 0">` +
  `<a href="${esc(href)}" style="display:block;text-align:center;text-decoration:none;font-weight:bold;font-size:16px;line-height:20px;padding:14px 16px;border-radius:12px;` +
  (dark ? "background:#1d1b24;color:#ffffff;border:2px solid #1d1b24" : "background:#ffffff;color:#0d2b33;border:2px solid #0e9c9c") +
  `"><img src="${esc(icon)}" width="20" height="20" alt="" style="width:20px;height:20px;border:0;display:inline-block;vertical-align:-4px;margin-right:8px">${esc(label)}</a></td></tr>`;

/** Subject + HTML, same look as the calendar page (white, teal card, black Apple button). */
export function confirmEmail(v: ConfirmVars): { subject: string; html: string } {
  const { day, time } = dayAndTime(v.entry);
  const studio = v.entry.studio;
  const subject = `Confirmed: ${day} at ${time} with ${studio}`;
  const addr = v.entry.address
    ? `<p style="margin:6px 0 0 0;font-size:14px;line-height:20px;color:#6f777d">${esc(v.entry.address)}` +
      (v.mapUrl ? `<br><a href="${esc(v.mapUrl)}" style="color:#0e9c9c;font-weight:bold;text-decoration:underline">Get directions</a>` : "") +
      `</p>`
    : "";
  const html =
    `<div style="background:#ffffff;margin:0;padding:0">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#111315">` +
    (v.logo
      ? `<tr><td align="center" style="padding:8px 0 16px 0"><img src="${esc(v.logo)}" alt="${esc(studio)}"${v.logoSize ? ` width="${v.logoSize.w}" height="${v.logoSize.h}"` : ""} style="max-height:56px;max-width:200px;height:auto;width:auto;border:0;display:block"></td></tr>`
      : "") +
    `<tr><td style="padding:0 0 6px 0;font-size:16px;line-height:24px">Hi ${esc(v.first)},</td></tr>` +
    `<tr><td style="padding:0 0 16px 0;font-size:16px;line-height:24px">Your appointment is confirmed. We can't wait to see you!</td></tr>` +
    `<tr><td style="padding:0 0 16px 0">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f0fbfa;border:1px solid #17c3c3;border-radius:12px">` +
    `<tr><td style="padding:16px 18px">` +
    `<p style="margin:0;font-size:18px;line-height:24px;font-weight:bold;color:#0e9c9c">${esc(v.entry.title)}</p>` +
    `<p style="margin:8px 0 0 0;font-size:17px;line-height:24px;font-weight:bold;color:#000000">${esc(day)} at ${esc(time)}</p>` +
    addr +
    `</td></tr></table></td></tr>` +
    `<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">` +
    button(v.icsUrl, "Add to Apple Calendar", true, ICON.apple) +
    button(v.googleUrl, "Add to Google Calendar", false, ICON.google) +
    `</table></td></tr>` +
    `<tr><td style="padding:10px 0 0 0;font-size:15px;line-height:22px;color:#3d4348">We'll text you a reminder before your visit. Need to change the time? Just reply to this email or to our text, and we'll help.</td></tr>` +
    `<tr><td style="padding:18px 0 0 0;font-size:15px;line-height:22px;color:#3d4348">See you soon,<br>${esc(studio)}</td></tr>` +
    `</table></div>`;
  return { subject, html };
}

// ─── Who gets it ────────────────────────────────────────────────────────────

async function enabled(svc: Svc): Promise<boolean> {
  const { data } = await svc.from("app_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle();
  return (data?.value as { enabled?: boolean } | null)?.enabled === true;
}

/* Fails closed: if a list can't be read, nobody is emailed this time. */
async function skipped(svc: Svc, locationId: string): Promise<boolean> {
  const { data, error } = await svc.from("app_settings").select("key, value").in("key", SKIP_KEYS);
  if (error) return true;
  return (data ?? []).some((r) => Array.isArray(r.value) && (r.value as unknown[]).map(String).includes(locationId));
}

export type ConfirmResult =
  | { sent: true; subject: string }
  | { sent: false; why: string };

/**
 * Send the confirmation for one booked appointment (from the booking route,
 * after the appointment is on the calendar). `test` = the team's own check on
 * the Demo account: it skips the on/off switch and the funnel rules, but not
 * the one-per-appointment claim, the contact's email or DND.
 */
export async function sendBookingConfirmEmail(
  svc: Svc,
  o: { slug: string; locationId: string; appointmentId: string; test?: boolean },
): Promise<ConfirmResult> {
  const { slug, locationId, appointmentId } = o;
  if (!o.test) {
    if (!(await enabled(svc))) return { sent: false, why: "switched_off" };
    if (INTERNAL_FUNNELS.has(slug)) return { sent: false, why: "internal_funnel" };
    const { data: f, error: fe } = await svc.from("onebox_clients").select("status, location_id, extras").eq("slug", slug).maybeSingle();
    if (fe) return { sent: false, why: `funnel read: ${fe.message}` };
    const x = (f?.extras ?? {}) as Record<string, unknown>;
    /* A video consultation is not a studio visit: no address, no directions
       (extras.consultMode "video"; the video auto-booker books unpaid leads). */
    if (!f || f.status !== "live" || String(f.location_id) !== locationId || x.template === "b2b" || x.freeBooking || x.noConfirmEmail
      || x.consultMode === "video" || x.videoAutoBook) return { sent: false, why: "funnel_rule" };
    if (await skipped(svc, locationId)) return { sent: false, why: "skip_list" };
  }

  // Claim first: one email per appointment, even if the booking is retried.
  const { error: claimErr } = await svc.from("booking_confirm_emails").insert({ appointment_id: appointmentId, location_id: locationId, slug });
  if (claimErr) return { sent: false, why: /duplicate key/i.test(claimErr.message) ? "already_claimed" : `claim: ${claimErr.message}` };
  const finish = async (status: "sent" | "skipped" | "failed", reason: string | null, extra: Record<string, unknown> = {}) => {
    await svc.from("booking_confirm_emails").update({ status, reason: reason?.slice(0, 300) ?? null, ...extra }).eq("appointment_id", appointmentId);
  };

  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    /* A short GHL hiccup reads as "not found" too, and nothing has gone out
       yet, so look once more before giving up. Still nothing = cancelled,
       or GHL kept failing ("not_found_or_unreadable"). */
    let entry = await loadCalendarEntryByAppointment(locationId, appointmentId, slug);
    if (!entry) { await pause(3000); entry = await loadCalendarEntryByAppointment(locationId, appointmentId, slug); }
    if (!entry) { await finish("skipped", "not_found_or_unreadable"); return { sent: false, why: "not_found_or_unreadable" }; }
    const { token } = await getAppLocationToken(locationId);
    if (!token) { await finish("failed", "no_token"); return { sent: false, why: "no_token" }; }

    // The appointment names the contact; read her live (email + DND).
    const contactId = entry.contactId;
    await svc.from("booking_confirm_emails").update({ contact_id: contactId }).eq("appointment_id", appointmentId);
    // A network blip throws instead of answering; treat it like a GHL error (nothing sent yet).
    const read = () => readContact(token, contactId).catch((e) => ({ kind: "error" as const, why: e instanceof Error ? e.message : String(e) }));
    let cr = await read();
    if (cr.kind === "error") { await pause(3000); cr = await read(); }
    if (cr.kind !== "ok") { await finish("skipped", cr.kind === "gone" ? "contact_gone" : cr.why); return { sent: false, why: "contact" }; }
    const c = cr.c;
    const email = String(c.email ?? "").trim();
    if (!email) { await finish("skipped", "no_email"); return { sent: false, why: "no_email" }; }
    const dnd = (c.dndSettings ?? {}) as Record<string, { status?: string } | undefined>;
    const emailDnd = String(dnd.Email?.status ?? "").toLowerCase();
    if (c.dnd === true || (emailDnd && emailDnd !== "inactive")) { await finish("skipped", "email_dnd"); return { sent: false, why: "email_dnd" }; }

    const tokenForCal = signCalToken(locationId, appointmentId, slug);
    if (!tokenForCal) { await finish("failed", "no_cal_token"); return { sent: false, why: "no_cal_token" }; }
    const logoRaw = await loadStudioLogo(locationId);
    const logo = logoRaw ? (logoRaw.startsWith("/") ? `${SITE}${logoRaw}` : logoRaw) : null;
    // Real size for the email (Outlook ignores CSS max sizes). Unknown → CSS only.
    const logoSize = logo ? await fetch(logo, { signal: AbortSignal.timeout(5000) })
      .then(async (r) => (r.ok ? imageSize(new Uint8Array(await r.arrayBuffer())) : null))
      .then((s) => (s ? fitInside(s, 200, 56) : null))
      .catch(() => null) : null;
    const msg = confirmEmail({
      first: firstName(String(c.firstName ?? ""), String(c.name ?? c.contactName ?? "")),
      entry,
      logo,
      logoSize,
      icsUrl: `${SITE}/api/cal/a/${tokenForCal}`,
      googleUrl: googleUrlFor(entry),
      mapUrl: entry.address ? `${SITE}/go/a/${tokenForCal}` : null,
    });

    const send = () => fetch(`${GHL}/conversations/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Version: "2021-04-15", "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ type: "Email", contactId, subject: msg.subject, html: msg.html }),
      signal: AbortSignal.timeout(20_000),
    });
    let sr = await send();
    // 429 = refused for too many calls, so nothing went out: one more try.
    if (sr.status === 429) { await pause(3000); sr = await send(); }
    if (sr.ok) {
      await finish("sent", null, { subject: msg.subject, sent_at: new Date().toISOString() });
      return { sent: true, subject: msg.subject };
    }
    // A 5xx may have gone out anyway: keep the claim, never resend.
    const err = `HTTP ${sr.status}: ${(await sr.text().catch(() => "")).slice(0, 200)}`;
    await finish("failed", err, { subject: msg.subject });
    return { sent: false, why: err };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    await finish("failed", why).catch(() => {});
    return { sent: false, why };
  }
}
