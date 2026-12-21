import { replyMood, type TrackerPerson } from "@/lib/outreach-box";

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

export type BlastDef = { key: string; name: string; from: string; fp: RegExp; tag?: string; source?: "winback" | "aiOffer"; beforeQs?: boolean };
export const BLASTS: BlastDef[] = [
  { key: "winback", name: "Win-back · past clients", from: "2026-10-20", fp: /pay-per-appointment/i, source: "winback", beforeQs: true },
  { key: "bf1", name: "Black Friday blast 1", from: "2026-11-17", fp: /Black Friday/i, tag: "demo-pps-blast-1" },
  { key: "bfwb", name: "Black Friday · past clients", from: "2026-11-19", fp: /before Black Friday/i, tag: "winback-bf-followup-1" },
  { key: "bf2", name: "Black Friday blast 2", from: "2026-11-24", fp: /Black Friday/i, tag: "demo-pps-blast-2" },
  { key: "dec3", name: "December / January blast", from: "2026-12-03", fp: /brow clients in December|January calendar/i, tag: "demo-pps-blast-3" },
  { key: "aiOffer", name: "AI offer (Stephanie)", from: "2026-12-06", fp: /monthly plan wasn't the right fit/i, source: "aiOffer" },
];

export type BlastMsg = { direction?: string; messageType?: string; dateAdded: string; body?: string };
export type BlastAppt = { calendarId?: string; appointmentStatus?: string; dateAdded?: string; startTime?: string; deleted?: boolean };
export type BlastPerson = { id: string; name: string; convId?: string; msgs: BlastMsg[]; appts: BlastAppt[] };
export type SignedProof = (p: { id: string; name: string; email?: string; phone?: string }) => number | null; // signed date (ms) or null

export type BlastRow = {
  key: string; name: string; from: string; beforeQs?: boolean; refreshedAt: string;
  sent: number; replied: number; positive: number; negative: number; unsure: number; booked: number; closed: number;
  people: { replied: TrackerPerson[]; booked: TrackerPerson[]; closed: TrackerPerson[] };
};
export type QsCoach = { coach: string; booked: number; closed: number };
export type QsClosed = { refreshedAt: string; booked: number; closed: number; people: { booked: TrackerPerson[]; closed: TrackerPerson[]; noProof: TrackerPerson[] };
  /** Same people, split by who took the call (CEO tab, owner 12/21/2026). Adds up to booked / closed. */
  byCoach?: QsCoach[] };
export type QsBlastsState = { rows: Record<string, BlastRow>; tried?: Record<string, string>; closed?: QsClosed };

const ms = (s?: string) => (s ? Date.parse(s) : NaN);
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
    const replies = p.msgs.filter((m) => m.direction === "inbound" && WRITTEN.has(m.messageType ?? "") && (m.body ?? "").trim() && ms(m.dateAdded) > t0 && ms(m.dateAdded) < t1)
      .sort((a, b) => ms(a.dateAdded) - ms(b.dateAdded)).map((m) => (m.body ?? "").trim());
    const booked = p.appts.some((a) => a.calendarId === QS_CAL && !a.deleted && ms(a.dateAdded) > t0 && ms(a.dateAdded) < t1);
    const stopped = replies.some((r) => /^\s*stop\b/i.test(r));
    if (replies.length) {
      const mood = replyMood(replies, stopped, booked);
      row.replied++; row[mood]++;
      row.people.replied.push({ ...me, mood, reply: replies[replies.length - 1].slice(0, 140) });
    } else if (booked) { row.positive++; }
    if (booked) { row.booked++; row.people.booked.push(me); }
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
    const firstBooked = Math.min(...qs.map((a) => ms(a.dateAdded)).filter((x) => !Number.isNaN(x)));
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

type Contact = { id: string; firstName?: string; lastName?: string; contactName?: string; email?: string; phone?: string };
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
        for (const cv of conv.conversations ?? []) msgs.push(...((await ghl<{ messages?: { messages?: BlastMsg[] } }>(tok, `/conversations/${cv.id}/messages?limit=100`)).messages?.messages ?? []));
        const appts = (await ghl<{ events?: (BlastAppt & { calendarId?: string })[] }>(tok, `/contacts/${id}/appointments`)).events ?? [];
        const name = `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || c.contactName || "(no name)";
        out.push({ id, name, convId: conv.conversations?.[0]?.id, msgs, appts, signedAt: proof({ id, name, email: c.email, phone: c.phone }) });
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
  return { rows, tried, ...(closed ? { closed } : {}) };
}
