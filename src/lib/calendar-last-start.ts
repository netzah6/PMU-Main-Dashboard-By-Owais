import { getAppLocationToken } from "@/lib/ghl-app";

// ── "Last start time" requests (owner via Max, 12/15/2026) ───────────────────
// Joanel: "my hours are 9–1 on Saturday, for a 2 hour appointment my last
// booking should be 11 am". The card stopped because the plan was a vague
// "manual" step written from her words, and the Mac Mini found the calendar
// did not match them (30-min appointments, no "stop X hours before close"
// setting). Now the dashboard reads the truth first (what leads are offered,
// how long one appointment is, which bookings sit later), works out the
// closing time that makes the last OFFERED start the time she wants, and hands
// the Mac Mini exact numbers for that day only. When the Mini is done, the
// dashboard reads the offered times again and checks them itself.
//
// GHL offers a start when start + appointment length fits before closing, so
// closing = last start + appointment length. Buffers stay as they are (the
// 30+30 buffer is by design). Bookings are never moved — later ones are only
// listed. The Mac Mini changes the hours; the API path is read-only here
// (owner 10/10/2026: the API mangled Mindy To's hours).

const GHL = "https://services.leadconnectorhq.com";
const V_CAL = "2021-04-15";
const V_LOC = "2021-07-28";
const WEEKS = 4;
export const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type LastStartFacts = {
  checked_at: string;
  tz: string;
  calendar_id: string;
  calendar_name: string;
  duration_min: number;
  interval_min: number;
  new_close: string;                          // "11:30" — closing time to set on the asked days
  offered_last: Record<string, string | null>; // weekday (0–6) → latest start offered in the next 4 weeks, "HH:MM"
  late_bookings: string[];                     // bookings on the asked days that start after last_start (kept as they are)
  error?: string;                              // the read failed — the Mini works it out on screen
};
export const EMPTY_FACTS: LastStartFacts = { checked_at: "", tz: "", calendar_id: "", calendar_name: "", duration_min: 0, interval_min: 0, new_close: "", offered_last: {}, late_bookings: [] };
type Step = { calendar?: string; days: number[]; last_start: string; facts?: LastStartFacts };

// ── Pure helpers (tested) ────────────────────────────────────────────────────
export const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
export const fromMin = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
export const to12 = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const dayList = (days: number[]) => days.map((d) => DAY[d]).join(" and ");

/* Closing time that makes `lastStart` the last offered start. null = it would
   run past midnight. */
export function closeFor(lastStart: string, durationMin: number): string | null {
  const end = toMin(lastStart) + durationMin;
  return durationMin > 0 && end < 24 * 60 ? fromMin(end) : null;
}

/* free-slots answer ({ "2026-12-19": { slots: [iso…] } }) → per date: weekday
   and the local start times ("HH:MM"), in the studio's timezone. */
export function slotsByDate(raw: Record<string, unknown>, tz: string): Array<{ date: string; day: number; starts: string[] }> {
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  const out: Array<{ date: string; day: number; starts: string[] }> = [];
  for (const [date, v] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const slots = (v as { slots?: string[] } | null)?.slots ?? [];
    if (!slots.length) continue;
    const starts = [...new Set(slots.map((iso) => fmt.format(new Date(iso)).replace(/^24:/, "00:")))].sort((a, b) => toMin(a) - toMin(b));
    out.push({ date, day: new Date(`${date}T12:00:00Z`).getUTCDay(), starts });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* Latest offered start per weekday across the window (null = none offered). */
export function latestByDay(dates: Array<{ day: number; starts: string[] }>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (let d = 0; d < 7; d++) {
    const all = dates.filter((x) => x.day === d).flatMap((x) => x.starts);
    out[d] = all.length ? all.reduce((a, b) => (toMin(b) > toMin(a) ? b : a)) : null;
  }
  return out;
}

/* Bookings on the asked days that start after lastStart, in plain words.
   Cancelled ones don't count. */
export function lateBookings(
  events: Array<{ startTime?: string; appointmentStatus?: string; deleted?: boolean }>,
  days: number[], lastStart: string, tz: string,
): string[] {
  const parts = (iso: string) => {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(iso));
    const g = (t: string) => f.find((p) => p.type === t)?.value ?? "";
    return { day: SHORT.indexOf(g("weekday")), date: `${g("month")}/${g("day")}/${g("year")}`, hhmm: `${g("hour").replace(/^24$/, "00")}:${g("minute")}` };
  };
  return events
    .filter((e) => e.startTime && !e.deleted && !/cancel/i.test(e.appointmentStatus ?? ""))
    .map((e) => ({ e, p: parts(e.startTime!) }))
    .filter(({ p }) => days.includes(p.day) && toMin(p.hhmm) > toMin(lastStart))
    .map(({ e, p }) => `${SHORT[p.day]} ${p.date} ${to12(p.hhmm)}${e.appointmentStatus ? ` (${e.appointmentStatus})` : ""}`);
}

/* After the Mini: does every asked day now stop at lastStart, and did no
   other day move? */
export function judgeLastStart(
  step: Step,
  after: Array<{ date: string; day: number; starts: string[] }>,
): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  for (const d of step.days) {
    const dates = after.filter((x) => x.day === d);
    const late = dates.filter((x) => toMin(x.starts[x.starts.length - 1]) > toMin(step.last_start));
    const exact = dates.filter((x) => x.starts.includes(step.last_start));
    if (late.length) {
      ok = false;
      lines.push(`✗ ${DAY[d]}: leads are still offered starts after ${to12(step.last_start)} (${late.map((x) => `${x.date.slice(5)} until ${to12(x.starts[x.starts.length - 1])}`).join(", ")})`);
    } else if (!dates.length) {
      lines.push(`⚠ ${DAY[d]}: no open ${DAY[d]} in the next ${WEEKS} weeks to check (all booked or closed) — not checked yet`);
    } else if (!exact.length) {
      lines.push(`⚠ ${DAY[d]}: nothing offered after ${to12(step.last_start)}, but ${to12(step.last_start)} itself is not offered on any open ${DAY[d]} (may be booked) — latest seen ${to12(dates.map((x) => x.starts[x.starts.length - 1]).reduce((a, b) => (toMin(b) > toMin(a) ? b : a)))}`);
    } else {
      lines.push(`✓ ${DAY[d]}: last start leads see is now ${to12(step.last_start)} (checked ${exact.length} open ${DAY[d]}${exact.length === 1 ? "" : "s"})`);
    }
  }
  if (step.facts && !step.facts.error) {
    const now = latestByDay(after);
    const moved = Object.keys(step.facts.offered_last)
      .filter((d) => !step.days.includes(Number(d)) && (step.facts!.offered_last[d] ?? null) !== (now[d] ?? null));
    if (moved.length) {
      ok = false;
      lines.push(`✗ Other days changed — ${moved.map((d) => `${DAY[Number(d)]} last start ${step.facts!.offered_last[d] ? to12(step.facts!.offered_last[d]!) : "none"} → ${now[d] ? to12(now[d]!) : "none"}`).join("; ")} (a new booking can do this too — check it)`);
    } else {
      lines.push("✓ Other days: last start times unchanged");
    }
  }
  return { ok, lines };
}

/* The step as the Mac Mini reads it — exact numbers when the dashboard could
   read them, the rule to work them out when it could not. */
export function lastStartInstructions(s: Step): string {
  const want = to12(s.last_start);
  const days = dayList(s.days);
  const f = s.facts && !s.facts.error ? s.facts : null;
  const close = f ? to12(f.new_close) : null;
  const head = `LAST START TIME: make the latest appointment START on ${days} = ${want}. Change nothing else.`;
  const truth = f
    ? `What is true now (dashboard read ${f.checked_at.slice(0, 16).replace("T", " ")} UTC, timezone ${f.tz}): calendar "${f.calendar_name}", one appointment = ${f.duration_min} min, a new start every ${f.interval_min} min. Latest start leads are offered now: ${s.days.map((d) => `${DAY[d]} ${f.offered_last[d] ? to12(f.offered_last[d]!) : "none in the next 4 weeks"}`).join(", ")}. ${f.late_bookings.length ? `Bookings later than ${want} that STAY as they are (never move or cancel them): ${f.late_bookings.join("; ")}.` : `No bookings later than ${want} on ${days}.`}`
    : `The dashboard could not read the calendar first${s.facts?.error ? ` (${s.facts.error})` : ""}: read the appointment length (Booking rules → meeting duration) yourself.`;
  return [
    head,
    truth,
    `1) Calendars → Calendar settings → ${s.calendar ? `"${s.calendar}"` : f ? `"${f.calendar_name}"` : "the booking calendar"} → Availability. ${days} hours live in the staff member's Weekly hours (round robin: the artist's name), else in the calendar's own weekly hours — use the place that really limits the times. Screenshot before-1.`,
    `TIME ZONE: every time written here is what leads see on the booking page${f ? ` (${f.tz})` : ""}. The Weekly hours box can use ANOTHER time zone (shown at its top): then convert — the closing time to type there is the same moment in that box's time zone (Demo test 12/15: box in Pacific/Midway, page in US/Eastern = 6 hours apart). Stop only if the converted closing time lands on a different day of that box than the hours it ends.`,
    `2) Set ONLY ${days}'s CLOSING time to ${close ?? `${want} + one appointment length`}${close ? ` (= ${want} last start + ${f!.duration_min}-min appointment)` : ""}, converted as above if needed. Keep its opening time. Do not touch other days, appointment length, interval, buffers, the box's time zone, date overrides, or any appointment.`,
    `3) Save, reload, confirm ${days} now closes at ${close ?? "the new time"} and every other day is as before. Screenshot after-1.`,
    `4) Open the calendar's booking page (or its preview) on the next open ${s.days.map((d) => DAY[d]).join("/")}: the last time offered must be ${want}. Screenshot after-2. If it is not, move the closing time by the difference once; if still wrong, put the old closing time back and report needs_teammate.`,
    `Already done = the last offered start is already ${want}: change nothing, report done. Stop (needs_teammate, change nothing) only if ${days} is closed, opens after ${want}, or the screen does not match what is written here.`,
  ].join("\n");
}

// ── Reads (GHL API, read-only) ───────────────────────────────────────────────
type Cal = { id: string; name: string; slotDuration?: number; slotDurationUnit?: string; slotInterval?: number; slotIntervalUnit?: string };
const h = (token: string, v: string) => ({ Authorization: `Bearer ${token}`, Version: v, Accept: "application/json" });
const minutes = (n: unknown, unit: unknown) => Number(n || 0) * (unit === "hours" ? 60 : 1);

function pickCal(cals: Cal[], wanted?: string): Cal | null {
  if (wanted) {
    const w = wanted.toLowerCase();
    const hit = cals.find((c) => c.name.toLowerCase() === w) ?? cals.find((c) => c.name.toLowerCase().includes(w));
    if (hit) return hit;
  }
  if (cals.length === 1) return cals[0];
  return cals.find((c) => /book|appoint|consult|session|transformation/i.test(c.name)) ?? null;
}

async function readCalendar(locationId: string, wanted?: string): Promise<{ token: string; tz: string; cal: Cal }> {
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) throw new Error(`no GHL access for this account (${tok.error})`);
  const r = await fetch(`${GHL}/calendars/?locationId=${locationId}`, { headers: h(tok.token, V_CAL) });
  if (!r.ok) throw new Error(`calendars HTTP ${r.status}`);
  const cals = (((await r.json()) as { calendars?: Cal[] }).calendars ?? []).filter((c) => (c as { isActive?: boolean }).isActive !== false);
  const cal = pickCal(cals, wanted);
  if (!cal) throw new Error(`could not tell which calendar (${cals.length} calendars, none named)`);
  const lr = await fetch(`${GHL}/locations/${locationId}`, { headers: h(tok.token, V_LOC) });
  const tz = lr.ok ? (((await lr.json()) as { location?: { timezone?: string } }).location?.timezone || "America/Los_Angeles") : "America/Los_Angeles";
  return { token: tok.token, tz, cal };
}

async function readOffered(token: string, calId: string, tz: string) {
  const start = Date.now();
  const r = await fetch(`${GHL}/calendars/${calId}/free-slots?startDate=${start}&endDate=${start + WEEKS * 7 * 86_400_000}&timezone=${encodeURIComponent(tz)}`, { headers: h(token, V_CAL) });
  if (!r.ok) throw new Error(`offered times HTTP ${r.status}`);
  return slotsByDate((await r.json()) as Record<string, unknown>, tz);
}

/* Before the Mac Mini: the facts the card and the Mini work from. Never throws —
   a failed read becomes facts.error and the Mini reads the screen instead. */
export async function lastStartFacts(locationId: string, step: Step): Promise<LastStartFacts> {
  const base: LastStartFacts = { ...EMPTY_FACTS, checked_at: new Date().toISOString() };
  try {
    const { token, tz, cal } = await readCalendar(locationId, step.calendar);
    const full = await fetch(`${GHL}/calendars/${cal.id}`, { headers: h(token, V_CAL) });
    const c = full.ok ? (((await full.json()) as { calendar?: Cal }).calendar ?? cal) : cal;
    const duration = minutes(c.slotDuration, c.slotDurationUnit) || 30;
    const interval = minutes(c.slotInterval, c.slotIntervalUnit) || duration;
    const newClose = closeFor(step.last_start, duration);
    if (!newClose) throw new Error(`${to12(step.last_start)} + ${duration} min runs past midnight`);
    const offered = await readOffered(token, cal.id, tz);
    const from = Date.now();
    const er = await fetch(`${GHL}/calendars/events?locationId=${locationId}&calendarId=${cal.id}&startTime=${from}&endTime=${from + 8 * 7 * 86_400_000}`, { headers: h(token, V_CAL) });
    const events = er.ok ? (((await er.json()) as { events?: Array<{ startTime?: string; appointmentStatus?: string; deleted?: boolean }> }).events ?? []) : [];
    return { ...base, tz, calendar_id: cal.id, calendar_name: cal.name, duration_min: duration, interval_min: interval, new_close: newClose, offered_last: latestByDay(offered), late_bookings: lateBookings(events, step.days, step.last_start, tz), ...(er.ok ? {} : { error: `bookings HTTP ${er.status}` }) };
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message.slice(0, 160) : "read failed" };
  }
}

/* After the Mac Mini said done: the dashboard's own check of what leads see. */
export async function verifyLastStart(locationId: string, step: Step): Promise<{ ok: boolean; lines: string[] }> {
  try {
    const { token, tz, cal } = await readCalendar(locationId, step.facts?.calendar_name || step.calendar);
    return judgeLastStart(step, await readOffered(token, step.facts?.calendar_id || cal.id, tz));
  } catch (e) {
    return { ok: false, lines: [`⚠ Could not check the offered times afterwards (${e instanceof Error ? e.message.slice(0, 120) : "error"}) — not checked yet`] };
  }
}

/* Plain line for the card before the Mini runs: what is actually true. */
export function factsLine(step: Step): string {
  const f = step.facts;
  if (!f || f.error) return `📅 Could not read the calendar first${f?.error ? ` (${f.error})` : ""} — the AI Agent reads it on screen.`;
  const now = step.days.map((d) => `${DAY[d]} ${f.offered_last[d] ? to12(f.offered_last[d]!) : "none open in 4 weeks"}`).join(", ");
  return `📅 What is true now: last start leads see = ${now}; one appointment = ${f.duration_min} min. Plan: ${dayList(step.days)} closes at ${to12(f.new_close)} so the last start is ${to12(step.last_start)}.${f.late_bookings.length ? ` Later bookings kept as they are: ${f.late_bookings.join("; ")}.` : ""}`;
}
