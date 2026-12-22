import { replyMoodLine, type TrackerPerson } from "@/lib/outreach-box";
import { ptLocalMs } from "@/lib/ghl-local-time";
import { normalizeOwnerKey } from "@/lib/normalizers";

/* Past Quick Start / pay-per-appointment text blasts + "closed from Quick Start
   Calls" (owner 12/21/2026: "the past text blast … I want to see all the
   information there … how many clients it actually closed on total").

   What each old label means was read LIVE in the agency GHL chats on 12/21/2026
   (the first text each group really got):
   - win-back (winback_contacts batches 1–5, 10/20–11/10): past clients, "we
     opened a few pay-per-appointment spots" (before Quick Start Calls existed)
   - "demo-pps-blast-1" 11/17 + "demo-pps-blast-2" 11/24: "Black Friday" texts
   - "winback-bf-followup-1" 11/19: "Quick one before Black Friday" to past clients
   - "demo-pps-blast-3" 12/03: "brow clients in December" / "January calendar"
   - AI offer (Stephanie) from 12/06: "monthly plan wasn't the right fit" (the
     people who got that exact text; label "ppa ai on" alone is not proof)
   Not counted: "pps group 1/2" (May–Aug AI-tool offers, older program) and the
   hand label "pay per appointment offered" (June). The 12/16 no-reply group is
   the tracker on top.

   Closed = real proof only: a signed agreement (our e-sign, or the signed
   agreements list) dated on/after her first text. Labels and board stages are
   never used as proof. Returning past clients often do not sign again, so a
   win-back "closed" count can miss them (said on the screen). */

export const QS_CAL = "AMoGjbDqJENonYdUnJuL";
const DAY = 86_400_000;
const WRITTEN = new Set(["TYPE_SMS", "SMS", "TYPE_EMAIL", "Email", "TYPE_FACEBOOK", "TYPE_INSTAGRAM", "TYPE_WHATSAPP"]);

export type BlastDef = { key: string; name: string; from: string; fp: RegExp; tag?: string; source?: "winback" | "aiOffer"; beforeQs?: boolean; followTexts?: number };
export const BLASTS: BlastDef[] = [
  { key: "winback", name: "Win-back · past clients", from: "2026-10-20", fp: /pay-per-appointment/i, source: "winback", beforeQs: true },
  { key: "bf1", name: "Black Friday blast 1", from: "2026-11-17", fp: /Black Friday/i, tag: "demo-pps-blast-1" },
  { key: "bfwb", name: "Black Friday · past clients", from: "2026-11-19", fp: /before Black Friday/i, tag: "winback-bf-followup-1" },
  { key: "bf2", name: "Black Friday blast 2", from: "2026-11-24", fp: /Black Friday/i, tag: "demo-pps-blast-2" },
  { key: "dec3", name: "December / January blast", from: "2026-12-03", fp: /brow clients in December|January calendar/i, tag: "demo-pps-blast-3" },
  { key: "aiOffer", name: "AI offer (Stephanie)", from: "2026-12-06", fp: /monthly plan wasn't the right fit/i, source: "aiOffer" },
  // The current campaign (shown as its own box on top); here only so the whole pool counts everyone once.
  { key: "nr", name: "Current campaign · no-reply follow-up", from: "2026-12-16", fp: /taking new brow clients in January/i, tag: "ppa nr text 1 sent", followTexts: 3 },
];

/* The exact words each blast sent (owner 12/22/2026: "a little button that will open … the text that we
   send to the client"). Read LIVE from the agency GHL chats on 12/22/2026 (20 people per blast, texts that
   most of them got). {…} = filled in per person. Only texts that went out are listed. */
export type BlastText = { when: string; channel: "Text" | "Email"; body: string; subject?: string; note?: string };
export const BLAST_TEXTS: Record<string, BlastText[]> = {
  winback: [
    { when: "Text 1 · day 0", channel: "Text", body: "Hey {first name}, it's Nicolas from PMU Bookings On Demand 👋 Quick question — what are you charging for brows these days?" },
    { when: "Text 2 · right after", channel: "Text", body: "Asking because we opened a few pay-per-appointment spots: no monthly fee, you only pay when a new client actually shows up. Thought of you 🙂 Want the details?" },
    { when: "Email · about day 4–7", channel: "Email", subject: "A quick one from Nicolas (PMU Bookings On Demand)", body: "Hi {first name},\n\nWe'd love to work together again. We now have a pay-per-appointment program: when a new client books, she pays a $50 deposit — that goes to us — and you only pay $60 when she actually shows up for her first treatment. Her second treatment costs you nothing extra, upsells are 100% yours, and your social media ad spend stays as normal. Nothing upfront and no monthly retainer — you only pay when you get paid.\n\nReply to this email or text me back and I'll send you the details.\n\nNicolas\nPMU Bookings On Demand" },
    { when: "Last text · about day 11–14", channel: "Text", body: "Last one from me, {first name} 🙌 If you ever want new brow clients again, just text me here — I'll make it easy. Wishing you a great season!" },
  ],
  bf1: [
    { when: "Text · day 0", channel: "Text", note: "sent by Natassa to some, Nicolas to others", body: "Hi {first name}, it's {Natassa or Nicolas} from PMU Bookings! 🖤 Want more brow clients from Black Friday? We'll run your Black Friday ads and book the clients for you. No monthly fee, you pay only $65 when one shows up. Want in?" },
  ],
  bfwb: [
    { when: "Text · day 0", channel: "Text", body: "Hi {first name}, it's Nicolas from PMU Bookings! Quick one before Black Friday 🖤 We still have a few pay-per-appointment spots: we run your ads and book the clients, no monthly fee, and you only pay when a client shows up. Want me to save one for you? I can get you live this week." },
  ],
  bf2: [
    { when: "Text · day 0", channel: "Text", note: "sent by Edgar to some, Diego to others", body: "Hi {first name}, it's {Edgar or Diego} from PMU Bookings! 🖤 Want more brow clients from Black Friday? We'll run your Black Friday ads and book the clients for you. No monthly fee, you pay only $65 when one shows up. Want in?" },
  ],
  dec3: [
    { when: "Version A · day 0", channel: "Text", note: "some people got A, others got B", body: "Hi {first name}, it's Nicolas from PMU Bookings 🖤 Is your January calendar full? We fill it with new brow clients. No monthly fee, you only pay $65 when a client shows up. Want details?" },
    { when: "Version B · day 0", channel: "Text", body: "Hi {first name}, it's Nicolas from PMU Bookings! 🖤 Want more brow clients in December? We'll run your ads and book the clients for you. No monthly fee, you pay only $65 when one shows up. Want in?" },
  ],
  aiOffer: [
    { when: "Version A · day 0", channel: "Text", note: "most got A (asks her price), some got B", body: "Hi {first name}, it's Stephanie from PMU Bookings 🖤 Since the monthly plan wasn't the right fit, we opened a few pay-per-appointment spots: no monthly fee, you only pay when a new client actually shows up. Quick question: how much do you charge for brows right now?" },
    { when: "Version B · day 0", channel: "Text", body: "Hi {first name}, it's Stephanie from PMU Bookings 🖤 Since the monthly plan wasn't the right fit, we opened a few pay-per-appointment spots: no monthly fee, you only pay when a new client actually shows up. Want the details?" },
  ],
  nr: [
    { when: "Text 1 · day 0", channel: "Text", body: "Hi {first name}, it's Nicolas from PMU Bookings 🙂 Are you taking new brow clients in January? We bring them to you and book them on your calendar, with no monthly fee. What do you charge for brows right now?" },
    { when: "Text 2 · day 4", channel: "Text", body: "Hey {first name}, Nicolas here. We still have a few spots open in your area for January. Want me to send you how it works?" },
  ],
};

export type BlastMsg = { direction?: string; messageType?: string; dateAdded: string; body?: string };
export type BlastAppt = { calendarId?: string; appointmentStatus?: string; dateAdded?: string; startTime?: string; deleted?: boolean };
export type BlastPerson = { id: string; name: string; convId?: string; msgs: BlastMsg[]; appts: BlastAppt[]; tags?: string[] };
export type SignedProof = (p: { id: string; name: string; email?: string; phone?: string }) => number | null; // signed date (ms) or null

export type BlastRow = {
  key: string; name: string; from: string; beforeQs?: boolean; refreshedAt: string;
  sent: number; replied: number; positive: number; negative: number; unsure: number; booked: number; closed: number;
  people: { replied: TrackerPerson[]; booked: TrackerPerson[]; closed: TrackerPerson[] };
  // Everyone who got this blast's text, for the whole-pool totals (each person counted once there).
  members?: PoolMember[];
};
/** One person in one blast. t0 = when this blast's text reached her (ms). */
export type PoolMember = { id: string; name: string; convId?: string; t0: number; mood?: "positive" | "negative" | "unsure"; reply?: string; booked?: boolean; signed?: string; follow?: boolean };
export type PoolPerson = TrackerPerson & { first: string; lists: string[] };
export type WholePool = { lists: number; pool: number; replied: number; positive: number; negative: number; unsure: number; booked: number; signed: number; follow: number; quiet: number;
  people: Record<"pool" | "replied" | "positive" | "negative" | "unsure" | "booked" | "signed" | "follow" | "quiet", PoolPerson[]> };

/** Everyone who ever got a Quick Start / pay-per-appointment offer, each person ONCE (pure: tested).
    Her mood = her replies to the LATEST offer she answered. Booked / signed = in any offer.
    Still in follow-ups = not signed, not a no, and still being followed up. Quiet = no reply and nothing more planned. */
export function wholePool(rows: Record<string, BlastRow>): WholePool {
  const by = new Map<string, { m: PoolMember; first: number; lists: string[]; moodAt: number; booked: boolean; signed?: string; follow: boolean }>();
  for (const def of BLASTS) {
    const r = rows[def.key];
    for (const m of r?.members ?? []) {
      const x = by.get(m.id) ?? { m: { ...m, mood: undefined, reply: undefined }, first: m.t0, lists: [], moodAt: -1, booked: false, follow: false };
      x.first = Math.min(x.first, m.t0); x.lists.push(def.name);
      if (m.mood && m.t0 > x.moodAt) { x.moodAt = m.t0; x.m.mood = m.mood; x.m.reply = m.reply; }
      x.booked ||= !!m.booked; x.signed ??= m.signed; x.follow ||= !!m.follow;
      if (m.convId) x.m.convId = m.convId;
      by.set(m.id, x);
    }
  }
  const L: WholePool["people"] = { pool: [], replied: [], positive: [], negative: [], unsure: [], booked: [], signed: [], follow: [], quiet: [] };
  for (const x of by.values()) {
    const fd = new Date(x.first).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "numeric", day: "numeric" });
    const p: PoolPerson = { id: x.m.id, name: x.m.name, ...(x.m.convId ? { convId: x.m.convId } : {}), ...(x.m.mood ? { mood: x.m.mood, reply: x.m.reply } : {}),
      first: fd, lists: x.lists, note: x.signed ? `signed ${x.signed}` : `${x.lists.length} offer${x.lists.length > 1 ? "s" : ""} · first ${fd}` };
    L.pool.push(p);
    if (x.m.mood) { L.replied.push(p); L[x.m.mood].push(p); }
    if (x.booked) L.booked.push(p);
    if (x.signed) L.signed.push(p);
    if (!x.signed && x.m.mood !== "negative" && x.follow) L.follow.push(p);
    else if (!x.signed && !x.m.mood && !x.booked) L.quiet.push(p);
  }
  for (const k of Object.keys(L) as (keyof typeof L)[]) L[k].sort((a, b) => a.name.localeCompare(b.name));
  return { lists: BLASTS.filter((b) => rows[b.key]).length, pool: L.pool.length, replied: L.replied.length, positive: L.positive.length, negative: L.negative.length, unsure: L.unsure.length,
    booked: L.booked.length, signed: L.signed.length, follow: L.follow.length, quiet: L.quiet.length, people: L };
}

export type QsCoach = { coach: string; booked: number; closed: number };
export type QsClosed = { refreshedAt: string; booked: number; closed: number; people: { booked: TrackerPerson[]; closed: TrackerPerson[]; noProof: TrackerPerson[] };
  /** Same people, split by who took the call (CEO tab, owner 12/21/2026). Adds up to booked / closed. */
  byCoach?: QsCoach[] };
/** New pay-per-appointment sign-ups since SIGNUPS_SINCE (owner 12/21/2026: "13 new sign-ups since 11/19 · 7 from Quick Start Calls"). */
export type QsSignups = { refreshedAt: string; since: string; count: number; fromQs: number; people: TrackerPerson[] };
/** Past clients from the Win-back list (owner 12/22/2026: one Offers tracker for Quick Start + Win-back).
    cameBack = texted by win-back and marked "Came back" on the Win-back tab. all = every past client (id + name). */
export type QsPastClients = { refreshedAt: string; total: number; all: TrackerPerson[]; cameBack: TrackerPerson[] };
export type QsBlastsState = { rows: Record<string, BlastRow>; tried?: Record<string, string>; closed?: QsClosed; signups?: QsSignups; pastClients?: QsPastClients };

export type WinbackRow = { contact_id: string | null; owner_name: string | null; outcome: string | null; batch_no: number | null; replied_at: string | null };
/** Pure: tested. Came back = got a win-back text (batch) and the owner/team set "Came back" (outcome won). */
export function pastClients(rows: WinbackRow[], now = Date.now()): QsPastClients {
  const all: TrackerPerson[] = [];
  const cameBack: TrackerPerson[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const id = r.contact_id ?? "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = (r.owner_name ?? "").trim() || "(no name)";
    all.push({ id, name });
    if (r.outcome === "won" && r.batch_no != null) {
      const day = r.replied_at ? new Date(r.replied_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" }) : null;
      cameBack.push({ id, name, note: `past client · came back${day ? ` · answered the win-back text ${day}` : ""}` });
    }
  }
  cameBack.sort((a, b) => a.name.localeCompare(b.name));
  return { refreshedAt: new Date(now).toISOString(), total: rows.length, all, cameBack };
}

const OLDEST_OFFER = Date.parse("2026-10-15T00:00:00Z");
const ms = (s?: string) => (s ? Date.parse(s) : NaN); // messages: ISO with Z. Bookings: Pacific local, no offset → ptLocalMs
const isOurBlastText = (m: BlastMsg, fp: RegExp) => m.direction === "outbound" && /SMS/.test(m.messageType ?? "") && fp.test(m.body ?? "");

/** One blast line from the people in it (pure: tested). */
export function blastRow(def: BlastDef, people: (BlastPerson & { signedAt: number | null })[], now = Date.now()): BlastRow {
  const start = ms(def.from) - DAY;
  const later = BLASTS.filter((b) => ms(b.from) > ms(def.from));
  const row: BlastRow = { key: def.key, name: def.name, from: def.from, ...(def.beforeQs ? { beforeQs: true } : {}), refreshedAt: new Date(now).toISOString(), sent: 0, replied: 0, positive: 0, negative: 0, unsure: 0, booked: 0, closed: 0, people: { replied: [], booked: [], closed: [] } };
  for (const p of people) {
    const t0 = p.msgs.filter((m) => ms(m.dateAdded) >= start && isOurBlastText(m, def.fp)).map((m) => ms(m.dateAdded)).sort((a, b) => a - b)[0];
    if (t0 === undefined) continue; // in the list but never got this text: not counted
    // Her window ends when a LATER blast text reaches her (so a reply is counted once).
    const nextT = p.msgs.filter((m) => ms(m.dateAdded) > t0 && later.some((b) => isOurBlastText(m, b.fp) && ms(m.dateAdded) >= ms(b.from) - DAY)).map((m) => ms(m.dateAdded));
    const t1 = nextT.length ? Math.min(...nextT) : Infinity;
    row.sent++;
    const me: TrackerPerson = { name: p.name, id: p.id, ...(p.convId ? { convId: p.convId } : {}) };
    // Our own text sometimes comes back as an "inbound" copy: never count it as her reply.
    const ourOwn = new Set(p.msgs.filter((m) => m.direction === "outbound").map((m) => (m.body ?? "").trim().slice(0, 60)).filter(Boolean));
    const replies = p.msgs.filter((m) => m.direction === "inbound" && WRITTEN.has(m.messageType ?? "") && (m.body ?? "").trim() && !ourOwn.has((m.body ?? "").trim().slice(0, 60)) && ms(m.dateAdded) > t0 && ms(m.dateAdded) < t1)
      .sort((a, b) => ms(a.dateAdded) - ms(b.dateAdded)).map((m) => (m.body ?? "").trim());
    const booked = p.appts.some((a) => a.calendarId === QS_CAL && !a.deleted && ptLocalMs(a.dateAdded) > t0 && ptLocalMs(a.dateAdded) < t1);
    const stopped = replies.some((r) => /^\s*stop\b/i.test(r));
    if (replies.length) {
      const { mood, line } = replyMoodLine(replies, stopped, booked);
      row.replied++; row[mood]++;
      row.people.replied.push({ ...me, mood, reply: line.slice(0, 140) });
    } else if (booked) { row.positive++; }
    if (booked) { row.booked++; row.people.booked.push(me); }
    // Still being followed up: the pay-per-appointment AI is on for her (and not switched off / stopped),
    // or (current campaign) no reply yet and our follow-up texts are not all sent.
    const tags = (p.tags ?? []).map((t) => t.toLowerCase());
    const aiOn = tags.includes("ppa ai on") && !tags.some((t) => ["ai off", "ppa checkins stop", "ppa opt out", "dnd"].includes(t));
    const ours = p.msgs.filter((m) => m.direction === "outbound" && /SMS/.test(m.messageType ?? "") && ms(m.dateAdded) >= t0 && ms(m.dateAdded) < t1).length;
    const follow = aiOn || (!!def.followTexts && !replies.length && ours < def.followTexts);
    const signedOk = p.signedAt != null && p.signedAt >= t0 - DAY;
    (row.members ??= []).push({ ...me, t0, ...(replies.length ? (({ mood, line }) => ({ mood, reply: line.slice(0, 140) }))(replyMoodLine(replies, stopped, booked)) : {}), ...(booked ? { booked: true } : {}),
      ...(signedOk ? { signed: new Date(p.signedAt!).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" }) } : {}), ...(follow ? { follow: true } : {}) });
    if (p.signedAt != null && p.signedAt >= t0 - DAY && (replies.length || booked)) { row.closed++; row.people.closed.push({ ...me, note: `signed ${new Date(p.signedAt).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" })}` }); }
  }
  for (const k of ["replied", "booked", "closed"] as const) row.people[k].sort((a, b) => a.name.localeCompare(b.name));
  return row;
}

/** Everyone ever booked on the ⚡ Quick Start Call calendar, and who signed (pure: tested). */
export function qsClosed(people: (BlastPerson & { signedAt: number | null })[], now = Date.now()): QsClosed {
  const out: QsClosed = { refreshedAt: new Date(now).toISOString(), booked: 0, closed: 0, people: { booked: [], closed: [], noProof: [] } };
  for (const p of people) {
    const qs = p.appts.filter((a) => a.calendarId === QS_CAL && !a.deleted);
    const kept = qs.filter((a) => !/cancel|invalid/i.test(a.appointmentStatus ?? ""));
    if (!kept.length) continue;
    const me: TrackerPerson = { name: p.name, id: p.id, ...(p.convId ? { convId: p.convId } : {}) };
    const firstBooked = Math.min(...qs.map((a) => ptLocalMs(a.dateAdded)).filter((x) => !Number.isNaN(x)));
    out.booked++; out.people.booked.push(me);
    // Setters close on the discovery call, BEFORE the Quick Start Call: a signature up to 30 days before her first booking counts.
    if (p.signedAt != null && p.signedAt >= firstBooked - 30 * DAY) {
      out.closed++; out.people.closed.push({ ...me, note: `signed ${new Date(p.signedAt).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" })}` });
    } else out.people.noProof.push(me);
  }
  for (const k of ["booked", "closed", "noProof"] as const) out.people[k].sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/** Split the booked / closed people by the coach on their first kept Quick Start booking (pure: tested).
 *  Everyone booked lands in exactly one row, so the rows add up to the tracker's own totals. */
export function coachSplit(c: QsClosed, coachOf: (contactId: string) => string): QsCoach[] {
  const m = new Map<string, QsCoach>();
  const row = (id: string) => { const k = coachOf(id) || "Unassigned"; const r = m.get(k) ?? { coach: k, booked: 0, closed: 0 }; m.set(k, r); return r; };
  for (const p of c.people.booked) row(p.id ?? "").booked++;
  for (const p of c.people.closed) row(p.id ?? "").closed++;
  return [...m.values()].sort((a, b) => b.booked - a.booked || a.coach.localeCompare(b.coach));
}

export const SIGNUPS_SINCE = "2026-11-19T08:00:00Z"; // 11/19 00:00 Pacific
export const LAUNCH_CAL = "cxvzMMBnJvcp0LK6CYsy"; // 🚀 Launch Call (client calendar)
export type SignupPerson = { id: string; name: string; convId?: string; signedAt: number | null; launches: number[] };
/** New = on the pay-per-appointment list, signed or had her first Launch Call on/after `since`, and no Launch Call before it
 *  (past clients and monthly clients who switched all had one). Pure: tested. */
export function newSignups(people: SignupPerson[], qsClosedIds: Set<string>, since = Date.parse(SIGNUPS_SINCE), now = Date.now()): QsSignups {
  const out: TrackerPerson[] = [];
  const seen = new Set<string>();
  for (const p of people) {
    if (!p.id || seen.has(p.id)) continue;
    if (p.launches.some((t) => t < since)) continue;
    const start = [p.signedAt ?? NaN, ...p.launches].filter((t) => !Number.isNaN(t) && t >= since).sort((a, b) => a - b)[0];
    if (start == null) continue;
    seen.add(p.id);
    const day = new Date(start).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" });
    out.push({ name: p.name, id: p.id, ...(p.convId ? { convId: p.convId } : {}), note: `${p.signedAt != null && p.signedAt >= since ? "signed" : "launch call"} ${day}${qsClosedIds.has(p.id) ? " · Quick Start Call" : ""}` });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { refreshedAt: new Date(now).toISOString(), since: new Date(since).toISOString(), count: out.length, fromQs: out.filter((x) => qsClosedIds.has(x.id)).length, people: out };
}

// ---------- live read (GHL + signed agreements) ----------

type Ghl = <T>(tok: string, path: string, version?: string) => Promise<T>;
type Svc = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");
const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "").slice(-10);

/** Signed agreements: our e-sign (by GHL id / email / phone) + the signed list (by full name). */
export async function loadSignedProof(svc: Svc): Promise<SignedProof> {
  const [{ data: sig }, { data: sheet }] = await Promise.all([
    svc.from("agreement_signatures").select("ghl_contact_id,partner_email,signer_email,partner_phone,signed_at,voided_at").not("signed_at", "is", null).is("voided_at", null),
    svc.from("signed_agreements").select("data"),
  ]);
  const byId = new Map<string, number>(), byEmail = new Map<string, number>(), byPhone = new Map<string, number>(), byName = new Map<string, number>();
  const keep = (m: Map<string, number>, k: string, t: number) => { if (k && !Number.isNaN(t) && (!m.has(k) || m.get(k)! < t)) m.set(k, t); };
  for (const r of (sig ?? []) as Array<Record<string, string | null>>) {
    const t = Date.parse(r.signed_at ?? "");
    keep(byId, r.ghl_contact_id ?? "", t); keep(byEmail, (r.partner_email ?? "").toLowerCase().trim(), t); keep(byEmail, (r.signer_email ?? "").toLowerCase().trim(), t);
    const ph = digits(r.partner_phone); if (ph.length === 10) keep(byPhone, ph, t);
  }
  for (const r of (sheet ?? []) as Array<{ data: Record<string, string> }>) {
    const [m, d, y] = String(r.data?.["Signed Date"] ?? "").split("/").map(Number);
    if (y) keep(byName, norm(r.data["Full Name"]), Date.UTC(y, m - 1, d, 12));
  }
  return (p) => {
    const hits = [byId.get(p.id), byEmail.get((p.email ?? "").toLowerCase().trim()), byPhone.get(digits(p.phone)), byName.get(norm(p.name))].filter((x): x is number => x != null);
    return hits.length ? Math.max(...hits) : null;
  };
}

type Contact = { id: string; firstName?: string; lastName?: string; contactName?: string; email?: string; phone?: string; tags?: string[] };
async function readPeople(tok: string, loc: string, ghl: Ghl, ids: string[], proof: SignedProof, deadline: number): Promise<(BlastPerson & { signedAt: number | null })[]> {
  const out: (BlastPerson & { signedAt: number | null })[] = [];
  let next = 0, late = false;
  const worker = async () => {
    while (next < ids.length) {
      if (Date.now() > deadline) { late = true; return; }
      const id = ids[next++];
      try {
        const c = (await ghl<{ contact?: Contact }>(tok, `/contacts/${id}`)).contact ?? { id };
        const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${loc}&contactId=${id}`);
        const msgs: BlastMsg[] = [];
        // Busy chats (new clients) pass 100 messages fast: page back to October so old offer texts are still seen.
        for (const cv of conv.conversations ?? []) {
          let last: string | null = null;
          for (let page = 0; page < 5; page++) {
            const r: { messages?: { messages?: (BlastMsg & { id?: string })[]; nextPage?: boolean; lastMessageId?: string } } =
              await ghl(tok, `/conversations/${cv.id}/messages?limit=100${last ? `&lastMessageId=${last}` : ""}`);
            const mm = r.messages?.messages ?? [];
            msgs.push(...mm);
            const oldest = mm.length ? Math.min(...mm.map((m) => ms(m.dateAdded))) : 0;
            if (!r.messages?.nextPage || !mm.length || oldest < OLDEST_OFFER) break;
            last = r.messages?.lastMessageId ?? mm[mm.length - 1].id ?? null;
            if (!last) break;
          }
        }
        const appts = (await ghl<{ events?: (BlastAppt & { calendarId?: string })[] }>(tok, `/contacts/${id}/appointments`)).events ?? [];
        const name = `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || c.contactName || "(no name)";
        out.push({ id, name, convId: conv.conversations?.[0]?.id, msgs, appts, tags: c.tags ?? [], signedAt: proof({ id, name, email: c.email, phone: c.phone }) });
      } catch { /* one person failing does not stop the line */ }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  if (late) throw new Error("out of time"); // half a line would be wrong: keep the last one
  return out;
}

async function tagIds(tok: string, loc: string, base: string, tag: string): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; page <= 10; page++) {
    const r = await fetch(`${base}/contacts/search`, { method: "POST", headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" }, body: JSON.stringify({ locationId: loc, page, pageLimit: 100, filters: [{ field: "tags", operator: "eq", value: tag }] }), cache: "no-store" });
    if (!r.ok) throw new Error(`GHL contact search failed (${r.status})`);
    const d = (await r.json()) as { contacts?: { id: string }[] };
    ids.push(...(d.contacts ?? []).map((c) => c.id));
    if ((d.contacts ?? []).length < 100) break;
  }
  return ids;
}

/** Everyone marked pay-per-appointment on the financing sheet (synced), found in Clients Master + live in GHL. */
export async function readSignupPeople(svc: Svc, tok: string, loc: string, base: string, ghl: Ghl, proof: SignedProof, deadline: number): Promise<SignupPerson[]> {
  const [{ data: pay }, { data: cm }] = await Promise.all([
    svc.from("client_payments").select("client_name, owner_key, payment_status"),
    svc.from("clients_master").select("data"),
  ]);
  const keys = new Set<string>();
  for (const p of (pay ?? []) as Array<{ client_name: string; owner_key: string; payment_status: string | null }>) {
    if (!/pp[as]/i.test(p.payment_status ?? "")) continue;
    keys.add(p.owner_key); keys.add(normalizeOwnerKey(p.client_name));
    for (const m of String(p.client_name ?? "").matchAll(/\(([^)]+)\)/g)) keys.add(normalizeOwnerKey(m[1]));
  }
  keys.delete("");
  const rows: Array<{ name: string; contactId: string; email: string; phone: string }> = [];
  for (const r of (cm ?? []) as Array<{ data: Record<string, unknown> }>) {
    const raw = String(r.data?.["Owner Full Name"] ?? "");
    const ks = [normalizeOwnerKey(raw), raw.trim().toLowerCase()];
    for (const m of raw.matchAll(/\(([^)]+)\)/g)) ks.push(normalizeOwnerKey(m[1]));
    if (!ks.some((k) => k && keys.has(k))) continue;
    rows.push({ name: raw.trim(), contactId: String(r.data?.["Contact ID"] ?? "").trim(), email: String(r.data?.["Email"] ?? "").trim().toLowerCase(), phone: String(r.data?.["Phone"] ?? "") });
  }
  const out: SignupPerson[] = [];
  let next = 0, late = false;
  const worker = async () => {
    while (next < rows.length) {
      if (Date.now() > deadline) { late = true; return; }
      const r = rows[next++];
      try {
        // Clients Master's id is sometimes from another account: fall back to email, then phone, in the agency.
        const find = async (field: string, value: string) => {
          if (!value) return "";
          const s = await fetch(`${base}/contacts/search`, { method: "POST", headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" }, body: JSON.stringify({ locationId: loc, page: 1, pageLimit: 1, filters: [{ field, operator: "eq", value }] }), cache: "no-store" });
          return s.ok ? ((await s.json()) as { contacts?: { id: string }[] }).contacts?.[0]?.id ?? "" : "";
        };
        const ph = r.phone.replace(/\D/g, "");
        let id = "", events: (BlastAppt & { calendarId?: string; startTime?: string })[] | null = null;
        for (const pick of [async () => r.contactId, () => find("email", r.email), () => find("phone", ph.length === 10 ? `+1${ph}` : ph ? `+${ph}` : "")]) {
          const cand = await pick();
          if (!cand) continue;
          try { events = (await ghl<{ events?: (BlastAppt & { calendarId?: string; startTime?: string })[] }>(tok, `/contacts/${cand}/appointments`)).events ?? []; id = cand; break; } catch { /* try the next way */ }
        }
        if (!id || !events) continue;
        const launches = events.filter((e) => e.calendarId === LAUNCH_CAL && !e.deleted && !/cancel|invalid/i.test(e.appointmentStatus ?? "")).map((e) => ptLocalMs(e.startTime)).filter((t) => !Number.isNaN(t));
        const conv = await ghl<{ conversations?: { id: string }[] }>(tok, `/conversations/search?locationId=${loc}&contactId=${id}`);
        out.push({ id, name: r.name, convId: conv.conversations?.[0]?.id, signedAt: proof({ id, name: r.name, email: r.email, phone: r.phone }), launches });
      } catch { /* one person failing does not stop the count */ }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  if (late) throw new Error("out of time");
  return out;
}

/** Quick Start Calls total every run, then past blast lines, oldest-tried first, while time allows. */
type QsEvent = { contactId?: string; assignedUserId?: string; startTime?: string; appointmentStatus?: string; deleted?: boolean };
export async function refreshQsBlasts(svc: Svc, tok: string, loc: string, base: string, ghl: Ghl, prev: QsBlastsState | undefined, calEvents: () => Promise<QsEvent[]>, now = Date.now(), deadline = Date.now() + 120_000, coachName?: (userId: string) => string): Promise<QsBlastsState> {
  const proof = await loadSignedProof(svc);
  const rows = { ...(prev?.rows ?? {}) };
  let closed = prev?.closed;
  try { // the total first (about 20 people), every run
    const events = await calEvents();
    const ids = [...new Set(events.map((e) => e.contactId ?? "").filter(Boolean))];
    closed = qsClosed(await readPeople(tok, loc, ghl, ids, proof, deadline), now);
    if (coachName) {
      // Who took her call: the coach on her first booking that was not cancelled.
      const first = new Map<string, QsEvent>();
      for (const e of [...events].filter((x) => !x.deleted && !/cancel|invalid/i.test(x.appointmentStatus ?? "")).sort((a, b) => ms(a.startTime) - ms(b.startTime))) {
        if (e.contactId && !first.has(e.contactId)) first.set(e.contactId, e);
      }
      closed.byCoach = coachSplit(closed, (id) => { const u = first.get(id)?.assignedUserId; return u ? coachName(u) : "Unassigned"; });
    }
  } catch { /* keep the last total */ }
  let signups = prev?.signups;
  try {
    const sp = await readSignupPeople(svc, tok, loc, base, ghl, proof, deadline);
    // "From Quick Start Calls" = she had a kept Quick Start booking, signed or not; matched by id or name
    // (some clients have two GHL contacts: Massiel booked on one and signed on the other).
    const qsPeople = [...(closed?.people.booked ?? [])];
    const qsNames = new Set(qsPeople.map((p) => norm(p.name)).filter(Boolean));
    const qsIds = new Set([...qsPeople.map((p) => p.id), ...sp.filter((p) => qsNames.has(norm(p.name))).map((p) => p.id)]);
    signups = newSignups(sp, qsIds, Date.parse(SIGNUPS_SINCE), now);
  } catch { /* keep the last count */ }
  let past = prev?.pastClients;
  try {
    const { data, error } = await svc.from("winback_contacts").select("contact_id, owner_name, outcome, batch_no, replied_at").order("sheet_row").range(0, 4999);
    if (!error && data) past = pastClients(data as WinbackRow[], now);
  } catch { /* keep the last list */ }
  // Oldest-tried first; as many lines as time allows (a line that runs out of time is kept as it was, and waits its turn).
  const tried = { ...(prev?.tried ?? {}) };
  const order = [...BLASTS].sort((a, b) => ms(tried[a.key] ?? "1970-01-01") - ms(tried[b.key] ?? "1970-01-01"));
  for (const def of order) {
    if (Date.now() > deadline - 60_000) break;
    tried[def.key] = new Date().toISOString();
    try {
      let ids: string[];
      if (def.source === "winback") {
        const { data } = await svc.from("winback_contacts").select("contact_id").not("batch_no", "is", null);
        ids = ((data ?? []) as { contact_id: string | null }[]).map((r) => r.contact_id ?? "").filter(Boolean);
      } else if (def.source === "aiOffer") {
        const { data } = await svc.from("ppa_offer_sends").select("contact_id").eq("status", "ok");
        ids = [...(await tagIds(tok, loc, base, "ppa ai on")), ...((data ?? []) as { contact_id: string }[]).map((r) => r.contact_id)];
      } else ids = await tagIds(tok, loc, base, def.tag!);
      rows[def.key] = blastRow(def, await readPeople(tok, loc, ghl, [...new Set(ids)], proof, deadline), now);
    } catch { /* keep the last line */ }
  }
  return { rows, tried, ...(closed ? { closed } : {}), ...(signups ? { signups } : {}), ...(past ? { pastClients: past } : {}) };
}
