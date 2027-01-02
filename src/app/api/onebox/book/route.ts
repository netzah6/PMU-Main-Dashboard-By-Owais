import { NextRequest, NextResponse } from "next/server";
import { signCalToken } from "@/lib/cal-token";
import { sendBookingConfirmEmail } from "@/lib/booking-confirm-email";
import { waitUntil } from "@vercel/functions";
import { cancelAppointmentQuietly } from "@/lib/appointment-cancel";
import { removedHolds } from "@/lib/ai-hold-cleanup";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { capiTokens, sendCapiWithTokens, recordCapi, pickFbc } from "@/lib/meta-capi";
import { b2bCalendarId, type B2bCalendars } from "@/lib/b2b-calendar";
import { getSurveyFieldMap, fmtReservedTime, liveAppointmentsOnCalendar, wallToIso, AI_HOLD_STATUS, AI_HOLD_LIVE_MS, type ContactAppointment } from "@/lib/onebox";
import { ensureContactOwner } from "@/lib/artist-notify";
import { closeTimeReply } from "@/lib/time-reply";
import { cleanTz, calendarDurationMin } from "@/lib/ghl-push";
import { personForQuickToken } from "@/lib/quick-link";
import { fileDoubleBookingAlert, filePaidNotBookedAlert, resolvePaidNotBookedAlert } from "@/lib/alerts";

// Never serve cached fetches: Supabase rows and GHL availability must be live.
export const fetchCache = "force-no-store";

// Books the appointment server-side with the survey's own data — the
// lead never re-enters name/phone/email. Upserts the contact (idempotent
// with the survey submit) and creates a native GHL appointment, so all
// appointment automations fire exactly as with the widget.
export async function POST(req: NextRequest) {
  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }

  const slug = String(body.slug ?? "").slice(0, 100);
  let fullName = String(body.full_name ?? "").trim().slice(0, 200);
  let phone = String(body.phone ?? "").trim().slice(0, 40);
  let email = String(body.email ?? "").trim().slice(0, 200);
  // Her own Quick Start link (lib/quick-link): the page knows only her first name.
  const ownLink = String(body.ownLink ?? "");
  const startTime = String(body.startTime ?? "");
  if (!slug || (!ownLink && (!fullName || !phone)) || !/^\d{4}-\d{2}-\d{2}T/.test(startTime)) {
    return NextResponse.json({ ok: false, error: "missing fields" }, { status: 400 });
  }

  /* The paid-deposit safety net (lib/paid-tag-heal) calls this route minutes
     or hours after she paid, with the time stored on her lead. It has already
     looked at her calendar and only calls when nothing else is live, so here
     it may reuse the appointment at that exact time or create one — never
     move or cancel another appointment: "the last booking wins" is only true
     for the booking the lead herself just made in her browser. */
  const fromNet = String(body.via ?? "") === "heal";
  // The net knows about when she paid; "now" would stamp the minute the job ran.
  const paidAtIso = fromNet && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(body.paidAt ?? "")) && Date.parse(String(body.paidAt)) <= Date.now() ? new Date(String(body.paidAt)).toISOString() : null;

  const svc = createServiceClient();
  const { data: client } = await svc
    .from("onebox_clients")
    .select("slug, location_id, status, config, extras")
    .eq("slug", slug)
    .single();
  const cfg = (client?.config ?? {}) as Record<string, string>;
  /* B2B funnel: config lives in extras.b2b (the CV sync owns `config`),
     its own tag, no deposit — a booked call IS the conversion. */
  const extrasAll = (client?.extras ?? {}) as { template?: string; b2b?: B2bCalendars & { tag?: string } };
  const isB2B = extrasAll.template === "b2b";
  const calendarId = isB2B ? b2bCalendarId(extrasAll.b2b, ownLink ? "quick" : body.call) : cfg.calendarId;
  if (!client || client.status === "draft" || client.status === "offboarded" || !calendarId) {
    return NextResponse.json({ ok: false, error: "unknown funnel" }, { status: 404 });
  }
  if (ownLink) {
    const p = isB2B ? await personForQuickToken(client.location_id as string, ownLink).catch(() => null) : null;
    if (!p) return NextResponse.json({ ok: false, error: "link not valid" }, { status: 400 });
    ({ fullName, phone, email } = p);
  }
  /* Server-side Purchase, sent first and on its own (audit 11/10/2026): it
     depends only on the payment, never on the booking, so a GHL hiccup
     below (no token, contact or appointment failure) no longer loses it.
     B2B books a free call (no purchase; the agency workflow covers Meta);
     a free-booking funnel's call is not a purchase either. */
  {
    const exAll = (client.extras ?? {}) as { metaPixelId?: string; capiToken?: string; freeBooking?: boolean };
    const hasEventId = Boolean(String(body.eventId ?? ""));
    /* A call from the paid-deposit safety net carries no browser event id,
       so this would only log a failed Purchase row; the purchase safety net
       (lib/purchase-safety-net) owns that Purchase. */
    if (!isB2B && !(exAll.freeBooking && !hasEventId) && !fromNet) {
      waitUntil(serverPurchase(svc, req, body, { slug, phone, email, fullName, cfg, extras: exAll }).catch((e) => {
        console.error("[onebox/book] server Purchase failed:", e instanceof Error ? e.message : e);
      }));
    }
  }

  const locationId = client.location_id as string;
  const surveyTag = isB2B ? (extrasAll.b2b?.tag || "b2b-onebox-survey") : "onebox-survey";

  const tok = await getAppLocationToken(locationId);
  if (!tok.token) return NextResponse.json({ ok: false, error: "no token" }, { status: 502 });
  const H = {
    Authorization: `Bearer ${tok.token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  // Contact (idempotent with the survey submit's upsert).
  const [firstName, ...rest] = fullName.split(/\s+/);
  /* Post-payment path: every sequential round trip here widens the window
     in which a crash leaves a PAYING client without an appointment. The
     upsert, the lead lookup and the calendar meta are independent — run
     them together. */
  const [cr, leadPreRes, calR] = await Promise.all([
    fetch("https://services.leadconnectorhq.com/contacts/upsert", {
      method: "POST",
      headers: { ...H, Version: "2021-07-28" },
      body: JSON.stringify({
        locationId,
        firstName,
        lastName: rest.join(" "),
        name: fullName,
        phone,
        ...(email ? { email } : {}),
        source: "One-Box Funnel",
        ...(cleanTz(body.tz) ? { timezone: cleanTz(body.tz) } : {}),
      }),
    }),
    svc
      .from("onebox_leads")
      .select("id, answers")
      .eq("slug", slug)
      .eq("phone", phone)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    fetch(
      `https://services.leadconnectorhq.com/calendars/${encodeURIComponent(calendarId)}`,
      { headers: { ...H, Version: "2021-04-15" } }
    ),
  ]);
  const cj = (await cr.json()) as { contact?: { id?: string } };
  const contactId = cj.contact?.id;
  if (!cr.ok || !contactId) {
    return NextResponse.json({ ok: false, error: "contact upsert failed" }, { status: 502 });
  }

  /* Additive tag endpoint only — tags in the upsert body REPLACE the
     contact's whole tag list and were wiping workflow-added tags. A lead
     marked disqualified at submit stays untagged here too. */
  const disqualified = !isB2B && Boolean((leadPreRes.data?.answers as { disqualified?: boolean } | null)?.disqualified);
  if (!disqualified) {
    await fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/tags`, {
      method: "POST",
      headers: { ...H, Version: "2021-07-28" },
      body: JSON.stringify({ tags: [surveyTag] }),
    }).catch(() => {});
  }

  // Calendar meta for duration + title.
  let durationMin = 30;
  let title = "Appointment";
  if (calR.ok) {
    const calJ = (await calR.json()) as { calendar?: { slotDuration?: number; slotDurationUnit?: string; durationOptions?: Array<{ duration?: number; durationUnit?: string; isDefault?: boolean }>; name?: string } };
    durationMin = calendarDurationMin(calJ.calendar); // the calendar's default booking length, not the slot grid
    if (calJ.calendar?.name) title = calJ.calendar.name;
  }
  /* B2B discovery (owner, 12/04/2026): the calendar keeps its name, but each
     booking starts with the lead's first name — "Sarah – Nicolas (CEO) |
     Discovery Call" — so the team sees who it is from the calendar view. */
  const leadFirst = (firstName ?? "").replace(/[^\p{L}'’-]/gu, "").slice(0, 30);
  if (isB2B && leadFirst) title = `${leadFirst.charAt(0).toUpperCase()}${leadFirst.slice(1)} – ${title}`;
  /* She may already be on this calendar — the AI books leads here in chat,
     and booking again after the deposit meant two or three confirmations and
     reminders for one session (Alma Tejeda / Mood Studios: Oct 3 + Oct 5 +
     Nov 5, 2026-09-30; 19 more contacts across 13 accounts). Reuse an
     appointment that sits at exactly the time she paid for — that is
     unmistakably this session. The only thing ever moved is the AI's fresh
     hold (below); a confirmed appointment may be a touch-up or an earlier
     paid session. Other recent, unpaid appointments left on the calendar
     get the "onebox-check-appointments" tag (and an Alerts card when they
     will send their own confirmations). */
  // Paid one-box bookings for her, by phone or contact id (two plain
  // filters — a phone like "(505) 870-4376" can't go inside an .or()).
  const [{ tz, appts, ok: lookedUp, error: lookupError }, { data: byPhone }, { data: byContact }] = await Promise.all([
    liveAppointmentsOnCalendar(contactId, calendarId, locationId, tok.token),
    svc.from("onebox_leads").select("ghl_appointment_id").eq("slug", slug).eq("phone", phone),
    svc.from("onebox_leads").select("ghl_appointment_id").eq("slug", slug).eq("ghl_contact_id", contactId),
  ]);
  /* A safety-net call never books blind: with her calendar unreadable this
     route would create a new appointment (it must, for the lead who just
     paid in her browser). The net is told no, files its card and the
     30-minute retry looks again. */
  if (fromNet && !lookedUp) {
    return NextResponse.json({ ok: false, error: `her calendar could not be read (${lookupError ?? "no response"})` }, { status: 503 });
  }
  const mine = [...(byPhone ?? []), ...(byContact ?? [])];
  // A slot with no offset (the reserved-time path) is the studio's wall
  // clock: give it the studio's offset, or — timezone unknown — keep the end
  // on the same wall clock so GHL reads both the same way.
  const offsetLess = !/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(startTime);
  const startIso = offsetLess && tz ? wallToIso(startTime, tz) : startTime;
  const endTime = offsetLess && !tz
    ? new Date(Date.parse(startTime.slice(0, 19) + "Z") + durationMin * 60000).toISOString().slice(0, 19)
    : new Date(Date.parse(startIso) + durationMin * 60000).toISOString();
  const paidIds = new Set((mine as { ghl_appointment_id: string | null }[]).map((r) => r.ghl_appointment_id).filter(Boolean));
  const recent = Date.now() - 30 * 86400_000;
  // Same back-off as the lookup: a 429 or a blip must not leave a paying
  // client on an unconfirmed hold.
  const putAppointment = async (id: string, patch: Record<string, unknown>) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, attempt === 1 ? 400 : 1200));
      const ok = await fetch(`https://services.leadconnectorhq.com/calendars/events/appointments/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: { ...H, Version: "2021-04-15" },
        body: JSON.stringify(patch),
      }).then((r) => r.ok).catch(() => false);
      if (ok) return true;
    }
    return false;
  };
  // Includes the AI's unpaid hold ("invalid") — confirming it here is the
  // whole point: it IS the session she just paid for.
  const same = appts.find((a) => Math.abs(a.startMs - Date.parse(startIso)) < 60_000);
  /* A hold the workflow can still confirm: booked in the last few days, not
     paid for, and either still "invalid" or confirmed moments ago — the
     deposit tag often lands (and the workflow flips the hold) a few seconds
     BEFORE this read: Jacqueline / Rachel / Hilda, Oct 20–22. */
  const fresh = Date.now() - AI_HOLD_LIVE_MS;
  const isFreshHold = (a: ContactAppointment) => !paidIds.has(a.id) && (a.addedMs || 0) >= fresh
    && (a.status === AI_HOLD_STATUS
      || (a.status === "confirmed" && (a.updatedMs || 0) >= Date.now() - 15 * 60_000 && (a.updatedMs || 0) - (a.addedMs || 0) > 60_000)
      /* Booked in the chat minutes ago: the account's workflow waits 10
         minutes before it turns the AI's booking into a hold, so until then
         it still reads "confirmed" / "new". She paid 5 minutes after the AI
         booked (10/31) and was left with two appointments at two times. */
      || ((a.status === "confirmed" || a.status === "new") && (a.addedMs || 0) >= Date.now() - 30 * 60_000));
  /* She paid for a different time than the one the AI is holding — she
     picked again on the pay page, or went back to the funnel. The account's
     "Invalid -> Confirm" workflow confirms that hold as soon as the deposit
     lands, so booking a new appointment leaves her with two, at two times.
     With exactly one fresh hold, move THAT appointment to the paid time
     instead. Only fresh holds are ever moved, and two or more can't be told
     apart, so those book as before and get flagged. */
  const allHolds = same ? [] : appts.filter(isFreshHold);
  /* The AI sometimes books the same time twice (one chat message reaching
     it twice). Twins at one time are one hold: move the first, and the
     twin left behind is flagged below like any other leftover. */
  const holds = allHolds.length > 1 && allHolds.every((a) => Math.abs(a.startMs - allHolds[0].startMs) < 60_000)
    ? [allHolds[0]] : allHolds;
  let reused: { id: string } | null = null;
  let movedFrom = "";
  let needsReview = false;
  if (same) {
    // Already at the paid time — never book over it, even if confirming fails.
    reused = { id: same.id };
    /* An AI hold is left to the account's "Invalid -> Confirm" workflow,
       which confirms it the moment the deposit tag lands. Any API change
       to an appointment re-fires "Customer Booked Appointment", which turns
       it back into a hold 10 minutes later — and if the tag is already
       there, the confirm workflow fires again: a second "your appointment
       is confirmed" text (all 13 duplicates cancelled by API, 2026-10-25).
       A hold older than the workflow's 3-day wait is ours to confirm. */
    const workflowWillConfirm = same.status === AI_HOLD_STATUS && (same.addedMs || 0) >= Date.now() - 3 * 86400_000;
    if (same.status !== "confirmed" && !workflowWillConfirm
      && !(await putAppointment(same.id, { appointmentStatus: "confirmed" }))) needsReview = true;
  } else if (holds.length === 1 && !fromNet) {
    // A refused move falls through to a new booking; the hold is flagged below.
    if (await putAppointment(holds[0].id, { startTime: startIso, endTime, appointmentStatus: "confirmed" })) {
      reused = { id: holds[0].id };
      movedFrom = holds[0].startIso;
    }
  } else if (!holds.length && tz) {
    // Only finds anything when the cleanup tagged her (ai-hold-removed).
    /* The AI-hold cleanup cancelled her unpaid hold (lib/ai-hold-cleanup).
       Bring THAT appointment back rather than booking a new one: the
       account's paid-deposit workflow confirms the contact's latest
       appointment when the deposit tag lands — cancelled or not — so a new
       booking here plus the old hold would be two (Demo test, 11/09/2026). */
    const removed = await removedHolds(tok.token, contactId, calendarId, tz).catch(() => []);
    const atPaid = removed.find((a) => Math.abs(a.startMs - Date.parse(startIso)) < 60_000);
    const pick = atPaid ?? (!fromNet && removed.length === 1 ? removed[0] : null);
    if (pick && await putAppointment(pick.id, atPaid ? { appointmentStatus: "confirmed" } : { startTime: startIso, endTime, appointmentStatus: "confirmed" })) {
      reused = { id: pick.id };
      if (!atPaid) movedFrom = pick.startIso;
    }
  }

  let aj: { id?: string; message?: string } = reused ?? {};
  const ar = reused ? null : await fetch("https://services.leadconnectorhq.com/calendars/events/appointments", {
    method: "POST",
    headers: { ...H, Version: "2021-04-15" },
    body: JSON.stringify({
      calendarId,
      locationId,
      contactId,
      startTime: startIso,
      endTime,
      title,
      appointmentStatus: "confirmed",
    }),
  });
  if (ar) aj = (await ar.json()) as { id?: string; message?: string };
  if (ar && !ar.ok) {
    console.error("[onebox/book] appointment failed:", ar.status, aj);
    /* This call happens after the deposit is paid, so a failure here
       means a paying client has no appointment — tag the contact so the
       team sees it and can call them, and record it on the lead. */
    await fetch("https://services.leadconnectorhq.com/contacts/" + contactId + "/tags", {
      method: "POST",
      headers: { ...H, Version: "2021-07-28" },
      body: JSON.stringify({ tags: ["onebox-booking-failed"] }),
    }).catch(() => {});
    await svc
      .from("onebox_leads")
      .update({ ghl_status: "paid-not-booked", ghl_contact_id: contactId })
      .eq("slug", slug)
      .eq("phone", phone)
      .is("ghl_appointment_id", null) // a returning client's earlier paid session stays recorded
      .then(() => {});
    await stampPaid(svc, slug, phone, null, paidAtIso);
    // Owner (2026-10-12): any booking glitch must reach the Alerts tab.
    await filePaidNotBookedAlert(svc, { slug, locationId, contactId, name: fullName, slotIso: startIso, error: aj.message ?? `appointment ${ar.status}` }).catch(() => {});
    return NextResponse.json(
      { ok: false, error: aj.message ?? `appointment ${ar.status}` },
      { status: 502 }
    );
  }

  /* The appointment exists — everything left is bookkeeping on
     independent systems (lead row, reserved-time field). Run them
     together; each is individually best-effort. The Meta Purchase
     already went out at the top (serverPurchase). */
  const bookedId = aj.id ?? null;
  if (movedFrom) console.info("[onebox/book] moved the AI's hold", bookedId, "from", movedFrom, "to", startIso);
  const extras = appts.filter((a) => a.id !== bookedId && !paidIds.has(a.id) && (a.addedMs || 0) >= recent);
  /* Appointments from this chat left at OTHER times that will send their own
     confirmations: fresh holds (the workflow confirms them as the deposit
     lands, or just did) and anything booked confirmed in the last few days. */
  const otherHolds = extras.filter((a) => Math.abs(a.startMs - Date.parse(startIso)) >= 60_000
    && (isFreshHold(a) || ((a.status === "confirmed" || a.status === "new") && (a.addedMs || 0) >= fresh)));
  /* We just POSTed a new appointment: read the calendar again and make
     sure nothing else sits at the same minute (Cheryl Fredieu / Estrella
     Fernandez, The Aesthetic Couture, 2026-10-19: two confirmed
     appointments each, every confirmation and reminder twice). */
  let twins: string[] = [];
  let verifyNote = "";
  if (!reused && bookedId) {
    const after = await liveAppointmentsOnCalendar(contactId, calendarId, locationId, tok.token);
    if (after.ok) {
      // Not listed yet (GHL lag) → compare against the time we just booked.
      const at = after.appts.find((a) => a.id === bookedId)?.startMs ?? Date.parse(startIso);
      twins = after.appts.filter((a) => a.id !== bookedId && Math.abs(a.startMs - at) < 60_000).map((a) => a.id);
    } else {
      verifyNote = `could not re-check the calendar after booking (${after.error ?? "no response"})`;
    }
  }
  /* We reused or moved an appointment: anything else already sitting at the
     paid minute is a twin (the AI booked the same time twice) and would send
     its own confirmation — flag it now; the sweep only covers some accounts. */
  if (reused && bookedId) {
    twins = appts.filter((a) => a.id !== bookedId && Math.abs(a.startMs - Date.parse(startIso)) < 60_000).map((a) => a.id);
  }
  if (!lookedUp) console.warn("[onebox/book] appointment lookup failed before booking:", contactId, lookupError);
  if (twins.length || verifyNote || !lookedUp || otherHolds.length || needsReview) {
    const holdsOnly = !twins.length && otherHolds.length > 0;
    await fileDoubleBookingAlert(svc, {
      slug, locationId, contactId, name: fullName, startIso,
      ids: [...(bookedId ? [bookedId] : []), ...twins, ...(holdsOnly ? otherHolds.map((a) => a.id) : [])].sort(),
      otherTimes: holdsOnly ? otherHolds.map((a) => a.startIso) : undefined,
      note: twins.length ? ""
        : holdsOnly ? `The other one was booked in the chat; it sends its own confirmation and reminders (the account's "Appointment Status Invalid -> Confirm" workflow confirms the AI's hold as soon as the deposit lands). Cancel that one.`
        : needsReview && lookedUp && !verifyNote ? `Her appointment at the paid time (${bookedId}) is still unconfirmed — GHL refused the confirm. Open it and set it to Confirmed.`
        : `${verifyNote || `the lookup before booking failed (${lookupError ?? "unknown"})`} — check the contact's calendar by hand.`,
    }).catch(() => {});
    /* The last booking wins: she just booked and paid here, so the unpaid
       appointments this chat left behind (a twin at the same minute, the
       AI's hold at another time) are cancelled — off her clock. The box
       above closes itself when every cancel held; a failed one leaves it
       for a person. */
    // From the safety net only a twin at the same minute is cancelled; an appointment at another time is a person's call.
    const toCancel = [...new Set([...twins, ...(fromNet ? [] : otherHolds.map((a) => a.id))])].filter((id) => id !== bookedId && !paidIds.has(id));
    if (bookedId && toCancel.length && lookedUp && !verifyNote && !needsReview) {
      const token = tok.token;
      waitUntil((async () => {
        let all = true;
        for (const id of toCancel) if (!(await cancelAppointmentQuietly(token, locationId, contactId, id))) all = false;
        console.info("[onebox/book] cancelled older appointments", contactId, toCancel, all ? "ok" : "NOT all");
        if (all) {
          await svc.from("alerts").update({ status: "resolved", resolved_by: "system (older appointment cancelled)", resolved_at: new Date().toISOString() })
            .eq("type", "double_booking").eq("status", "open").contains("meta", { contact_id: contactId, location_id: locationId });
        }
      })().catch(() => {}));
    }
    const note = twins.length ? `double booked with ${twins.join(", ")}` : holdsOnly ? `other appointment(s) left at other times: ${otherHolds.map((a) => a.id).join(", ")}` : needsReview && lookedUp && !verifyNote ? `could not confirm ${bookedId}` : (verifyNote || `lookup failed: ${lookupError ?? "unknown"}`);
    // This journey's row only — the note must not overwrite another row's answers.
    if (leadPreRes.data?.id) {
      await svc.from("onebox_leads")
        .update({ answers: { ...((leadPreRes.data.answers as Record<string, unknown> | null) ?? {}), book_note: note } })
        .eq("id", leadPreRes.data.id).then(() => {}, () => {});
    }
  }
  const leftover = needsReview || extras.length > 0 || twins.length > 0;
  if (leftover) console.warn("[onebox/book] other live appointments remain for", contactId, [...extras.map((a) => a.id), ...twins]);
  await Promise.all([
    /* More than one live appointment for this session (an AI booking left
       over, or a confirm that failed): tag it so the team cancels the extra
       before it sends its own reminders. */
    (leftover
      ? fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/tags`, {
          method: "POST",
          headers: { ...H, Version: "2021-07-28" },
          body: JSON.stringify({ tags: ["onebox-check-appointments"] }),
        }).then(() => {}).catch(() => {})
      : Promise.resolve()),
    // Reflect the booking on the stored lead row.
    /* Never over a returning client's earlier paid row: its appointment id
       is how every later booking (and the double-booking sweep) knows that
       session was paid for. */
    svc
      .from("onebox_leads")
      .update({ ghl_status: "booked", ghl_contact_id: contactId, ghl_appointment_id: bookedId })
      .eq("slug", slug)
      .eq("phone", phone)
      .or(bookedId ? `ghl_appointment_id.is.null,ghl_appointment_id.eq.${bookedId}` : "ghl_appointment_id.is.null")
      .then(() => stampPaid(svc, slug, phone, bookedId, paidAtIso)),
    /* The template's workflows read the booked slot from the contact's
       "CC - Reserved Appointment Time" field — keep it filled here too.
       (B2C only: the agency's B2B workflows read the appointment itself.)
       THEN tag "onebox-booked": the "CC - One-Box Booking -> Notify
       Artist" workflow fires the artist's internal notification on that
       tag (owner design 2026-09-26 — 100% inside GHL, and manual GHL
       bookings never get the tag, so they never text the artist). The
       tag must land AFTER the reserved-time field, because the
       notification's time merge-field reads it. */
    (async () => {
      if (isB2B) return;
      try {
        const fieldMap = await getSurveyFieldMap(locationId, tok.token!);
        if (fieldMap.reserved_time) {
          await fetch(`https://services.leadconnectorhq.com/contacts/${contactId}`, {
            method: "PUT",
            headers: { ...H, Version: "2021-07-28" },
            body: JSON.stringify({ customFields: [{ id: fieldMap.reserved_time, value: fmtReservedTime(startIso) }] }),
          });
        }
        /* The notification goes to the CONTACT OWNER — make sure there is
           one before the tag fires the workflow (ownerless contacts made
           10 of the 36 backfilled notifications vanish, 2026-09-26). */
        await ensureContactOwner(locationId, contactId);
        const tr = await fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/tags`, {
          method: "POST",
          headers: { ...H, Version: "2021-07-28" },
          body: JSON.stringify({ tags: ["onebox-booked"] }),
        });
        // She paid: the "time reply" test's window is over for her (does nothing for contacts that test never tagged).
        await closeTimeReply(svc, contactId, "paid");
        if (tr.ok) {
          await svc.from("onebox_leads")
            .update({ artist_notified_at: new Date().toISOString(), artist_notify_note: "onebox-booked tag added — GHL workflow notifies" })
            .eq("slug", slug).eq("phone", phone);
        } else {
          // Visible, not silent: the heal cron re-tries leads whose tag never landed.
          await svc.from("onebox_leads")
            .update({ artist_notify_note: `tag failed: HTTP ${tr.status} ${(await tr.text().catch(() => "")).slice(0, 120)}` })
            .eq("slug", slug).eq("phone", phone);
        }
      } catch (e) {
        // best effort — the appointment itself is already booked; the heal cron re-tries the tag
        await svc.from("onebox_leads")
          .update({ artist_notify_note: `tag failed: ${e instanceof Error ? e.message : "error"}`.slice(0, 300) })
          .eq("slug", slug).eq("phone", phone).then(() => {}, () => {});
      }
    })(),
  ]);

  /* She is on the calendar: an open "Paid but not booked" box for her is no
     longer true, whoever filed it (an earlier refused try, or a safety net
     whose call timed out while this one was still running). */
  if (bookedId && !needsReview) await resolvePaidNotBookedAlert(svc, slug, contactId, fullName).catch(() => {});

  /* "Add to my calendar" on the thank-you page (owner, 11/29/2026): a signed
     link to THIS appointment (no contact id in the browser). */
  const calToken = !isB2B && bookedId ? signCalToken(locationId, bookedId, slug) : null;
  /* One confirmation email to her (owner, 11/29/2026), after the response
     so it never slows the thank-you page. Only for a clean booking: when the
     team still has to fix the appointment, "confirmed" may not be true yet.
     The switch, funnel rules and one-per-appointment claim live inside. */
  if (!isB2B && bookedId && !needsReview) {
    waitUntil(sendBookingConfirmEmail(svc, { slug, locationId, appointmentId: bookedId })
      .then((r) => { if (!r.sent && r.why !== "switched_off") console.info("[onebox/book] confirmation email not sent:", r.why); })
      .catch((e) => console.error("[onebox/book] confirmation email failed:", e instanceof Error ? e.message : e)));
  }
  return NextResponse.json({ ok: true, appointmentId: aj.id ?? null, ...(calToken ? { cal: `/cal/a/${calToken}` } : {}) });
}

/* When the deposit was paid (owner, 10/29/2026: the deposit-ask test must
   tell a lead who paid right on the page from one who paid after texting
   the AI). First payment only — a retry of the same booking keeps it. */
async function stampPaid(svc: ReturnType<typeof createServiceClient>, slug: string, phone: string, bookedId: string | null, paidAtIso: string | null = null) {
  await svc
    .from("onebox_leads")
    .update({ paid_at: paidAtIso ?? new Date().toISOString() })
    .eq("slug", slug)
    .eq("phone", phone)
    .is("paid_at", null)
    .or(bookedId ? `ghl_appointment_id.is.null,ghl_appointment_id.eq.${bookedId}` : "ghl_appointment_id.is.null")
    .then(() => {}, () => {});
}

/* The server copy of the browser's Purchase (same event_id, so Meta keeps
   one). This endpoint is only called once the deposit has cleared. About 6
   in 10 deposits are paid later from the text link, in another browser with
   no Facebook cookie (audit 11/10/2026) — so the click id falls back to the
   one kept with the lead at survey time, and external_id (the lead's
   visitor id, also on its server Lead) ties the two events to one person. */
async function serverPurchase(
  svc: ReturnType<typeof createServiceClient>,
  req: NextRequest,
  body: Record<string, string>,
  a: { slug: string; phone: string; email: string; fullName: string; cfg: Record<string, string>; extras: { metaPixelId?: string; capiToken?: string } },
) {
  const pixelId = (a.cfg.metaPixelId || a.extras.metaPixelId || "").replace(/\D/g, "");
  const tokens = capiTokens(a.extras);
  const token = tokens[0] ?? "";
  const eventId = String(body.eventId ?? "");
  if (!pixelId || !token || !eventId) {
    await recordCapi(svc, {
      slug: a.slug, eventName: "Purchase", eventId, pixelId, phone: a.phone, ok: false,
      error: !pixelId ? "no pixel on funnel" : !token ? "no META_CAPI_TOKEN" : "no event id from browser",
    });
    return;
  }
  /* The lead's latest survey rows. The ad click id comes from the newest
     row that kept one — a later re-survey from another browser keeps only
     an fbp and must not hide it (review 11/10) — and external_id from that
     same row, so it equals the one on the server Lead that carried the
     click. `click` arrived with supabase/purchase-attribution.sql — read
     without it if that column isn't there yet. */
  type LeadClick = { visitor_id: string | null; click?: Record<string, string> | null };
  let rows: LeadClick[] = [];
  const q = await svc.from("onebox_leads").select("visitor_id, click")
    .eq("slug", a.slug).eq("phone", a.phone).order("created_at", { ascending: false }).limit(5);
  if (!q.error) rows = (q.data ?? []) as LeadClick[];
  else {
    const q2 = await svc.from("onebox_leads").select("visitor_id")
      .eq("slug", a.slug).eq("phone", a.phone).order("created_at", { ascending: false }).limit(5);
    rows = (q2.data ?? []) as LeadClick[];
  }
  const fbcRow = rows.find((r) => r.click?.fbc);
  const fbc = pickFbc(String(body.fbc ?? ""), fbcRow?.click?.fbc, null);
  const fbp = String(body.fbp ?? "").trim() || String(rows.find((r) => r.click?.fbp)?.click?.fbp ?? "");
  const ua = rows.find((r) => r.click?.ua)?.click?.ua;
  const amount = parseFloat(String(a.cfg.deposit ?? "").replace(/[^0-9.]/g, ""));
  const res = await sendCapiWithTokens({
    pixelId, eventName: "Purchase", eventId,
    eventSourceUrl: String(body.pageUrl ?? "") || undefined,
    value: Number.isFinite(amount) ? amount : undefined,
    currency: "USD",
    user: {
      email: a.email, phone: a.phone, fullName: a.fullName,
      fbp, fbc: fbc.fbc,
      clientIp: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
      userAgent: req.headers.get("user-agent") || ua || undefined,
      externalId: (fbcRow ?? rows.find((r) => r.visitor_id))?.visitor_id ?? null,
    },
  }, tokens).catch(() => ({ ok: false, error: "send threw" }));
  await recordCapi(svc, { slug: a.slug, eventName: "Purchase", eventId, pixelId, phone: a.phone, ok: res.ok, error: res.error, fbcSrc: fbc.src });
}
