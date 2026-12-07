import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { getReplyAccount, sendConversationMessage } from "@/lib/ghl-conversations";
import { GHL_BASE, GHL_VERSION } from "@/lib/ghl-tasks";
import { getCheckSettings } from "@/lib/discovery-call-check";

export const maxDuration = 30;

/* "Send message" on the PPA Billing Fee check preview (owner, 12/07/2026:
   "we also want to sometimes send messages from there directly").

   Same send path as the Performance tab's "Ask the bank to approve" button
   (/api/performance/ad-spend-nudge): the text goes to the client's own contact
   in PMU Bookings On Demand, from that account's main number, through
   sendConversationMessage. The contact is the Clients Master row's
   "Contact ID", accepted only when the GHL contact has the row's email or
   phone; otherwise looked up by email, then phone. Never a guess.

   GET  ?owner_key=&run_at=  → who it would go to (name + last 4 of the phone)
   GET  ?sent=1&run_at=      → who was already sent this run's message
   POST { owner_key, run_at, contactId, message } → sends ONCE, by a human click.

   One text per client per auto-charge run: the record is an app_settings row
   "fee_check_sent:<run>:<owner>" (who + when), inserted BEFORE the send — the
   key is unique, so a double click or two teammates can't send twice.

   Switch: app_settings "fee_check_send" → { "enabled": true }. OFF until the
   send has been tested on a safe contact — with it off, the confirm still
   opens but nothing can be sent. Admin only, like every /api/ppa route.

   Test: owner_key "__owner_test__" runs the very same GET/POST, but the
   recipient is the OWNER's own phone (the number his dashboard alerts already
   text — getCheckSettings), found in the agency account by that phone. It is
   the only key that works while the switch is off, and it can never reach a
   client. GET with &status=1 reads back the last text sent to that contact. */

const OWNER_TEST = "__owner_test__";

const SWITCH_KEY = "fee_check_send";
const sentKey = (runAt: string, ownerKey: string) => `fee_check_sent:${runAt}:${ownerKey}`;
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);
const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();

type Contact = { id: string; firstName?: string; lastName?: string; email?: string; phone?: string; dnd?: boolean; locationId?: string };
type Found = { contact: Contact; owner: string } | { error: string; status: number };
type Sent = { at: string; by: string | null };

/** The owner's own contact, by the phone his alerts go to. Never created here:
 *  no contact with that phone = stop. */
async function findOwnerContact(): Promise<Found> {
  const { phone } = await getCheckSettings(createServiceClient());
  const want = digits(phone);
  if (want.length < 10) return { error: "No owner phone is set for alerts — no test target", status: 404 };
  const acct = await getReplyAccount();
  if (!acct) return { error: "PMU Bookings On Demand token not found", status: 503 };
  const H = { Authorization: `Bearer ${acct.token}`, Version: GHL_VERSION, Accept: "application/json" };
  const r = await fetch(`${GHL_BASE}/contacts/search/duplicate?locationId=${acct.locationId}&number=${encodeURIComponent(`+1${want}`)}`, { headers: H, cache: "no-store" });
  const c = r.ok ? ((await r.json()) as { contact?: Contact | null }).contact ?? null : null;
  if (!c || digits(c.phone) !== want) return { error: "No contact with the owner's phone in PMU Bookings On Demand — no test target", status: 404 };
  if (c.dnd) return { error: "The owner's contact is on Do Not Disturb — not texting", status: 422 };
  return { contact: c, owner: "Owner (test)" };
}

async function findClientContact(ownerKey: string): Promise<Found> {
  if (ownerKey === OWNER_TEST) return findOwnerContact();
  const svc = createServiceClient();
  const { data } = await svc.from("clients_master").select("data");
  const rows = ((data ?? []) as Array<{ data: Record<string, unknown> | null }>)
    .map((r) => r.data).filter((d): d is Record<string, unknown> => !!d && lower(d["Owner Full Name"]) === ownerKey);
  if (rows.length === 0) return { error: "Not found in Clients Master — text her from GHL", status: 404 };
  // Two rows with the same owner name (a second studio): only fine when they
  // point at the same person.
  const same = (k: string, f: (v: unknown) => string) => new Set(rows.map((d) => f(d[k])).filter(Boolean)).size <= 1;
  if (rows.length > 1 && !(same("Email", lower) && same("Phone", digits))) {
    return { error: "Two Clients Master rows with this name and different contact details — text her from GHL", status: 409 };
  }
  const d = rows[0];
  const owner = String(d["Owner Full Name"] ?? "").trim();

  const acct = await getReplyAccount();
  if (!acct) return { error: "PMU Bookings On Demand token not found", status: 503 };
  const H = { Authorization: `Bearer ${acct.token}`, Version: GHL_VERSION, Accept: "application/json" };
  const wantEmail = lower(d["Email"]);
  const wantPhone = digits(d["Phone"]);
  const isClient = (c: Contact | null) => !!c && (
    (!!wantEmail && lower(c.email) === wantEmail) || (!!wantPhone && digits(c.phone) === wantPhone));
  let contact: Contact | null = null;
  const cid = String(d["Contact ID"] ?? "").trim();
  if (cid) {
    const r = await fetch(`${GHL_BASE}/contacts/${encodeURIComponent(cid)}`, { headers: H });
    const c = r.ok ? ((await r.json()) as { contact?: Contact }).contact ?? null : null;
    if (c && c.locationId === acct.locationId && isClient(c)) contact = c;
  }
  const e164 = wantPhone.length === 10 ? `+1${wantPhone}` : wantPhone;
  for (const [key, val] of [["email", wantEmail], ["number", e164]] as const) {
    if (contact || !val) continue;
    const r = await fetch(`${GHL_BASE}/contacts/search/duplicate?locationId=${acct.locationId}&${key}=${encodeURIComponent(val)}`, { headers: H });
    const c = r.ok ? ((await r.json()) as { contact?: Contact | null }).contact ?? null : null;
    if (isClient(c)) contact = c;
  }
  if (!contact) return { error: `Couldn't find ${owner} in PMU Bookings On Demand by her email or phone — text her from GHL`, status: 404 };
  if (digits(contact.phone).length < 10) return { error: `${owner} has no phone number in PMU Bookings On Demand`, status: 422 };
  if (contact.dnd) return { error: `${owner} is on Do Not Disturb in PMU Bookings On Demand — not texting`, status: 422 };
  return { contact, owner };
}

async function sendEnabled(): Promise<boolean> {
  const { data } = await createServiceClient().from("app_settings").select("value").eq("key", SWITCH_KEY).maybeSingle();
  return (data as { value?: { enabled?: boolean } } | null)?.value?.enabled === true;
}

async function guard() {
  const auth = await getAuth();
  if (!auth) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (auth.role !== "admin") return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { auth };
}

export async function GET(req: NextRequest) {
  const g = await guard();
  if ("error" in g) return g.error;
  const q = req.nextUrl.searchParams;
  const runAt = String(q.get("run_at") ?? "").trim();
  if (!runAt) return NextResponse.json({ error: "run_at required" }, { status: 400 });
  const svc = createServiceClient();

  if (q.get("sent")) {
    const prefix = sentKey(runAt, "");
    const { data } = await svc.from("app_settings").select("key, value").like("key", `${prefix}%`);
    const sent: Record<string, Sent> = {};
    for (const r of (data ?? []) as Array<{ key: string; value: Sent | null }>) {
      if (r.key.startsWith(prefix) && r.value?.at) sent[r.key.slice(prefix.length)] = { at: r.value.at, by: r.value.by ?? null };
    }
    return NextResponse.json({ sent });
  }

  const ownerKey = lower(q.get("owner_key"));
  if (!ownerKey) return NextResponse.json({ error: "owner_key required" }, { status: 400 });
  const [f, enabled, { data: prev }] = await Promise.all([
    findClientContact(ownerKey), sendEnabled(),
    svc.from("app_settings").select("value").eq("key", sentKey(runAt, ownerKey)).maybeSingle(),
  ]);
  if ("error" in f) return NextResponse.json({ error: f.error }, { status: f.status });
  // Test read-back: the last text that went out to the owner's own contact.
  if (ownerKey === OWNER_TEST && q.get("status")) {
    const acct = await getReplyAccount();
    if (!acct) return NextResponse.json({ error: "PMU Bookings On Demand token not found" }, { status: 503 });
    const H = { Authorization: `Bearer ${acct.token}`, Version: "2021-04-15", Accept: "application/json" };
    const cr = await fetch(`${GHL_BASE}/conversations/search?locationId=${acct.locationId}&contactId=${encodeURIComponent(f.contact.id)}&limit=5`, { headers: H, cache: "no-store" });
    const convs = cr.ok ? ((await cr.json()) as { conversations?: Array<{ id: string }> }).conversations ?? [] : [];
    type Msg = { direction?: string; status?: string; body?: string; dateAdded?: string; messageType?: string };
    const out: Msg[] = [];
    for (const cv of convs) {
      const mr = await fetch(`${GHL_BASE}/conversations/${cv.id}/messages?limit=20`, { headers: H, cache: "no-store" });
      const ms = mr.ok ? ((await mr.json()) as { messages?: { messages?: Msg[] } }).messages?.messages ?? [] : [];
      out.push(...ms.filter((m) => m.direction === "outbound"));
    }
    out.sort((a, b) => String(b.dateAdded ?? "").localeCompare(String(a.dateAdded ?? "")));
    return NextResponse.json({ last: out.slice(0, 3).map((m) => ({ at: m.dateAdded ?? null, status: m.status ?? null, type: m.messageType ?? null, body: String(m.body ?? "").slice(0, 400) })) });
  }
  return NextResponse.json({
    toName: [f.contact.firstName, f.contact.lastName].filter(Boolean).join(" ").trim() || f.owner,
    phoneLast4: digits(f.contact.phone).slice(-4),
    from: "PMU Bookings On Demand's main number",
    // Sent back with the POST: the text goes to exactly who was confirmed.
    contactId: f.contact.id,
    sendEnabled: enabled,
    sent: (prev as { value?: Sent } | null)?.value ?? null,
  });
}

export async function POST(req: NextRequest) {
  const g = await guard();
  if ("error" in g) return g.error;
  const body = (await req.json().catch(() => ({}))) as { owner_key?: string; run_at?: string; contactId?: string; message?: string };
  const ownerKey = lower(body.owner_key);
  const runAt = String(body.run_at ?? "").trim();
  const message = String(body.message ?? "").trim();
  if (!ownerKey || !runAt || !body.contactId) return NextResponse.json({ error: "owner_key, run_at and contactId required" }, { status: 400 });
  if (!message) return NextResponse.json({ error: "Empty message — nothing sent" }, { status: 400 });
  if (message.length > 1500) return NextResponse.json({ error: "Message too long (1500 max) — nothing sent" }, { status: 400 });
  if (ownerKey !== OWNER_TEST && !(await sendEnabled())) {
    return NextResponse.json({ error: "Sending from here is switched off until it has been tested — copy the message instead (nothing sent)" }, { status: 403 });
  }
  const f = await findClientContact(ownerKey);
  if ("error" in f) return NextResponse.json({ error: `${f.error} (nothing sent)` }, { status: f.status });
  if (body.contactId !== f.contact.id) {
    return NextResponse.json({ error: "Her contact changed since you opened this — close and open it again (nothing sent)" }, { status: 409 });
  }

  // Record first: the key is unique, so only one click can ever get past here.
  const svc = createServiceClient();
  const key = sentKey(runAt, ownerKey);
  const by = g.auth.email ?? g.auth.userId;
  const at = new Date().toISOString();
  const { error: lockErr } = await svc.from("app_settings").insert({
    key, value: { at, by, contactId: f.contact.id, message }, updated_by: by, updated_at: at,
  });
  if (lockErr) {
    const { data: prev } = await svc.from("app_settings").select("value").eq("key", key).maybeSingle();
    const p = (prev as { value?: Sent } | null)?.value;
    return NextResponse.json({
      error: p?.at ? `Already sent for this run${p.by ? ` by ${p.by}` : ""} — check the chat before texting her again (nothing sent)` : "Couldn't record the send — nothing sent",
      sent: p?.at ? { at: p.at, by: p.by ?? null } : null,
    }, { status: p?.at ? 409 : 500 });
  }
  const acct = await getReplyAccount();
  const r = acct
    ? await sendConversationMessage(acct, { contactId: f.contact.id, message, channel: "SMS" })
    : { ok: false, error: "PMU Bookings On Demand token not found" };
  if (!r.ok) {
    await svc.from("app_settings").delete().eq("key", key); // not sent — don't say it was
    return NextResponse.json({ error: `Send failed: ${r.error}` }, { status: 502 });
  }
  return NextResponse.json({ ok: true, sent: { at, by } });
}
