import { getAppLocationToken } from "@/lib/ghl-app";
import { getPmuTasksAccount, GHL_BASE } from "@/lib/ghl-tasks";
import { AGENCY_TZ } from "@/lib/ceo-capacity";
import type Anthropic from "@anthropic-ai/sdk";

// Conversations / messages live on the 2021-04-15 version of the LeadConnector API.
const CONV_VERSION = "2021-04-15";
const USERS_VERSION = "2021-07-28";

export type PmuAccount = { locationId: string; token: string };

// Re-export the resolver so callers have a single import for the reply feature.
export async function getReplyAccount(): Promise<PmuAccount | null> {
  return getPmuTasksAccount();
}

function authHeaders(token: string, version: string) {
  return {
    Authorization: `Bearer ${token}`,
    Version: version,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

// Friendly channel label from a GHL message-type string (e.g. "TYPE_SMS").
export function channelFromType(t?: string | null): string {
  const s = String(t ?? "").toUpperCase();
  if (s.includes("EMAIL")) return "Email";
  if (s.includes("SMS")) return "SMS";
  if (s.includes("CALL") || s.includes("VOICEMAIL")) return "Call";
  if (s.includes("WHATSAPP")) return "WhatsApp";
  if (s.includes("FACEBOOK") || s === "TYPE_FB") return "FB";
  if (s.includes("INSTAGRAM") || s === "TYPE_IG") return "IG";
  if (s.includes("GMB")) return "GMB";
  if (s.includes("CHAT")) return "Chat";
  return "Msg";
}

export type ConvSummary = {
  id: string;
  contactId: string | null;
  contactName: string;
  lastMessageBody: string;
  lastMessageDirection: string | null;
  lastMessageDate: string | null;
  unreadCount: number;
  channel: string;
  assignedTo: string | null;   // GHL user id the conversation is assigned to
  assignedToName: string;      // resolved to a name by the route (via the roster)
  tags?: string[];             // the contact's tags, lower-cased, when GHL sends them (e.g. "ai on" / "ai off")
};

// Recent conversations for the PMU Bookings On Demand account.
// Pass { unreadOnly: true } to mirror GHL's "Unread" tab.
export async function getRecentConversations(
  acct: PmuAccount,
  limit = 40,
  opts: { unreadOnly?: boolean } = {}
): Promise<ConvSummary[]> {
  const statusParam = opts.unreadOnly ? "&status=unread" : "";
  const url = `${GHL_BASE}/conversations/search?locationId=${acct.locationId}&limit=${limit}&sortBy=last_message_date&sort=desc${statusParam}`;
  const r = await fetch(url, { headers: authHeaders(acct.token, CONV_VERSION) });
  if (!r.ok) return [];
  const j = (await r.json()) as { conversations?: Array<Record<string, unknown>> };
  let list: ConvSummary[] = (j.conversations ?? []).map((c) => ({
    id: String(c.id),
    contactId: (c.contactId as string) ?? null,
    contactName:
      String(c.fullName ?? c.contactName ?? "").trim() ||
      String(c.email ?? c.phone ?? "Unknown").trim(),
    lastMessageBody: String(c.lastMessageBody ?? "").trim(),
    lastMessageDirection: (c.lastMessageDirection as string) ?? null,
    lastMessageDate:
      c.lastMessageDate != null ? new Date(Number(c.lastMessageDate)).toISOString() : null,
    unreadCount: typeof c.unreadCount === "number" ? (c.unreadCount as number) : 0,
    channel: channelFromType(c.lastMessageType as string | undefined),
    assignedTo: (c.assignedTo as string) ?? null,
    assignedToName: "",
    tags: Array.isArray(c.tags) ? (c.tags as unknown[]).map((t) => String(t).trim().toLowerCase()) : undefined,
  }));
  // Guard: only keep conversations that actually have unread messages.
  if (opts.unreadOnly) list = list.filter((c) => c.unreadCount > 0);
  return list;
}

/* Search the whole inbox by name, phone or email (owner, 12/02/2026: "I can't
   search for a specific contact if she is not in my unread or recent tab").
   Chats first (GHL's conversation search), then contacts that match but have
   no chat yet — those come back with id "contact:<contactId>" so the page can
   still open them and send the first message. */
export async function searchConversations(acct: PmuAccount, q: string, limit = 25): Promise<ConvSummary[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  const H = authHeaders(acct.token, CONV_VERSION);
  const [cr, pr] = await Promise.all([
    fetch(`${GHL_BASE}/conversations/search?locationId=${acct.locationId}&query=${encodeURIComponent(query)}&limit=${limit}&sortBy=last_message_date&sort=desc`, { headers: H }).catch(() => null),
    fetch(`${GHL_BASE}/contacts/?locationId=${acct.locationId}&query=${encodeURIComponent(query)}&limit=${limit}`, { headers: authHeaders(acct.token, "2021-07-28") }).catch(() => null),
  ]);
  const convs: ConvSummary[] = [];
  if (cr?.ok) {
    const j = (await cr.json()) as { conversations?: Array<Record<string, unknown>> };
    for (const c of j.conversations ?? []) convs.push({
      id: String(c.id),
      contactId: (c.contactId as string) ?? null,
      contactName: String(c.fullName ?? c.contactName ?? "").trim() || String(c.email ?? c.phone ?? "Unknown").trim(),
      lastMessageBody: String(c.lastMessageBody ?? "").trim(),
      lastMessageDirection: (c.lastMessageDirection as string) ?? null,
      lastMessageDate: c.lastMessageDate != null ? new Date(Number(c.lastMessageDate)).toISOString() : null,
      unreadCount: typeof c.unreadCount === "number" ? (c.unreadCount as number) : 0,
      channel: channelFromType(c.lastMessageType as string | undefined),
      assignedTo: (c.assignedTo as string) ?? null,
      assignedToName: "",
    });
  }
  if (pr?.ok) {
    const j = (await pr.json()) as { contacts?: Array<Record<string, unknown>> };
    const have = new Set(convs.map((c) => c.contactId).filter(Boolean));
    for (const k of j.contacts ?? []) {
      const id = String(k.id ?? "");
      if (!id || have.has(id)) continue;
      // A contact the conversation search missed may still have a chat.
      const convId = await findConversationByContact(acct, id).catch(() => null);
      const name = String(k.contactName ?? `${k.firstName ?? ""} ${k.lastName ?? ""}`).trim() || String(k.email ?? k.phone ?? "Unknown").trim();
      convs.push({
        id: convId ?? `contact:${id}`, contactId: id, contactName: name,
        lastMessageBody: convId ? "" : "No messages yet", lastMessageDirection: null, lastMessageDate: null,
        unreadCount: 0, channel: "SMS", assignedTo: (k.assignedTo as string) ?? null, assignedToName: "",
      });
      have.add(id);
    }
  }
  return convs;
}

/** The conversation with one contact in this account, or null when there is none yet. */
export async function findConversationByContact(acct: PmuAccount, contactId: string): Promise<string | null> {
  const url = `${GHL_BASE}/conversations/search?locationId=${acct.locationId}&contactId=${encodeURIComponent(contactId)}&limit=1`;
  const r = await fetch(url, { headers: authHeaders(acct.token, CONV_VERSION) });
  if (!r.ok) return null;
  const j = (await r.json()) as { conversations?: Array<{ id?: string; contactId?: string }> };
  const c = (j.conversations ?? []).find((x) => x.contactId === contactId);
  return c?.id ? String(c.id) : null;
}

/* GHL's conversation SEARCH (the list above) lags behind the real chat: a
   reply sent from the GHL app can take hours to reach it, so answered chats
   kept showing as unread on the AI tab while GHL's own Unread tab was right
   (owner, 2026-10-07: Tanya Ospitale answered 13 min earlier, the search
   still said "unread, last message 11 h ago"). The messages endpoint is live,
   so each listed chat is checked there: answered (our last real message is
   newer than the client's — automated texts don't count) → dropped, and the
   preview shows the true newest message. A chat whose check fails stays
   listed — better one extra row than a hidden client. Results are reused for
   20 s so several teammates refreshing don't multiply GHL calls. */
const liveCache = new Map<string, { at: number; answered: boolean; last: ThreadMessage | null }>();
export async function keepWaitingChats(acct: PmuAccount, list: ConvSummary[]): Promise<ConvSummary[]> {
  const now = Date.now();
  // Whatever isn't checked by then is shown as GHL listed it — a slow GHL
  // must never cost the team the whole list.
  const deadline = now + 10_000; // was 20 s — the list must show fast; unchecked chats just stay listed
  for (const [k, v] of liveCache) if (now - v.at > 120_000) liveCache.delete(k);
  const check = async (c: ConvSummary): Promise<ConvSummary | null> => {
    let hit = liveCache.get(c.id);
    // Reuse a check for 45 s (was 20 s): the page re-fetches every 25 s, so
    // most refreshes now cost zero thread reads.
    if (!hit || now - hit.at > 45_000) {
      if (Date.now() > deadline) return c;
      const thread = await getThread(acct, c.id, { limit: 10, labelMedia: true, signal: AbortSignal.timeout(6000) }).catch(() => []);
      if (!thread.length) return c; // couldn't check — keep it
      // Answered ONLY when a real (non-automated) reply of ours is newer than
      // the client's last message in view. A window with no client message
      // and no human reply (pushed out by activity/automated texts) proves
      // nothing — keep it.
      let lastIn = -1, lastHuman = -1;
      thread.forEach((m, i) => {
        if (m.direction === "inbound") lastIn = i;
        else if (!isAutomatedMessage(m)) lastHuman = i;
      });
      hit = { at: now, answered: lastHuman >= 0 && lastHuman > lastIn, last: thread[thread.length - 1] };
      liveCache.set(c.id, hit);
    }
    const liveDate = hit.last?.dateAdded ?? null;
    /* Calls and voicemails carry no text, so the thread can't see them. If
       GHL's own record says the client's last move (a call, say) came after
       the newest message we can read, she is still waiting. */
    const searchNewer = c.lastMessageDirection === "inbound" && !!c.lastMessageDate && (!liveDate || c.lastMessageDate > liveDate);
    if (hit.answered && !searchNewer) return null;
    if (!hit.last || searchNewer) return c;
    return {
      ...c,
      lastMessageBody: hit.last.body || c.lastMessageBody,
      lastMessageDirection: hit.last.direction,
      lastMessageDate: liveDate ?? c.lastMessageDate,
    };
  };
  const out: Array<ConvSummary | null> = new Array(list.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(12, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await check(list[i]); }
  }));
  return out.filter((c): c is ConvSummary => !!c)
    .sort((a, b) => (b.lastMessageDate ?? "").localeCompare(a.lastMessageDate ?? ""));
}

/** GHL answers 429 when a location is busy (~100 calls / 10 s shared with every
 *  cron). Wait and retry instead of reading the 429 as "no messages". */
export async function fetchWithBackoff(url: string, init: RequestInit, tries = 5): Promise<Response> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, init);
    if (r.status !== 429 || i >= tries - 1) return r;
    const wait = Number(r.headers.get("retry-after")) * 1000 || 2000 * 2 ** i;
    await new Promise((res) => setTimeout(res, Math.min(wait, 20_000)));
  }
}

export type ThreadMessage = {
  id: string;
  direction: "inbound" | "outbound";
  body: string;
  dateAdded: string | null;
  userId: string | null;
  channel: string;
  source?: string | null; // GHL's "source" (e.g. workflow, campaign, app, api) when given
  attachments?: string[]; // media URLs (photos, voice notes) when the message carries any
};

// Full message history for one conversation, oldest → newest (SMS + email).
/* withAttachments keeps messages that are only media (a photo, a voice note)
   — the chat view shows them; everything that reads the thread as text for
   the AI or alerts keeps the old text-only list. */
/* labelMedia: for readers that only look at text (the AI agent, drafts),
   a media-only message reads as "[voice note]" / "[photo]" instead of
   vanishing — a client answered with a voice note must not look unanswered. */
export async function getThread(acct: PmuAccount, conversationId: string, opts: { signal?: AbortSignal; withAttachments?: boolean; labelMedia?: boolean; limit?: number } = {}): Promise<ThreadMessage[]> {
  // A contact found by search with no chat yet ("contact:<id>") has no messages.
  if (conversationId.startsWith("contact:")) return [];
  const url = `${GHL_BASE}/conversations/${conversationId}/messages?limit=${opts.limit ?? 100}`;
  const r = await fetchWithBackoff(url, { headers: authHeaders(acct.token, CONV_VERSION), signal: opts.signal });
  if (!r.ok) return [];
  const j = (await r.json()) as { messages?: { messages?: Array<Record<string, unknown>> } };
  const raw = j.messages?.messages ?? [];
  const msgs: ThreadMessage[] = raw
    // GHL interleaves activity notes ("Opportunity updated") and internal
    // team comments with messages — neither was sent to the client.
    .filter((m) => !/ACTIVITY|INTERNAL_COMMENT/i.test(String(m.messageType ?? m.type ?? "")))
    .map((m) => ({
      id: String(m.id),
      direction: (String(m.direction ?? "").toLowerCase() === "inbound"
        ? "inbound"
        : "outbound") as "inbound" | "outbound",
      body: String(m.body ?? "").trim(),
      dateAdded: m.dateAdded ? new Date(String(m.dateAdded)).toISOString() : null,
      userId: (m.userId as string) ?? null,
      channel: channelFromType((m.messageType ?? m.type) as string | undefined),
      source: m.source ? String(m.source) : null,
      attachments: Array.isArray(m.attachments) ? (m.attachments as unknown[]).map(String).filter((u) => /^https?:\/\//.test(u)) : [],
    }))
    // A client's text that came with a photo says so too (our own sent
    // texts stay as written — sent replies are matched to drafts by text).
    .map((m) => (opts.labelMedia && m.attachments?.length && (!m.body || m.direction === "inbound")
      ? { ...m, body: m.body ? `${m.body} ${mediaLabel(m.attachments)}` : mediaLabel(m.attachments) }
      : m))
    .filter((m) => m.body.length > 0 || (!!opts.withAttachments && (m.attachments?.length ?? 0) > 0));
  // GHL returns newest-first; we want chronological for reading + prompting.
  return msgs.reverse();
}

const IMAGE_URL = /\.(jpe?g|png|gif|webp|heic)(\?|$)/i;

/* The photos/screenshots the client sent, for the AI to actually look at
   (the text view only says "[photo]"). The newest `max` images the client
   sent in the last 7 days, each after a dated caption; a photo that can't be
   read (expired link, HEIC, over 5 MB) is just skipped. */
export async function clientPhotoBlocks(
  thread: ThreadMessage[],
  opts: { contactName: string; max?: number; timeZone?: string },
): Promise<Anthropic.ContentBlockParam[]> {
  const since = Date.now() - 7 * 86_400_000;
  const picks: Array<{ url: string; at: string | null }> = [];
  for (let i = thread.length - 1; i >= 0 && picks.length < (opts.max ?? 3); i--) {
    const m = thread[i];
    if (m.direction !== "inbound" || !m.attachments?.length) continue;
    if (m.dateAdded && Date.parse(m.dateAdded) < since) break;
    for (const url of [...m.attachments].reverse()) {
      if (picks.length >= (opts.max ?? 3)) break;
      if (!/\.(mp3|m4a|aac|amr|wav|ogg|oga|opus|3gp|pdf|mp4|mov)(\?|$)/i.test(url)) picks.push({ url, at: m.dateAdded });
    }
  }
  if (!picks.length) return [];
  const tz = opts.timeZone || process.env.AGENCY_TZ || AGENCY_TZ;
  const read = await Promise.all(picks.reverse().map(async (p) => {
    try {
      const r = await fetch(p.url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok || Number(r.headers.get("content-length") ?? 0) > 5 * 1024 * 1024) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 5 * 1024 * 1024) return null;
      const type = imageType(buf);
      return type ? { ...p, type, data: buf.toString("base64") } : null;
    } catch { return null; }
  }));
  const blocks: Anthropic.ContentBlockParam[] = [];
  for (const p of read) {
    if (!p) continue;
    const when = p.at ? new Date(p.at).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "time unknown";
    blocks.push({ type: "text", text: `Photo/screenshot ${opts.contactName || "the client"} sent (${when}):` });
    blocks.push({ type: "image", source: { type: "base64", media_type: p.type, data: p.data } });
  }
  if (blocks.length) blocks.unshift({ type: "text", text: "The \"[photo]\" messages in the conversation above are shown here — read them as part of what the client said." });
  return blocks;
}

// From the file's first bytes — links often lack an extension or lie about it.
function imageType(b: Buffer): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.subarray(0, 3).toString("ascii") === "GIF") return "image/gif";
  if (b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

function mediaLabel(urls: string[]): string {
  if (urls.some((u) => /\.(mp3|m4a|aac|amr|wav|ogg|oga|opus|3gp)(\?|$)/i.test(u))) return "[voice note]";
  if (urls.some((u) => IMAGE_URL.test(u))) return "[photo]";
  return "[attachment]";
}

// Friendly channel label → the GHL send-API message type. Email is excluded
// on purpose (it needs subject/html and shouldn't be fired from a quick box).
const SEND_TYPE: Record<string, string> = {
  SMS: "SMS", FB: "FB", IG: "IG", WhatsApp: "WhatsApp", Chat: "Live_Chat", GMB: "GMB",
};

// Send one outbound message into an existing conversation's channel. Manual
// use only — every call is a human clicking Send (or approving the agent's
// proposal); nothing loops over this.
export async function sendConversationMessage(
  acct: PmuAccount,
  // fromNumber: send from this number of the account (e.g. a teammate's own
  // line) instead of the account's default one.
  // scheduledAt (unix seconds): GHL holds the text and sends it then.
  // attachments: public media URLs sent with the text (a voice note's MP3).
  opts: { contactId: string; message: string; channel?: string; fromNumber?: string | null; scheduledAt?: number; attachments?: string[] },
): Promise<{ ok: boolean; error?: string; via?: "app-token"; messageId?: string }> {
  const type = SEND_TYPE[opts.channel ?? "SMS"] ?? "SMS";
  const post = async (token: string) => {
    const r = await fetch(`${GHL_BASE}/conversations/messages`, {
      method: "POST",
      headers: { ...authHeaders(token, CONV_VERSION), "Content-Type": "application/json" },
      body: JSON.stringify({
        type, contactId: opts.contactId,
        // A media-only text (voice note) carries no message field at all.
        ...(opts.message || !opts.attachments?.length ? { message: opts.message } : {}),
        ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
        ...(opts.fromNumber ? { fromNumber: opts.fromNumber } : {}),
        ...(opts.scheduledAt ? { scheduledTimestamp: Math.floor(opts.scheduledAt) } : {}),
      }),
    });
    if (r.ok) {
      const j = (await r.json().catch(() => ({}))) as { messageId?: string };
      return { ok: true as const, messageId: j.messageId ? String(j.messageId) : undefined };
    }
    const text = await r.text().catch(() => "");
    return { ok: false as const, status: r.status, error: `HTTP ${r.status}: ${text.slice(0, 200)}` };
  };
  const first = await post(acct.token);
  if (first.ok) return { ok: true, messageId: first.messageId };
  /* The keys-sheet private token can lack the conversations-write scope
     ("The token is not authorized for this scope") — GHL rejects the text,
     nothing is sent. Every sender gets the marketplace app's location token
     as the fallback (it carries conversations/message.write); this used to
     live only in the manual Send route, so the Performance "Ask to approve"
     button and Agent approvals failed (Cindy Simmons, 2026-10-02). */
  if (first.status === 401 || /not authorized for this scope/i.test(first.error)) {
    const tok = await getAppLocationToken(acct.locationId);
    if (tok.token && tok.token !== acct.token) {
      const retry = await post(tok.token);
      if (retry.ok) return { ok: true, via: "app-token", messageId: retry.messageId };
      return { ok: false, error: `private token: ${first.error} · app token: ${retry.error}` };
    }
  }
  return { ok: false, error: first.error };
}

/* Cancel a text GHL is holding for later (scheduled from the AI tab). Same
   private-token → app-token fallback as sending. */
export async function cancelScheduledMessage(acct: PmuAccount, messageId: string): Promise<{ ok: boolean; error?: string }> {
  const del = async (token: string) => {
    const r = await fetch(`${GHL_BASE}/conversations/messages/${encodeURIComponent(messageId)}/schedule`, {
      method: "DELETE", headers: authHeaders(token, CONV_VERSION),
    });
    if (r.ok) {
      // GHL can answer HTTP 200 with a failure in the body ({ status: 404,
      // message: "Failed cancel the scheduled message" }) — e.g. it already went.
      const j = (await r.json().catch(() => ({}))) as { status?: number; success?: boolean; message?: string };
      if ((typeof j.status === "number" && j.status >= 400) || j.success === false) {
        return { ok: false as const, status: j.status ?? 200, error: `GHL: ${j.message ?? "couldn't cancel"} (${j.status ?? "?"})` };
      }
      return { ok: true as const };
    }
    const text = await r.text().catch(() => "");
    return { ok: false as const, status: r.status, error: `HTTP ${r.status}: ${text.slice(0, 200)}` };
  };
  const first = await del(acct.token);
  if (first.ok) return { ok: true };
  if (first.status === 401 || /not authorized for this scope/i.test(first.error)) {
    const tok = await getAppLocationToken(acct.locationId);
    if (tok.token && tok.token !== acct.token) {
      const retry = await del(tok.token);
      return retry.ok ? { ok: true } : { ok: false, error: `private token: ${first.error} · app token: ${retry.error}` };
    }
  }
  return { ok: false, error: first.error };
}

export type RosterUser = { id: string; name: string; email: string };

// The team roster for the account (id + name + email), used to match the
// logged-in dashboard user to their GHL identity.
export async function getRoster(acct: PmuAccount): Promise<RosterUser[]> {
  const r = await fetch(`${GHL_BASE}/users/?locationId=${acct.locationId}`, {
    headers: authHeaders(acct.token, USERS_VERSION),
  });
  if (!r.ok) return [];
  const j = (await r.json()) as { users?: Array<Record<string, unknown>> };
  return (j.users ?? []).map((u) => ({
    id: String(u.id),
    name:
      String(u.name ?? `${u.firstName ?? ""} ${u.lastName ?? ""}`).trim() ||
      String(u.email ?? ""),
    email: String(u.email ?? "").trim().toLowerCase(),
  }));
}

// ── Per-person voice samples ────────────────────────────────────────────────
// There is no GHL endpoint to list one user's messages, so we scan the most
// recent conversations and collect that user's outbound texts — NEWEST first
// (the old scan read each thread oldest-first and kept his oldest replies) and
// short ones included ("ok", "Done!" are part of how he writes; dropping
// everything under 8 chars made the samples longer and chattier than he is).
// Cached in-process (warm instance) for 6h to avoid re-scanning on every draft.
type VoiceCacheEntry = { ts: number; samples: string[] };
const voiceCache = new Map<string, VoiceCacheEntry>();
const VOICE_TTL_MS = 6 * 60 * 60 * 1000;

/* Texts that carry a password, code or card/bank number must never reach a
   prompt (voice samples, learned examples, client notes) — the model could
   repeat them to another client. */
const SECRET_RE = /pass\s*(word|code)|\bpwd\b|contraseña|\bpin\b|\bcvv\b|\bcvc\b|security\s+code|login\s+code|verification\s+code|\b2fa\b|\botp\b|card\s+(number|no\.?|#)|\bssn\b|social\s+security|routing\s+number|account\s+number|api\s+key|\btoken\b/i;
export const hasSecret = (text: string) => SECRET_RE.test(text);

function looksAutomated(body: string): boolean {
  const b = body.toLowerCase();
  return (
    body.trim().length < 2 ||
    b.includes("http://") ||
    b.includes("https://") ||
    b.includes("www.") ||
    b.includes(".com/") ||
    b.includes("unsubscribe") ||
    b.startsWith("reply stop") ||
    hasSecret(body)
  );
}

export async function getVoiceSamples(
  acct: PmuAccount,
  ghlUserId: string,
  opts: { want?: number; scanConversations?: number } = {}
): Promise<string[]> {
  const want = opts.want ?? 20;
  const scan = opts.scanConversations ?? 40;

  const cached = voiceCache.get(ghlUserId);
  const now = Date.now();
  if (cached && now - cached.ts < VOICE_TTL_MS) return cached.samples;

  const convos = await getRecentConversations(acct, scan);
  // Read threads 8 at a time with an 8 s cap each: a cold instance scanning
  // 40 chats one by one could outrun the 60 s draft/propose routes.
  const threads: ThreadMessage[][] = [];
  for (let i = 0; i < convos.length; i += 8) {
    const batch = await Promise.all(convos.slice(i, i + 8).map((c) =>
      getThread(acct, c.id, { signal: AbortSignal.timeout(8000) }).catch(() => [] as ThreadMessage[])));
    threads.push(...batch);
  }
  const samples: string[] = [];
  const seen = new Set<string>();
  for (const thread of threads) {
    if (samples.length >= want) break;
    // At most 3 per conversation, newest first, so one long thread can't
    // set the whole voice.
    let fromThis = 0;
    for (let i = thread.length - 1; i >= 0 && fromThis < 3; i--) {
      const m = thread[i];
      if (m.direction !== "outbound" || m.userId !== ghlUserId || isAutomatedMessage(m)
        || m.channel === "Email" || m.channel === "Msg" || looksAutomated(m.body)) continue;
      const key = m.body.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      samples.push(m.body.trim());
      fromThis++;
      if (samples.length >= want) break;
    }
  }
  voiceCache.set(ghlUserId, { ts: now, samples });
  return samples;
}

/* Whose voice a draft is written in: the logged-in teammate when their
   dashboard email matches a GHL user, otherwise the owner (Nicolas — the
   default voice for the agency, and the only one the cron's Agent cards can
   use). AGENT_VOICE_NAME overrides the owner's first name if it ever changes. */
export function resolveVoiceUser(roster: RosterUser[], email?: string | null): { user: RosterUser | null; isSelf: boolean } {
  const e = String(email ?? "").trim().toLowerCase();
  const self = e ? roster.find((u) => u.email && u.email === e) ?? null : null;
  if (self) return { user: self, isSelf: true };
  const owner = (process.env.AGENT_VOICE_NAME || "Nicolas").toLowerCase();
  const fallback = roster.find((u) => u.name.toLowerCase().split(/\s+/)[0] === owner) ?? null;
  return { user: fallback, isSelf: false };
}

// A workflow / campaign / bulk text — no person typed it. GHL marks these
// in `source` AND stamps them with the assigned user's id, so a workflow
// reminder looks like Nicolas wrote it unless `source` is checked (live
// check 2026-10-01: 141 typed replies were source "app"; the call-booking
// reminders with ✅ 👍 and the call link were source "workflow" with his id).
export function isAutomatedMessage(m: ThreadMessage): boolean {
  return m.direction === "outbound" && /workflow|campaign|bulk|drip|automation|trigger/i.test(m.source ?? "");
}

/* Index of the first client message nobody has answered yet: walk back from
   the end over the client's texts and over automated texts (a reminder that
   fires after her questions doesn't answer them); stop at the first real
   reply from us. thread.length when nothing is waiting. */
export function firstUnansweredIndex(thread: ThreadMessage[]): number {
  let first = thread.length;
  for (let i = thread.length - 1; i >= 0; i--) {
    const m = thread[i];
    if (m.direction === "inbound") first = i;
    else if (!isAutomatedMessage(m)) break;
  }
  return first;
}

/* The conversation as the AI reads it. Clients often send several texts in
   a row and the meaning sits in yesterday's messages, so:
   - every line carries its day and time, and TODAY is stated up top;
   - the last 2 days are shown in full, plus at least the last 12 messages,
     with up to 20 older ones above a "background only" divider;
   - our outbound lines say WHO sent them: a teammate's name, or
     "Automated" for workflow texts (no user on the message) — so the AI never
     copies a nurture text or its call invite as if it were Nicolas talking;
   - the client's unanswered messages at the end are marked NEW. */
export function formatThreadForPrompt(
  thread: ThreadMessage[],
  opts: { contactName: string; nameByUserId?: Map<string, string>; now?: Date; timeZone?: string },
): string {
  const now = opts.now ?? new Date();
  // The agency's own clock (same constant as the rest of the dashboard).
  const tz = opts.timeZone || process.env.AGENCY_TZ || AGENCY_TZ;
  const who = opts.contactName || "Client";
  const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: tz });
  const today = dayKey(now);
  // Calendar-day arithmetic (not "minus 24 h", which slips across DST).
  const [ty, tm, td] = today.split("-").map(Number);
  const yesterday = new Date(Date.UTC(ty, tm - 1, td - 1)).toISOString().slice(0, 10);
  const stamp = (iso: string | null) => {
    if (!iso) return "(time unknown)";
    const d = new Date(iso);
    const k = dayKey(d);
    const time = d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
    const day = k === today ? "Today" : k === yesterday ? "Yesterday"
      : d.toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
    return `${day} ${time}`;
  };
  const sender = (m: ThreadMessage) => {
    if (m.direction === "inbound") return who;
    if (isAutomatedMessage(m)) return "Automated (workflow text — not a person)";
    if (m.userId) return opts.nameByUserId?.get(m.userId) || "Teammate";
    return "Agency (sent without a teammate name, e.g. from the dashboard)";
  };
  const firstNew = firstUnansweredIndex(thread);

  const recentFrom = now.getTime() - 48 * 3_600_000;
  let start = thread.findIndex((m) => m.dateAdded && Date.parse(m.dateAdded) >= recentFrom);
  if (start < 0) start = thread.length;
  start = Math.min(start, Math.max(0, thread.length - 12));
  const older = thread.slice(Math.max(0, start - 20), start);
  const recent = thread.slice(start);

  const line = (m: ThreadMessage, i: number) =>
    `[${stamp(m.dateAdded)}] ${sender(m)}: ${m.body}${i >= firstNew && m.direction === "inbound" ? "   <- NEW, not answered yet" : ""}`;
  const parts = [`Today is ${now.toLocaleDateString("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric", year: "numeric" })} (${tz}).`];
  if (older.length) {
    parts.push("", "--- Earlier history (background only) ---");
    older.forEach((m) => parts.push(line(m, -1)));
  }
  parts.push("", "--- Recent conversation (last 2 days, oldest first) ---");
  recent.forEach((m) => parts.push(line(m, thread.indexOf(m))));
  if (!thread.length) parts.push("(No prior messages.)");
  return parts.join("\n");
}
