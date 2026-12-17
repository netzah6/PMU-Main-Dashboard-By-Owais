import Anthropic from "@anthropic-ai/sdk";
import { createServiceClient } from "@/lib/supabase/server";
import { getPpaRoster } from "@/lib/ppa";
import { getAppLocationToken } from "@/lib/ghl-app";

// ── Chat scan: find bookings that only exist in the conversation ─────────────
// Last line of detection for pay-per-show. Deposits, done-stages, and calendar
// appointments are all deterministic; this pass reads recent GHL conversations
// of PPS clients' leads that NONE of those paths cover and asks Claude whether
// the artist and the lead actually agreed on an appointment in chat.
//
// Findings are REVIEW CANDIDATES only — they show up in a review panel with
// the evidence quoted, and a human decides to bill or dismiss. Nothing found
// here is ever auto-charged: chat is too fuzzy to move money on.

const GHL_BASE = "https://services.leadconnectorhq.com";
const CONV_VERSION = "2021-04-15";
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";
// 30 days (owner standing order 12/17/2026: scan before every Monday charge so
// chat-only bookings are billed). 14 days missed bookings agreed earlier.
const LOOKBACK_DAYS = 30;
const PAGE_SIZE = 100;
const MAX_PAGES = 5; // up to 500 recent chats per client — busy studios pass 100 in 30 days

// Cheap prefilter so Claude only reads conversations that could plausibly
// contain a booking — most threads are price questions and silence.
const BOOKING_HINTS =
  /\b(book|appoint|schedul|confirm|see you|address|deposit|reschedul|come in|slot|available|opening|tomorrow|tonight|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\d{1,2}\s*(:\d{2})?\s*(am|pm)/i;

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}`, Version: CONV_VERSION, Accept: "application/json" };
}

type Conv = { id: string; contactId: string | null; contactName: string; lastMessageAt: string | null };

async function recentConversations(locationId: string, token: string, cutoffMs: number): Promise<Conv[]> {
  const out: Conv[] = [];
  let after = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${GHL_BASE}/conversations/search?locationId=${locationId}&limit=${PAGE_SIZE}&sortBy=last_message_date&sort=desc${after}`;
    const r = await fetch(url, { headers: authHeaders(token) });
    if (!r.ok) break;
    const j = (await r.json()) as { conversations?: Array<Record<string, unknown>> };
    const raw = j.conversations ?? [];
    for (const c of raw) {
      const ts = Number(c.lastMessageDate ?? 0);
      out.push({
        id: String(c.id),
        contactId: (c.contactId as string) ?? null,
        contactName: String(c.contactName ?? c.fullName ?? "").trim(),
        lastMessageAt: ts > 0 ? new Date(ts).toISOString() : null,
      });
    }
    const lastTs = Number(raw[raw.length - 1]?.lastMessageDate ?? 0);
    if (raw.length < PAGE_SIZE || !lastTs || lastTs < cutoffMs) break; // sorted newest first
    after = `&startAfterDate=${lastTs}`;
  }
  return out;
}

async function threadText(conversationId: string, token: string): Promise<string> {
  const r = await fetch(`${GHL_BASE}/conversations/${conversationId}/messages?limit=100`, { headers: authHeaders(token) });
  if (!r.ok) return "";
  const j = (await r.json()) as { messages?: { messages?: Array<Record<string, unknown>> } };
  const raw = j.messages?.messages ?? [];
  // Oldest-first, text only, last 40 messages — enough context without paying
  // for the whole history.
  return raw
    .filter((m) => String(m.body ?? "").trim())
    .reverse()
    .slice(-40)
    .map((m) => `${String(m.direction ?? "") === "inbound" ? "Lead" : "Artist"}: ${String(m.body).slice(0, 500)}`)
    .join("\n");
}

type Verdict = { booked: boolean; when: string | null; when_iso: string | null; evidence: string | null };

async function classify(anthropic: Anthropic, transcript: string): Promise<Verdict> {
  const res = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 300,
    system: [
      `Today's date is ${new Date().toISOString().slice(0, 10)}.`,
      "You review SMS/DM conversations between a permanent-makeup artist and a prospective client.",
      "Decide whether they AGREED ON A CONCRETE APPOINTMENT in this conversation — a specific day and/or time that both sides confirmed, or clear evidence a session already happened.",
      "NOT enough: interest, price talk, 'I'll check my schedule', an unanswered proposal, or the artist sending a booking link with no confirmed slot.",
      'Reply with ONLY a JSON object: {"booked": boolean, "when": string|null, "when_iso": string|null, "evidence": string|null}.',
      "\"when\" = the agreed day/time as stated (e.g. \"Friday 2pm\", \"Aug 20\"). \"when_iso\" = that same day resolved to YYYY-MM-DD using today's date (null if you cannot resolve it). \"evidence\" = a SHORT verbatim quote (max 200 chars) showing the agreement. Use null when booked is false.",
    ].join("\n"),
    messages: [{ role: "user", content: transcript.slice(0, 12000) }],
  });
  const text = res.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
  try {
    const m = text.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : text) as Verdict;
    const iso = typeof j.when_iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.when_iso) ? j.when_iso : null;
    return { booked: !!j.booked, when: j.when ?? null, when_iso: iso, evidence: j.evidence ?? null };
  } catch {
    return { booked: false, when: null, when_iso: null, evidence: null };
  }
}

export interface ChatScanSummary {
  clients: number;
  conversations: number;
  scanned: number;
  flagged: number;
  skippedKnownBillable: number;
  partial: boolean;
  errors: string[];
}

export async function scanChats(deadlineMs = 240_000): Promise<ChatScanSummary> {
  const started = Date.now();
  const svc = createServiceClient();
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const { clients: roster } = await getPpaRoster();
  const ownerKeys = roster.map((c) => c.ownerKey);

  // Contacts already covered by a deterministic billing path — their chats
  // don't need reading: deposit leads, done-stage leads, calendar-booked leads.
  const covered = new Set<string>();
  const [refRes] = await Promise.all([
    // select("*"): keep_ppa_fee may not exist yet; a missing column must not
    // empty this list (that would let refunded leads bill from chat).
    svc.from("deposit_refunds").select("*").eq("status", "refunded"),
  ]);
  // Refunded deposit = session never happened; that lead's chats must not
  // produce a billable flag (names matched by containment — refund records
  // often carry a shorter form of the name).
  const normName = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // A "refund but keep the PPA fee" refund (owner, 11/11/2026) still bills.
  const refundNames = ((refRes.data ?? []) as Array<{ contact_name: string | null; keep_ppa_fee?: boolean }>)
    .filter((r) => r.keep_ppa_fee !== true)
    .map((r) => normName(r.contact_name)).filter((n) => n.length >= 6);
  const isRefundedName = (name: string | null) => {
    const n = normName(name);
    return n.length >= 6 && refundNames.some((r) => r.includes(n) || n.includes(r));
  };
  // Page past the 1,000-row cap: a cut-off list let a lead on the calendar be
  // scanned and billed a second time from chat (11/03/2026).
  const pages: Array<(from: number, to: number) => PromiseLike<{ data: unknown[] | null }>> = [
    (a, b) => svc.from("ppa_deposit_contacts").select("contact_id").in("owner_key", ownerKeys).range(a, b),
    (a, b) => svc.from("ghl_appointments").select("contact_id").in("owner_key", ownerKeys).range(a, b),
    (a, b) => svc.from("ppa_selfbooked").select("contact_id").range(a, b), // done-stage contacts (self-booked path)
  ];
  for (const fetchPage of pages) {
    for (let from = 0; ; from += 1000) {
      const { data } = await fetchPage(from, from + 999);
      const page = (data ?? []) as Array<{ contact_id: string | null }>;
      for (const r of page) if (r.contact_id) covered.add(r.contact_id);
      if (page.length < 1000) break;
    }
  }

  // Scan state: skip conversations already scanned with no new messages, and
  // anything already billed or dismissed.
  const flagBy = new Map<string, { last_message_at: string | null; billed: boolean; dismissed: boolean }>();
  // Paged: the table is past 1,000 rows, and a cut-off list re-scanned (and
  // re-paid AI for) chats already done.
  const flags: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await svc.from("ppa_chat_flags")
      .select("conversation_id, owner_key, last_message_at, scanned_at, billed, dismissed")
      .order("conversation_id").range(from, from + 999);
    flags.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  // Latest scan per client: a run stops at its time limit, so the next run
  // starts with the clients scanned longest ago (never scanned = first).
  const lastScanByOwner = new Map<string, string>();
  for (const f of flags as Array<{ conversation_id: string; owner_key: string | null; last_message_at: string | null; scanned_at: string | null; billed: boolean; dismissed: boolean }>) {
    flagBy.set(f.conversation_id, f);
    if (f.owner_key && f.scanned_at && f.scanned_at > (lastScanByOwner.get(f.owner_key) ?? "")) lastScanByOwner.set(f.owner_key, f.scanned_at);
  }

  // One location per client (all a client's leads live in her sub-account).
  // Look each client up on her own: one shared query stopped at 1,000 rows,
  // all from a few big clients, so the scan reached only 4 of 56 (checked 12/17/2026).
  const locByOwner = new Map<string, string>();
  await Promise.all(ownerKeys.map(async (key) => {
    const { data } = await svc
      .from("ghl_opportunities").select("location_id").eq("owner_key", key).not("location_id", "is", null).limit(1);
    const loc = (data as Array<{ location_id: string }> | null)?.[0]?.location_id;
    if (loc) locByOwner.set(key, loc);
  }));

  const cutoff = Date.now() - LOOKBACK_DAYS * 24 * 3600 * 1000;
  const summary: ChatScanSummary = { clients: 0, conversations: 0, scanned: 0, flagged: 0, skippedKnownBillable: 0, partial: false, errors: [] };

  const order = [...roster].sort((x, y) =>
    (lastScanByOwner.get(x.ownerKey) ?? "").localeCompare(lastScanByOwner.get(y.ownerKey) ?? ""));
  for (const client of order) {
    if (Date.now() - started > deadlineMs) { summary.partial = true; break; }
    const locationId = locByOwner.get(client.ownerKey);
    if (!locationId) continue;
    summary.clients++;
    try {
      const t = await getAppLocationToken(locationId);
      if (!t.token) continue;
      const convs = await recentConversations(locationId, t.token, cutoff);
      for (const conv of convs) {
        if (Date.now() - started > deadlineMs) { summary.partial = true; break; }
        if (!conv.lastMessageAt || new Date(conv.lastMessageAt).getTime() < cutoff) break; // sorted desc
        summary.conversations++;
        if (conv.contactId && covered.has(conv.contactId)) { summary.skippedKnownBillable++; continue; }
        if (isRefundedName(conv.contactName)) { summary.skippedKnownBillable++; continue; }
        const prev = flagBy.get(conv.id);
        if (prev && (prev.billed || prev.dismissed)) continue;
        if (prev && prev.last_message_at && conv.lastMessageAt <= prev.last_message_at) continue;

        const transcript = await threadText(conv.id, t.token);
        let verdict: Verdict = { booked: false, when: null, when_iso: null, evidence: null };
        if (transcript && BOOKING_HINTS.test(transcript)) {
          verdict = await classify(anthropic, transcript);
        }
        summary.scanned++;
        if (verdict.booked) summary.flagged++;
        await svc.from("ppa_chat_flags").upsert({
          conversation_id: conv.id,
          owner_key: client.ownerKey,
          location_id: locationId,
          contact_id: conv.contactId,
          contact_name: conv.contactName || null,
          verdict: verdict.booked ? "booked" : "none",
          detected_when: verdict.when,
          detected_date: verdict.when_iso,
          evidence: verdict.evidence,
          last_message_at: conv.lastMessageAt,
          scanned_at: new Date().toISOString(),
        }, { onConflict: "conversation_id" });
      }
    } catch (e) {
      summary.errors.push(`${client.ownerName}: ${e instanceof Error ? e.message : "scan failed"}`);
    }
  }
  return summary;
}
