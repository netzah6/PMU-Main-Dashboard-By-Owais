import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { resolveClientLocation } from "@/lib/agent-exec";
import { fileOrAppendAlert, filePaidNotBookedAlert, ghlContactUrl, paidCardOnBoard, resolvePaidNotBookedAlert } from "@/lib/alerts";
import { REMOVED_TAG, removedHoldTime } from "@/lib/ai-hold-cleanup";
import { everBookedSincePick, lookBeforePaidBooking } from "@/lib/paid-booking";
import { locationTimezone, wallToIso } from "@/lib/onebox";
import { closeTimeReply } from "@/lib/time-reply";

// ── Paid-deposit safety net (owner, 2026-10-11) ──────────────────────────────
// A Fanbasis payment reaches the client's GHL through the "FanBasis to GHL
// workflow" (find contact by email → tag "fanbasis buyer" → …). About 1 in 10
// times since mid-September the payment reached our Deposits sheet but the
// contact never got the tag — Savannah Stidham (Eye Select Beauty) paid, and
// her appointment was marked INVALID 10 minutes later. Every 10 minutes this
// checks each new deposit: if the payer's contact has neither "fanbasis
// buyer" nor "deposit collected", it adds "fanbasis buyer" — the same tag the
// workflow adds — so the normal paid flow runs (confirms the appointment,
// moves the stage, AI off). Each payment is handled once and lands on the
// Alerts board so the team sees it happened.

type Svc = SupabaseClient;
const GHL = "https://services.leadconnectorhq.com";
const PAID_TAGS = ["fanbasis buyer", "deposit collected"];
const GRACE_MS = 15 * 60_000;          // let the normal flow finish first
const NOT_FOUND_GIVE_UP_MS = 3 * 3600_000;

const normBiz = (s: unknown) => String(s ?? "").toLowerCase().replace(/\b(llc|inc|co)\b/g, "").replace(/[^a-z0-9]+/g, "");
/** For matching a payment to a client only (not for the check keys): the
 *  GHL account is often named "<studio> - ad account", and the payment then
 *  carries that name while our client list has the plain studio name
 *  (Nu You Spa By Vicky Le, 12/13/2026). Same studio, so the ending is
 *  dropped on both sides — an exact match still, never a guess. */
export const bizMatchKey = (s: unknown) => normBiz(s).replace(/adaccount$/, "");
function depositDay(v: unknown): number {
  const m = String(v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // sheet dates are DD/MM/YYYY
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : 0;
}

const usDate = (v: unknown) => { const m = String(v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[2].padStart(2, "0")}/${m[1].padStart(2, "0")}/${m[3]}` : String(v ?? ""); };
const normName = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
type GContact = { id: string; phone?: string | null; tags?: string[]; firstName?: string; lastName?: string; contactName?: string; dateAdded?: string };
const isPaid = (c: GContact) => (c.tags ?? []).some((t) => PAID_TAGS.includes(t.toLowerCase()));

/* Which contact the payment belongs to (owner 10/25/2026: Andrea, Yvette,
   Marita paid with an email that wasn't on their lead — GHL filed each
   payment on a blank new contact with no phone, the real lead with the
   appointment never got "paid", so no confirmation or reminders).
   Only a contact WITH a phone counts as the lead: first by email, else the
   one recent lead with exactly her name. */
export async function findPaidTarget(H: Record<string, string>, loc: string, email: string, name: string): Promise<
  { kind: "ok" | "tag"; contact: GContact; byName: boolean } | { kind: "none" } | { kind: "ambiguous"; candidates: GContact[] }> {
  const search = async (body: Record<string, unknown>) => {
    const r = await fetch(`${GHL}/contacts/search`, { method: "POST", headers: H, body: JSON.stringify({ locationId: loc, pageLimit: 20, ...body }) });
    if (!r.ok) throw new Error(`search HTTP ${r.status}`);
    return ((await r.json()) as { contacts?: GContact[] }).contacts ?? [];
  };
  const emailHits = await search({ filters: [{ field: "email", operator: "eq", value: email }] });
  const byEmail = emailHits.filter((c) => c.phone);
  if (byEmail.length) { const paid = byEmail.find(isPaid); return { kind: paid ? "ok" : "tag", contact: paid ?? byEmail[0], byName: false }; }
  const want = normName(name);
  const byConfirm = () => findConfirmedAtPayment(H, loc, emailHits, want, search);
  if (!want || !want.includes(" ")) return (await byConfirm()) ?? { kind: "none" };
  const named = (await search({ query: name })).filter((c) => c.phone && normName(c.contactName ?? `${c.firstName ?? ""} ${c.lastName ?? ""}`) === want);
  // Recent leads first (60 days). An older lead counts only when she is the
  // ONE lead with that name in the last year (owner 10/30/2026: Jennifer
  // Winstanley, a 07/28 lead, paid in October with a different email).
  const recent = named.filter((c) => Date.parse(c.dateAdded ?? "") >= Date.now() - 60 * 86_400_000);
  const yearOld = named.filter((c) => Date.parse(c.dateAdded ?? "") >= Date.now() - 365 * 86_400_000);
  const same = recent.length ? recent : yearOld.length === 1 ? yearOld : [];
  if (!same.length) {
    if (yearOld.length > 1) return { kind: "ambiguous", candidates: yearOld };
    return (await byConfirm()) ?? { kind: "none" };
  }
  const paid = same.find(isPaid);
  if (paid) return { kind: "ok", contact: paid, byName: true };
  if (same.length > 1) return { kind: "ambiguous", candidates: same };
  return { kind: "tag", contact: same[0], byName: true };
}

/* Paid through a link, under another name and email (owner 11/23/2026:
   Destiney "To" paid Archery Brow Bar; her lead is "Destiney Snaer", phone
   only. Sherrie Marnoff at VSB the same week). The payment confirmed her
   appointment right away, but GHL filed the payment on a new email-only
   contact, so neither the email nor the full name led to her lead and a
   false "can't be found" alert went up.
   Proof used here: the email-only contact GHL made for the payment tells WHEN
   she paid. Her lead is the ONE contact with a phone, the same first name,
   and an appointment that turned confirmed within 20 minutes of that. No tag
   is added: the appointment is already confirmed, so the paid flow ran, and
   a second "fanbasis buyer" could send her a second confirmation text. */
const CONFIRM_WINDOW_MS = 20 * 60_000;
async function findConfirmedAtPayment(H: Record<string, string>, loc: string, emailHits: GContact[], want: string,
  search: (body: Record<string, unknown>) => Promise<GContact[]>): Promise<{ kind: "ok"; contact: GContact; byName: boolean } | null> {
  const payer = emailHits.filter((c) => !c.phone && c.dateAdded).sort((a, b) => Date.parse(b.dateAdded!) - Date.parse(a.dateAdded!))[0];
  const first = want.split(" ")[0];
  if (!payer || !first || first.length < 3) return null;
  const paidMs = Date.parse(payer.dateAdded!);
  if (!Number.isFinite(paidMs)) return null;
  const firstOf = (c: GContact) => normName(c.firstName || c.contactName || "").split(" ")[0];
  const candidates = (await search({ query: first })).filter((c) => c.phone && c.id !== payer.id && firstOf(c) === first).slice(0, 10);
  if (!candidates.length) return null;
  const tz = await locationTimezone(loc, H.Authorization.replace(/^Bearer /, ""));
  if (!tz) return null;
  const hits: GContact[] = [];
  for (const c of candidates) {
    const ar = await fetch(`${GHL}/contacts/${encodeURIComponent(c.id)}/appointments`, { headers: H });
    if (!ar.ok) return null; // a failed read never guesses
    const events = ((await ar.json()) as { events?: Array<Record<string, unknown>> }).events ?? [];
    const near = events.some((e) => {
      if (e.deleted === true) return false;
      if (!["confirmed", "showed"].includes(String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase())) return false;
      // Appointment times come back as the studio's wall clock.
      const at = Date.parse(wallToIso(String(e.dateUpdated ?? ""), tz));
      return Number.isFinite(at) && Math.abs(at - paidMs) <= CONFIRM_WINDOW_MS;
    });
    if (near) hits.push(c);
  }
  return hits.length === 1 ? { kind: "ok", contact: hits[0], byName: true } : null;
}

/* Close a paid-deposit box once the work is visibly done (owner 11/05/2026:
   "it's supposed to disappear right after the client got the confirmation").
   Done = a LIVE read of her contact shows a paid tag AND a confirmed
   appointment. A failed read, or a lead we still can't name, leaves it open. */
export async function resolvePaidAlerts(svc: Svc): Promise<number> {
  const { data: open } = await svc.from("alerts").select("id, source_key, meta")
    .eq("type", "paid_not_synced").eq("status", "open").order("created_at", { ascending: true }).limit(25);
  let resolved = 0;
  for (const a of (open ?? []) as Array<{ id: string; source_key: string; meta: { location_id?: string; contact_id?: string } | null }>) {
    try {
      let loc = String(a.meta?.location_id ?? ""), cid = String(a.meta?.contact_id ?? "");
      if (!cid) {
        // "can't be found" boxes: a later run (or a person) may have matched her since.
        const key = a.source_key.replace(/^paid-(notfound|healed):/, "");
        const { data: chk } = await svc.from("paid_tag_checks").select("location_id, contact_id").eq("key", key).maybeSingle();
        const c = chk as { location_id: string | null; contact_id: string | null } | null;
        cid = String(c?.contact_id ?? ""); loc = loc || String(c?.location_id ?? "");
      }
      if (!loc || !cid) continue;
      const tok = await getAppLocationToken(loc);
      if (!tok.token) continue;
      const H = { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json" };
      const cr = await fetch(`${GHL}/contacts/${encodeURIComponent(cid)}`, { headers: H });
      if (!cr.ok) continue;
      const contact = ((await cr.json()) as { contact?: GContact }).contact;
      if (!contact || !isPaid(contact)) continue;
      const ar = await fetch(`${GHL}/contacts/${encodeURIComponent(cid)}/appointments`, { headers: H });
      if (!ar.ok) continue;
      const events = ((await ar.json()) as { events?: Array<Record<string, unknown>> }).events ?? [];
      const confirmed = events.some((e) => e.deleted !== true
        && ["confirmed", "showed"].includes(String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase()));
      if (!confirmed) continue;
      const { error } = await svc.from("alerts")
        .update({ status: "resolved", resolved_by: "system (paid tag on, appointment confirmed)", resolved_at: new Date().toISOString() })
        .eq("id", a.id).eq("status", "open");
      if (!error) resolved++;
    } catch { /* one bad read never stops the rest */ }
  }
  return resolved;
}

/* Paid but never booked (owner, 11/07/2026): the one-box creates the GHL
   appointment from the BROWSER, the moment the checkout reports the deposit
   cleared (OB_ONPAID). When that callback never runs — tab closed, wallet
   redirect, checkout script hiccup — the payment still reaches GHL through
   the Fanbasis webhook (tag "fanbasis buyer"), but no appointment exists, so
   the artist gets no notification and the lead no confirmation or reminders
   (first seen on a Shape-and-Shade lead who picked 11/16 10 AM). Server-side
   fallback: a paid contact whose one-box lead holds a picked time with no
   appointment gets booked through the same /api/onebox/book call the browser
   makes, so every automation fires exactly as it should have.

   11/17/2026 (Alicia Bailey, BeautyPros: paid at 11:13 PM, no appointment for
   10 hours). This fallback had never booked anyone, for three reasons, all
   closed here:
   1. It called the booking step on the cron's own host, which Vercel keeps
      behind a sign-in wall (see lib/self-origin) — the caller now passes the
      public address.
   2. It tried once per payment and kept a failure only in the cron's HTTP
      answer. Now every run looks again while her lead is still unbooked, and
      a failed try marks the lead "paid-not-booked" — which hands it to the
      30-minute retry (ghl-retry healPaidLeads, a direct GHL booking that
      needs no call to ourselves) — and files a "Paid but not booked" card.
   3. It never looked at her calendar first. /api/onebox/book treats the time
      it is given as the lead's latest wish and cancels other fresh
      appointments, which is right from her browser and wrong hours later:
      lookBeforePaidBooking leaves a time the artist set alone and sends
      anything unclear to a person.

   Division of work, so the two nets never book the same lead at once: this
   one owns leads the system has not yet marked paid; the 30-minute retry
   owns the paid statuses. */
type UnbookedLead = { id: number; slug: string; full_name: string | null; phone: string | null; answers: { email?: string; tz?: string } | null; slot_iso: string; ghl_status: string | null; ghl_appointment_id: string | null; picked_time_at: string | null; created_at: string };
type BookTry =
  | { kind: "none" }
  | { kind: "booked"; slot: string; slug: string; /** an appointment already sat at her time: reused, not created */ reused?: boolean }
  | { kind: "left"; lead: UnbookedLead; note: string }
  | { kind: "person"; lead: UnbookedLead; note: string; otherTime?: boolean; /** her lead sits under another contact than the paying one */ contactId?: string }
  | { kind: "failed"; lead: Pick<UnbookedLead, "slug" | "slot_iso"> | null; error: string; /** nothing will retry this one */ once?: boolean };
// Statuses the 30-minute retry owns (ghl-retry healPaidLeads).
const RETRY_OWNS = new Set(["paid", "paid-not-booked", "paid-followup"]);

async function postBook(origin: string, body: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await fetch(`${origin}/api/onebox/book`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, via: "heal" }), // "heal": the booking step skips its browser-only Purchase
      redirect: "manual", signal: AbortSignal.timeout(25_000),
    });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: unknown; message?: unknown } | null;
    if (j?.ok === true) return { ok: true };
    // Our route answers { ok:false, error:"…" }; Vercel's wall answers { error: { message }, message }.
    const why = typeof j?.error === "string" ? j.error : typeof j?.message === "string" ? j.message : "";
    return { ok: false, error: `the booking step answered HTTP ${r.status}${why ? ` (${why.slice(0, 120)})` : ""}` };
  } catch (e) {
    return { ok: false, error: `the booking step could not be reached (${e instanceof Error ? e.message.slice(0, 100) : "fetch failed"})` };
  }
}

// At most this many live looks + booking calls per run; the rest wait 10 minutes.
// Worst case 4 x (4 GHL reads of 8 s + a 25 s booking call) stays inside the cron's 300 s.
const MAX_TRIES_PER_RUN = 4;

/* She paid with an e-mail that is not on her lead and GHL filed the payment
   on a second contact that also has a phone. The paid contact then has no
   one-box pick, while her real lead — same name, same account — sits
   unbooked (Terry Daye and Hannah Ballarta, 10/18-19: their own browser
   booked, so no harm that day). Exactly one such lead, picked around the
   payment: a person is told. Never booked blind, no tag moved. */
async function pickUnderAnotherContact(svc: Svc, a: { loc: string; contactId: string; name: string; paidAtMs?: number }): Promise<BookTry | null> {
  // The sheet (and GHL) often double the last name: "First Last Last". Only that is forgiven; the match stays exact otherwise.
  const tidy = (v: unknown) => { const w = normName(v).split(" ").filter(Boolean); while (w.length > 2 && w[w.length - 1] === w[w.length - 2]) w.pop(); return w.join(" "); };
  const want = tidy(a.name);
  if (!want.includes(" ")) return null;
  const { data } = await svc.from("onebox_leads")
    .select("id, slug, full_name, phone, answers, slot_iso, ghl_status, ghl_appointment_id, picked_time_at, created_at, ghl_contact_id")
    .eq("location_id", a.loc).not("slot_iso", "is", null).is("ghl_appointment_id", null).neq("ghl_contact_id", a.contactId)
    .gte("picked_time_at", new Date(Date.now() - 3 * 86_400_000).toISOString())
    .order("created_at", { ascending: false }).limit(200);
  const rows = ((data ?? []) as Array<UnbookedLead & { ghl_contact_id: string | null }>).filter((r) => {
    const pickedMs = Date.parse(String(r.picked_time_at ?? r.created_at));
    return tidy(r.full_name) === want && r.ghl_contact_id && Date.parse(r.slot_iso) > Date.now()
      && (!a.paidAtMs || (pickedMs >= a.paidAtMs - 24 * 3600_000 && pickedMs <= a.paidAtMs + 10 * 60_000));
  });
  const contacts = [...new Set(rows.map((r) => r.ghl_contact_id as string))];
  if (contacts.length !== 1) return null;
  return { kind: "person", lead: rows[0], contactId: contacts[0], note: "the payment came in under another contact of hers (a different e-mail), so her lead with the picked time may not be booked: check her calendar" };
}

async function bookPaidNotBooked(svc: Svc, origin: string | undefined, a: { loc: string; contactId: string; name: string; token?: string; contact?: GContact; /** no contact in hand: read it (one GET) when she has no pick */ readContact?: boolean; paidAtMs?: number; budget: { left: number } }): Promise<BookTry> {
  if (!origin) return { kind: "none" };
  /* Her newest picks, booked or not. Taking the newest UNBOOKED row picked a
     stale one whenever a later pick was already booked: Alma Martínez
     (Brows by Susan, 11/16) had an old pick for 12/11 next to a paid, booked
     12/19 — a working net would have added 12/11 on top. */
  const { data: leads, error: leadsErr } = await svc.from("onebox_leads")
    .select("id, slug, full_name, phone, answers, slot_iso, ghl_status, ghl_appointment_id, picked_time_at, created_at")
    .eq("ghl_contact_id", a.contactId).not("slot_iso", "is", null)
    .order("created_at", { ascending: false }).limit(6);
  if (leadsErr) return { kind: "failed", lead: null, error: `lead rows could not be read (${leadsErr.message.slice(0, 80)})` };
  const mine = (leads ?? []) as UnbookedLead[];
  const l = mine[0] ?? null;
  if (!l) {
    const elsewhere = await pickUnderAnotherContact(svc, a);
    if (elsewhere) return elsewhere;
    // No pick on the funnel. Only a contact whose AI hold the cleanup removed has anything to bring back (rare: 3 pilot accounts).
    let contact = a.contact;
    let token = a.token;
    if (!contact && a.readContact) {
      // The run that added the paid tag did not book (it waits for the account's workflow): this is the look that follows it.
      token = token ?? (await getAppLocationToken(a.loc)).token ?? undefined;
      if (!token) return { kind: "none" };
      const cr = await fetch(`${GHL}/contacts/${encodeURIComponent(a.contactId)}`, { headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" }, signal: AbortSignal.timeout(8_000) }).catch(() => null);
      contact = cr?.ok ? ((await cr.json()) as { contact?: GContact }).contact : undefined;
    }
    if (!contact || !(contact.tags ?? []).some((t) => t.toLowerCase() === REMOVED_TAG)) return { kind: "none" };
    token = token ?? (await getAppLocationToken(a.loc)).token ?? undefined;
    if (!token) return { kind: "none" };
    return restoreRemovedHold(svc, origin, { loc: a.loc, token, contact });
  }
  if (l.ghl_appointment_id) return { kind: "none" }; // her latest pick is booked (or was settled by hand)
  const now = Date.now();
  /* One owner per lead, so the two nets can never book her at the same
     moment: once an unbooked row of hers with a time still ahead carries a
     paid status, the 30-minute retry has her and this net stays away. (A
     paid row whose time passed long ago belongs to nobody and must not
     switch this net off for her later payments.) */
  if (mine.some((r) => !r.ghl_appointment_id && RETRY_OWNS.has(String(r.ghl_status ?? "")) && Date.parse(r.slot_iso) > now)) return { kind: "none" };
  if (!l.full_name || !l.phone) return { kind: "none" };
  /* Is the payment FOR this pick? Of 270 payments made on the page, 267
     came within 30 minutes of the pick and none after 24 hours, so a pick
     from days ago was most likely not what she paid for. A pick stamped
     AFTER the payment is unclear too (opening the pay link again re-stamps
     it; she may also have picked something new). */
  const pickedMs = Date.parse(String(l.picked_time_at ?? l.created_at));
  const known = !!a.paidAtMs && Number.isFinite(pickedMs);
  const pickTooOld = known && pickedMs < a.paidAtMs! - 24 * 3600_000;
  const pickAfterPaying = known && pickedMs > a.paidAtMs! + 10 * 60_000;

  if (Date.parse(l.slot_iso) < now) {
    /* Her time already passed: nothing sensible to book. If the payment was
       for this pick and she was never on the calendar, a person must know —
       she paid and got nothing (Linda Briggs, 10/13). */
    if (!known || pickTooOld || pickAfterPaying || a.budget.left <= 0) return { kind: "none" };
    a.budget.left--;
    const token = a.token ?? (await getAppLocationToken(a.loc)).token;
    if (!token) return { kind: "none" };
    const ever = await everBookedSincePick({ locationId: a.loc, token, contactId: a.contactId, slotIso: l.slot_iso, pickedAt: l.picked_time_at ?? l.created_at });
    if (!ever.ok) return { kind: "none" }; // unreadable: the next run looks again
    return ever.booked
      ? { kind: "left", lead: l, note: "her picked time has passed; she was on the calendar" }
      : { kind: "person", lead: l, note: "her picked time has already passed and she was not booked for it (nothing at that time, nothing made since she picked); check if she has an older appointment at another time" };
  }
  if (a.budget.left <= 0) return { kind: "none" }; // next run
  a.budget.left--;
  const token = a.token ?? (await getAppLocationToken(a.loc)).token;
  if (!token) return { kind: "failed", lead: l, error: "no GHL token for this account" };
  const { data: oc } = await svc.from("onebox_clients").select("config").eq("slug", l.slug).maybeSingle();
  const calendarId = String(((oc?.config ?? {}) as { calendarId?: string }).calendarId ?? "").trim();
  if (!calendarId) return { kind: "failed", lead: l, error: "this funnel has no calendar set" };
  const look = await lookBeforePaidBooking({ locationId: a.loc, token, contactId: a.contactId, slotIso: l.slot_iso, calendarId, pickedAt: l.picked_time_at ?? l.created_at });
  if (!look.ok) return { kind: "failed", lead: l, error: `her calendar could not be read (${look.error})` };
  if (look.state === "wait") return { kind: "none" }; // the paid tag is not on yet: the next run looks again
  if (look.state === "other_time") {
    // Made after her pick: the artist or the AI moved her, hers to keep. Older
    // than her pick (or another calendar): she may have paid for THIS time.
    return look.madeBeforePick ? { kind: "person", lead: l, note: look.note, otherTime: true } : { kind: "left", lead: l, note: look.note };
  }
  if (look.state === "needs_person") return { kind: "person", lead: l, note: look.note };
  /* Her appointment at this time is still the AI's unpaid hold, minutes
     after the paid tag: the account's workflow did not confirm it. The
     booking step would leave a young hold to that workflow and record her as
     booked — a person sets it to Confirmed instead (same rule as the
     30-minute retry). */
  if (look.state === "same_time" && look.unconfirmedHold) return { kind: "person", lead: l, note: "her appointment at this time is still an unconfirmed hold: open it in GHL and set it to Confirmed" };
  if (look.state === "none") {
    // Nothing on her calendar: book only when the payment is clearly for this pick. Unclear = a person, never silence.
    if (pickTooOld) return { kind: "person", lead: l, note: "she picked this time more than a day before she paid, and nothing is on the calendar: check it is the time she paid for" };
    if (pickAfterPaying) return { kind: "person", lead: l, note: "this time was picked (or the pay page opened again) after she paid, and nothing is on the calendar: check it is the time she paid for" };
  }
  /* Clean: nothing was ever booked for her, or her only appointment already
     sits at this time (the booking step reuses and confirms it).
     Claim her first. Marking the row "paid-not-booked" BEFORE the call does
     two jobs: only the run whose update changed the row goes on (a cron
     delivered twice cannot book her twice), and if this run dies mid-call
     she is already in the 30-minute retry's hands. The old order — mark the
     payment done, then book — is how a failed try used to be lost. */
  const claim = svc.from("onebox_leads").update({ ghl_status: "paid-not-booked" }).eq("id", l.id).is("ghl_appointment_id", null);
  const { data: claimed } = await (l.ghl_status === null ? claim.is("ghl_status", null) : claim.eq("ghl_status", l.ghl_status)).select("id");
  if (!claimed?.length) return { kind: "none" }; // another run or her own browser got there first
  const r = await postBook(origin, {
    slug: l.slug, full_name: l.full_name, phone: l.phone, email: l.answers?.email ?? "", startTime: l.slot_iso, ...(l.answers?.tz ? { tz: l.answers.tz } : {}),
    ...(a.paidAtMs ? { paidAt: new Date(a.paidAtMs).toISOString() } : {}), // when she really paid, not when this job ran
  });
  return r.ok ? { kind: "booked", slot: l.slot_iso, slug: l.slug, reused: look.state === "same_time" } : { kind: "failed", lead: l, error: r.error };
}

/* She agreed a time with the AI, the AI-hold cleanup removed that unpaid
   hold (tag REMOVED_TAG), and she then paid somewhere that never called
   /book. Before the cleanup the account's "Invalid -> Confirm" workflow
   would have confirmed the hold; now the same time is booked fresh. */
async function restoreRemovedHold(svc: Svc, origin: string, r: { loc: string; token: string; contact: GContact }): Promise<BookTry> {
  if (!(r.contact.tags ?? []).some((t) => t.toLowerCase() === REMOVED_TAG) || !r.contact.phone) return { kind: "none" };
  const { data } = await svc.from("onebox_clients").select("slug, config").eq("location_id", r.loc).neq("status", "draft");
  const oc = ((data ?? []) as Array<{ slug: string; config: { calendarId?: string } | null }>).find((x) => x.config?.calendarId);
  if (!oc) return { kind: "none" };
  const start = await removedHoldTime(r.token, r.contact.id, oc.config!.calendarId!, r.loc);
  if (!start) return { kind: "none" };
  const name = (r.contact.contactName ?? `${r.contact.firstName ?? ""} ${r.contact.lastName ?? ""}`).trim() || "Client";
  const res = await postBook(origin, { slug: oc.slug, full_name: name, phone: r.contact.phone, email: "", startTime: start });
  return res.ok ? { kind: "booked", slot: start, slug: oc.slug } : { kind: "failed", lead: { slug: oc.slug, slot_iso: start }, error: `${res.error} (bringing back the AI's removed hold)`, once: true };
}

export async function healPaidTags(svc: Svc, origin?: string): Promise<{ checked: number; healed: string[]; notFound: string[]; booked: string[]; left: string[]; needsPerson: string[]; errors: string[] }> {
  const healed: string[] = [], notFound: string[] = [], booked: string[] = [], left: string[] = [], needsPerson: string[] = [], errors: string[] = [];
  const since = new Date(Date.now() - 48 * 3600_000).toISOString();
  const { data: rows, error: depErr } = await svc.from("deposits").select("data, synced_at").gte("synced_at", since);
  // A failed read is an error in the saved status, never "no payments to check".
  if (depErr) return { checked: 0, healed, notFound, booked, left, needsPerson, errors: [`deposits could not be read: ${depErr.message.slice(0, 120)}`] };
  const recentDay = Date.now() - 3 * 86_400_000;
  const deps = ((rows ?? []) as Array<{ data: Record<string, unknown>; synced_at: string }>).filter((r) =>
    depositDay(r.data["Date"]) >= recentDay - 86_400_000 // only real new payments, not bulk re-syncs of old rows
    && Date.now() - Date.parse(r.synced_at) >= GRACE_MS
    && !/demo/i.test(String(r.data["Business Name"] ?? ""))
    && !/^router\.test/i.test(String(r.data["Email"] ?? "")) // the setup run's own test payment
    && String(r.data["Email"] ?? "").includes("@"));
  if (!deps.length) return { checked: 0, healed, notFound, booked, left, needsPerson, errors };

  const { data: ob, error: obErr } = await svc.from("onebox_clients").select("location_id, client_name");
  // Without the client list every new payment would be filed as "names no client" for good.
  if (obErr) return { checked: 0, healed, notFound, booked, left, needsPerson, errors: [`funnels could not be read: ${obErr.message.slice(0, 120)}`] };
  const nameByLoc = new Map(((ob ?? []) as Array<{ location_id: string; client_name: string }>).map((o) => [o.location_id, o.client_name]));
  const locByBiz = new Map(((ob ?? []) as Array<{ location_id: string; client_name: string }>).map((o) => [bizMatchKey(o.client_name), o.location_id]));
  const { data: cm } = await svc.from("clients_master").select("data");
  const ownerByBiz = new Map(((cm ?? []) as Array<{ data: Record<string, unknown> }>).map((r) => [bizMatchKey(r.data["Business Name"]), String(r.data["Owner Full Name"] ?? "")]));

  /* Paid (already, or healed below) but the browser never created her
     appointment → book it now, server-side, and act on what came back. Never
     throws: one lead's trouble must not stop the rest of the run. */
  // Every unbooked row of hers on this funnel (she may have gone through it twice).
  const herRows = (contactId: string, slug: string, patch: Record<string, unknown>) =>
    svc.from("onebox_leads").update(patch).eq("ghl_contact_id", contactId).eq("slug", slug).is("ghl_appointment_id", null).not("slot_iso", "is", null);
  const budget = { left: MAX_TRIES_PER_RUN };
  const bookNow = async (p: { key: string; name: string; biz: string; row: Record<string, unknown>; paidAt: string; loc: string; contactId: string; token?: string; contact?: GContact; readContact?: boolean }) => {
    // The sheet row may carry no business name (the account was then found through her lead).
    p = { ...p, biz: p.biz || nameByLoc.get(p.loc) || "her studio" };
    const who = `${p.name} (${p.biz})`;
    try {
      const paidAtMs = Date.parse(p.paidAt);
      const t = await bookPaidNotBooked(svc, origin, { loc: p.loc, contactId: p.contactId, name: p.name, token: p.token, contact: p.contact, readContact: p.readContact, paidAtMs: Number.isFinite(paidAtMs) ? paidAtMs : undefined, budget });
      if (t.kind === "none") return;
      if (t.kind === "booked") {
        booked.push(who);
        await resolvePaidNotBookedAlert(svc, t.slug, p.contactId, p.name).catch(() => {});
        const whenText = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(t.slot) ? `${new Date(t.slot).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC` : `${t.slot.slice(0, 16).replace("T", " ")} studio time, the AI's removed hold`;
        await fileOrAppendAlert(svc, {
          type: "paid_not_synced", severity: "medium",
          title: t.reused
            ? `${p.name} paid ${p.biz}: her appointment was already on the calendar — now recorded as paid`
            : `${p.name} paid ${p.biz} but her appointment was never created — booked automatically`,
          detail: t.reused
            ? `Payment ${p.row["Amount"] ?? ""} on ${usDate(p.row["Date"])} cleared, but the booking call from her browser never ran. An appointment already sat at the time she picked (${whenText}); it was kept, confirmed and recorded as paid, and the artist was notified. Resolve this once checked.`
            : `Payment ${p.row["Amount"] ?? ""} on ${usDate(p.row["Date"])} cleared, but the booking call from her browser never ran, so GHL had no appointment (no artist notification, no confirmation or reminders). The time she picked (${whenText}) is now booked and confirmed, so every automation fires. Resolve this once checked.`,
          source_key: `paid-booked:${p.key}`, meta: { location_id: p.loc, contact_id: p.contactId, link: ghlContactUrl(p.loc, p.contactId) },
        });
        return;
      }
      if (t.kind === "left") {
        // The artist or the AI already put her on the calendar at another time: hers to keep.
        left.push(`${who}: ${t.note}`);
        await herRows(p.contactId, t.lead.slug, { ghl_appointment_id: "manual" });
        return;
      }
      if (t.kind === "person") {
        const cid = t.contactId ?? p.contactId; // her lead's own contact when the payment sits on another one
        await filePaidNotBookedAlert(svc, { slug: t.lead.slug, locationId: p.loc, contactId: cid, name: p.name, slotIso: t.lead.slot_iso, business: p.biz, error: t.note, what: "She was NOT booked automatically", retrying: false, otherTime: t.otherTime }).catch(() => {});
        // Close her rows to retries only once the card is really in front of people.
        const onBoard = await paidCardOnBoard(svc, t.lead.slug, cid, p.name).catch(() => false);
        needsPerson.push(`${who}: ${t.note}${onBoard ? "" : " — card not filed, will try again"}`);
        if (onBoard) await herRows(cid, t.lead.slug, { ghl_appointment_id: "manual" });
        return;
      }
      /* A call that timed out here may still have finished on the server.
         Look once more before telling anyone she is not booked. */
      if (t.lead) {
        const { data: nowRow } = await svc.from("onebox_leads").select("ghl_appointment_id")
          .eq("ghl_contact_id", p.contactId).eq("slug", t.lead.slug).not("slot_iso", "is", null)
          .order("created_at", { ascending: false }).limit(1).maybeSingle();
        const id = String((nowRow as { ghl_appointment_id: string | null } | null)?.ghl_appointment_id ?? "");
        if (id && id !== "manual") { booked.push(`${who} (the call answered late)`); return; }
      }
      errors.push(`${p.biz}: ${t.error.slice(0, 160)}`);
      console.error("[paid-tag-heal] booking a paid lead failed:", who, t.error);
      if (t.lead) {
        await filePaidNotBookedAlert(svc, { slug: t.lead.slug, locationId: p.loc, contactId: p.contactId, name: p.name, slotIso: t.lead.slot_iso, business: p.biz, error: t.error, what: "The automatic booking failed", ...(t.once ? { retrying: false } : {}) }).catch(() => {});
        // Hand her to the 30-minute retry, which books straight in GHL.
        await herRows(p.contactId, t.lead.slug, { ghl_status: "paid-not-booked" });
      }
    } catch (e) {
      errors.push(`${p.biz}: ${e instanceof Error ? e.message.slice(0, 100) : "book error"}`);
      console.error("[paid-tag-heal] booking a paid lead threw:", who, e instanceof Error ? e.message : e);
    }
  };

  let checked = 0;
  for (const r of deps) {
    const email = String(r.data["Email"]).trim().toLowerCase();
    const biz = String(r.data["Business Name"] ?? "").trim();
    const name = String(r.data["Full Name"] ?? email);
    const key = `${email}|${normBiz(biz)}|${r.data["Date"]}`;
    const { data: prev } = await svc.from("paid_tag_checks").select("result, attempts, location_id, contact_id, checked_at").eq("key", key).maybeSingle();
    const p = prev as { result: string; attempts: number; location_id: string | null; contact_id: string | null; checked_at: string | null } | null;
    // About when she paid: the sheet row's sync time, or our first check if the row was synced again later.
    const paidAt = p?.checked_at && Date.parse(p.checked_at) < Date.parse(r.synced_at) ? p.checked_at : r.synced_at;
    if (p && p.result !== "not_found") {
      /* The tag is settled, her booking may not be: look again on every run
         (one small read; GHL is only called when a picked time is still
         unbooked). Until 11/17/2026 a payment was looked at exactly once. */
      if ((p.result === "ok" || p.result === "healed") && p.location_id && p.contact_id) {
        // The first look after a tag heal (which never books in its own run) also checks for a removed AI hold.
        const justHealed = p.result === "healed" && !!p.checked_at && Date.now() - Date.parse(p.checked_at) < 25 * 60_000;
        await bookNow({ key, name, biz, row: r.data, paidAt, loc: p.location_id, contactId: p.contact_id, readContact: justHealed });
      }
      continue;
    }
    checked++;
    try {
      let loc = locByBiz.get(bizMatchKey(biz)) ?? null;
      if (!loc && ownerByBiz.get(bizMatchKey(biz))) loc = (await resolveClientLocation(svc, null, ownerByBiz.get(bizMatchKey(biz))!).catch(() => null))?.locationId ?? null;
      /* Blank or unknown business name on the sheet row (10 of 341 payments
         in 30 days, 8 of them blank): the payer's own one-box lead says
         which funnel she paid on. Until 11/17/2026 such a payment was never
         looked at again — no tag check, no booking net, no card. */
      if (!loc) {
        const { data: byEmail } = await svc.from("onebox_leads").select("location_id")
          .ilike("answers->>email", email.replace(/[\\%_]/g, "\\$&")).not("location_id", "is", null)
          .gte("created_at", new Date(Date.now() - 60 * 86_400_000).toISOString())
          .order("created_at", { ascending: false }).limit(20);
        // Only when every lead with that email belongs to ONE account: a paid tag on the wrong client's contact would confirm an unpaid hold there.
        const locs = [...new Set(((byEmail ?? []) as Array<{ location_id: string | null }>).map((x) => x.location_id).filter(Boolean))];
        loc = locs.length === 1 ? locs[0] : null;
      }
      if (!loc) {
        await svc.from("paid_tag_checks").upsert({ key, result: "no_location", checked_at: new Date().toISOString() });
        await fileOrAppendAlert(svc, {
          type: "paid_not_synced", severity: "medium",
          title: `${name} paid a deposit, but the payment names no client${biz ? ` ("${biz}")` : ""}`,
          detail: `Payment ${r.data["Amount"] ?? ""} on ${usDate(r.data["Date"])} (${email}) has ${biz ? "a business name that matches no client" : "no business name"} on the Deposits sheet, and no single client could be matched through that email. The paid tag and her appointment were NOT checked. Find her by name and make sure she is tagged "fanbasis buyer" and on the calendar.`,
          source_key: `paid-nolocation:${key}`, meta: { email },
        });
        continue;
      }
      const tok = await getAppLocationToken(loc);
      if (!tok.token) { errors.push(`${biz}: ${tok.error}`); continue; }
      const H = { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json", "Content-Type": "application/json" };
      const t = await findPaidTarget(H, loc, email, name);
      if (t.kind === "none" || t.kind === "ambiguous") {
        const giveUp = Date.now() - Date.parse(r.synced_at) > NOT_FOUND_GIVE_UP_MS;
        await svc.from("paid_tag_checks").upsert({ key, location_id: loc, result: giveUp ? "not_found_final" : "not_found", attempts: (p?.attempts ?? 0) + 1, checked_at: new Date().toISOString() });
        if (giveUp) {
          notFound.push(`${name} (${biz})`);
          await fileOrAppendAlert(svc, {
            type: "paid_not_synced", severity: "high",
            title: t.kind === "ambiguous" ? `${name} paid a deposit to ${biz}, but ${t.candidates.length} leads share that name` : `${name} paid a deposit to ${biz}, but her lead can't be found in GHL`,
            detail: `Payment ${r.data["Amount"] ?? ""} on ${usDate(r.data["Date"])} (${email}) matched no lead with a phone — not by email, not by name. Her appointment is NOT confirmed: find her by name/phone and add the "fanbasis buyer" tag.`,
            source_key: `paid-notfound:${key}`, meta: { location_id: loc, email },
          });
        }
        continue;
      }
      const c = t.contact;
      const book = () => bookNow({ key, name, biz, row: r.data, paidAt, loc: loc!, contactId: c.id, token: tok.token!, contact: c });
      if (t.kind === "ok") {
        await svc.from("paid_tag_checks").upsert({ key, location_id: loc, contact_id: c.id, result: "ok", checked_at: new Date().toISOString() });
        await book();
        continue;
      }
      const tg = await fetch(`${GHL}/contacts/${c.id}/tags`, { method: "POST", headers: H, body: JSON.stringify({ tags: ["fanbasis buyer"] }) });
      if (!tg.ok) { errors.push(`${biz}: tag HTTP ${tg.status}`); continue; }
      await closeTimeReply(svc, c.id, "heal", tok.token); // a payer never gets the "time reply" text
      await svc.from("paid_tag_checks").upsert({ key, location_id: loc, contact_id: c.id, result: "healed", checked_at: new Date().toISOString() });
      healed.push(`${name} (${biz})`);
      await fileOrAppendAlert(svc, {
        type: "paid_not_synced", severity: "medium",
        title: `${name} paid ${biz || nameByLoc.get(loc) || "her studio"} but GHL missed it — fixed automatically`,
        detail: t.byName
          ? `Payment ${r.data["Amount"] ?? ""} on ${usDate(r.data["Date"])} was made with ${email}, which isn't on her lead, so GHL filed it on a blank new contact. Her real lead (found by name, with her phone) got the "fanbasis buyer" tag, so the paid-deposit workflow now confirms her appointment. Resolve this once checked.`
          : `Payment ${r.data["Amount"] ?? ""} on ${usDate(r.data["Date"])} reached the Deposits sheet but not her GHL contact. The "fanbasis buyer" tag was added, so the paid-deposit workflow now confirms her appointment. Resolve this once checked.`,
        source_key: `paid-healed:${key}`, meta: { location_id: loc, contact_id: c.id, link: ghlContactUrl(loc, c.id) },
      });
      /* No booking in the run that added the tag: the account's paid-deposit
         workflow needs a few seconds to confirm the AI's hold (Martina
         Ybarra, 11/06: confirmed 5 s after the tag). Looking at her calendar
         before that would read "nothing confirmed" and book her old pick on
         top. The next run (10 minutes) looks again, like for every payment. */
    } catch (e) {
      errors.push(`${biz}: ${e instanceof Error ? e.message.slice(0, 100) : "error"}`);
    }
  }
  return { checked, healed, notFound, booked, left, needsPerson, errors };
}
