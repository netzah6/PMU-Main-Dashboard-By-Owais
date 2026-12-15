import Anthropic from "@anthropic-ai/sdk";
import { getLessons, lessonsBlock } from "@/lib/agent-lessons";
import { OWNER_NOTES_MAX, ownerNotesBlock, ownerNotesRule } from "@/lib/agent-notes";
import { createServiceClient } from "@/lib/supabase/server";
import { fileOrAppendAlert, ghlContactUrl, loadTeamLookup } from "@/lib/alerts";
import {
  getReplyAccount,
  getRecentConversations,
  getThread,
  getRoster,
  formatThreadForPrompt,
  clientPhotoBlocks,
  firstUnansweredIndex,
  type PmuAccount,
  type ThreadMessage,
} from "@/lib/ghl-conversations";
import {
  PLAN_SCHEMA_TEXT, sanitizePlan, planFromDetail, resolveClientLocation, resolveClientByHint,
  withPaymentLinks, describeAmounts, type PlanStep,
} from "@/lib/agent-exec";
import { billingFor, billingLine, createLinksForProposal, NothingSentError, type Billing, type LinkStep } from "@/lib/agent-pay-links";
import { notifyOwner, confirmToOwner, type NotifyItem } from "@/lib/agent-notify";
import { scheduleAgentBlast, blastWhen } from "@/lib/agent-blast";
import { EMPTY_FACTS, factsLine, lastStartFacts } from "@/lib/calendar-last-start";
import { ALLURING_LOCATION, YENI_LOCATION } from "@/lib/knowledge-box";

// ── CEO Agent (phase 1) ──────────────────────────────────────────────────────
// Watches client conversations in the main sub-account, detects messages that
// ASK the agency to do something, and files a PROPOSAL for the owner to
// approve or deny on the AI tab. NOTHING executes without an explicit Approve.
// Phase 1 execution = sending the approved reply; account changes are queued
// for the (future) browser worker instead of failing silently.

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

export type Proposal = {
  id: string;
  created_at: string;
  conversation_id: string;
  message_id: string;
  contact_id: string | null;
  contact_name: string;
  channel: string | null;
  client_message: string;
  summary: string;
  action_type: "reply" | "account_change";
  proposed_reply: string | null;
  action_detail: string | null;
  // `handled` = the team answered in the chat before anyone clicked; the
  // scan closes the card on its own (owner request 2026-09-28).
  // queued_browser → running (Mac Mini) → done / failed / needs_teammate.
  status: "pending" | "denied" | "done" | "failed" | "queued_browser" | "running" | "needs_teammate" | "handled";
  decided_by: string | null;
  decided_at: string | null;
  executed_at: string | null;
  result: string | null;
  // Phase 2 (2026-09-28): the typed steps Approve runs, the client's own
  // sub-account they run in, and when the owner was texted about the card.
  action_plan?: PlanStep[] | null;
  location_id?: string | null;
  notified_at?: string | null;
  /* "Correct & retry" (2026-10-15): the owner's note the plan was made with,
     and the card it replaces. */
  owner_note?: string | null;
  retry_of?: string | null;
};

type Classification = {
  actionable: boolean;
  summary?: string;
  action_type?: "reply" | "account_change";
  proposed_reply?: string;
  action_detail?: string;
  action_plan?: unknown;
  // Churn-risk read of the SAME conversation — independent of actionable.
  upset?: boolean;
  upset_reason?: string;
  // Who the client is, when the owner's note says so (used to find the sub-account).
  client_name?: string;
};

// One conversation's tail → does the client want something done? The model
// only CLASSIFIES and DRAFTS here — it has no tools and can't touch anything.
// The conversation is the dated last-2-days view (formatThreadForPrompt):
// the old 10-message, undated tail cut off what a client said yesterday.
// `force` = a person clicked "Let AI handle it" on this chat, so always
// return the best read of what's needed instead of "not actionable".
async function classify(
  client: Anthropic,
  contactName: string,
  convo: string,
  opts: { force?: boolean; billing?: Billing | null; ownerNote?: string; photos?: Anthropic.ContentBlockParam[] } = {},
): Promise<Classification | null> {
  // Every note the owner wrote on this card so far, oldest first (agent-notes.ts).
  const ownerBlock = ownerNotesBlock(opts.ownerNote);
  const rules = lessonsBlock(await getLessons(createServiceClient()).catch(() => []));
  const prompt = `You triage messages for a PMU (permanent-makeup) marketing agency. The people writing in are the agency's CLIENTS (artists whose ads/funnels/booking systems the agency runs).
${ownerBlock}${rules}
Conversation (each line has its day and time; lines marked NEW are not answered yet; "Automated" lines are workflow texts):
"""
${convo}
"""

What this client owes the agency (Financing sheet): ${billingLine(opts.billing ?? null)}${opts.billing ? ` = ${opts.billing.cents} cents` : ""}

Read the client's NEW messages together with what was said earlier today and yesterday — clients often split one request across several texts. Decide if the client is asking the agency to DO something (change hours/availability, pause or restart ads, change pricing or offer on their funnel, fix something broken, update their services, refund something, etc.) — or just chatting / already answered.

Reply with ONLY a JSON object, no other text:
{
  "actionable": true/false,${opts.ownerNote ? `
  "owner_notes_check": "<one short sentence per owner note: what that note changes in the plan below>",` : ""}
  "summary": "<one sentence: what the client wants${opts.ownerNote ? ", solved the way the owner's instructions say" : ""}>",
  "action_type": "reply" | "account_change",
  "proposed_reply": "<a short, warm reply in the agency's casual texting style, confirming what will be done or answering the question>",
  "action_detail": "<for account_change: exactly what to change, where (which setting/page), so a teammate could do it>",
  ${PLAN_SCHEMA_TEXT}
  "upset": true/false,
  "upset_reason": "<only when upset: one sentence on why this client is a churn risk>"${opts.ownerNote ? `,
  "client_name": "<the client's full name or business name exactly as the owner's instructions give it, or \"\" if they don't name the client>"` : ""}
}

Rules:
- "summary": at most 12 words, plain and direct, the ask itself — no "Client wants", no explanation (e.g. "Block Oct 8, 9, 15, 16, 22 on the calendar").
- "proposed_reply": at most 2 short sentences, no filler. Never invite them to a call or meeting and never write a link (payment links are added to the reply automatically). Mirror the client's layout: if their message opened with a greeting line, open with one; if it closed with a thank-you line and their first name, close with a warm line and the first name the client addressed (e.g. "Nicolas") on its own line; a one-line text gets a one-line reply.
- "action_detail": one short sentence per change, nothing else.
- "reply" = a message back fully handles it (a question, confirmation, scheduling info).
- "account_change" = something in their account/funnel/ads must actually be changed. Still include proposed_reply (an acknowledgment).
- Refunds, charging their card, cancellations of the agency service: action_type "account_change", and START action_detail with "SENSITIVE:".
- A client asking the agency to send a mass text / text blast / promo text to their leads or contacts: action_type "account_change" with ONE {"type":"text_blast"} step (the dashboard sends it with the default message). Do not add a "manual" step for it.
- A client asking to PAY — for a payment link, or to split / break up what they owe into parts — is NOT sensitive: use action_type "reply" with one "payment_links" step in action_plan (the agency texts them Square one-time links; they pay when they choose). Never answer that with "I'll check".
- ${opts.force
    ? `A teammate asked you to handle this conversation: ALWAYS return "actionable": true with a "summary" of what (if anything) is needed now. If nothing must change, use action_type "reply" and summarize what the reply should cover.`
    : `If the last message is from the Agency (already handled) or nothing is being asked: {"actionable": false}.`}
- "upset" is SEPARATE from actionable: set it true when the client sounds like a churn risk — wants to leave or cancel the service, asks for a refund or compensation, says they're frustrated/disappointed/not seeing results, or keeps repeating the same complaint. Normal questions, small fix requests, or neutral chatting are NOT upset. Always include "upset" (false when calm).
- Judge "upset" ONLY from the client's NEW messages. Earlier complaints were already seen and handled by the team — use them as background, never as the reason. If the NEW messages are calm (a request, a question, chatting), "upset" is false even if they complained before.
- The name the AI gives leads ("Hi Sara, it's <name>", "I'm <name>, the booking assistant"): every client has their own CloseBot source, and that name is the "Override Name" on THAT client's source (app.closebot.com → Sources → the client's source → Variables → Override Name). A request to change or remove that name is a "manual" step that sets the Override Name on this client's own source (add a second "manual" step for texts typed inside the client's own GoHighLevel workflows only when the chat or the owner points there). Never plan to edit the texts inside a "1️⃣ PMU Flow": that flow is shared by every studio, so an edit there changes all of them.${ownerNotesRule(opts.ownerNote)}`;

  const res = await client.messages.create({
    model: MODEL,
    max_tokens: opts.ownerNote ? 900 : 500, // room for "owner_notes_check" and a step per place the owner named
    messages: [{ role: "user", content: opts.photos?.length ? [{ type: "text", text: prompt }, ...opts.photos] : prompt }],
  });
  const text = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as Classification; } catch { return null; }
}

// Sweep recent unread conversations and file proposals for new actionable
// client messages. Dedupe = unique (conversation_id, message_id): a message
// is only ever proposed once, however many times the cron sees it.
// ── Cards the team already handled in the chat close themselves ─────────────
// Owner (2026-09-28): "if I already take care of the request and reply in the
// chat, just remove the pop-up". A pending card whose conversation has an
// OUTBOUND message after the client's message is finished — mark it
// `handled`, note who replied and when, and leave it in History.
async function closeHandledProposals(acct: PmuAccount, svc: ReturnType<typeof createServiceClient>): Promise<number> {
  const { data } = await svc
    .from("agent_proposals")
    .select("id, conversation_id, message_id")
    .eq("status", "pending")
    // A team reply ("we'll set that up") doesn't do the backend work — only
    // cards with nothing to change close themselves.
    .eq("action_type", "reply")
    .is("action_plan", null)
    .order("created_at", { ascending: false })
    .limit(60);
  const pending = (data ?? []) as Array<{ id: string; conversation_id: string; message_id: string }>;
  if (!pending.length) return 0;
  const byConv = new Map<string, typeof pending>();
  for (const p of pending) (byConv.get(p.conversation_id) ?? byConv.set(p.conversation_id, []).get(p.conversation_id)!).push(p);
  let roster: Map<string, string> | null = null;
  let closed = 0;
  let looked = 0;
  for (const [convId, cards] of byConv) {
    // GHL thread reads can stall for minutes; 15 chats per run keeps the
    // cron inside its budget and the rest close on the next pass.
    if (looked++ >= 15) break;
    try {
      const thread = await getThread(acct, convId, { labelMedia: true });
      if (!thread.length) continue;
      for (const card of cards) {
        const baseId = card.message_id.split("#")[0]; // on-demand cards: "<message id>#<ms>"
        const idx = thread.findIndex((m) => m.id === baseId);
        // The card's message may have scrolled out of the last 100; then only
        // the newest message counts.
        const after = idx >= 0 ? thread.slice(idx + 1) : thread.slice(-1);
        const reply = after.find((m) => m.direction === "outbound");
        if (!reply) continue;
        if (!roster) {
          roster = new Map();
          try { for (const u of await getRoster(acct)) roster.set(u.id, u.name); } catch { /* names optional */ }
        }
        const who = (reply.userId && roster.get(reply.userId)) || "the team";
        const when = reply.dateAdded
          ? new Date(reply.dateAdded).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
          : "";
        const { error } = await svc.from("agent_proposals").update({
          status: "handled",
          decided_by: "auto",
          decided_at: new Date().toISOString(),
          result: `handled in the chat by ${who}${when ? ` (${when})` : ""} — closed automatically`,
        }).eq("id", card.id).eq("status", "pending").or(unclaimed()); // not mid-Approve
        if (!error) closed++;
      }
    } catch { /* next conversation */ }
  }
  return closed;
}

// The client's unanswered texts (up to 5) — automated reminders in between
// don't count as an answer, and our own messages are never shown as theirs.
function unansweredClientTexts(thread: ThreadMessage[]): string[] {
  return thread.slice(firstUnansweredIndex(thread)).filter((m) => m.direction === "inbound").map((m) => m.body).slice(-5);
}

// GHL user id → teammate name, for labelling who sent each message.
const rosterCache = new Map<string, { at: number; names: Map<string, string> }>();
async function rosterNames(acct: PmuAccount): Promise<Map<string, string>> {
  const hit = rosterCache.get(acct.locationId);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.names;
  const names = new Map<string, string>();
  try { for (const u of await getRoster(acct)) names.set(u.id, u.name); } catch { /* labels fall back to "Teammate" */ }
  rosterCache.set(acct.locationId, { at: Date.now(), names });
  return names;
}

/* The typed plan for a card: everything for an account change; for a reply,
   only payment links — unless the AI also needs a teammate (e.g. a payment
   ask with no bill on file): then it's an account change so that step isn't
   lost. The links carry the bill they were checked against. */
function planFor(cls: Classification, billing: Billing | null): { actionType: "reply" | "account_change"; plan: PlanStep[] } {
  const all = sanitizePlan(cls.action_plan);
  let actionType: "reply" | "account_change" = cls.action_type === "account_change" ? "account_change" : "reply";
  if (actionType === "reply" && all.some((s) => s.type === "manual" || s.type === "text_blast")) actionType = "account_change";
  const plan = (actionType === "account_change" ? all : all.filter((s) => s.type === "payment_links")).map((s) =>
    s.type === "payment_links" && billing
      ? { ...s, bill_cents: billing.cents, bill_label: `${billing.month} bill`, bill_owner: billing.ownerName, bill_status: billing.status }
      : s);
  return { actionType, plan };
}
const linkStepOf = (plan: PlanStep[] | null | undefined): LinkStep | null =>
  (plan ?? []).find((s): s is LinkStep => s.type === "payment_links") ?? null;

/* "Let AI handle it" on one conversation (owner request 2026-10-01): read
   it now, file a pending card with the plan and the drafted reply, and hand
   the card back so the person sees the details before approving. Nothing
   runs here — Approve (/api/agent/decide) is still the only way anything is
   sent or changed. Re-clicking while a card is pending returns that card. */
export async function proposeForConversation(opts: {
  conversationId: string;
  contactId: string | null;
  contactName: string;
  channel: string | null;
  requestedBy: string;
  /** "re-read chat" clicked: plan again even if no new message arrived. */
  fresh?: boolean;
  /** "Correct & retry": the owner's note, planned with as authoritative
   *  context; `retryOf` is the card being replaced. */
  ownerNote?: string;
  retryOf?: string;
}): Promise<{ proposal?: Proposal; error?: string }> {
  if (!process.env.ANTHROPIC_API_KEY) return { error: "ANTHROPIC_API_KEY not set" };
  const acct = await getReplyAccount();
  if (!acct) return { error: "PMU Bookings On Demand token not found" };
  const svc = createServiceClient();

  const thread = await getThread(acct, opts.conversationId, { labelMedia: true });
  if (!thread.length) return { error: "No readable messages in this chat (calls/voicemails only?)" };
  const last = thread[thread.length - 1];
  const openCard = async () => (await svc.from("agent_proposals").select("*")
    .eq("conversation_id", opts.conversationId).eq("status", "pending")
    .order("created_at", { ascending: false }).limit(1).maybeSingle()).data as Proposal | null;

  // A pending card still covering the newest message is the answer; one
  // written before newer texts arrived is retired so the plan isn't stale.
  const open = await openCard();
  if (open && (isLiveClaim(open) || (!opts.fresh && open.message_id.split("#")[0] === last.id))) return { proposal: open }; // current, or mid-Approve
  const retire = async (why: string) => {
    if (!open) return;
    await svc.from("agent_proposals").update({
      status: "handled", decided_by: opts.requestedBy || "auto", decided_at: new Date().toISOString(), result: why,
    }).eq("id", open.id).eq("status", "pending").or(unclaimed()); // not mid-Approve
  };
  // New messages make the old plan wrong — retire it now. A re-read on
  // request keeps it until the new card exists (a failed re-plan leaves it).
  if (open && !opts.fresh) await retire("replaced by a newer read of the chat (new messages arrived)");
  const nameByUserId = await rosterNames(acct);
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const billing = await billingFor(svc, opts.contactName, opts.contactId).catch(() => null);
  // "re-read chat" on a card the owner already corrected keeps his notes:
  // a re-read with no note must not fall back to the plan he rejected.
  const ownerNote = (opts.ownerNote ?? (opts.fresh ? open?.owner_note : null) ?? "").trim().slice(0, OWNER_NOTES_MAX) || undefined;
  const cls = await classify(anthropic, opts.contactName,
    formatThreadForPrompt(thread, { contactName: opts.contactName, nameByUserId }),
    { force: true, billing, ownerNote, photos: await clientPhotoBlocks(thread, { contactName: opts.contactName }) });
  if (!cls || !cls.summary) return { error: "The AI couldn't read this chat — try again" };

  const { actionType, plan } = planFor(cls, billing);
  if (actionType === "reply" && !plan.length) return { error: `Nothing to change in the account — just reply in the chat (${cls.summary})` };
  let locationId: string | null = null;
  // The card's name: the contact's, unless the owner's note identified a
  // client the contact itself could not be matched to (a new number with
  // no name) — then the Clients Master owner name, so the Mac Mini and the
  // card both show who this really is.
  let contactName = opts.contactName;
  let contactId = opts.contactId;
  if (actionType === "account_change") {
    try { locationId = (await resolveClientLocation(svc, opts.contactId, opts.contactName))?.locationId ?? null; } catch { /* resolved again at approve */ }
    if (!locationId && ownerNote) {
      const hinted = (await resolveClientByHint(svc, `${cls.client_name ?? ""} ${ownerNote}`).catch(() => null));
      if (hinted) { locationId = hinted.locationId; contactName = hinted.ownerName || contactName; contactId = contactId ?? hinted.contactId; }
    }
  }
  const unanswered = unansweredClientTexts(thread);
  const lastInbound = [...thread].reverse().find((m) => m.direction === "inbound")?.body;
  const clientMessage = (unanswered.length ? unanswered : lastInbound ? [lastInbound] : []).join("\n").slice(0, 2000);
  const proposedReply = null; // the team writes the replies (owner, 2026-10-10)

  // The cron may have filed a card for this chat while we were drafting —
  // hand that one back rather than a second card for the same message.
  const raced = await openCard();
  if (raced && raced.id !== open?.id) return { proposal: raced };
  // One card per message: if this message already had a (decided) card,
  // key the new one "<id>#<ms>" so the unique (conversation, message) holds.
  const { data: prior } = await svc.from("agent_proposals").select("id")
    .eq("conversation_id", opts.conversationId).eq("message_id", last.id).maybeSingle();
  const { data: inserted, error } = await svc.from("agent_proposals").insert({
    conversation_id: opts.conversationId,
    message_id: prior ? `${last.id}#${Date.now()}` : last.id,
    contact_id: contactId,
    contact_name: contactName,
    channel: opts.channel,
    owner_note: ownerNote ?? null,
    retry_of: opts.retryOf ?? null,
    client_message: clientMessage,
    summary: cls.summary.slice(0, 500),
    action_type: actionType,
    proposed_reply: proposedReply,
    action_detail: cls.action_detail?.slice(0, 1500) ?? null,
    action_plan: plan.length ? plan : null,
    location_id: locationId,
  }).select("*").maybeSingle();
  if (error || !inserted) return { error: error?.message ?? "could not save the card" };
  if (opts.fresh) await retire("replaced — the chat was re-read on request");
  // The card being corrected keeps its own outcome; just note it moved on.
  if (opts.retryOf) {
    const { data: old } = await svc.from("agent_proposals").select("result, status").eq("id", opts.retryOf).maybeSingle();
    const o = old as { result: string | null; status: string } | null;
    if (o && !/↻ re-planned/.test(o.result ?? "")) {
      await svc.from("agent_proposals").update({
        ...(o.status === "pending" ? { status: "handled", decided_by: opts.requestedBy || "auto", decided_at: new Date().toISOString() } : {}),
        result: `${(o.result ?? "").trim()}${o.result ? "\n" : ""}↻ re-planned with your note`.trim(),
      }).eq("id", opts.retryOf);
    }
  }
  return { proposal: inserted as Proposal };
}

export async function scanForProposals(): Promise<{ scanned: number; filed: number; errors: string[] }> {
  const errors: string[] = [];
  if (!process.env.ANTHROPIC_API_KEY) return { scanned: 0, filed: 0, errors: ["ANTHROPIC_API_KEY not set"] };
  const acct = await getReplyAccount();
  if (!acct) return { scanned: 0, filed: 0, errors: ["PMU Bookings On Demand token not found"] };

  const svc = createServiceClient();
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  // First, retire cards the team already answered in the chat.
  let closed = 0;
  try { closed = await closeHandledProposals(acct, svc); } catch (e) { errors.push(`auto-close: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`); }
  const convs = await getRecentConversations(acct, 30, { unreadOnly: true });
  let filed = 0;
  let scanned = 0;
  // Why each unread chat did NOT become a card — Tammy's request went
  // missing on 2026-09-28 and nothing said why. Shown on the Agent panel.
  const skipped: Array<{ who: string; why: string }> = [];
  const filedItems: NotifyItem[] = [];

  // Owner name -> business name, so alerts can say WHO the client is
  // ("Christy Ray (Ink & Ivory Beauty)") — user request 2026-08-30.
  const teamFor = await loadTeamLookup(svc); // "Assigned · Media buyer" chip on alerts
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  const bizByOwner = new Map<string, string>();
  const statusByOwner = new Map<string, string>();
  const statusByBiz = new Map<string, string>();
  const statusByContactId = new Map<string, string>();
  try {
    const { data: cm } = await svc.from("clients_master").select("data");
    for (const row of (cm ?? []) as Array<{ data: Record<string, unknown> }>) {
      const owner = norm(String(row.data?.["Owner Full Name"] ?? ""));
      const biz = String(row.data?.["Business Name"] ?? "").trim();
      if (owner && biz && !bizByOwner.has(owner)) bizByOwner.set(owner, biz);
      const status = String(row.data?.["col_1"] ?? "").trim().toLowerCase();
      if (owner) statusByOwner.set(owner, status);
      if (biz) statusByBiz.set(biz.toLowerCase(), status);
      const cid = String(row.data?.["Contact ID"] ?? "").trim();
      if (/^[A-Za-z0-9_-]{15,}$/.test(cid)) statusByContactId.set(cid, status);
    }
  } catch { /* alerts still file without the business name */ }
  // Only LIVE clients belong on the Alerts board (owner request 2026-09-12 —
  // an offboarded client's complaint is not something to act on). The contact
  // id on the Clients Master row is checked first because names drift; the
  // name and business matches are the fallback. Unknown = not a client = skip.
  const isLiveClient = (contactId: string | null, contactName: string, biz: string | null): boolean => {
    if (contactId && statusByContactId.has(contactId)) return statusByContactId.get(contactId) === "live";
    const n = norm(contactName);
    if (n && statusByOwner.has(n)) return statusByOwner.get(n) === "live";
    if (biz && statusByBiz.has(biz.toLowerCase())) return statusByBiz.get(biz.toLowerCase()) === "live";
    return false;
  };
  const businessFor = (contactName: string): string | null => {
    const n = norm(contactName);
    if (!n) return null;
    if (bizByOwner.has(n)) return bizByOwner.get(n)!;
    // Loose match: every token of the shorter name inside the longer one.
    const toks = n.split(" ").filter((t) => t.length >= 2);
    for (const [owner, biz] of bizByOwner) {
      const ot = owner.split(" ").filter((t) => t.length >= 2);
      const [small, big] = toks.length <= ot.length ? [toks, ot] : [ot, toks];
      if (small.length >= 2 && small.every((t) => big.includes(t))) return biz;
    }
    return null;
  };

  // Chats the AI already read, by their last message (owner, 11/29/2026: the
  // same unread chats were read again every 10 minutes and paid for each
  // time). A chat is read again only when a NEW message arrives.
  const SEEN_KEY = "agent_scan_seen";
  type Seen = Record<string, { m: string; at: string }>;
  let seen: Seen = {};
  try {
    const { data } = await svc.from("app_settings").select("value").eq("key", SEEN_KEY).maybeSingle();
    seen = ((data?.value as Seen | null) ?? {});
  } catch { /* empty = read everything once */ }
  let seenChanged = false;

  for (const c of convs) {
    if (scanned >= 20) break; // stay well inside the cron's time budget
    try {
      const thread = await getThread(acct, c.id, { labelMedia: true });
      if (!thread.length) { skipped.push({ who: c.contactName, why: "no readable messages (call/voicemail only?)" }); continue; }
      const last = thread[thread.length - 1];
      if (last.direction !== "inbound") { skipped.push({ who: c.contactName, why: "last message is ours — already answered" }); continue; }
      // Skip if this exact message was already proposed (or decided).
      const { data: existing } = await svc
        .from("agent_proposals")
        .select("id")
        .eq("conversation_id", c.id)
        .eq("message_id", last.id)
        .maybeSingle();
      if (existing) continue; // already a card — not worth listing every 10 min
      if (seen[c.id]?.m === last.id) { skipped.push({ who: c.contactName, why: "already read — no new message since" }); continue; }

      scanned++;
      const nameByUserId = await rosterNames(acct);
      const billing = await billingFor(svc, c.contactName, c.contactId).catch(() => null);
      const cls = await classify(anthropic, c.contactName, formatThreadForPrompt(thread, { contactName: c.contactName, nameByUserId }),
        { billing, photos: await clientPhotoBlocks(thread, { contactName: c.contactName }) });
      if (cls) { seen[c.id] = { m: last.id, at: new Date().toISOString() }; seenChanged = true; }
      if (!cls) skipped.push({ who: c.contactName, why: "classifier returned nothing" });
      else if (!cls.actionable || !cls.summary) skipped.push({ who: c.contactName, why: `not a request (AI read: ${cls.summary ?? "chatting / already handled"})` });
      // Churn-risk clients hit the Alerts board whether or not there's a
      // concrete ask to act on — the CEO wants to know either way. The alert
      // carries the business name and the client's actual recent messages so
      // the CEO can judge for himself (user request 2026-08-30).
      // The alert is gated on Live status; the proposal below is not — a
      // non-live client's concrete request still reaches the AI inbox.
      if (cls?.upset && isLiveClient(c.contactId, c.contactName, businessFor(c.contactName))) {
        const biz = businessFor(c.contactName);
        const recentInbound = thread.filter((m) => m.direction === "inbound").slice(-3);
        const msgs = recentInbound.map((m) => `• "${m.body.slice(0, 400)}"`).join("\n");
        // ONE box per client (keyed by contact, not message): a fresh complaint
        // while the box is open lands inside it as a dated note instead of a
        // second alert (user request 2026-09-01).
        const day = new Date().toISOString().slice(0, 10);
        await fileOrAppendAlert(svc, {
          type: "upset_client",
          title: `${c.contactName}${biz ? ` (${biz})` : ""} sounds unhappy — churn risk`,
          detail: `${cls.upset_reason ?? ""}\n\nTheir last message${recentInbound.length > 1 ? "s" : ""}:\n${msgs}`.trim(),
          source_key: `upset:${c.contactId || c.id}`,
          meta: {
            conversation_id: c.id, contact_id: c.contactId, contact_name: c.contactName,
            business_name: biz, channel: c.channel,
            link: c.contactId ? ghlContactUrl(acct.locationId, c.contactId) : null,
            ...(() => {
              const t = teamFor(c.contactName) ?? teamFor(biz);
              return t ? { csm: t.assigned, media_buyer: t.mediaBuyer } : {};
            })(),
          },
          // After the CEO resolves a client's box, a complaint 2+ days later
          // opens a fresh one; a same-day rescan of old messages stays quiet.
          resurfaceAfterDays: 2,
        }, `— New (${day}): ${cls.upset_reason ?? "another complaint"}\n${msgs}`);
      }
      if (!cls?.actionable || !cls.summary) continue;

      const { actionType, plan } = planFor(cls, billing);
      // A question with nothing to change is the team's to answer in chat.
      if (actionType === "reply" && !plan.length) { skipped.push({ who: c.contactName, why: `question only — the team replies (${cls.summary.slice(0, 80)})` }); continue; }
      // The client's OWN sub-account, where an approved change will land.
      let locationId: string | null = null;
      if (actionType === "account_change") {
        try { locationId = (await resolveClientLocation(svc, c.contactId, c.contactName))?.locationId ?? null; } catch { /* resolved again at approve */ }
      }
      // The client's latest texts, not just the last one — "Can we add a
      // column" / "Before declining" / "Please and thank you" arrive as three
      // messages and the card must show all three.
      const recentInbound = unansweredClientTexts(thread);
      const proposedReply = null; // the team writes the replies (owner, 2026-10-10)
      const { data: inserted, error } = await svc.from("agent_proposals").insert({
        conversation_id: c.id,
        message_id: last.id,
        contact_id: c.contactId,
        contact_name: c.contactName,
        channel: c.channel,
        client_message: recentInbound.join("\n").slice(0, 2000),
        summary: cls.summary.slice(0, 500),
        action_type: actionType,
        proposed_reply: proposedReply,
        action_detail: cls.action_detail?.slice(0, 1500) ?? null,
        action_plan: plan.length ? plan : null,
        location_id: locationId,
      }).select("id").maybeSingle();
      if (error) {
        if (!/duplicate/i.test(error.message)) errors.push(`${c.contactName}: ${error.message}`);
      } else {
        filed++;
        const id = (inserted as { id?: string } | null)?.id;
        if (id) filedItems.push({ id, contact_name: c.contactName, business: businessFor(c.contactName), summary: cls.summary, action_type: actionType });
      }
    } catch (e) {
      errors.push(`${c.contactName}: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`);
    }
  }

  if (seenChanged) {
    // Keep two weeks; an older chat with a new message is simply read again.
    const cutoff = Date.now() - 14 * 864e5;
    const kept: Seen = {};
    for (const [k, v] of Object.entries(seen)) if (new Date(v.at).getTime() >= cutoff) kept[k] = v;
    try {
      await svc.from("app_settings").upsert({ key: SEEN_KEY, value: kept, updated_by: "cron", updated_at: new Date().toISOString() });
    } catch { /* next run reads them once more */ }
  }

  // Tell the owner — one text per scan, however many cards it filed.
  let notify = { sent: false, note: "nothing filed" };
  if (filedItems.length) {
    try { notify = await notifyOwner(svc, filedItems); } catch (e) { notify = { sent: false, note: e instanceof Error ? e.message : "notify error" }; }
  }
  // Last-scan log for the Agent panel (no new table — one settings row).
  try {
    await svc.from("app_settings").upsert({
      key: "agent_scan_last",
      value: { at: new Date().toISOString(), unread: convs.length, scanned, filed, closed, skipped: skipped.slice(0, 30), errors: errors.slice(0, 10), notify },
      updated_by: "cron", updated_at: new Date().toISOString(),
    });
  } catch { /* the scan itself succeeded */ }
  return { scanned, filed, errors };
}

// An Approve claims its card (decided_at set, status still "pending") for
// the length of the run. A claim older than this is a run that died — the
// decide route may re-claim it and the cron/re-check may treat it as open.
export { NothingSentError };
export const CLAIM_TTL_MS = 2 * 60_000;
export const claimCutoff = () => new Date(Date.now() - CLAIM_TTL_MS).toISOString();
const unclaimed = () => `decided_at.is.null,decided_at.lt."${claimCutoff()}"`;
export const isLiveClaim = (p: { decided_at: string | null }) =>
  !!p.decided_at && Date.now() - Date.parse(p.decided_at) < CLAIM_TTL_MS;

// Execute an APPROVED proposal. Owner, 2026-10-10: the agent NEVER texts a
// client — the team does. Approve only makes the backend change in the
// client's own sub-account (and creates payment links for the team to copy),
// then texts the OWNER a confirmation. Refund/payment actions ("SENSITIVE:")
// are never executed — a person handles money.
export async function executeProposal(
  p: Proposal,
  _replyText: string | null,
  decidedBy: string,
): Promise<{ status: Proposal["status"]; result: string }> {
  const svc = createServiceClient();
  const sendNote = "nothing texted to the client (the team replies)";
  const ok = true;

  /* Phase 0: payment links — made for the team to paste into their own
     reply. If Square says no, nothing happened and the card stays
     approvable (NothingSentError). */
  const linkStep = linkStepOf(p.action_plan);
  let linkNote = "";
  if (linkStep) {
    const links = await createLinksForProposal(svc, p, linkStep, decidedBy);
    linkStep.links = links;
    linkNote = `\n💳 ${links.length === 1 ? "Square payment link" : `${links.length} Square payment links`} ready to send (${describeAmounts(links.map((l) => l.amount_cents))}):\n${withPaymentLinks("", linkStep, links.map((l) => l.url))}`;
    await svc.from("agent_proposals").update({ action_plan: p.action_plan }).eq("id", p.id);
  }
  // Mark the run started before the slow part: a run killed mid-way must not
  // be approved (and re-run) blindly.
  await svc.from("agent_proposals").update({ executed_at: new Date().toISOString() }).eq("id", p.id);

  // The account change goes to the Mac Mini, which does it in a real
  // Chrome on the GoHighLevel screens and sends back screenshots (owner,
  // 2026-10-10 — the API path silently mangled Mindy To's calendar).
  // "SENSITIVE:" (refunds, payments, cancellations) is never done by the
  // agent — a person handles money.
  let status: Proposal["status"] = ok ? "done" : "failed";
  let result = `${sendNote}${linkNote}`;
  let plan: PlanStep[] | null = linkStep ? (p.action_plan ?? null) : null;
  try {
    if (p.action_type === "account_change") {
      const sensitive = (p.action_detail ?? "").startsWith("SENSITIVE:");
      if (sensitive) {
        status = "needs_teammate";
        result = `${linkNote}\n👤 Sensitive (money) — a teammate must handle this by hand`;
      } else {
        // An older card without a plan gets one from its notes — never new payment links there.
        const own = (p.action_plan ?? []).filter((s) => s.type !== "payment_links");
        const steps = own.length
          ? own
          : (await planFromDetail({ summary: p.summary, actionDetail: p.action_detail, clientMessage: p.client_message }))
              .map((s): PlanStep => (s.type === "payment_links" ? { type: "manual", what: `Send payment links: ${describeAmounts(s.amounts_cents)} (${s.label})` } : s));
        /* A text blast is sent by the dashboard itself (owner, 12/03/2026),
           never by the Mac Mini: schedule it now from the Blast tab. */
        const blastStep = steps.find((s): s is Extract<PlanStep, { type: "text_blast" }> => s.type === "text_blast");
        let blastNote = "";
        if (blastStep) {
          const locationId = p.location_id ?? (await resolveClientLocation(svc, p.contact_id, p.contact_name))?.locationId ?? null;
          if (!locationId) throw new Error("Could not find this client's account for the text blast — send it from the Blast tab by hand");
          const b = await scheduleAgentBlast({ locationId, approvedBy: decidedBy, max: blastStep.max });
          Object.assign(blastStep, { job_id: b.jobId, total: b.total, send_at: b.sendAt, timezone: b.timezone });
          blastNote = `\n📣 Text blast ${b.reused ? "already scheduled" : "scheduled"} from the Blast tab: ${b.total} leads, default message, sends ${blastWhen(b.sendAt, b.timezone)}. Results show in the Blast tab.`;
        }
        const others = steps.filter((s) => s.type !== "text_blast");
        /* "Last start time" (12/15/2026): read the real calendar first, so the
           card and the Mac Mini work from what is true, with exact numbers. */
        const lastSteps = steps.filter((s): s is Extract<PlanStep, { type: "calendar_last_start" }> => s.type === "calendar_last_start");
        let lastNote = "";
        let lastProtected = false;
        if (lastSteps.length) {
          const locationId = p.location_id ?? (await resolveClientLocation(svc, p.contact_id, p.contact_name))?.locationId ?? null;
          if (locationId && (locationId === YENI_LOCATION || locationId === ALLURING_LOCATION)) lastProtected = true;
          else for (const ls of lastSteps) {
            ls.facts = locationId ? await lastStartFacts(locationId, ls) : { ...EMPTY_FACTS, checked_at: new Date().toISOString(), error: "could not find this client's account" };
            lastNote += `\n${factsLine(ls)}`;
          }
        }
        plan = [...(linkStep ? [linkStep] : []), ...steps];
        if (lastProtected) {
          status = "needs_teammate";
          result = `${linkNote}${blastNote}\n👤 Protected studio (Alluring / Yeni) — the AI Agent never changes this calendar; a teammate decides`;
        } else if (blastStep && !others.length) {
          status = "done";
          result = `${linkNote}${blastNote}`;
        } else {
          status = "queued_browser";
          result = `${linkNote}${blastNote}${lastNote}\n⏳ Waiting for the AI Agent to do it in GoHighLevel (screenshots will appear here)`;
        }
      }
    }
  } catch (e) {
    status = "failed";
    result = `${linkNote}\n✗ ${e instanceof Error ? e.message : "error"} — check the account and finish by hand`;
  }

  result = result.replace(/^nothing texted to the client \(the team replies\)\n?/, "").trim() || "nothing to change";
  await svc.from("agent_proposals").update({
    status,
    decided_by: decidedBy,
    decided_at: new Date().toISOString(),
    executed_at: new Date().toISOString(),
    result,
    ...(plan ? { action_plan: plan } : {}),
  }).eq("id", p.id);

  // Tell the owner what was done — the Mac Mini texts when it finishes a
  // queued change; here only for what finished on the spot. Never throws.
  if (status !== "queued_browser") {
    try { await confirmToOwner(svc, { contact_name: p.contact_name, summary: p.summary, status, result }); } catch { /* the card has the proof */ }
  }

  return { status, result };
}
