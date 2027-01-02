import { clickFrom, firstAdFrom, partialSwitch } from "@/lib/partial-leads";
import { NextRequest, NextResponse } from "next/server";
import { trustArm } from "@/lib/trust-box";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { capiTokens, sendCapiWithTokens, recordCapi, pickFbc, fbclidOf } from "@/lib/meta-capi";
import { getSurveyFieldMap, fmtReservedTime } from "@/lib/onebox";
import { pushLeadToGhl, cleanTz } from "@/lib/ghl-push";
import { ingestRow } from "@/lib/direct-ingest";
import { runRepeatRestartForLead } from "@/lib/repeat-restart";
import { pushTag, runB2bAfterPush } from "@/lib/b2b-restart";
import { depAskEndedAt } from "@/lib/dep-ask";
import { timeReplyAtPick } from "@/lib/time-reply";
import { waitUntil } from "@vercel/functions";

// Never serve cached fetches: Supabase rows and GHL availability must be live.
export const fetchCache = "force-no-store";
// The repeat-sign-up restart runs after the reply (waitUntil) and may take ~10-20 s.
export const maxDuration = 60;

// Public endpoint: a one-box funnel's completed survey lands here. We
// upsert the contact into the client's GHL sub-account via the
// marketplace app (dedupe by phone) and tag it "onebox-survey" so
// workflows can trigger on it. The lead is also stored in onebox_leads
// so nothing is lost if GHL is briefly unreachable.
export async function POST(req: NextRequest) {
  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }

  const slug = String(body.slug ?? "").slice(0, 100);
  const fullName = String(body.full_name ?? "").trim().slice(0, 200);
  const phone = String(body.phone ?? "").trim().slice(0, 40);
  const email = String(body.email ?? "").trim().slice(0, 200);
  // "partial" = fired the moment a valid phone exists, so a lead who quits
  // before the email step is still captured in GHL. The later "complete"
  // call upserts the same contact (deduped by phone) with full answers.
  const stage = String(body.stage ?? "");
  const partial = stage === "partial";
  // 'slot': the lead chose a time on the calendar. Recorded so the team
  // can see who reached the deposit step but never paid.
  if (stage === "slot") {
    if (!slug || !phone) return NextResponse.json({ ok: false, error: "missing fields" }, { status: 400 });
    const slotIso = String(body.slotIso ?? "").slice(0, 40);
    const svcSlot = createServiceClient();
    const [, { data: slotClient }, { data: slotLead }, depEndedAt] = await Promise.all([
      svcSlot
        .from("onebox_leads")
        .update({ picked_time_at: new Date().toISOString(), slot_iso: slotIso })
        .eq("slug", slug)
        .eq("phone", phone)
        /* Never on a row she already PAID for (owner, 11/23/2026, Raini
           Dreier): she paid + was booked for 11:00, came back and only
           looked at 12:00 without paying. Writing 12:00 onto the paid row
           made the paid-booking net say "paid for 12:00, booked at another
           time". A new paid time is booked by /api/onebox/book itself. */
        .is("paid_at", null)
        .or("ghl_status.is.null,ghl_status.not.in.(booked,paid,paid-not-booked,paid-followup)")
        .then((r) => r),
      svcSlot.from("onebox_clients").select("location_id, status, extras").eq("slug", slug).single(),
      svcSlot
        .from("onebox_leads")
        .select("id, ghl_contact_id, full_name, answers")
        .eq("slug", slug)
        .eq("phone", phone)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      // A failed read keeps the split off: the normal conversation is the safe side.
      depAskEndedAt(svcSlot).catch(() => "unknown"),
    ]);
    /* Until now GHL only learned about a slot AFTER the deposit cleared, so
       a lead who picked a time but never paid looked exactly like one who
       only filled the survey — the follow-up AI could not name her slot or
       branch on it (fleet scan 2026-09-12: 0 of 124 engaged-never-asked
       leads paid). Tag the contact and fill "CC - Reserved Appointment
       Time" the moment the time is chosen; the paid path overwrites the
       same field later. B2B has no deposit step, so nothing to mark. */
    const slotExtras = (slotClient?.extras ?? {}) as { template?: string };
    const slotDisqualified = Boolean((slotLead?.answers as { disqualified?: boolean } | null)?.disqualified);
    if (slotClient && slotClient.status !== "draft" && slotClient.status !== "offboarded" && slotExtras.template !== "b2b" && !slotDisqualified && slotIso) {
      try {
        const loc = slotClient.location_id as string;
        const tok = await getAppLocationToken(loc);
        if (!tok.token) throw new Error(tok.error ?? "no location token");
        const H = {
          Authorization: `Bearer ${tok.token}`,
          Version: "2021-07-28",
          "Content-Type": "application/json",
          Accept: "application/json",
        };
        let contactId = String(slotLead?.ghl_contact_id ?? "");
        if (!contactId) {
          // The survey upsert is what normally sets it; if that call was
          // still in flight (or failed), the same phone-deduped upsert
          // finds or creates the contact.
          const nm = String(slotLead?.full_name ?? body.full_name ?? "").trim();
          const [fn, ...ln] = nm.split(/\s+/);
          const up = await fetch("https://services.leadconnectorhq.com/contacts/upsert", {
            method: "POST", headers: H,
            body: JSON.stringify({ locationId: loc, firstName: fn, lastName: ln.join(" "), name: nm, phone, source: "One-Box Funnel", ...(cleanTz(body.tz) ? { timezone: cleanTz(body.tz) } : {}) }),
          });
          const uj = (await up.json()) as { contact?: { id?: string } };
          contactId = String(uj.contact?.id ?? "");
        }
        if (contactId) {
          /* Time-reply test (owner, 12/06/2026): on her FIRST pick in a studio
             on the test's list, a coin tag ("time-reply-new" / "time-reply-same")
             goes on with "onebox-picked-time" — the survey's check reads it when
             she answers the first text. Read BEFORE the tags below go on: an
             existing "onebox-picked-time" is how a later pick is told apart.
             Off, not on the list, or any doubt → null (today's reply). */
          const [fieldMap, timeReplyTag] = await Promise.all([
            getSurveyFieldMap(loc, tok.token),
            timeReplyAtPick(svcSlot, {
              slug, locationId: loc, contactId, phone, leadId: (slotLead?.id as number | undefined) ?? null,
              extras: slotClient.extras as Record<string, unknown> | null, token: tok.token, disqualified: slotDisqualified,
            }),
          ]);
          /* Deposit-ask test (owner, 10/28/2026): "dep-ask-b" pickers go
             straight to "confirm your time + reservation link" in the slay
             CloseBot flow; "dep-ask-a" keeps today's conversation. Split on
             the phone's last digit so a re-pick stays on the same side. */
          const depArm = Number(phone.replace(/\D/g, "").slice(-1)) % 2 === 1 ? "b" : "a";
          // Test ended (lib/dep-ask depAskEndedAt): no split tag, everyone stays on the normal chat.
          const depOn = !depEndedAt;
          await Promise.all([
            // Additive endpoint — tags in a PUT body replace the whole list.
            fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/tags`, {
              method: "POST", headers: H, body: JSON.stringify({ tags: ["onebox-picked-time", ...(depOn ? [`dep-ask-${depArm}`] : []), ...(timeReplyTag ? [timeReplyTag] : [])] }),
            }),
            depOn && slotLead?.id
              ? svcSlot
                  .from("onebox_leads")
                  // depAskAt = the first pick (the start of the AI's window for the readout).
                  .update({ answers: { ...((slotLead.answers as Record<string, unknown> | null) ?? {}), depAsk: depArm, depAskAt: String((slotLead.answers as Record<string, unknown> | null)?.depAskAt ?? "") || new Date().toISOString() } })
                  .eq("id", slotLead.id)
                  .then((r) => r)
              : Promise.resolve(),
            fieldMap.reserved_time
              ? fetch(`https://services.leadconnectorhq.com/contacts/${contactId}`, {
                  method: "PUT", headers: H,
                  body: JSON.stringify({ customFields: [{ id: fieldMap.reserved_time, value: fmtReservedTime(slotIso) }] }),
                })
              : Promise.resolve(),
          ]);
        }
      } catch (e) {
        // Best effort: the lead row already records the pick either way.
        console.error("[onebox/submit] slot tag failed:", e instanceof Error ? e.message : e);
      }
    }
    return NextResponse.json({ ok: true });
  }
  // Split-test attribution, passed through by the funnel page.
  const expIdRaw = String(body.experimentId ?? "").replace(/\D/g, "");
  const expId = expIdRaw ? Number(expIdRaw) : null;
  const variantKey = String(body.variantKey ?? "").slice(0, 12) || null;
  const visitorId = String(body.visitorId ?? "").slice(0, 64) || null;
  if (!slug || !fullName || !phone) {
    return NextResponse.json({ ok: false, error: "missing fields" }, { status: 400 });
  }

  const svc = createServiceClient();
  const { data: client } = await svc
    .from("onebox_clients")
    .select("slug, client_name, location_id, status, config, extras")
    .eq("slug", slug)
    .single();
  if (!client || client.status === "draft" || client.status === "offboarded") {
    return NextResponse.json({ ok: false, error: "unknown funnel" }, { status: 404 });
  }
  const locationId = client.location_id as string;
  /* B2B (agency artist-acquisition) funnel: different questions, its own
     tag, contact fields addressed by id from extras.b2b.fieldMap, and no
     disqualify rules — the agency's own workflows do the routing. */
  const extras = (client.extras ?? {}) as { template?: string; b2b?: { tag?: string; fieldMap?: Record<string, string> }; leadTag?: string };
  const isB2B = extras.template === "b2b";

  const answers: Record<string, string> = isB2B
    ? {
        area: String(body.area ?? ""),
        spots: String(body.spots ?? ""),
        weekly: String(body.weekly ?? ""),
        start: String(body.start ?? ""),
        exp: String(body.exp ?? ""),
        rev: String(body.rev ?? ""),
        want: String(body.want ?? ""),
        edge: String(body.edge ?? "").slice(0, 1500),
        utm_ad: String(body.utm_ad ?? "").slice(0, 200),
        utm_adset: String(body.utm_adset ?? "").slice(0, 200),
        /* Pay-per-appointment variant (2026-09-17); empty on the standard
           application and then skipped by the field/note writers. */
        services: String(body.services ?? "").slice(0, 300),
        browprice: String(body.browprice ?? "").replace(/[^0-9]/g, "").slice(0, 6),
        browflex: String(body.browflex ?? "").slice(0, 80),
        // Lip blush qualifies too since 2026-09-23 (same under-$400 rule).
        lipprice: String(body.lipprice ?? "").replace(/[^0-9]/g, "").slice(0, 6),
        lipflex: String(body.lipflex ?? "").slice(0, 80),
        instagram: String(body.instagram ?? "").slice(0, 200),
        reviews: String(body.reviews ?? "").slice(0, 80),
        program: String(body.program ?? "").slice(0, 20),
        // New first page (quickStart): which call she was sent to. Empty on every other page.
        path: String(body.path ?? "").slice(0, 30),
        // "$20 a day for ads?" (INBOX 493-495): only asked when she books inside the form.
        ...(body.budget === "yes" || body.budget === "no" ? { budget: body.budget as string } : {}),
      }
    : {
        area: String(body.area ?? ""),
        had_pmu: String(body.had_pmu ?? ""),
        age: String(body.age ?? ""),
        commutable: String(body.commutable ?? ""),
        seriousness: String(body.seriousness ?? ""),
        aftercare_kit: String(body.aftercare_kit ?? ""),
      };
  /* The template survey's two "Disqualify after submit" rules (decoded
     from the original GHL survey's logic): not commutable, or seriousness
     0-2. Disqualified leads still land in GHL with fields + note, but
     never get the onebox-survey tag - the survey workflows must not fire
     for them (the GHL-side triggers filter on "Disqualified is false"). */
  if (!isB2B) {
    /* Novel custom-survey questions (per-client surveys, engine v77+)
       arrive as extra slug-keyed body fields; keep up to 10 so their
       answers land in the stored lead and the contact note instead of
       vanishing. */
    const RESERVED = new Set(["firstAdUrl", "firstAdAt", "stage", "slug", "experimentId", "variantKey", "eventId", "fbp", "fbc", "pageUrl", "surveyId", "locationId", "full_name", "phone", "email", "area", "had_pmu", "age", "commutable", "seriousness", "aftercare_kit", "source", "slotIso"]);
    let extra = 0;
    for (const [bk, bv] of Object.entries(body as Record<string, unknown>)) {
      if (extra >= 10) break;
      if (typeof bv !== "string" || !bv.trim() || RESERVED.has(bk) || !/^[a-z0-9_]{1,28}$/.test(bk)) continue;
      answers[bk] = bv.trim().slice(0, 200);
      extra++;
    }
    /* Price test group (12/13/2026): the loop above only keeps lowercase
       keys, so "priceGrp" was dropped and the Funnels readout showed 0. */
    const pg = String((body as Record<string, unknown>).priceGrp ?? "");
    if (/^[ABC]$/.test(pg) && (answers.price === "a" || answers.price === "p" || answers.price === "k" || answers.price === "n")) answers.priceGrp = pg;
    /* Trust box test (lib/trust-box): kept on its own so the 10-extra cap
       above can never drop it, and only when it matches her phone. */
    delete answers.trust;
    const tr = String((body as Record<string, unknown>).trust ?? "");
    if ((tr === "a" || tr === "b") && tr === trustArm(phone)) answers.trust = tr;
  }
  const disqualified = !isB2B && (answers.commutable === "No" || answers.seriousness === "0-2");
  const surveyTag = isB2B ? (extras.b2b?.tag || "b2b-onebox-survey") : "onebox-survey";

  const { data: leadRow } = partial
    ? { data: null }
    : await svc
        .from("onebox_leads")
        .insert({
          slug, location_id: locationId, full_name: fullName, phone,
          answers: { ...answers, email, ...(disqualified ? { disqualified: true } : {}) },
          experiment_id: expId, variant_key: variantKey, visitor_id: visitorId,
        })
        .select("id")
        .single();

  // Create/upsert the contact in GHL so automations fire. Extracted to
  // src/lib/ghl-push.ts so the ghl-retry cron can re-run failed pushes.
  /* Short-survey arm (shortq2 = b, Oct 13): the commutable question isn't
     asked, so the lead can't be distance-disqualified. GHL's Commutable
     field gets "Yes" so the survey workflow runs exactly as for a
     qualified lead; the stored lead keeps "" and the contact note says
     "not asked", so nobody mistakes it for an answer. */
  const commuteNotAsked = !isB2B && !answers.commutable && answers.shortq2 === "b";
  const ghlAnswers = commuteNotAsked ? { ...answers, commutable: "Yes" } : answers;
  const push = await pushLeadToGhl({
    locationId, fullName, phone, email, answers: ghlAnswers,
    isB2B, b2bFieldMap: extras.b2b?.fieldMap, surveyTag: pushTag(surveyTag, answers.budget),
    withTag: true, partial, disqualified,
    timezone: cleanTz(body.tz),
    // The artist page never waits for this answer, so the server may.
    wait429: isB2B,
  });
  const contactId = push.contactId;
  const ghlStatus = contactId ? "created" : "failed";
  /* Phone-step lead (owner 12/18/2026, Task 135): keep a copy so a lead who
     leaves before the email step (and maybe pays later in the AI chat) still
     reaches the dashboard. Only while the "save" switch is on; best effort —
     it must never cost the lead. src/lib/partial-leads.ts */
  if (partial && !isB2B) {
    try {
      const sw = await partialSwitch(svc);
      if (sw.save) {
        const pageUrl = String(body.pageUrl ?? "");
        const click = clickFrom(pageUrl, pickFbc(String(body.fbc ?? ""), "", pageUrl).fbc ?? "", String(body.fbp ?? "").trim(), fbclidOf(pageUrl) ?? "", req.headers.get("user-agent") ?? "");
        if (!/^\d{6,}$/.test(click.utm_content ?? "")) Object.assign(click, firstAdFrom(body.firstAdUrl, body.firstAdAt));
        const r = await svc.from("onebox_partial_leads").insert({
          slug, location_id: locationId, full_name: fullName, phone,
          answers: { ...answers, ...(disqualified ? { disqualified: true } : {}) }, click, ghl_contact_id: contactId ?? null,
        });
        if (r.error) console.error("[onebox/submit] partial save failed:", r.error.message);
      }
    } catch (e) { console.error("[onebox/submit] partial save failed:", e instanceof Error ? e.message : e); }
  }
  /* Second studio on the same account (extras.leadTag): its own tag, so GHL
     puts these leads in their own pipeline stage (also our /ppa page: its
     artists get their own label). Added on top, never instead
     of the survey tag: every follow-up still runs as for the first studio. */
  const leadTag = String(extras.leadTag ?? "").trim();
  if (contactId && leadTag) {
    const tok = await getAppLocationToken(locationId).catch(() => ({ token: undefined as string | undefined }));
    if (tok.token) {
      await fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/tags`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ tags: [leadTag] }),
      }).then((r) => { if (!r.ok) console.error("[onebox/submit] lead tag failed:", r.status); }, (e) => console.error("[onebox/submit] lead tag failed:", e));
    }
  }
  if (push.error) console.error("[onebox/submit] GHL upsert failed:", push.error);

  /* Ad click data, kept with the lead (owner 11/10/2026): about 6 in 10
     deposits are paid later from the text link, in another browser that
     has no Facebook cookie. The server Purchase then sends this click id,
     so Meta can still credit the ad. Own column, never in `answers` (that
     can be re-pushed to the GHL contact). Separate best-effort write: a
     missing column must never cost the lead. */
  const clickIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  const clickUa = (req.headers.get("user-agent") ?? "").slice(0, 400);
  const pageUrl = String(body.pageUrl ?? "");
  const leadFbc = pickFbc(String(body.fbc ?? ""), "", pageUrl);
  if (leadRow?.id && !isB2B) {
    const click: Record<string, string> = {};
    if (leadFbc.fbc) click.fbc = leadFbc.fbc.slice(0, 600);
    const fbp = String(body.fbp ?? "").trim().slice(0, 200);
    if (fbp) click.fbp = fbp;
    const fbclid = fbclidOf(pageUrl);
    if (fbclid) click.fbclid = fbclid;
    /* Which ad: utm_* and the usual ad-id params, if the ad's URL carries them. */
    try {
      const u = new URL(pageUrl);
      let n = 0;
      for (const [k, v] of u.searchParams) {
        if (n >= 15) break;
        if (/^(utm_[a-z]+|h_ad_id|ad_id|adset_id|campaign_id|ad_name|adset_name|campaign_name|placement|site_source_name)$/i.test(k) && v) {
          click[k.toLowerCase()] = v.slice(0, 200); n++;
        }
      }
      click.page = (u.origin + u.pathname).slice(0, 300);
    } catch { /* no usable page URL */ }
    /* The browser's user agent (a server-only website event needs one);
       no IP kept — Meta gets the IP of the request that sends the event. */
    if (clickUa) click.ua = clickUa;
    /* Came back through a non-ad link: keep her first ad click too (Task 135b). */
    if (!/^\d{6,}$/.test(click.utm_content ?? "")) Object.assign(click, firstAdFrom(body.firstAdUrl, body.firstAdAt));
    click.at = new Date().toISOString();
    await svc.from("onebox_leads").update({ click }).eq("id", leadRow.id).then(
      (r) => { if (r.error) console.error("[onebox/submit] click save failed:", r.error.message); },
      () => {},
    );
  }

  if (leadRow?.id) {
    await svc
      .from("onebox_leads")
      .update({
        ghl_status: ghlStatus, ghl_contact_id: contactId,
        ...(push.error ? { answers: { ...answers, email, ...(disqualified ? { disqualified: true } : {}), ghl_error: push.error } } : {}),
      })
      .eq("id", leadRow.id);
  }

  // Feed the LEADS pipeline the sheet path never sees. The original GHL
  // funnels write every lead to the leads sheet via the workflow's Make
  // webhook; one-box submissions bypass that entirely, so from a cutover on
  // the client silently vanished from the Leads tab (Modern Artistry,
  // Aug 19–27: 35 leads in GHL, zero on the dashboard). ingestRow shapes the
  // row exactly like a sheet row (dedupe fingerprints included) and the
  // stable external id makes retried submissions idempotent. B2B goes
  // through the agency's own pipeline; partials are half-leads — skip both.
  if (!partial && !isB2B) {
    const cfg = (client.config ?? {}) as Record<string, string>;
    // File the row under the name the dashboard knows the client by (Clients
    // Master "Business Name"), not the funnel's display name: Fine Arts'
    // funnel says "Fine Arts Permanent Cosmetics, LLC", the sheet says "Fine
    // Arts Permanent Makeup", and 39 leads vanished from Performance (10/19).
    const biz = (await dashboardBusinessName(svc, [String(client.client_name ?? ""), String(cfg.biz ?? "")])) || String(cfg.biz ?? "").trim();
    if (biz) {
      const r = await ingestRow("leads_master", {
        full_name: fullName,
        phone,
        email,
        business_name: biz,
        date: new Date().toISOString(),
        external_id: leadRow?.id ? `onebox:${leadRow.id}` : undefined,
      }).catch((e) => ({ ok: false, error: e instanceof Error ? e.message : "ingest failed" }));
      if (!r.ok) console.error("[onebox/submit] leads ingest failed:", "error" in r ? r.error : r);
    }
  }

  // Server-side Lead: the browser pixel already fired this with the same
  // event_id, so Meta keeps one and gains the events blockers ate.
  // B2B: the agency's own GHL workflow sends the Lead CAPI (same as the
  // original funnel's survey trigger) — sending here would double count.
  if (!partial && !isB2B) {
    const cfg = (client.config ?? {}) as Record<string, string>;
    const ex = (client.extras ?? {}) as { metaPixelId?: string; capiToken?: string };
    const pixelId = (cfg.metaPixelId || ex.metaPixelId || "").replace(/\D/g, "");
    const tokens = capiTokens(ex);
    const token = tokens[0] ?? "";
    const eventId = String(body.eventId ?? "");
    if (pixelId && token && eventId) {
      const res = await sendCapiWithTokens({
        pixelId, eventName: "Lead", eventId,
        eventSourceUrl: String(body.pageUrl ?? "") || undefined,
        user: {
          email, phone, fullName,
          fbp: String(body.fbp ?? ""), fbc: leadFbc.fbc,
          clientIp: clickIp || undefined,
          userAgent: clickUa || undefined,
          externalId: visitorId,
        },
      }, tokens);
      await recordCapi(svc, { slug, eventName: "Lead", eventId, pixelId, phone, ok: res.ok, error: res.error, fbcSrc: leadFbc.src });
    } else {
      await recordCapi(svc, {
        slug, eventName: "Lead", eventId, pixelId, phone, ok: false,
        error: !pixelId ? "no pixel on funnel" : !token ? "no META_CAPI_TOKEN" : "no event id from browser",
      });
    }
  }

  /* Repeat sign-up (owner, 11/22/2026): she already has the survey tag from
     an earlier form, so adding it again started nothing and she got no text.
     Restart the survey (rules + switch in lib/repeat-restart). Off the
     lead's clock and after everything above: it reads GHL a few times. */
  if (leadRow?.id && contactId && !isB2B && !disqualified) {
    waitUntil(runRepeatRestartForLead(svc, { locationId, contactId, newLeadId: leadRow.id, surveyTag }).then(() => {}, () => {}));
  }

  /* Artist page: her own Quick Start link (filled or emptied), and the
     messages start again when she answers a second time. */
  if (contactId && isB2B && answers.path) {
    waitUntil(runB2bAfterPush(svc, { locationId, contactId, slug, path: answers.path, surveyTag, budget: answers.budget, newLeadId: partial ? null : (leadRow?.id ?? null) }));
  }

  return NextResponse.json({ ok: true, ghl: ghlStatus });
}

/* The Clients Master "Business Name" matching any of the given names
   (letters and digits only, so a dropped "." or "," after a rename still
   matches), Live/Paused rows only; "" when none matches. */
async function dashboardBusinessName(svc: ReturnType<typeof createServiceClient>, names: string[]): Promise<string> {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const want = new Set(names.map(key).filter(Boolean));
  if (!want.size) return "";
  const { data } = await svc.from("clients_master").select("data").in("data->>col_1", ["Live", "Paused", "live", "paused"]);
  for (const r of data ?? []) {
    const d = (r as { data: Record<string, unknown> }).data ?? {};
    const biz = String(d["Business Name"] ?? "").trim();
    if (biz && want.has(key(biz))) return biz;
  }
  return "";
}
