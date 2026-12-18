import { createHash, randomBytes } from "crypto";

/* "Ask for a Google review" (owner, 12/16/2026, task #94) — the pure rules,
   kept apart from the database and GoHighLevel so they can be tested. */

/* The owner's own two texts (12/16/2026), word for word. Text 2 goes 48
   hours later, only if she has not opened the link (we cannot see who left a
   review, only who opened the link). */
export const reviewText1 = (client: string, studio: string, link: string) =>
  `Hi ${client} Thank you so much for attending your appointment with our team at ${studio}!\n\nIf you wouldn't mind, we're currently trying to build our online reputation as a small business, and we'd really appreciate it if you could leave us a review using the link below.\n${link}\n\nNo pressure at all if you don't want to just yet, thank you anyway!`;
export const reviewText2 = (client: string, studio: string, link: string) =>
  `Hi ${client} did you get chance to leave us a review? If not, here's the link again in case you missed it :)\n\n${link}\n\n - The team at ${studio}`;

/** Google's write-a-review window for one listing. Google does not let
 *  anyone pre-fill the stars: the client picks them herself. */
export const writeReviewUrl = (placeId: string) =>
  `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;

export const FUNNEL_HOST = "book.pmu-care.com";
/** The link in the text: her own booking-page address, so it reads like her
 *  studio, and we can count the open before Google opens. */
export const askLink = (slug: string, code: string) => `https://${FUNNEL_HOST}/${slug}/${code}/review`;
export const newCode = () => randomBytes(8).toString("hex").slice(0, 12);
export const CODE_RE = /^[a-f0-9]{12}$/;

/** Same one-way visit code the app already uses (ppa-portal "ref"). */
export const visitRef = (ownerKey: string, apptId: string) =>
  createHash("sha256").update(`${ownerKey}|${apptId}`).digest("hex").slice(0, 16);

export const firstName = (name: string | null | undefined) => {
  const f = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}'-]{2,}$/u.test(f) ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : "";
};

/* Link-preview robots (iMessage fetches as "facebookexternalhit … Twitterbot",
   WhatsApp, Slack …) must not count as "she opened it" — otherwise text 2
   would wrongly be skipped. */
export const isPreviewBot = (ua: string | null | undefined) =>
  /bot|crawler|spider|preview|facebookexternalhit|whatsapp|slack|telegram|discord|skype|curl|wget|python|headless/i.test(String(ua ?? ""));

/* ── Finished visits she may ask about ─────────────────────────────────────── */
export type DrillAppt = {
  apptId: string; contactName: string | null; email: string | null;
  appointmentDate: string | null; chargeStatus: string;
  charged: boolean; excluded: boolean; refunded: boolean;
  contactId?: string | null;
};
export type AskVisit = { ref: string; apptId: string; name: string; date: string; contactId: string | null; email: string | null };

const DONE = new Set(["served", "past_due", "self_booked", "calendar_booked"]);
export const ASK_WINDOW_DAYS = 60;

/** Visits that are DONE (billed, or waiting for the next bill), whose date
 *  has passed, within the last 60 days, that we can reach (contact id or
 *  email). One line per person (the latest visit): nobody is asked twice. */
export function finishedVisits(ownerKey: string, appts: DrillAppt[], nowMs: number): AskVisit[] {
  const from = nowMs - ASK_WINDOW_DAYS * 86_400_000;
  const out = new Map<string, AskVisit>();
  for (const a of appts) {
    if (a.excluded || a.refunded) continue;
    if (!a.charged && !DONE.has(a.chargeStatus)) continue;
    const t = a.appointmentDate ? Date.parse(a.appointmentDate) : NaN;
    if (!Number.isFinite(t) || t > nowMs || t < from) continue;
    const email = (a.email ?? "").trim().toLowerCase() || null;
    const contactId = a.contactId && /^[A-Za-z0-9]{10,40}$/.test(a.contactId) ? a.contactId : null;
    if (!contactId && !email) continue;
    const name = (a.contactName ?? "").trim() || "(no name)";
    const who = contactId ?? email ?? name.toLowerCase();
    const v: AskVisit = { ref: visitRef(ownerKey, a.apptId), apptId: a.apptId, name, date: a.appointmentDate!, contactId, email };
    const prev = out.get(who) ?? (email ? [...out.values()].find((x) => x.email === email) : undefined);
    if (prev && prev.date >= v.date) continue;
    if (prev) for (const [k, x] of out) if (x === prev) out.delete(k);
    out.set(who, v);
  }
  return [...out.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/* ── Texting hours (studio time) ───────────────────────────────────────────── */
export const TEXT_FROM_HOUR = 9;
export const TEXT_UNTIL_HOUR = 20; // last start 7:59 PM
export function localHour(nowMs: number, tz: string): number {
  try {
    const h = new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(nowMs));
    return Number(h) % 24;
  } catch { return new Date(nowMs).getUTCHours(); }
}
export const inTextHours = (nowMs: number, tz: string) => {
  const h = localHour(nowMs, tz);
  return h >= TEXT_FROM_HOUR && h < TEXT_UNTIL_HOUR;
};
/** Next 9:00 AM studio time after `nowMs` (to the minute), for a tap made late at night. */
export function nextMorning(nowMs: number, tz: string): number {
  let t = Math.ceil(nowMs / 60_000) * 60_000;
  for (let i = 0; i < 26 * 60; i++, t += 60_000) {
    const h = localHour(t, tz);
    const m = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/New_York", minute: "numeric" }).format(new Date(t)));
    if (h === TEXT_FROM_HOUR && m === 0) return t;
  }
  return nowMs;
}

/* ── Text 2 ────────────────────────────────────────────────────────────────── */
export const TEXT2_AFTER_H = 48;
export const TEXT2_GIVE_UP_DAYS = 5;
export type Text2Row = { asked_at: string; text1_status: string; text2_status: string | null; opened_at: string | null; slug: string | null };
/** What to do with one ask in the text-2 run: wait, send, or close it without a text. */
export function text2Decision(r: Text2Row, nowMs: number, tz: string): "wait" | "send" | "skipped_opened" | "skipped_no_count" | "skipped_late" {
  if (r.text1_status !== "sent" || r.text2_status) return "wait";
  const due = Date.parse(r.asked_at) + TEXT2_AFTER_H * 3_600_000;
  if (nowMs < due) return "wait";
  if (r.opened_at) return "skipped_opened";
  if (!r.slug) return "skipped_no_count";
  if (nowMs > due + TEXT2_GIVE_UP_DAYS * 86_400_000) return "skipped_late";
  return inTextHours(nowMs, tz) ? "send" : "wait";
}

/** "New Google reviews" since she confirmed: her total now minus her total then (never below 0). */
export const reviewsGained = (atConfirm: number | null, now: number | null) =>
  atConfirm == null || now == null ? null : Math.max(0, now - atConfirm);
