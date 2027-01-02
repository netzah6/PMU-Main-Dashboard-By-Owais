import { getAppLocationToken } from "@/lib/ghl-app";
import { getSurveyFieldMap, fmtReservedTime } from "@/lib/onebox";
import { areaOf } from "@/lib/treated-area";
import { lookBeforePaidBooking } from "@/lib/paid-booking";
import { waiter429 } from "@/lib/wait-429";

/* The one-box → GHL contact push (upsert + custom fields + tag + survey
   note), extracted from /api/onebox/submit so the ghl-retry cron can re-run
   it for leads whose push failed live (2026-09-20..22: 290+ leads landed in
   GHL as bare email-only contacts created by the Commas payment webhook —
   no phone, no tag, so no AI follow-up ever fired). The upsert dedupes by
   phone, the tag endpoint only ever adds, and the note is additive, so
   re-running for a lead that half-succeeded is safe. */

export interface GhlPushInput {
  locationId: string;
  fullName: string;
  phone: string;
  email: string;
  answers: Record<string, string>;
  isB2B: boolean;
  b2bFieldMap?: Record<string, string>;
  surveyTag: string;
  /** false = contact/fields/note only — used for retries where firing the
      survey workflows (the AI script) would be wrong (paid or stale leads). */
  withTag: boolean;
  /** partial = sent the moment the phone is typed. The survey questions come
   *  BEFORE name/phone, so their answers are already there and are written
   *  to the contact (owner, 10/26/2026: Kaylee Shattuck's "inquiry for ___"
   *  text had a blank area). Only the note waits for the full submit. */
  partial: boolean;
  disqualified: boolean;
  /** the visitor's IANA timezone from their browser — set on the GHL
      contact (like GHL's native widget does) so reminder timing and
      contact-timezone merge fields are right for leads who aren't in the
      sub-account's own timezone. */
  timezone?: string;
  /** true = on "too many requests" wait and ask again, up to 20 s in all
      (lib/wait-429). Only for a page that does not wait for the answer. */
  wait429?: boolean;
}

/* Only a plausible IANA zone (or UTC) may reach GHL — anything else is
   dropped rather than rejected, a bad value must never cost the lead. */
export function cleanTz(v: unknown): string {
  const s = String(v ?? "").trim();
  return /^(?:[A-Za-z]+(?:\/[A-Za-z0-9_+\-]+){1,2}|UTC)$/.test(s) ? s : "";
}

export interface GhlPushResult {
  contactId: string | null;
  error?: string;
}

export async function pushLeadToGhl(inp: GhlPushInput): Promise<GhlPushResult> {
  try {
    const tok = await getAppLocationToken(inp.locationId);
    if (!tok.token) throw new Error(tok.error ?? "no location token");
    const [firstName, ...rest] = inp.fullName.split(/\s+/);
    const fieldMap = inp.isB2B ? (inp.b2bFieldMap ?? {}) : await getSurveyFieldMap(inp.locationId, tok.token);
    const customFields = Object.entries(inp.answers)
      .filter(([k, v]) => v && fieldMap[k])
      /* The area answer is read back to the lead in texts ("pictures of your
         {{area}}"), so it is always a body area — a brow style picked on an
         older or hand-edited page is saved as "Eyebrows" (lib/treated-area). */
      .map(([k, v]) => ({ id: fieldMap[k], value: k === "services" ? v.split(/,\s*/) : k === "area" && !inp.isB2B ? areaOf(v) : v }));
    const ask = waiter429(inp.wait429 ? undefined : []);
    const upsert = (withEmail: boolean) =>
      ask(() => fetch("https://services.leadconnectorhq.com/contacts/upsert", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tok.token}`,
          Version: "2021-07-28",
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          locationId: inp.locationId,
          firstName,
          lastName: rest.join(" "),
          name: inp.fullName,
          phone: inp.phone,
          ...(withEmail && inp.email ? { email: inp.email } : {}),
          source: "One-Box Funnel",
          ...(cleanTz(inp.timezone) ? { timezone: cleanTz(inp.timezone) } : {}),
          ...(customFields.length ? { customFields } : {}),
        }),
      }));
    let r = await upsert(true);
    /* 422 = GHL rejected the payload — in practice a lead-typed email that
       fails validation ("x@.yahoo.com", trailing dot). Losing the whole
       contact over a typo'd email cost 3 leads their follow-up
       (2026-09-22); drop the email and keep the lead, noting the typo. */
    let badEmail = "";
    if (r.status === 422 && inp.email) {
      badEmail = inp.email;
      r = await upsert(false);
    }
    const j = (await r.json().catch(() => ({}))) as { contact?: { id?: string; email?: string | null } };
    if (!r.ok) throw new Error(`contacts/upsert ${r.status}`);
    const contactId = j.contact?.id ?? null;

    /* The upsert matches on phone and quietly drops the email when another
       contact already owns it (sub-accounts refuse duplicate emails). Try
       once more explicitly; if GHL still refuses, say so in the note. */
    let emailNote = badEmail ? `⚠ The email the lead typed (${badEmail}) is invalid — GHL rejected it, contact saved without it.` : "";
    if (!badEmail && contactId && inp.email && !(j.contact?.email ?? "").trim()) {
      const put = await ask(() => fetch(`https://services.leadconnectorhq.com/contacts/${contactId}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ email: inp.email }),
      })).catch(() => null);
      if (!put || !put.ok) emailNote = `⚠ Email ${inp.email} could not be saved on this contact — GHL says another contact already has it.`;
    }

    /* Tag through the ADD endpoint, never through the upsert body: upsert
       REPLACES the whole tag array (Browology "(v3)"/"ai off", Aug 19). */
    if (contactId && inp.withTag && !inp.disqualified) {
      await ask(() => fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/tags`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", "Content-Type": "application/json" },
        body: JSON.stringify({ tags: [inp.surveyTag] }),
      })).catch(() => {});
    }

    if (contactId && !inp.partial) {
      const a = inp.answers;
      const note = inp.isB2B
        ? [
            "One-Box application:",
            `Area: ${a.area}`,
            `Spots needed: ${a.spots}`,
            `Weekly capacity: ${a.weekly}`,
            `Ready to start: ${a.start}`,
            `Experience: ${a.exp}`,
            // The new first page (path set) no longer asks the current revenue.
            ...(a.path ? [] : [`Current revenue: ${a.rev}`]),
            `Desired revenue: ${a.want}`,
            `What sets them apart: ${a.edge}`,
            ...(a.path ? [
              `Services: ${a.services}`,
              ...(a.browprice ? [`Brow price: $${a.browprice}`] : []),
              ...(a.budget ? [`Can invest $20 a day in ads: ${a.budget}`] : []),
              `Sent to: ${a.path}`,
            ] : []),
            ...(a.program ? [
              `Program: ${a.program}`,
              `Services: ${a.services}`,
              ...(a.browprice ? [`Brow price: $${a.browprice}${a.browflex ? ` · open to under $400: ${a.browflex}` : ""}`] : []),
              ...(a.lipprice ? [`Lip blush price: $${a.lipprice}${a.lipflex ? ` · open to under $400: ${a.lipflex}` : ""}`] : []),
              `Instagram: ${a.instagram || "—"}`,
              `Google reviews: ${a.reviews}`,
            ] : []),
            ...(emailNote ? [emailNote] : []),
          ].join("\n")
        : [
            "One-Box survey:",
            `Area: ${a.area}`,
            `Had PMU before: ${a.had_pmu}`,
            `Age group: ${a.age}`,
            `Commutable: ${a.shortq2 === "b" ? "not asked (short-survey test — field set to Yes so the flow runs)" : a.commutable}`,
            `Seriousness: ${a.seriousness}`,
            `Aftercare kit: ${a.shortq2 === "b" ? "not asked (short-survey test)" : a.aftercare_kit}`,
            ...Object.entries(a)
              .filter(([k, v]) => v && !["area", "had_pmu", "age", "commutable", "seriousness", "aftercare_kit", "email", "disqualified", "deprow", "soon", "price", "priceGrp", "ghl_error", "repeatRestart"].includes(k))
              .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`),
            ...(emailNote ? [emailNote] : []),
          ].join("\n");
      await ask(() => fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/notes`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", "Content-Type": "application/json" },
        body: JSON.stringify({ body: note }),
      })).catch(() => {});
    }
    return { contactId };
  } catch (e) {
    return { contactId: null, error: String(e).slice(0, 180) };
  }
}

/* The length GHL will accept for a booking. Since GHL's per-calendar
   "duration options", the booking length is the DEFAULT option — not
   slotDuration (that is only the grid the slots sit on). Beauty By Size:
   slots every 30 min, bookings 90 min → a 30-min appointment was refused
   ("Selected slot duration is not a valid duration option"), and Tracy
   Murphy sat paid-not-booked for two weeks (owner, 2026-10-12). */
export function calendarDurationMin(cal: { slotDuration?: number; slotDurationUnit?: string; durationOptions?: Array<{ duration?: number; durationUnit?: string; isDefault?: boolean }> } | undefined): number {
  const mins = (n: number | undefined, unit: string | undefined) => (n && n > 0 ? (unit === "hours" ? n * 60 : n) : 0);
  const opts = (cal?.durationOptions ?? []).filter((o) => mins(o.duration, o.durationUnit) > 0);
  const def = opts.find((o) => o.isDefault) ?? opts[0];
  return (def && mins(def.duration, def.durationUnit)) || mins(cal?.slotDuration, cal?.slotDurationUnit) || 30;
}

/* Create the native GHL appointment a paid lead should already have —
   the same call /api/onebox/book makes (confirmed status, calendar's own
   duration + title, reserved-time custom field), so all appointment
   automations (confirmations, reminders) fire exactly as if the booking
   had worked live. Looks at her calendar first (lib/paid-booking): a lead
   who already has an upcoming appointment is never booked again, and every
   case that is not clean (an appointment made and removed after she picked,
   a hold that never got confirmed, an older appointment at another time)
   is handed to a person instead. A calendar that cannot be read is an
   error — it used to count as "no appointments" and book blind. */
export async function bookAppointmentForLead(inp: {
  locationId: string; calendarId: string; contactId: string; slotIso: string;
  /** When she picked the time; without it the last 21 days count. */
  pickedAt?: string | null;
  /** Look at her calendar and stop: `wouldBook` says a booking would follow. */
  lookOnly?: boolean;
}): Promise<{ appointmentId?: string; alreadyBooked?: boolean; needsPerson?: string; otherTime?: boolean; wouldBook?: boolean; /** the paid tag is not on her contact yet: look again next run */ wait?: boolean; error?: string }> {
  try {
    const tok = await getAppLocationToken(inp.locationId);
    if (!tok.token) throw new Error(tok.error ?? "no location token");
    const H = { Authorization: `Bearer ${tok.token}`, "Content-Type": "application/json", Accept: "application/json" };

    const look = await lookBeforePaidBooking({ locationId: inp.locationId, token: tok.token, contactId: inp.contactId, slotIso: inp.slotIso, calendarId: inp.calendarId, pickedAt: inp.pickedAt });
    if (!look.ok) throw new Error(`her calendar could not be read (${look.error})`);
    if (look.state === "wait") return { wait: true };
    if (look.state === "same_time") {
      /* Still the AI's unpaid hold, long after the payment: the account's
         workflow did not confirm it, so she has no confirmed appointment and
         gets no confirmation or reminders. A person sets it to Confirmed. */
      return look.unconfirmedHold
        ? { needsPerson: "her appointment at this time is still an unconfirmed hold: open it in GHL and set it to Confirmed" }
        : { alreadyBooked: true };
    }
    if (look.state === "other_time") return look.madeBeforePick ? { needsPerson: look.note, otherTime: true } : { alreadyBooked: true };
    if (look.state === "needs_person") return { needsPerson: look.note };
    if (inp.lookOnly) return { wouldBook: true };

    let durationMin = 30;
    let title = "Appointment";
    const calR = await fetch(`https://services.leadconnectorhq.com/calendars/${inp.calendarId}`, {
      headers: { ...H, Version: "2021-04-15" },
    }).catch(() => null);
    if (calR?.ok) {
      const calJ = (await calR.json()) as { calendar?: { slotDuration?: number; slotDurationUnit?: string; durationOptions?: Array<{ duration?: number; durationUnit?: string; isDefault?: boolean }>; name?: string } };
      durationMin = calendarDurationMin(calJ.calendar);
      if (calJ.calendar?.name) title = calJ.calendar.name;
    }
    const endTime = new Date(new Date(inp.slotIso).getTime() + durationMin * 60000).toISOString();
    const ar = await fetch("https://services.leadconnectorhq.com/calendars/events/appointments", {
      method: "POST",
      headers: { ...H, Version: "2021-04-15" },
      body: JSON.stringify({
        calendarId: inp.calendarId,
        locationId: inp.locationId,
        contactId: inp.contactId,
        startTime: inp.slotIso,
        endTime,
        title,
        appointmentStatus: "confirmed",
      }),
    });
    const aj = (await ar.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!ar.ok) throw new Error(aj.message ?? `appointment ${ar.status}`);

    try {
      const fieldMap = await getSurveyFieldMap(inp.locationId, tok.token);
      if (fieldMap.reserved_time) {
        await fetch(`https://services.leadconnectorhq.com/contacts/${inp.contactId}`, {
          method: "PUT",
          headers: { ...H, Version: "2021-07-28" },
          body: JSON.stringify({ customFields: [{ id: fieldMap.reserved_time, value: fmtReservedTime(inp.slotIso) }] }),
        });
      }
    } catch { /* best effort — the appointment itself is booked */ }
    return { appointmentId: aj.id };
  } catch (e) {
    return { error: String(e).slice(0, 180) };
  }
}
