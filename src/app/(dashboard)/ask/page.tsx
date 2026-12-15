"use client";
import { TeamName } from "@/components/ui/TeamChip";
import { useCallback, useEffect, useRef, useState } from "react";
import ScreenshotGallery from "@/components/agent/ScreenshotGallery";
import { Loader2, Send, Sparkles, ChevronDown, ChevronRight, Copy, Check, MessageCircle, RefreshCw, X, Pencil } from "lucide-react";
import { toast } from "sonner";
import { cn, userColor } from "@/lib/utils";
import { VoiceNoteButton } from "@/components/conversations/VoiceNoteButton";
import { WinbackList } from "@/components/conversations/WinbackList";
import { MacMiniTracker, MINI_REFRESH_EVENT } from "@/components/agent/MacMiniTracker";
import { AddTaskForm } from "@/components/tasks/AddTaskForm";

// voiceInfo only comes from /api/ghl/reply/draft — AI-chat drafts carry just
// the name, so the "written in …'s voice" line is skipped for those.
type VoiceInfo = { name: string; matched: boolean; samplesUsed: number; learnedFrom?: number; knowsClient?: boolean };
type Draft = { contactName: string; channel: string; draft: string; voice: string; voiceInfo?: VoiceInfo; conversationUrl: string; conversationId?: string; contactId?: string | null; inviteCall?: boolean; notes?: string[] };
type Msg = { role: "user" | "assistant"; content: string; queries?: string[]; drafts?: Draft[]; reports?: string[] };
type Conv = {
  id: string;
  contactId: string | null;
  contactName: string;
  lastMessageBody: string;
  lastMessageDate: string | null;
  unreadCount: number;
  channel: string;
  assignedTo: string | null;
  assignedToName: string;
};
type ThreadMsg = { id: string; direction: "inbound" | "outbound"; body: string; dateAdded: string | null; channel: string; attachments?: string[] };
// Media in a chat: voice notes get a player, photos a thumbnail, the rest a link.
const AUDIO_URL = /\.(mp3|m4a|aac|amr|wav|ogg|oga|opus|3gp)(\?|$)/i;
const IMAGE_URL = /\.(jpe?g|png|gif|webp|heic)(\?|$)/i;

// "3:28 PM ET" — their local time, short enough for one line on a phone.
function tzShort(tz: string): string {
  try {
    const now = new Date();
    const time = now.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
    const abbr = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
      .formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "";
    // EST/EDT → ET, PST/PDT → PT …; keep anything else (GMT+2) as is.
    return `${time} ${abbr.replace(/^([A-Z])[SD]T$/, "$1T")}`.trim();
  } catch {
    return tz;
  }
}

// "Eastern · 2:14 PM" — the zone's short name plus the client's local time now.
function tzLabel(tz: string): string {
  try {
    const now = new Date();
    const zone = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "long" })
      .formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? tz;
    const short = zone.replace(/ (Standard|Daylight) Time$/, "").replace(/ Time$/, "");
    const time = now.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
    return `${short} · ${time} their time`;
  } catch {
    return tz;
  }
}

function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}

export default function AskPage() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const [convs, setConvs] = useState<Conv[]>([]);
  const [convsLoading, setConvsLoading] = useState(true);
  const [convsError, setConvsError] = useState<string | null>(null);
  // Members are server-filtered to their own assigned chats; admins get
  // everything plus the roster and this client-side filter.
  const [role, setRole] = useState<"admin" | "editor" | "member">("member");
  const [roster, setRoster] = useState<{ id: string; name: string }[]>([]);
  const [filterUser, setFilterUser] = useState<string>("all");
  const [showChats, setShowChats] = useState(false); // mobile toggle
  // 🔁 Win-back: admin-only list of the former clients we're bringing back.
  const [listView, setListView] = useState<"unread" | "recent" | "winback">("unread");
  // The list the next load fetches — read by loadConvs and the 25 s refresh.
  const listViewRef = useRef<"unread" | "recent" | "winback">("unread");
  /* Find any contact (owner, 12/02/2026): a name, phone or email searches every
     chat AND every contact — also people with no chat yet — so a message can be
     sent to someone who is not in Unread or Recent. */
  const [searchQ, setSearchQ] = useState("");
  const [searchHits, setSearchHits] = useState<Conv[] | null>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const q = searchQ.trim();
    if (q.length < 2) { setSearchHits(null); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      fetch(`/api/ghl/reply/conversations?q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((j) => { if (!cancelled) setSearchHits(j.conversations ?? []); })
        .catch(() => { if (!cancelled) setSearchHits([]); })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [searchQ]);
  const [locationId, setLocationId] = useState<string>("");
  const [pending, setPending] = useState<Conv | null>(null); // chat awaiting a draft
  const [note, setNote] = useState("");                       // optional steer for the AI
  const [composeMode, setComposeMode] = useState<"ai" | "send">("ai"); // which text the one compose box shows
  // "📞 Invite to a strategy call" — OFF by default, per chat. The AI never
  // adds a call invite or link on its own (owner, 2026-10-01).
  const [inviteCall, setInviteCall] = useState(false);
  const [thread, setThread] = useState<ThreadMsg[]>([]);      // full conversation shown in the composer
  const [taskFor, setTaskFor] = useState<string | null>(null); // "Create this as a task" form open for this chat id
  // The AI's recap of the chat as a task (owner, 10/19/2026): drafted first,
  // shown in the form to edit, created only on "Create task".
  const [taskDraft, setTaskDraft] = useState<{ title: string; details: string; dueInDays: number } | null>(null);
  const [taskDrafting, setTaskDrafting] = useState(false);
  const draftTask = useCallback(async (c: Conv) => {
    setTaskDrafting(true); setTaskDraft(null); setTaskFor(c.id);
    try {
      const r = await fetch("/api/ghl/tasks/draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId: c.id, contactName: c.contactName }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not draft the task");
      setTaskDraft({ title: j.title, details: j.details, dueInDays: j.dueInDays });
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
      // Fall back to the last message so the form still opens.
      const last = [...thread].reverse().find((m) => m.direction === "inbound")?.body ?? c.lastMessageBody ?? "";
      const line = last.replace(/\s+/g, " ").trim();
      setTaskDraft({ title: `${c.contactName}: ${line.slice(0, 70)}`, details: `From the chat with ${c.contactName}:\n"${line.slice(0, 600)}"`, dueInDays: 1 });
    } finally { setTaskDrafting(false); }
  }, [thread]);
  const [threadLoading, setThreadLoading] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  // Open conversations at the BOTTOM (latest message) — scrolling down from
  // the top by hand on every chat was the #1 annoyance. Photos load AFTER the
  // first paint and pushed the newest messages back down (owner 12/01/2026),
  // so the box keeps pinning to the bottom while things load, until the user
  // scrolls up on purpose.
  const threadStick = useRef(true);
  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    const pin = () => { if (threadStick.current) el.scrollTop = el.scrollHeight; };
    pin();
    const raf = requestAnimationFrame(pin);
    const t1 = setTimeout(pin, 300), t2 = setTimeout(pin, 1200);
    el.addEventListener("load", pin, true); // <img>/<audio> inside finished loading
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(pin) : null;
    if (ro) for (const ch of Array.from(el.children)) ro.observe(ch);
    return () => { cancelAnimationFrame(raf); clearTimeout(t1); clearTimeout(t2); el.removeEventListener("load", pin, true); ro?.disconnect(); };
  }, [thread]);
  // A new chat always opens at the bottom.
  useEffect(() => { threadStick.current = true; }, [pending?.id]);
  // Manual send — YOU type it, YOU click Send; nothing automated.
  const [sendText, setSendText] = useState("");
  const [sending, setSending] = useState(false);
  const [schedTick, setSchedTick] = useState(0); // reloads the open chat's "Scheduled" list
  const [composerSchedBusy, setComposerSchedBusy] = useState(false);
  // ── CEO Agent, merged into the chat (owner request 2026-10-01) ──
  // Admin only. Cards live next to their conversation instead of a separate
  // tab; nothing runs until someone opens the card and clicks Approve.
  const [proposals, setProposals] = useState<AgentProposal[]>([]);
  const [lastScan, setLastScan] = useState<ScanLog | null>(null);
  const [workerBeat, setWorkerBeat] = useState<WorkerBeat>(null);
  const [proposalsLoading, setProposalsLoading] = useState(false);
  const [proposalsLoaded, setProposalsLoaded] = useState(false);
  const [proposalsErr, setProposalsErr] = useState<string | null>(null);
  // Latest-wins guard: a slow 45 s refresh must not wipe a card that 🪄 just
  // filed (or a decision just made) with an older copy of the list.
  const proposalsReq = useRef(0);
  const [proposing, setProposing] = useState<Set<string>>(new Set()); // conversation ids with a 🪄 in flight
  const proposingRef = useRef<Set<string>>(new Set());
  // Approved cards stay on screen with their before → after proof until
  // dismissed, even after the refreshed list says they're no longer pending.
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [openCardId, setOpenCardId] = useState<string | null>(null); // card shown on its own (chat not in the unread list)
  // A card's edited reply, by card id — kept here so it survives the card
  // moving between the composer and the main area, or a list refresh.
  const [cardReplies, setCardReplies] = useState<Record<string, string>>({});
  const setCardReply = useCallback((id: string, v: string) => setCardReplies((m) => ({ ...m, [id]: v })), []);
  // Edited payment-link amounts, kept per card for the same reason.
  const [cardAmounts, setCardAmounts] = useState<Record<string, string>>({});
  const setCardAmount = useCallback((id: string, v: string) => setCardAmounts((m) => ({ ...m, [id]: v })), []);
  const [showActivity, setShowActivity] = useState(false);            // "Agent activity & settings" in the main area
  // The open chat's agent panel starts CLOSED (owner, 2026-10-01: "I don't
  // want it, by default, to just open up"). Opening a chat shows one small
  // button; only clicking it runs the AI or shows its plan.
  const [agentOpenFor, setAgentOpenFor] = useState<string | null>(null);
  // Approves still running, by card id. Kept here, not in the card, so a
  // card hidden and re-opened mid-run still shows "Working…" instead of a
  // live Approve that would text the client twice.
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());
  const approvingRef = useRef<Set<string>>(new Set());
  // The owner's text says "Approve or deny: …/ask?view=agent&p=<id>" — open
  // that card once the lists load (window.location, not useSearchParams, so
  // the page needs no Suspense boundary).
  const [focusProposal, setFocusProposal] = useState<string | null>(null);
  const deepLinkDone = useRef(false);
  // Highlight + scroll to a card. The tick re-runs the scroll even when the
  // same card is asked for twice (🪄 on a chat that already has one).
  const scrolledTo = useRef<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const focusCard = useCallback((id: string) => {
    scrolledTo.current = null;
    setFocusProposal(id);
    setFocusTick((t) => t + 1);
  }, []);
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.get("p")) setFocusProposal(q.get("p"));
      else {
        // No SMS link to open — so the first in-app focus (a 🪄 plan
        // landing) isn't mistaken for one and re-opened / re-checked.
        deepLinkDone.current = true;
        if (q.get("view") === "agent") setShowActivity(true); // old inbox link → the activity view
      }
    } catch { deepLinkDone.current = true; /* no query string */ }
  }, []);

  // One list load at a time: a timer tick or tab-return while a load is still
  // running just waits for that one (a manual load still goes through).
  const convsInFlight = useRef(false);
  const loadConvs = useCallback(async (opts?: { silent?: boolean }) => {
    if (opts?.silent && convsInFlight.current) return;
    convsInFlight.current = true;
    if (!opts?.silent) { setConvsLoading(true); setConvsError(null); }
    try {
      const res = await fetch(listViewRef.current === "recent" ? "/api/ghl/reply/conversations?view=recent" : "/api/ghl/reply/conversations");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load chats");
      setConvs(json.conversations ?? []);
      setLocationId(json.locationId ?? "");
      setRole(json.role ?? "member");
      setRoster(json.roster ?? []);
    } catch (e) {
      setConvsError(`${e}`.replace("Error: ", ""));
    } finally {
      convsInFlight.current = false;
      setConvsLoading(false);
    }
  }, []);

  const switchList = useCallback((v: "unread" | "recent" | "winback") => {
    const prev = listViewRef.current;
    listViewRef.current = v;
    setListView(v);
    if (v !== "winback" && v !== prev) { setConvs([]); void loadConvs(); }
  }, [loadConvs]);

  const loadProposals = useCallback(async (opts?: { silent?: boolean }) => {
    const req = ++proposalsReq.current;
    if (!opts?.silent) { setProposalsLoading(true); setProposalsErr(null); }
    try {
      const res = await fetch("/api/agent/proposals");
      if (res.status === 403) { setProposals([]); return; } // members: no agent
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load agent requests");
      if (req !== proposalsReq.current) return; // a newer load or local change won
      setProposals(json.proposals ?? []);
      setLastScan(json.lastScan ?? null);
      setWorkerBeat(json.worker ?? null);
      setProposalsErr(null);
    } catch (e) {
      if (req === proposalsReq.current) setProposalsErr(`${e}`.replace("Error: ", ""));
    } finally {
      setProposalsLoading(false);
      setProposalsLoaded(true);
    }
  }, []);

  // Build the GHL deep-link that reliably opens this contact's chat.
  const chatUrl = useCallback((c: Conv) =>
    c.contactId && locationId
      ? `https://app.gohighlevel.com/v2/location/${locationId}/contacts/detail/${c.contactId}`
      : locationId ? `https://app.gohighlevel.com/v2/location/${locationId}/conversations/conversations/${c.id}` : "",
  [locationId]);
  // Chats and agent cards load in PARALLEL (the cards used to wait for the
  // chat list to come back with the role — the slowest call, 10/19/2026).
  // Members get a 403 and simply see no cards.
  useEffect(() => { loadConvs(); loadProposals({ silent: true }); }, [loadConvs, loadProposals]);

  // Keep the inbox fresh for the team: silently re-fetch every 25s while the
  // page is visible, and right away when someone comes back to the tab, so new
  // client messages appear without a manual refresh. Agent cards ride the same
  // timer so the 🕵️ row badges stay current.
  useEffect(() => {
    let lastRun = 0;
    const refresh = () => {
      // Coming back to the tab fires both "visible" and "focus" — run once.
      if (document.visibilityState !== "visible" || Date.now() - lastRun < 5_000) return;
      lastRun = Date.now();
      loadConvs({ silent: true });
      if (role !== "member") loadProposals({ silent: true });
    };
    const t = setInterval(refresh, 25_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [loadConvs, loadProposals, role]);

  const sendManual = useCallback(async () => {
    if (!pending?.contactId || !sendText.trim() || sending || composerSchedBusy) return;
    setSending(true);
    try {
      const res = await fetch("/api/ghl/reply/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: pending.contactId, message: sendText.trim(), channel: pending.channel }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Send failed");
      toast.success(`Message sent to ${pending.contactName}`);
      setSendText("");
      setPending(null);
      loadConvs();
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
    } finally {
      setSending(false);
    }
  }, [pending, sendText, sending, composerSchedBusy, loadConvs]);

  // Agent cards are admin-only — members never fetch (or see) them.
  useEffect(() => {
    if (role !== "member") loadProposals();
  }, [role, loadProposals]);

  // Closing the composer (X, Send, Generate draft, 🕵️) closes its agent
  // panel, so coming back to the chat starts with the one button again.
  useEffect(() => { if (!pending) setAgentOpenFor(null); }, [pending]);

  // Owner, 10/26/2026: show the client's time zone (+ their local time) next
  // to the name in the open chat. Looked up from their own sub-account.
  const [chatTz, setChatTz] = useState<string | null>(null);
  const pendingKey = pending ? `${pending.contactId ?? ""}|${pending.contactName}` : "";
  useEffect(() => {
    setChatTz(null);
    if (!pendingKey) return;
    const [cid, name] = [pendingKey.split("|")[0], pendingKey.slice(pendingKey.indexOf("|") + 1)];
    let cancelled = false;
    fetch(`/api/ghl/contact-tz?contactId=${encodeURIComponent(cid)}&name=${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.timezone) setChatTz(d.timezone); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [pendingKey]);

  // Load the full conversation whenever the composer opens for a chat (and
  // again after a voice note goes out, so it shows up in the thread).
  const [threadTick, setThreadTick] = useState(0);
  const reloadThread = useCallback(() => setThreadTick((t) => t + 1), []);
  const threadFor = useRef<string | null>(null);
  useEffect(() => {
    if (!pending) { setThread([]); threadFor.current = null; return; }
    let cancelled = false;
    // A reload of the same chat keeps showing it; another chat starts empty.
    setThreadLoading(true);
    if (threadFor.current !== pending.id) { setThread([]); threadFor.current = pending.id; }
    // A contact found by search with no chat yet: nothing to load.
    if (pending.id.startsWith("contact:")) { setThreadLoading(false); return; }
    fetch(`/api/ghl/reply/thread?conversationId=${encodeURIComponent(pending.id)}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) setThread(j.messages ?? []); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setThreadLoading(false); });
    return () => { cancelled = true; };
  }, [pending, threadTick]);

  const msgsBoxRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const toBottom = () => { const el = msgsBoxRef.current; if (el) el.scrollTop = el.scrollHeight; };
  useEffect(() => {
    stickToBottom.current = true;
    toBottom();
    const raf = requestAnimationFrame(toBottom);
    return () => cancelAnimationFrame(raf);
  }, [msgs, busy]);
  // Content or box size changes (draft card renders, composer closes) keep the
  // view pinned to the bottom — unless the user has scrolled up to read.
  useEffect(() => {
    const el = msgsBoxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (stickToBottom.current) toBottom(); });
    ro.observe(el);
    Array.from(el.children).forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [msgs]);

  const send = useCallback(async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setError(null);
    setInput("");
    const history = [...msgs, { role: "user" as const, content: q }];
    setMsgs(history);
    setBusy(true);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.map(({ role, content }) => ({ role, content })) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Request failed");
      setMsgs((m) => [...m, { role: "assistant", content: json.answer, queries: json.queries, drafts: json.drafts, reports: json.reports }]);
    } catch (e) {
      setError(`${e}`.replace("Error: ", ""));
      setMsgs((m) => m.slice(0, -1));
      setInput(q);
    } finally {
      setBusy(false);
    }
  }, [busy, msgs]);

  // Clicking a chat opens the composer (with an optional note) rather than
  // firing off a draft immediately — so you can steer the reply first.
  const clickConv = useCallback((c: Conv) => {
    setShowChats(false);
    setShowActivity(false);
    setOpenCardId(null);
    setAgentOpenFor((cur) => (cur === c.id ? cur : null)); // another chat starts closed
    setNote("");
    setInviteCall(false);
    setSendText("");
    setComposeMode("ai");
    setPending(c);
  }, []);

  // What the composer holds right now, readable from async 🪄 callbacks: a
  // card that lands 20 s later must not wipe a reply someone is typing.
  const composerRef = useRef<{ id: string | null; dirty: boolean }>({ id: null, dirty: false });
  useEffect(() => {
    composerRef.current = { id: pending?.id ?? null, dirty: !!(note.trim() || sendText.trim()) };
  }, [pending, note, sendText]);

  // 🪄 "Let AI handle it" (inside the open chat): files (or returns the open)
  // card for this chat. It only PROPOSES — the card still needs Approve.
  const proposeFor = useCallback(async (c: Conv, opts: { fresh?: boolean } = {}) => {
    // Always ask the server: it hands back the open card when nothing new has
    // arrived, and re-reads the chat when the client wrote since.
    if (proposingRef.current.has(c.id)) return;
    proposingRef.current.add(c.id);
    setProposing(new Set(proposingRef.current));
    try {
      const res = await fetch("/api/agent/propose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: c.id, contactId: c.contactId, contactName: c.contactName, channel: c.channel, fresh: opts.fresh === true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.proposal) throw new Error(json.error || "The AI couldn't take this one");
      const p = json.proposal as AgentProposal;
      proposalsReq.current++; // any in-flight refresh predates this card
      setProposals((list) => [p, ...list.filter((x) => x.id !== p.id)]);
      // The server retires a plan written before newer texts — pick that up.
      if (p.id && proposals.some((x) => x.conversation_id === c.id && x.status === "pending" && x.id !== p.id)) void loadProposals({ silent: true });
      if (composerRef.current.id === c.id) {
        focusCard(p.id);
        setAgentOpenFor(c.id);
        setShowActivity(false);
        setOpenCardId(null);
      } else {
        // They moved on while the AI worked — don't yank them back.
        toast.success(`AI plan ready for ${c.contactName}`, {
          action: { label: "Open", onClick: () => { focusCard(p.id); clickConv(c); setAgentOpenFor(c.id); } },
        });
      }
    } catch (e) {
      toast.error(`${c.contactName}: ${`${e}`.replace("Error: ", "")}`);
    } finally {
      proposingRef.current.delete(c.id);
      setProposing(new Set(proposingRef.current));
    }
  }, [clickConv, focusCard, proposals, loadProposals]);

  // Open a chat's agent panel. A pending plan is re-checked on the way in
  // (the server hands it back unchanged when nothing new arrived, or retires
  // it and re-plans when the client wrote since), so every way in — the
  // button, the SMS link, the activity list, "open chat" — shows a plan that
  // still matches the chat. Approve stays disabled while it checks.
  const showAgent = useCallback((c: Conv) => {
    setAgentOpenFor(c.id);
    const here = proposals.filter((p) => p.conversation_id === c.id && p.status === "pending");
    if (here.length) {
      if (here.some((p) => !approvingRef.current.has(p.id))) void proposeFor(c);
      return;
    }
    // Only an approved card's proof is here ("See what the AI did") — show
    // it; a new plan is one click away ("re-read chat").
    if (proposals.some((p) => p.conversation_id === c.id && pinned.has(p.id))) return;
    void proposeFor(c);
  }, [proposals, proposeFor, pinned]);

  // Show a card. A pending one opens in its chat (re-checked), even when the
  // chat is no longer unread — reading the SMS in GHL marks it read, and a
  // card shown on its own would skip the re-check. Already-decided cards
  // (an SMS link opened late) go on their own, read-only.
  const openProposal = useCallback((p: AgentProposal) => {
    focusCard(p.id);
    const c = p.status === "pending" && !isTask(p) ? convs.find((x) => x.id === p.conversation_id) ?? convFromProposal(p) : undefined;
    if (c) {
      if (composerRef.current.id !== c.id) clickConv(c);
      else { setShowActivity(false); setShowChats(false); }
      showAgent(c); // asked for this card by name — show it (re-checked)
      return;
    }
    setPending(null);
    setShowActivity(false);
    setShowChats(false);
    setOpenCardId(p.id);
  }, [convs, clickConv, focusCard, showAgent]);

  // "Correct & retry" produced a new card: show it where the old one was
  // (same chat, or the stand-alone view), focused, and let the old one go.
  const onCardRetried = useCallback((oldId: string, np: AgentProposal) => {
    proposalsReq.current++;
    setProposals((list) => [np, ...list.filter((x) => x.id !== np.id)]);
    setPinned((s) => { const n = new Set(s); n.delete(oldId); return n; });
    setOpenCardId((cur) => (cur === oldId ? np.id : cur));
    if (composerRef.current.id === np.conversation_id) setAgentOpenFor(np.conversation_id);
    focusCard(np.id);
    loadProposals({ silent: true });
  }, [focusCard, loadProposals]);

  // Card lifecycle → list upkeep. Approving pins the card so its proof stays
  // up through the refresh; deny / dismiss / a failed request let it go.
  const onCardPhase = useCallback((id: string, phase: CardPhase) => {
    if (phase === "approving") {
      approvingRef.current.add(id);
      setApprovingIds(new Set(approvingRef.current));
      setPinned((s) => new Set(s).add(id));
      return;
    }
    if (approvingRef.current.delete(id)) setApprovingIds(new Set(approvingRef.current));
    if (phase !== "approved") {
      setPinned((s) => { const n = new Set(s); n.delete(id); return n; });
      if (phase !== "error") {
        setOpenCardId((cur) => (cur === id ? null : cur));
        // Denied or dismissed — back to the one button, unless another
        // card is mid-Approve (its "Working…" must stay on screen).
        if (approvingRef.current.size === 0) setAgentOpenFor(null);
      }
    }
    loadProposals({ silent: true });
  }, [loadProposals]);

  // Deep link from the SMS alert: open that card once both lists are in.
  useEffect(() => {
    if (deepLinkDone.current || !focusProposal || role !== "admin" || !proposalsLoaded || convsLoading) return;
    deepLinkDone.current = true;
    const p = proposals.find((x) => x.id === focusProposal);
    if (p) openProposal(p);
    else toast.error(proposalsErr ? `Couldn't load agent requests: ${proposalsErr}` : "That agent request isn't in the recent list anymore");
  }, [focusProposal, role, proposalsLoaded, convsLoading, proposals, proposalsErr, openProposal]);

  // Bring the focused card into view once it is actually on screen (the
  // composer mounts a render after the card is chosen).
  useEffect(() => {
    if (!focusProposal || scrolledTo.current === focusProposal) return;
    const el = document.getElementById(`proposal-${focusProposal}`);
    if (!el) return;
    scrolledTo.current = focusProposal;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [focusProposal, focusTick, pending, openCardId, proposals]);

  // Draft deterministically off the exact conversation id (no LLM name-guessing),
  // passing the optional note as instructions. Fixes wrong-chat + adds the note.
  const generateDraft = useCallback(async (c: Conv, steer: string, call = false) => {
    if (busy) return;
    setPending(null);
    const trimmed = steer.trim();
    const label = `Draft a reply to ${c.contactName}${trimmed ? ` — note: ${trimmed}` : ""}${call ? " · 📞 invite to a strategy call" : ""}`;
    setMsgs((m) => [...m, { role: "user", content: label }]);
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/ghl/reply/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: c.id, contactName: c.contactName, contactId: c.contactId, instructions: trimmed || undefined, inviteCall: call }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to draft a reply");
      const voice = json.voice?.name ?? "";
      const draft: Draft = { contactName: c.contactName, channel: c.channel, draft: json.draft, voice, voiceInfo: json.voice ?? undefined, conversationUrl: chatUrl(c), conversationId: c.id, contactId: c.contactId, inviteCall: call, notes: trimmed ? [trimmed] : [] };
      setMsgs((m) => [...m, { role: "assistant", content: "Draft ready — copy it below.", drafts: [draft] }]);
    } catch (e) {
      setError(`${e}`.replace("Error: ", ""));
      setMsgs((m) => m.slice(0, -1));
    } finally {
      setBusy(false);
    }
  }, [busy, chatUrl]);

  // "Edit" on a draft card: regenerate the SAME draft with the user's change
  // notes applied. The previous draft text is sent along so the AI revises it
  // instead of starting over.
  const editDraft = useCallback(async (d: Draft, editNote: string) => {
    const change = editNote.trim();
    if (!change || busy || !d.conversationId) return;
    setMsgs((m) => [...m, { role: "user", content: `Edit the draft for ${d.contactName} — ${change}` }]);
    setBusy(true); setError(null);
    try {
      /* Owner, 2026-10-04: an edit dropped the "Mon–Fri 9am–5pm" he asked for
         in the first note. Every earlier note travels with each edit as a
         must-keep list, and only the newest change is applied. */
      const earlier = (d.notes ?? []).filter(Boolean);
      const instructions = [
        `You already wrote this draft:\n"""\n${d.draft}\n"""`,
        earlier.length ? `Earlier notes for this reply — every point in them MUST still be in the new version:\n${earlier.map((n) => `- ${n}`).join("\n")}` : "",
        `Now apply ONLY this change: ${change}`,
        "Keep every other sentence and fact of the draft as it is. Do not drop anything to make room — the reply may get longer.",
      ].filter(Boolean).join("\n\n");
      const res = await fetch("/api/ghl/reply/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: d.conversationId, contactName: d.contactName, contactId: d.contactId ?? null, instructions, inviteCall: !!d.inviteCall, revise: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update the draft");
      const voice = json.voice?.name ?? d.voice;
      const draft: Draft = { ...d, draft: json.draft, voice, voiceInfo: json.voice ?? d.voiceInfo, notes: [...(d.notes ?? []), change] };
      setMsgs((m) => [...m, { role: "assistant", content: "", drafts: [draft] }]);
    } catch (e) {
      setError(`${e}`.replace("Error: ", ""));
      setMsgs((m) => m.slice(0, -1));
    } finally {
      setBusy(false);
    }
  }, [busy]);

  // Admin-only client-side filter (members are already server-filtered).
  const isSearching = searchQ.trim().length >= 2;
  const baseConvs = isSearching ? (searchHits ?? []) : convs;
  const shownConvs = role === "admin" && filterUser !== "all" && !isSearching
    ? baseConvs.filter((c) => (filterUser === "__none" ? !c.assignedTo : c.assignedTo === filterUser))
    : baseConvs;

  // Agent view-model — empty for members, so none of the agent UI renders.
  const isAdmin = role === "admin";
  // Coaches get the agent too (owner, 10/19/2026) — the server scopes their
  // cards to their own clients and refuses sensitive ones.
  const agentOk = isAdmin || role === "editor";
  const agentPending = agentOk ? proposals.filter((p) => p.status === "pending") : [];
  const cardConvIds = new Set(agentPending.map((p) => p.conversation_id));
  // The open chat's cards; approved ones stay (pinned) to show their proof.
  const convCards = agentOk && pending
    ? proposals.filter((p) => p.conversation_id === pending.id && (p.status === "pending" || pinned.has(p.id)))
    : [];
  const agentOpen = agentOk && !!pending && agentOpenFor === pending.id;
  const approvingHere = convCards.some((p) => approvingIds.has(p.id));
  const checkingHere = !!pending && proposing.has(pending.id);
  // The thread gets shorter when the panel opens — keep the newest messages
  // (the ones the plan is about) in view.
  const shortThread = agentOpen && convCards.length > 0;
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shortThread]);
  const openCard = agentOk && openCardId ? proposals.find((p) => p.id === openCardId) ?? null : null;

  const chatList = (
    <>
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-[#eef3f8]">
        <div className="flex items-center gap-0.5 text-xs font-bold">
          <button onClick={() => switchList("unread")}
            className={cn("px-1.5 py-0.5 rounded flex items-center gap-1", listView === "unread" ? "bg-[#e6f7f5] text-[#1f3559]" : "text-[#8595a8] hover:bg-[#f7fdfc]")}>
            <MessageCircle size={13} className="text-[#15B7AE]" /> Unread {listView === "unread" && shownConvs.length > 0 && <span className="px-1.5 rounded-full bg-[#fde8ee] text-[#e11d48] text-[10px] font-bold">{shownConvs.length}</span>}
          </button>
          {/* Owner 12/01/2026: like GHL's "Recent" — chats you already answered
              stay here, so you can still open one and give the AI a task. */}
          <button onClick={() => switchList("recent")} title="The newest chats, answered or not"
            className={cn("px-1.5 py-0.5 rounded", listView === "recent" ? "bg-[#e6f7f5] text-[#1f3559]" : "text-[#8595a8] hover:bg-[#f7fdfc]")}>
            🕘 Recent
          </button>
          {isAdmin && (
            <button onClick={() => switchList("winback")} title="Former clients we're bringing back"
              className={cn("px-1.5 py-0.5 rounded", listView === "winback" ? "bg-[#e6f7f5] text-[#1f3559]" : "text-[#8595a8] hover:bg-[#f7fdfc]")}>
              🔁 Win-back
            </button>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          {agentOk && (
            // Where the old Agent tab's scan log, history and SMS settings live now.
            <button onClick={() => {
              // Give the activity view the whole main area — an open chat squeezed it to nothing.
              setShowActivity((s) => { if (!s) { setPending(null); setOpenCardId(null); } return !s; });
              setShowChats(false);
            }}
              title="Agent activity & settings" aria-label="Agent activity & settings" aria-pressed={showActivity}
              className={cn("px-1.5 py-0.5 rounded text-[12px] flex items-center gap-1", showActivity ? "bg-[#e6f7f5] text-[#0e8f88]" : "text-[#8595a8] hover:bg-[#f7fdfc]")}>
              🕵️{agentPending.length > 0 && <span className="px-1 rounded-full bg-[#e11d48] text-white text-[9px] font-bold">{agentPending.length}</span>}
            </button>
          )}
          <button onClick={() => { loadConvs(); if (agentOk) loadProposals({ silent: true }); }} title="Refresh" className="p-1 rounded text-[#8595a8] hover:text-[#0e8f88]"><RefreshCw size={13} className={convsLoading || proposalsLoading ? "animate-spin" : ""} /></button>
        </div>
      </div>
      {isAdmin && listView === "winback" ? (
        <WinbackList activeId={pending?.id ?? null} disabled={busy} onOpen={(c) => clickConv(c)} />
      ) : (<>
      <div className="px-3 py-1.5 border-b border-[#eef3f8] relative">
        <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="🔎 Find anyone — name, phone or email"
          className="w-full text-xs border border-[#e4ebf2] rounded-lg pl-2 pr-6 py-1 bg-white text-[#1f3559] placeholder:text-[#8595a8]" />
        {searchQ && (
          <button onClick={() => setSearchQ("")} title="Clear search" aria-label="Clear search"
            className="absolute right-4 top-1/2 -translate-y-1/2 text-[#8595a8] hover:text-[#0e8f88]"><X size={12} /></button>
        )}
      </div>
      {role === "admin" && !isSearching && (
        <div className="px-3 py-1.5 border-b border-[#eef3f8]">
          <select value={filterUser} onChange={(e) => setFilterUser(e.target.value)}
            className="w-full text-xs border border-[#e4ebf2] rounded-lg px-2 py-1 bg-white text-[#1f3559]">
            <option value="all">👥 Everyone</option>
            {roster.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            <option value="__none">Unassigned</option>
          </select>
        </div>
      )}
      <div className="flex-1 overflow-y-auto">
        {convsError ? (
          <p className="p-3 text-xs text-[#e11d48]">{convsError}</p>
        ) : isSearching && (searching || searchHits === null) ? (
          <p className="p-3 text-xs text-[#8595a8] flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Searching…</p>
        ) : isSearching && shownConvs.length === 0 ? (
          <p className="p-3 text-xs text-[#8595a8]">No one found for &ldquo;{searchQ.trim()}&rdquo;.</p>
        ) : convsLoading && convs.length === 0 ? (
          <p className="p-3 text-xs text-[#8595a8] flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Loading chats…</p>
        ) : shownConvs.length === 0 ? (
          <p className="p-3 text-xs text-[#8595a8]">{listView === "recent" ? "No recent chats." : role === "member" ? "No unread chats assigned to you 🎉" : "Inbox zero — no unread chats 🎉"}</p>
        ) : (
          shownConvs.map((c) => (
            // No AI button on the row (owner, 2026-10-01: not a one-click
            // start) — open the chat first, the AI button is inside it.
            <button key={c.id} onClick={() => clickConv(c)} disabled={busy}
              className={cn("w-full text-left px-3 py-2.5 border-b border-[#f1f5f9] hover:bg-[#f7fdfc] transition-colors disabled:opacity-50", pending?.id === c.id && "bg-[#f0fbfa]")}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold text-[#1f3559] truncate">
                  {c.contactName}
                  {c.assignedToName && (() => {
                    const uc = userColor(c.assignedToName);
                    return (
                      <span className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap border align-middle"
                        style={{ background: uc?.bg, color: uc?.text, borderColor: uc?.border }}>
                        {c.assignedToName.split(" ")[0]}
                      </span>
                    );
                  })()}
                </span>
                <span className="shrink-0 text-[10px] text-[#8595a8]">{timeAgo(c.lastMessageDate)}</span>
              </div>
              <p className="text-[11px] text-[#697a91] truncate mt-0.5">{c.lastMessageBody || "(no text)"}</p>
              <div className="flex items-center gap-1.5 mt-1">
                <span className="text-[9px] font-semibold uppercase text-[#0e8f88]">{c.channel}</span>
                {c.unreadCount > 0 && <span className="px-1 rounded-full bg-[#e11d48] text-white text-[9px] font-bold">{c.unreadCount}</span>}
                {cardConvIds.has(c.id) && (
                  <span title="The AI has a plan for this chat — open it to review" className="px-1 rounded bg-[#e3eefb] text-[#185fa5] text-[9px] font-bold">🕵️ plan</span>
                )}
              </div>
            </button>
          ))
        )}
      </div>
      {/* Coaches can hand the Mac Mini a GoHighLevel task too (owner, 10/19/2026);
          the owner still approves it under "Waiting for you" before it runs. */}
      {!isAdmin && (
        <div className="px-2 py-2 border-t border-[#eef3f8]">
          <NewTaskBox onCreated={() => toast.success("Sent — the owner approves it, then the AI Agent does it")} coach />
        </div>
      )}
      <p className="px-3 py-2 border-t border-[#eef3f8] text-[9px] text-[#a6b3c4]">
        {agentOk
          ? "Click a chat → draft a reply, or 🪄 let the AI handle it (you approve first)"
          : "Click a chat → add an optional note → the AI drafts a reply in your voice"}
      </p>
      </>)}
    </>
  );

  // Owner 12/01/2026: when no AI answers are shown above it, the open chat
  // grows to fill the screen (no empty space at the bottom).
  const fillBox = msgs.length === 0 && !busy;
  return (
    <div className="flex h-full w-full">
      {/* What the Mac Mini is doing with the tasks you approve here (owner, 2026-10-16). */}
      <MacMiniTracker scope="agent" />
      {/* Chats sidebar — desktop (wider so client names + assignee fit) */}
      <aside className="hidden md:flex flex-col w-80 xl:w-96 shrink-0 border-r border-[#e4ebf2] bg-white">
        {chatList}
      </aside>
      {/* Chats drawer — mobile */}
      {showChats && (
        <div className="md:hidden fixed inset-0 z-40 flex">
          <div className="w-80 max-w-[85vw] flex flex-col bg-white shadow-xl">{chatList}</div>
          <div className="flex-1 bg-black/30" onClick={() => setShowChats(false)} />
        </div>
      )}

    <div className="flex flex-col h-full flex-1 min-w-0 max-w-3xl mx-auto w-full p-2 sm:p-3">
      {/* Mobile-only top row: the chats drawer button. The Chat/Agent toggle
          is gone (2026-10-01) — agent cards now sit inside the chat. */}
      <div className="md:hidden mb-2 flex items-center justify-end gap-2">
        <button onClick={() => setShowChats(true)}
          className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#d7e0ea] text-xs font-semibold text-[#34568a]">
          <MessageCircle size={13} /> Chats{convs.length > 0 ? ` (${convs.length})` : ""}{agentPending.length > 0 ? ` · 🕵️ ${agentPending.length}` : ""}
        </button>
      </div>

      {showActivity && agentOk ? (
        <AgentActivity admin={isAdmin} proposals={proposals} lastScan={lastScan} worker={workerBeat} loading={proposalsLoading} err={proposalsErr}
          onRefresh={() => loadProposals()} onOpen={openProposal} onClose={() => setShowActivity(false)} />
      ) : (
      <div ref={msgsBoxRef} onScroll={(e) => { const el = e.currentTarget; stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
        // Owner 11/30/2026: with a chat open and nothing asked yet, this area is
        // empty — hide it so the chat sits at the top (less scrolling).
        className={cn("flex-1 overflow-y-auto space-y-3 pb-4", msgs.length === 0 && !busy && (pending || openCard) && "hidden")}>
        {msgs.length === 0 && !pending && !openCard && (
          <div className="pt-16 text-center text-sm text-[#8595a8]">
            Ask me anything &mdash; write a text blast, draft an email, think something through.
            <br />
            I also know our data: type a client&apos;s name for their report, ask &quot;what&apos;s unread?&quot;, or &quot;draft a reply to …&quot;.
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
            <div className={cn(
              // Full width on phones — the 85% cap left a dead strip on the
              // right and pushed drafts twice as far down (user, 2026-09-14).
              "max-w-full sm:max-w-[85%] rounded-2xl px-3 sm:px-4 py-2.5 text-sm whitespace-pre-wrap break-words",
              m.role === "user"
                ? "bg-[#15B7AE] text-white rounded-br-md"
                : "bg-white border border-[#e4ebf2] text-[#1f3559] rounded-bl-md",
            )}>
              {m.content}
              {m.role === "assistant" && (m.reports ?? []).map((r, j) => (
                // Server-rendered report card — exact computed text, the model
                // never touches these numbers.
                <pre key={"r" + j} className="mt-2 p-3 rounded-lg bg-[#f8fafc] border border-[#e4ebf2] text-[12px] leading-relaxed whitespace-pre-wrap font-sans text-[#1f3559]">{r}</pre>
              ))}
              {m.role === "assistant" && (m.drafts ?? []).map((d, j) => <DraftCard key={j} d={d} busy={busy} onEdit={editDraft} />)}
              {m.role === "assistant" && (m.queries?.length ?? 0) > 0 && <QueryDetails queries={m.queries!} />}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-md px-4 py-2.5 bg-white border border-[#e4ebf2] text-sm text-[#697a91] flex items-center gap-2">
              <Loader2 size={14} className="animate-spin text-[#15B7AE]" /> Querying the data…
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>
      )}

      {error && <div className="mb-2 px-3 py-2 rounded-lg border border-[#f5c2cf] bg-[#fde8ee] text-[#e11d48] text-xs">{error}</div>}

      {/* A card with no chat row to open (already read, or an SMS link to a
          decided one) — shown on its own; "open chat" loads its thread. */}
      {openCard && !pending && (
        <div className="mb-2 max-h-[70vh] overflow-y-auto rounded-xl border border-[#c9dbfb] bg-white p-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-bold text-[#34568a]">🕵️ Agent request</span>
            <div className="flex items-center gap-2">
              {!isTask(openCard) && <button onClick={() => {
                const c = convFromProposal(openCard);
                clickConv(c);
                if (openCard.status === "pending") showAgent(c);
                else if (pinned.has(openCard.id)) setAgentOpenFor(c.id); // approved here — show its proof
              }} className="text-[11px] text-[#0e8f88] hover:underline">open chat</button>}
              <button onClick={() => setOpenCardId(null)} title="Close" className="p-0.5 rounded text-[#8595a8] hover:text-[#e11d48]"><X size={14} /></button>
            </div>
          </div>
          {/* Keyed by id: a card's typed reply must never carry over to the next card shown here. */}
          <ProposalCard key={openCard.id} p={openCard} focused={openCard.id === focusProposal} onPhase={(ph) => onCardPhase(openCard.id, ph)} onRetried={(np) => onCardRetried(openCard.id, np)}
            reply={cardReplies[openCard.id]} onReplyChange={(v) => setCardReply(openCard.id, v)}
            amounts={cardAmounts[openCard.id]} onAmountsChange={(v) => setCardAmount(openCard.id, v)} working={approvingIds.has(openCard.id)} />
        </div>
      )}

      {/* Reply composer — appears when a chat is clicked. Shows the full
          conversation, then a clearly-labelled note the AI reads before drafting.
          Scrolls itself when an agent card makes it taller than the screen. */}
      {pending && (
        <div className={cn("mb-2 min-h-0 overflow-y-auto rounded-xl border border-[#a7e3df] bg-[#f7fdfc] p-3 flex flex-col", fillBox && "flex-1")}>
          {/* One line (owner 12/01/2026): name, channel, their time and the task
              button used to wrap to two lines each on a phone. */}
          <div className="flex items-center justify-between gap-2 mb-2 whitespace-nowrap">
            <span className="min-w-0 text-xs font-bold text-[#0e8f88] flex items-center gap-1.5">
              <MessageCircle size={13} className="shrink-0" />
              <span className="truncate">{pending.contactName}{pending.channel ? ` · ${pending.channel}` : ""}</span>
              {chatTz && <span className="shrink-0 font-medium text-[#697a91]" title={`${tzLabel(chatTz)} (${chatTz})`}>· 🕐 {tzShort(chatTz)}</span>}
            </span>
            <span className="shrink-0 flex items-center gap-2">
              {/* Owner 12/01/2026: the AI agent button sits on this same line (it
                  used to take a line of its own) — short label, full text on hover. */}
              {agentOk && !agentOpen && (
                <button onClick={() => showAgent(pending)}
                  title={checkingHere ? "The AI is reading this chat…"
                    : convCards.some((p) => p.status === "pending") ? "The AI has a plan — review"
                    : convCards.length > 0 ? "See what the AI did" : "Let AI handle it"}
                  className={cn("px-2 py-0.5 rounded-lg border text-[11px] font-semibold hover:border-[#15B7AE] hover:text-[#0e8f88] flex items-center gap-1",
                    convCards.some((p) => p.status === "pending") ? "border-[#185fa5] bg-[#e3eefb] text-[#185fa5]" : "border-[#c9dbfb] bg-white text-[#34568a]")}>
                  {checkingHere
                    ? <><Loader2 size={11} className="animate-spin" /> AI…</>
                    : convCards.some((p) => p.status === "pending") ? "🕵️ AI plan"
                    : convCards.length > 0 ? "🕵️ AI did"
                    : "🪄 Let AI"}
                </button>
              )}
              {/* Owner, 10/19/2026: turn this chat into a GHL task (Tasks tab) in one click. */}
              {pending.contactId && taskFor !== pending.id && (
                <button onClick={() => void draftTask(pending)} title="Create this as a task"
                  className="px-2 py-0.5 rounded-lg border border-[#c9dbfb] bg-white text-[11px] font-semibold text-[#34568a] hover:border-[#15B7AE] hover:text-[#0e8f88]">
                  📋 Task
                </button>
              )}
              <button onClick={() => setPending(null)} title="Cancel" className="p-0.5 rounded text-[#8595a8] hover:text-[#e11d48]"><X size={14} /></button>
            </span>
          </div>
          {taskFor === pending.id && pending.contactId && (
            <div className="mb-2.5">
              {taskDrafting || !taskDraft ? (
                <div className="rounded-lg border border-[#c9dbfb] bg-[#f7faff] px-3 py-2.5 text-[11px] text-[#34568a] flex items-center gap-2">
                  <Loader2 size={12} className="animate-spin" /> The AI is reading the chat and writing the task…
                </div>
              ) : (
                <AddTaskForm key={`${pending.id}:${taskDraft.title}`} contactId={pending.contactId} contactName={pending.contactName}
                  initialTitle={taskDraft.title} initialBody={taskDraft.details} initialDueInDays={taskDraft.dueInDays}
                  initialAssignee={pending.assignedTo ?? ""}
                  aiNote="written by the AI from this chat — edit anything, then Create"
                  onRedraft={() => void draftTask(pending)}
                  onDone={() => { setTaskFor(null); setTaskDraft(null); }} onCancel={() => { setTaskFor(null); setTaskDraft(null); }} />
              )}
            </div>
          )}

          {/* The AI agent for this chat — admin only. Closed by default: one
              small button. Clicking it shows the plan (or asks the AI for one);
              nothing is sent or changed until Approve on the card. */}
          {agentOpen && (
            <div className="mb-2.5 rounded-lg border border-[#c9dbfb] bg-[#f7faff] p-2">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-bold text-[#34568a]">🪄 AI agent · nothing happens until you Approve</span>
                <span className="flex items-center gap-2.5">
                  {convCards.length > 0 && (checkingHere
                    ? <span className="text-[11px] text-[#8595a8] flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> checking for new messages…</span>
                    : !approvingHere && <button onClick={() => proposeFor(pending, { fresh: true })} title="Read the chat again and write a new plan" className="text-[11px] text-[#0e8f88] hover:underline">re-read chat</button>)}
                  <button onClick={() => setAgentOpenFor(null)} disabled={approvingHere}
                    title={approvingHere ? "Wait for the Approve to finish" : undefined}
                    className="text-[11px] text-[#0e8f88] hover:underline disabled:opacity-40 disabled:no-underline">hide</button>
                </span>
              </div>
              {convCards.length > 0 ? (
                <div className="space-y-2">
                  {convCards.map((p) => (
                    <ProposalCard key={p.id} p={p} focused={p.id === focusProposal} onPhase={(ph) => onCardPhase(p.id, ph)} onRetried={(np) => onCardRetried(p.id, np)}
                      reply={cardReplies[p.id]} onReplyChange={(v) => setCardReply(p.id, v)}
                      amounts={cardAmounts[p.id]} onAmountsChange={(v) => setCardAmount(p.id, v)}
                      working={approvingIds.has(p.id)} checking={checkingHere} />
                  ))}
                </div>
              ) : checkingHere ? (
                <p className="text-[11px] text-[#34568a] flex items-center gap-1.5 py-1">
                  <Loader2 size={12} className="animate-spin" /> Reading this chat and writing a plan (10–30 s)…
                </p>
              ) : (
                <p className="text-[11px] text-[#697a91] py-1">
                  No plan yet. <button onClick={() => proposeFor(pending)} className="text-[#0e8f88] font-semibold hover:underline">Ask the AI</button>
                </p>
              )}
            </div>
          )}

          {/* Full conversation thread (shorter when the agent panel is open) */}
          <div ref={threadRef} onScroll={(e) => { const el = e.currentTarget; threadStick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }} className={cn("mb-2.5 overflow-y-auto rounded-lg border border-[#e4ebf2] bg-white p-2 space-y-1.5", agentOpen && convCards.length > 0 ? "shrink-0 max-h-[30vh]" : fillBox ? "flex-1 min-h-[30vh]" : "shrink-0 max-h-[55vh]")}>
            {threadLoading && thread.length === 0 ? (
              <p className="text-[11px] text-[#8595a8] flex items-center gap-1.5 py-1"><Loader2 size={11} className="animate-spin" /> Loading conversation…</p>
            ) : thread.length === 0 ? (
              <p className="text-[11px] text-[#8595a8] py-1">No readable messages in this conversation.</p>
            ) : (
              thread.map((m) => (
                <div key={m.id} className={cn("flex", m.direction === "inbound" ? "justify-start" : "justify-end")}>
                  <div className={cn(
                    "max-w-[85%] rounded-lg px-2.5 py-1.5 text-[12px] leading-snug whitespace-pre-wrap break-words",
                    m.direction === "inbound" ? "bg-[#f1f5f9] text-[#1f3559]" : "bg-[#e6f7f5] text-[#0e5f5a]",
                  )}>
                    {m.body}
                    {(m.attachments ?? []).map((u) => (
                      AUDIO_URL.test(u) ? <audio key={u} controls preload="none" src={u} className={cn("h-8 max-w-[240px]", m.body && "mt-1")} />
                        : IMAGE_URL.test(u) ? (
                          <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="block mt-1">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={u} alt="attachment" className="max-h-40 rounded-md" />
                          </a>
                        ) : <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="block mt-1 text-[11px] underline">📎 attachment</a>
                    ))}
                    {m.dateAdded && <span className="block mt-0.5 text-[9px] text-[#a6b3c4]">{timeAgo(m.dateAdded)} ago</span>}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* One compose box, two modes (owner, 2026-10-13: the two stacked
              boxes pushed the chat off the screen on a phone). "Note for the AI"
              steers a draft; "Send yourself" goes straight into the GHL chat.
              Each mode keeps its own text, so switching never loses anything. */}
          <div className={cn("rounded-lg border p-2", composeMode === "ai" ? "border-[#ffd8a8] bg-[#fffaf2]" : "border-[#c9dbfb] bg-[#f7faff]")}>
            <div className="flex items-center gap-1 mb-1.5" role="tablist">
              <button type="button" role="tab" aria-selected={composeMode === "ai"} onClick={() => setComposeMode("ai")}
                className={cn("px-2 py-0.5 rounded-md text-[11px] font-bold", composeMode === "ai" ? "bg-[#c2620a] text-white" : "text-[#c2620a] hover:bg-[#ffefd6]")}>
                📝 Note for the AI
              </button>
              <button type="button" role="tab" aria-selected={composeMode === "send"} onClick={() => setComposeMode("send")}
                className={cn("px-2 py-0.5 rounded-md text-[11px] font-bold", composeMode === "send" ? "bg-[#4f46e5] text-white" : "text-[#34568a] hover:bg-[#e8eefb]")}>
                ✍️ Send a message yourself
              </button>
              {composeMode === "ai" && note.trim() === "" && sendText.trim() !== "" && <span className="text-[10px] text-[#8595a8] ml-auto">unsent text kept in ✍️</span>}
              {composeMode === "send" && sendText.trim() === "" && note.trim() !== "" && <span className="text-[10px] text-[#8595a8] ml-auto">note kept in 📝</span>}
            </div>
            <textarea
              key={composeMode}
              id="compose"
              value={composeMode === "ai" ? note : sendText}
              onChange={(e) => (composeMode === "ai" ? setNote : setSendText)(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  if (composeMode === "ai") generateDraft(pending, note, inviteCall); else sendManual();
                }
              }}
              rows={2}
              autoFocus
              placeholder={composeMode === "ai"
                ? "e.g. 'let her know Tue 2pm is open' or 'gently ask for the $50 deposit'. Leave blank for a standard draft."
                : `Type the exact message to send to ${pending.contactName}…`}
              className={cn("w-full px-3 py-2 text-sm text-[#1f3559] bg-white border rounded-lg focus:outline-none resize-none",
                composeMode === "ai" ? "border-[#f0d9ae] focus:border-[#f0a742]" : "border-[#c9dbfb] focus:border-[#4f46e5]")}
            />

            {composeMode === "ai" ? (
              <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                <button onClick={() => generateDraft(pending, note, inviteCall)} disabled={busy}
                  className="px-3 py-1.5 rounded-lg bg-[#15B7AE] hover:bg-[#0e8f88] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Generate draft
                </button>
                {/* Off by default: the AI never invites to a call by itself. */}
                <label className={cn("flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer select-none",
                  inviteCall ? "border-[#15B7AE] bg-[#e6f7f5] text-[#0e8f88]" : "border-[#e4ebf2] bg-white text-[#697a91]")}>
                  <input type="checkbox" checked={inviteCall} onChange={(e) => setInviteCall(e.target.checked)} className="accent-[#15B7AE]" />
                  📞 Invite to a strategy call
                </label>
                <span className="text-[10px] text-[#8595a8] hidden sm:inline">⌘/Ctrl+Enter to generate</span>
              </div>
            ) : (
              /* Manual send — goes straight into the GHL chat, only when YOU click Send */
              <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                <button onClick={sendManual} disabled={sending || composerSchedBusy || !sendText.trim() || !pending.contactId}
                  className="px-3 py-1.5 rounded-lg bg-[#4f46e5] hover:bg-[#4338ca] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
                  {sending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send to {pending.contactName}
                </button>
                {pending.contactId && pending.channel !== "Email" && pending.channel !== "Call" && (
                  <ScheduleControl contactId={pending.contactId} contactName={pending.contactName} channel={pending.channel} tz={chatTz}
                    text={sendText} disabled={!sendText.trim() || sending}
                    onScheduled={() => { setSendText(""); setSchedTick((t) => t + 1); }} onBusyChange={setComposerSchedBusy} />
                )}
                <span className="text-[10px] text-[#8595a8]">{pending.contactId ? "⌘/Ctrl+Enter to send" : "no contact id — open the chat in GHL"}</span>
                {/* Keyed by chat: switching chats throws away a half-made recording. */}
                <VoiceNoteButton key={pending.id} contactId={pending.contactId ?? null} contactName={pending.contactName} channel={pending.channel}
                  onSent={() => { reloadThread(); loadConvs(); }} />
              </div>
            )}
            {pending.contactId && <ScheduledList contactId={pending.contactId} refreshKey={schedTick} tz={chatTz} />}
          </div>
        </div>
      )}

      <form onSubmit={(e) => { e.preventDefault(); setShowActivity(false); send(input); }} className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask anything — e.g. 'write me a Labor Day text blast' or 'how many leads does Sabby Beauty have?'"
          className="flex-1 px-4 py-3 bg-white border border-[#d7e0ea] rounded-xl text-sm text-[#1f3559] focus:outline-none focus:border-[#15B7AE]"
          disabled={busy}
        />
        <button type="submit" disabled={busy || !input.trim()}
          className="px-4 py-3 rounded-xl bg-[#15B7AE] hover:bg-[#0e8f88] text-white disabled:opacity-50 flex items-center gap-1.5 text-sm font-semibold">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </form>
    </div>
    </div>
  );
}

// ── CEO Agent (admin only) ───────────────────────────────────────────────────
// Client requests the scanner detected — or that someone handed over with 🪄
// — waiting for an explicit Approve/Deny. Since 2026-10-01 the cards live in
// the chat itself (next to their conversation) instead of a separate tab.
// Approve never texts the client (owner, 2026-10-10) — phase 2 runs the
// account change in the client's own sub-account through the GHL API,
// keeping a before → after line per step as proof. Steps the API cannot
// reach (pipeline stages, workflows) park the card as "needs a teammate".
// Nothing ever executes without a click on Approve.
type PlanStep = { type: string; [k: string]: unknown };
type AgentProposal = {
  id: string; created_at: string; conversation_id: string; contact_id: string | null;
  contact_name: string; channel: string | null;
  client_message: string; summary: string; action_type: "reply" | "account_change";
  proposed_reply: string | null; action_detail: string | null;
  status: string; decided_by: string | null; result: string | null;
  action_plan?: PlanStep[] | null; location_id?: string | null; notified_at?: string | null;
  screenshots?: Array<{ name: string; url: string }> | null;
  files?: Array<{ name: string; url: string; bytes?: number }> | null; // documents the AI Agent produced
  owner_note?: string | null; // "Correct & retry": the note this plan was made with
  retry_of?: string | null;
};
// Typed by a teammate on the Agent panel — no chat behind it.
// …or filed by the New Client Setup run ("setup:<card>:<step>") — no chat either.
const isTask = (p: { conversation_id: string }) => p.conversation_id.startsWith("task:") || p.conversation_id.startsWith("setup:");
const isSetup = (p: { conversation_id: string }) => p.conversation_id.startsWith("setup:");
type WorkerBeat = { at: string; host?: string } | null;
type ScanLog = { at: string; unread: number; scanned: number; filed: number; closed?: number; skipped: Array<{ who: string; why: string }>; errors: string[]; notify?: { sent: boolean; note: string } };
// What a card tells the page so it can keep the shared list in step.
type CardPhase = "approving" | "approved" | "denied" | "error" | "dismissed";

// Enough of a Conv to open a card's chat in the composer when that chat is
// not in the unread list (the thread endpoint only needs the id).
function convFromProposal(p: AgentProposal): Conv {
  return {
    id: p.conversation_id, contactId: p.contact_id, contactName: p.contact_name,
    lastMessageBody: "", lastMessageDate: null, unreadCount: 0,
    channel: p.channel ?? "", assignedTo: null, assignedToName: "",
  };
}

// Plain-English line per planned step (mirrors describeStep on the server).
function stepText(s: PlanStep): string {
  const D = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  switch (s.type) {
    case "custom_value_set": return `Set "${s.name}" to "${s.value}"`;
    case "calendar_block_dates": return `Block ${(s.dates as string[]).join(", ")}${s.calendar ? ` on "${s.calendar}"` : ""}`;
    case "calendar_hours_set": return `Hours${s.calendar ? ` on "${s.calendar}"` : ""}: ${(s.hours as Array<{ days: number[]; open: string; close: string }>).map((h) => `${h.days.map((d) => D[d]).join("/")} ${h.open}–${h.close}`).join(", ")}`;
    case "calendar_slots_set": {
      const t12 = (x: string) => { const [h, m] = x.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; };
      return `Calendar${s.calendar ? ` "${s.calendar}"` : ""}: open ${(s.days as number[]).map((d) => D[d]).join("/")} only, appointments at ${(s.times as string[]).map(t12).join(", ")}${s.max_per_day ? `, max ${s.max_per_day} a day` : ""}`;
    }
    case "calendar_max_per_day": return `Calendar${s.calendar ? ` "${s.calendar}"` : ""}: max ${s.max} appointments a day`;
    case "calendar_last_start": {
      const [h, m] = String(s.last_start).split(":").map(Number);
      return `Last start time on ${(s.days as number[]).map((d) => D[d]).join("/")}: ${h % 12 || 12}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"} (only that day's closing time moves; bookings stay)`;
    }
    case "location_address_set": return `Address → ${[s.address1, s.city, s.state, s.postalCode].filter(Boolean).join(", ")}`;
    case "manual": return String(s.what);
    case "text_blast": return s.job_id
      ? `Text blast scheduled from the Blast tab: ${String(s.total ?? "?")} leads, default message`
      : `Schedule a text blast from our Blast tab: up to ${String(s.max ?? 250)} of their leads, default message`;
    case "payment_links": {
      const a = (s.amounts_cents as number[]) ?? [];
      return `Create ${a.length === 1 ? "a Square payment link" : `${a.length} Square payment links`} (${a.map(money).join(" · ")}) for "${s.label}" and add ${a.length === 1 ? "it" : "them"} to the reply`;
    }
    default: return JSON.stringify(s);
  }
}

/* Square payment links on a card (mirrors withPaymentLinks on the server):
   "{{pay_link_N}}" lines under the reply until Approve makes the real links. */
const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const linkLines = (cents: number[]) => cents.map((c, i) => `${cents.length > 1 ? `Payment ${i + 1} of ${cents.length} — ` : ""}${money(c)}: 🔗 link ${i + 1}`);
const stripLinkLines = (t: string) => t.split("\n").filter((l) => !/\{\{pay_link_\d+\}\}/.test(l)).join("\n").trimEnd();
/* "100, 150, 150" / "$100 / $150" → [10000, 15000, 15000]; "1,500" is one
   amount ($1,500). null when anything is off. */
function parseAmounts(text: string): number[] | null {
  const parts = text.replace(/(\d),(\d{3})(?!\d)/g, "$1$2").split(/[,/+\s]+/).map((t) => t.replace(/^\$/, "")).filter(Boolean);
  if (!parts.length || parts.length > 6) return null;
  const cents = parts.map((t) => Math.round(Number(t) * 100));
  return cents.every((c) => Number.isInteger(c) && c >= 100 && c <= 1_000_000) ? cents : null;
}
const STATUS_LABEL: Record<string, string> = { done: "done", denied: "denied", failed: "failed", queued_browser: "waiting for the AI Agent", running: "AI Agent working…", needs_teammate: "needs a teammate", handled: "handled in chat", pending: "pending" };

// The old Agent tab minus the cards (those sit next to their chats now): the
// SMS settings, what the last scan did and why it skipped chats, a short
// list of what's waiting, and the decided history. Opened from 🕵️ in the
// chats header; the data comes from the page so there is one list to refresh.
function AgentActivity({ admin, proposals, worker, loading, err, onRefresh, onOpen, onClose }: {
  admin: boolean; proposals: AgentProposal[]; lastScan: ScanLog | null; worker: WorkerBeat; loading: boolean; err: string | null;
  onRefresh: () => void; onOpen: (p: AgentProposal) => void; onClose: () => void;
}) {
  const waiting = proposals.filter((p) => p.status === "pending");
  const history = proposals.filter((p) => p.status !== "pending");

  return (
    <div className="flex-1 overflow-y-auto space-y-3 pb-4">
      {/* Owner 10/31/2026: one header line — the AI Agent status sits beside the
          title; the how-it-works text, the texting box and the last-scan line
          are gone to save space. */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="text-xs font-bold text-[#1f3559]">🕵️ Agent activity &amp; settings</span>
          {(() => {
            const online = !!worker && Date.now() - Date.parse(worker.at) < 3 * 60_000;
            const queued = proposals.filter((p) => p.status === "queued_browser" || p.status === "running").length;
            return (
              <span className={cn("rounded-full border px-2 py-0.5 text-[11px]", online ? "border-[#bfe3cd] bg-[#f3fbf6] text-[#15803d]" : "border-[#f5c2cf] bg-[#fffafb] text-[#b91c1c]")}>
                🤖 {online ? `AI Agent online (checked in ${timeAgo(worker!.at)} ago)` : worker ? `AI Agent OFFLINE — last seen ${timeAgo(worker.at)} ago` : "AI Agent not connected yet"}
                {queued > 0 && <span className="text-[#697a91]"> · {queued} task{queued === 1 ? "" : "s"} in its queue</span>}
              </span>
            );
          })()}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={onRefresh} disabled={loading} title="Refresh" className="p-1.5 rounded text-[#8595a8] hover:text-[#0e8f88] disabled:opacity-60">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
          <button onClick={onClose} title="Back to chat" className="p-1.5 rounded text-[#8595a8] hover:text-[#e11d48]"><X size={14} /></button>
        </div>
      </div>
      <NewTaskBox onCreated={onRefresh} coach={!admin} />
      {err && <div className="px-3 py-2 rounded-lg border border-[#f5c2cf] bg-[#fde8ee] text-[#e11d48] text-xs">{err}</div>}
      {loading && proposals.length === 0 ? (
        <p className="text-xs text-[#8595a8] flex items-center gap-1.5 py-8 justify-center"><Loader2 size={13} className="animate-spin" /> Loading agent activity…</p>
      ) : (
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8] mb-1">Waiting for you ({waiting.length})</div>
          {waiting.length === 0 ? (
            <p className="text-xs text-[#8595a8]">No pending requests — nothing needs you right now 🎉</p>
          ) : (
            <div className="space-y-1">
              {waiting.map((p) => (
                <button key={p.id} onClick={() => onOpen(p)}
                  className="w-full text-left rounded-lg border border-[#c9dbfb] bg-[#f7faff] px-3 py-2 text-[11px] text-[#697a91] hover:border-[#15B7AE]">
                  <span className="font-semibold text-[#1f3559]">{p.contact_name}</span> — {p.summary}
                  <span className="ml-1.5 text-[10px] text-[#a6b3c4]">{timeAgo(p.created_at)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {history.length > 0 && (
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8] mb-1 mt-4">History</div>
          <div className="space-y-1">
            {history.map((p) => (
              <div key={p.id} className="rounded-lg border border-[#eef3f8] bg-white px-3 py-2 text-[11px] text-[#697a91]">
                <span className={cn("font-bold mr-1.5", p.status === "denied" ? "text-[#e11d48]" : p.status === "failed" ? "text-[#c2620a]" : p.status === "queued_browser" || p.status === "running" || p.status === "needs_teammate" ? "text-[#9a5b00]" : p.status === "handled" ? "text-[#34568a]" : "text-[#15803d]")}>
                  {STATUS_LABEL[p.status] ?? p.status}
                </span>
                <span className="font-semibold text-[#1f3559]">{p.contact_name}</span> — {p.summary}
                {p.result && <pre className="mt-1 whitespace-pre-wrap font-sans text-[#8595a8]">{p.result}</pre>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* A task typed by a teammate (owner, 2026-10-10: "if my team member asks for
   that request, it can do it as well"). It becomes a normal card — still
   needs Approve — and the AI Agent does it in GoHighLevel. */
function NewTaskBox({ onCreated, coach = false }: { onCreated: () => void; coach?: boolean }) {
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState("");
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy || !client.trim() || !task.trim()) return;
    setBusy(true);
    try {
      const r = await fetch("/api/agent/task", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client, task }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed");
      toast.success(coach ? `Task sent for ${j.client} — the owner approves it, then the AI Agent does it` : `Task added for ${j.client} — approve it under "Waiting for you"`);
      setClient(""); setTask(""); setOpen(false);
      onCreated();
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
    } finally { setBusy(false); }
  };
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="w-full rounded-lg border border-dashed border-[#c9dbfb] bg-white px-3 py-2 text-xs font-semibold text-[#34568a] hover:border-[#15B7AE] text-left">
        {coach ? "🤖 Ask the AI Agent to do something in a client's GoHighLevel (the owner approves first)" : <>➕ New task for the AI (e.g. &ldquo;Add a &lsquo;Later date&rsquo; stage before Declining in Tammy&apos;s pipeline&rdquo;)</>}
      </button>
    );
  }
  return (
    <form className="rounded-lg border border-[#c9dbfb] bg-[#f7faff] p-2.5 space-y-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Client — owner or business name" autoFocus
        className="w-full px-2 py-1.5 bg-white border border-[#d7e0ea] rounded text-xs text-[#1f3559] focus:outline-none focus:border-[#15B7AE]" />
      <textarea value={task} onChange={(e) => setTask(e.target.value)} rows={3} placeholder="What should be done in their GoHighLevel account? Be specific."
        className="w-full px-2 py-1.5 bg-white border border-[#d7e0ea] rounded text-xs text-[#1f3559] focus:outline-none focus:border-[#15B7AE] resize-none" />
      <div className="flex items-center gap-2">
        <button type="submit" disabled={busy || !client.trim() || !task.trim()} className="px-3 py-1.5 rounded bg-[#15803d] text-white text-xs font-semibold disabled:opacity-50 flex items-center gap-1">
          {busy ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} Add task
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-[#697a91] hover:underline">cancel</button>
        <span className="ml-auto text-[10px] text-[#8595a8]">Nothing runs until it&apos;s approved</span>
      </div>
    </form>
  );
}

/* "Correct & retry" (owner, 2026-10-15): when the AI misread the request or
   couldn't find the client ("no Clients Master match"), the owner tells it
   what it got wrong — who the client is, what to do instead — and the chat
   is planned again with that note. The new card still needs Approve. */
function CorrectBox({ p, onRetried, onClose }: { p: AgentProposal; onRetried?: (np: AgentProposal) => void; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(false);
  const noClient = /no Clients Master match|Could not find/i.test(p.result ?? "");
  const retry = async () => {
    if (busy || note.trim().length < 3) return;
    setBusy(true);
    try {
      const res = await fetch("/api/agent/retry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, note: note.trim(), remember }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.proposal) throw new Error(json.error || "The AI couldn't re-plan this one");
      toast.success("New plan ready — review it and Approve");
      onRetried?.(json.proposal as AgentProposal);
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 rounded-lg border border-[#c9dbfb] bg-white p-2">
      <div className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8]">Tell the AI what it got wrong, then it plans again</div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} disabled={busy} autoFocus
        placeholder={noClient ? "e.g. This is Theresa Butler (Microblading Pro Studio) — her new number. Do it in her account." : "e.g. She means the reactivation workflow, not the funnel. Set the texts to 1, 3 and 6 months after sign-up."}
        className="mt-1 w-full rounded-lg border border-[#d7e0ea] px-2.5 py-1.5 text-[12px] text-[#1f3559] focus:outline-none focus:border-[#15B7AE] disabled:opacity-60" />
      {/* Owner, 10/31: "how can it learn to have the right task next time?" —
          a remembered note becomes a house rule for every future plan. */}
      <label className="mt-1 flex items-center gap-1.5 text-[11px] text-[#34568a]" title="Saved as a rule the AI follows on every future task — write it as a general rule, not about this one client">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={busy} />
        🧠 Remember this for next time
      </label>
      <div className="mt-1.5 flex items-center gap-2">
        <button onClick={retry} disabled={busy || note.trim().length < 3}
          className="px-3 py-1.5 rounded-lg bg-[#1f3559] hover:bg-[#2b4a7a] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <span>↻</span>} {busy ? "Re-planning (10–30 s)…" : "Re-plan with this note"}
        </button>
        <button onClick={onClose} disabled={busy} className="text-[11px] text-[#697a91] hover:underline disabled:opacity-50">cancel</button>
        <span className="ml-auto text-[10px] text-[#8595a8]">Nothing runs until you Approve the new plan</span>
      </div>
    </div>
  );
}

function ProposalCard({ p, onPhase, onRetried, focused, reply: keptReply, amounts: keptAmounts, onAmountsChange, working, checking }: {
  p: AgentProposal; onPhase: (phase: CardPhase) => void; onRetried?: (np: AgentProposal) => void; focused?: boolean;
  reply?: string; onReplyChange?: (v: string) => void;
  amounts?: string; onAmountsChange?: (v: string) => void;
  working?: boolean;  // an Approve for this card is still running (page-level)
  checking?: boolean; // the chat is being re-read — this plan may be replaced
}) {
  const [localReply] = useState(stripLinkLines(p.proposed_reply ?? ""));
  const reply = keptReply ?? localReply;
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const [outcome, setOutcome] = useState<{ status: string; result: string } | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const sensitive = (p.action_detail ?? "").startsWith("SENSITIVE:");
  const plan = p.action_plan ?? [];
  // Payment links: amounts editable on the card; the reply's link lines follow.
  const linkStep = plan.find((s) => s.type === "payment_links") ?? null;
  const plannedCents = (linkStep?.amounts_cents as number[] | undefined) ?? [];
  const [localAmounts, setLocalAmounts] = useState(() => plannedCents.map((c) => String(c / 100)).join(", "));
  const amountsText = keptAmounts ?? localAmounts;
  const onAmounts = (v: string) => { setLocalAmounts(v); onAmountsChange?.(v); };
  const editedCents = linkStep ? parseAmounts(amountsText) : null;
  const billCents = (linkStep?.bill_cents as number | null | undefined) ?? null;
  const billPaid = /\bpaid\b/i.test(String(linkStep?.bill_status ?? ""));
  const needsMessage = false; // the team writes the reply; links are copied into it

  const decide = useCallback(async (decision: "approve" | "deny") => {
    if (busy || working || checking) return;
    setBusy(decision);
    if (decision === "approve") onPhase("approving"); // pin before a refresh can drop it
    try {
      const res = await fetch("/api/agent/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: p.id, decision, reply: decision === "approve" ? reply : undefined,
          // Always the amounts on screen — the server re-checks them.
          ...(decision === "approve" && linkStep && editedCents ? { links: { label: linkStep.label, amounts_cents: editedCents } } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed");
      if (decision === "deny") { toast.success("Denied — nothing sent or changed"); onPhase("denied"); return; }
      // Keep the card up with the proof until the owner has read it.
      setOutcome({ status: json.status, result: json.result ?? "" });
      if (json.status === "queued_browser") window.dispatchEvent(new Event(MINI_REFRESH_EVENT));
      toast.success(json.status === "queued_browser" ? "Approved — the AI Agent will do it and send screenshots" : json.status === "done" ? "Done (nothing texted to the client)" : json.status === "needs_teammate" ? "A teammate must do this one by hand" : "Something failed — see the card");
      setBusy(null);
      onPhase("approved");
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
      setBusy(null);
      onPhase("error");
    }
  }, [busy, working, checking, p.id, reply, onPhase, linkStep, editedCents]);

  // A card that was decided elsewhere (SMS link, another admin, a remount)
  // shows its stored result — never live Approve/Deny buttons again.
  // The stored card wins once it's decided — it keeps moving (queued →
  // Mac Mini working → done) and the page refreshes it every 25 s.
  const shown = p.status !== "pending" ? { status: p.status, result: p.result ?? "" } : outcome;
  if (shown) {
    const ok = shown.status === "done";
    const label = ok ? "✅ done" : shown.status === "failed" ? "❌ failed" : shown.status === "queued_browser" ? "⏳ waiting for the AI Agent" : shown.status === "running" ? "🤖 AI Agent working…" : shown.status === "needs_teammate" ? "👤 needs a teammate" : STATUS_LABEL[shown.status] ?? shown.status;
    const shots = p.screenshots ?? [];
    const files = p.files ?? [];
    return (
      <div id={`proposal-${p.id}`} className={cn("rounded-xl border p-3", ok ? "border-[#bfe3cd] bg-[#f3fbf6]" : shown.status === "failed" ? "border-[#f5c2cf] bg-[#fffafb]" : ["queued_browser", "running", "needs_teammate"].includes(shown.status) ? "border-[#fcd9a8] bg-[#fff7ec]" : "border-[#e4ebf2] bg-white")}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-bold text-[#1f3559]">{p.contact_name} — {label}</span>
          <button onClick={() => onPhase("dismissed")} className="text-[11px] text-[#0e8f88] hover:underline">dismiss</button>
        </div>
        <p className="mt-1 text-xs text-[#697a91]">{p.summary}</p>
        {p.owner_note && <p className="mt-1 text-[11px] text-[#34568a] whitespace-pre-line"><span className="font-bold">📝 {p.owner_note.includes("\n") ? "Your notes:\n" : "Your note: "}</span>{p.owner_note}</p>}
        {shown.result && <pre className="mt-2 whitespace-pre-wrap font-sans text-[12px] text-[#1f3559] bg-white/70 rounded-lg px-2.5 py-2 border border-black/5">{shown.result}</pre>}
        {["failed", "denied", "needs_teammate"].includes(shown.status) && !/↻ re-planned/.test(shown.result) && (
          correcting
            ? <CorrectBox p={p} onRetried={onRetried} onClose={() => setCorrecting(false)} />
            : <button onClick={() => setCorrecting(true)} className="mt-2 px-2.5 py-1 rounded-lg border border-[#c9dbfb] bg-white text-[11px] font-semibold text-[#34568a] hover:border-[#15B7AE] hover:text-[#0e8f88]">✏️ Correct & retry</button>
        )}
        {files.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {files.map((f, i) => (
              <a key={i} href={f.url} download target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#bfe3cd] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#15803d] hover:border-[#15B7AE]">
                📎 {f.name}{f.bytes ? <span className="font-normal text-[#8595a8]">{` · ${f.bytes > 1_000_000 ? `${(f.bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(f.bytes / 1000))} KB`}`}</span> : null}
              </a>
            ))}
          </div>
        )}
        {shots.length > 0 && <ScreenshotGallery shots={shots} />}
      </div>
    );
  }

  // Compact (owner: "a lot of text, messy to track") but it must explain
  // itself before Approve (owner, 2026-10-01): what the client asked, then
  // exactly what Approve will do, in order. The client's own words and the
  // AI's notes sit behind "details".
  const tag = sensitive ? "💰 money" : linkStep ? "💳 payment links" : isSetup(p) ? "🧩 new client setup" : isTask(p) ? "📝 team task" : p.action_type === "account_change" ? "🔧 change" : "💬 reply";
  const change = (p.action_detail ?? "").replace(/^SENSITIVE:\s*/, "");
  // In the order executeProposal runs them. The client is never texted.
  const willDo: string[] = [];
  if (linkStep) willDo.push(editedCents ? `${stepText({ ...linkStep, amounts_cents: editedCents }).replace(/ and add (it|them) to the reply$/, "")} for you to paste in your reply` : "⚠️ Fix the payment amounts below");
  if (sensitive) willDo.push(`👤 Money is never automatic — a teammate makes this change by hand${change ? `: ${change}` : ""}`);
  else if (p.action_type === "account_change") {
    const blast = plan.find((s) => s.type === "text_blast");
    if (blast) willDo.push(`📣 Our system texts up to ${String(blast.max ?? 250)} of ${p.contact_name}'s leads with the default Blast message (not anyone texted in the last 10 days; during their daytime). You see it in the Blast tab.`);
    const steps = plan.filter((s) => s.type !== "payment_links" && s.type !== "text_blast");
    if (blast && !steps.length) { /* nothing for the Mac Mini */ } else {
    willDo.push(`The AI Agent opens ${p.contact_name}'s ${/closebot/i.test(change) && !/gohighlevel/i.test(change) ? "CloseBot" : "GoHighLevel account"} and:`);
    if (steps.length) willDo.push(...steps.map((s) => `   ${stepText(s)}`));
    else if (change) willDo.push(`   ${change}`);
    willDo.push("Screenshot the result and text it to you");
    }
  }
  return (
    <div id={`proposal-${p.id}`} className={cn("rounded-xl border p-3", sensitive ? "border-[#f5c2cf] bg-[#fffafb]" : "border-[#c9dbfb] bg-[#f7faff]", focused && "ring-2 ring-[#15B7AE]")}>
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-bold text-[#1f3559]">{p.contact_name}</span>
        <span className={cn("text-[10px] font-bold px-1.5 py-px rounded", sensitive ? "bg-[#fde8ee] text-[#9f1239]" : p.action_type === "account_change" ? "bg-[#fff1e0] text-[#c2410c]" : "bg-[#e3eefb] text-[#185fa5]")}>{tag}</span>
        <span className="ml-auto text-[10px] text-[#8595a8]">{timeAgo(p.created_at)}{p.channel ? ` · ${p.channel}` : ""}</span>
      </div>
      <p className="mt-1 text-sm text-[#1f3559]"><span className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8] mr-1.5">Asked</span>{p.summary}</p>
      {p.owner_note && <p className="mt-1 text-[11px] text-[#34568a] whitespace-pre-line"><span className="font-bold">📝 {p.owner_note.includes("\n") ? "Your notes:\n" : "Your note: "}</span>{p.owner_note}</p>}
      <div className="mt-1.5">
        <div className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8]">If you Approve, the AI will</div>
        <ol className="mt-0.5 space-y-0.5 text-[12px] text-[#34568a]">
          {willDo.map((t, i) => (
            <li key={i} className="flex gap-1.5"><span className="text-[#8595a8] tabular-nums">{i + 1}.</span><span>{t}</span></li>
          ))}
        </ol>
      </div>
      <button onClick={() => setShowDetails((d) => !d)} className="mt-1.5 text-[11px] text-[#0e8f88] hover:underline">
        {showDetails ? "hide details" : "details"}
      </button>
      {showDetails && (
        <div className="mt-1 space-y-1.5 text-[12px] text-[#697a91]">
          <p className="border-l-2 border-[#d7e0ea] pl-2 whitespace-pre-wrap">&ldquo;{p.client_message}&rdquo;</p>
          {change && plan.length > 0 && <p>{change}</p>}
          {p.notified_at && <p className="text-[11px] text-[#8595a8]">You were texted about this.</p>}
        </div>
      )}
      {linkStep && (
        <div className="mt-2 rounded-lg border border-[#c9dbfb] bg-white px-2.5 py-2 text-[12px]">
          <label className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[#1f3559]">💳 Square links ($)</span>
            <input value={amountsText} onChange={(e) => onAmounts(e.target.value)} disabled={!!busy || working}
              aria-label="Payment link amounts in dollars, separated by commas"
              className={cn("w-40 px-2 py-1 border rounded-md text-[12px] tabular-nums", editedCents ? "border-[#c9dbfb]" : "border-[#e11d48]")} />
            <span className="text-[#697a91]">for &ldquo;{String(linkStep.label)}&rdquo;</span>
          </label>
          <p className="mt-1 text-[11px] text-[#697a91]">
            {editedCents ? <>Total <b className="text-[#1f3559]">{money(editedCents.reduce((a, b) => a + b, 0))}</b></> : <span className="text-[#e11d48]">Amounts $1–$10,000 each, up to 6, separated by commas</span>}
            {billCents != null && editedCents && (billPaid
              ? <span className="text-[#b91c1c] font-semibold"> · ⚠️ {String(linkStep.bill_owner ?? p.contact_name)}&apos;s {String(linkStep.bill_label ?? "bill")} ({money(billCents)}) is already marked &ldquo;{String(linkStep.bill_status)}&rdquo;</span>
              : editedCents.reduce((a, b) => a + b, 0) === billCents
                ? <span className="text-[#15803d]"> · matches {String(linkStep.bill_owner ?? p.contact_name)}&apos;s {String(linkStep.bill_label ?? "bill")} ({money(billCents)}) ✓</span>
                : <span className="text-[#c2410c]"> · {String(linkStep.bill_owner ?? p.contact_name)}&apos;s {String(linkStep.bill_label ?? "bill")} is {money(billCents)}</span>)}
            {billCents == null && <span className="text-[#8595a8]"> · no bill on file to check against</span>}
            {" · "}one-time links — nothing is charged; they pay when they open them
          </p>
        </div>
      )}
      {linkStep && editedCents && (
        <div className="mt-1 rounded-lg border border-dashed border-[#c9dbfb] bg-white/60 px-3 py-1.5 text-[12px] text-[#34568a]">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8]">Links for your reply (copy after Approve)</p>
          {linkLines(editedCents).map((l, i) => <p key={i} className="tabular-nums">{l}</p>)}
          <p className="text-[10px] text-[#8595a8]">The real Square links replace 🔗 when you Approve.</p>
        </div>
      )}
      <div className="flex items-center gap-2 mt-2">
        <button onClick={() => decide("approve")} disabled={!!busy || working || checking || (!!linkStep && (!editedCents || needsMessage))}
          className="px-3 py-1.5 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
          {busy === "approve" || working ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {busy === "approve" || working ? "Working…" : "Approve"}
        </button>
        <button onClick={() => decide("deny")} disabled={!!busy || working || checking}
          className="px-3 py-1.5 rounded-lg border border-[#f5c2cf] text-[#e11d48] hover:bg-[#fde8ee] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
          {busy === "deny" ? <Loader2 size={13} className="animate-spin" /> : <X size={13} />} Deny
        </button>
        {!correcting && <button onClick={() => setCorrecting(true)} disabled={!!busy || working || checking} title="The AI got it wrong? Tell it what to do instead and it plans again"
          className="text-[11px] font-semibold text-[#34568a] hover:text-[#0e8f88] hover:underline disabled:opacity-50">✏️ Correct</button>}
      </div>
      {correcting && <CorrectBox p={p} onRetried={onRetried} onClose={() => setCorrecting(false)} />}
    </div>
  );
}

/* Schedule a text instead of sending it now (owner, 2026-10-03). GHL holds it
   and sends it at that time; it shows in the chat's "Scheduled" list (and in
   GHL) and can be cancelled until then. Times are the viewer's local time. */
const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
/* Owner 12/02/2026: schedule in the CLIENT's time, not the viewer's (he is in
   GMT+2, clients are in the US). Picking 10:00 means 10 AM her time, and every
   scheduled time is shown in her time zone. Default: today, next full hour. */
const whenText = (iso: string, tz?: string | null) => {
  const o: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };
  try { return new Date(iso).toLocaleString("en-US", tz ? { ...o, timeZone: tz } : o); } catch { return new Date(iso).toLocaleString("en-US", o); }
};
// "YYYY-MM-DDTHH:mm" for this moment as the clock reads in that zone.
function inputInTz(d: Date, tz: string): string {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const g = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return `${g.year}-${g.month}-${g.day}T${g.hour}:${g.minute}`;
}
// The real moment when the clock in that zone shows this wall time.
function wallToDate(wall: string, tz: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(wall);
  if (!m) return new Date(NaN);
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = asUtc;
  for (let i = 0; i < 2; i++) {
    const shown = inputInTz(new Date(t), tz);
    const s2 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(shown)!;
    const shownUtc = Date.UTC(+s2[1], +s2[2] - 1, +s2[3], +s2[4], +s2[5]);
    t += asUtc - shownUtc;
  }
  return new Date(t);
}
// Today, at the next full hour (clock of that zone, or this device's).
function defaultWhen(tz: string | null): string {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(0, 0, 0);
  return tz ? inputInTz(d, tz) : localInput(d);
}
const tzName = (tz: string) => {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? tz; } catch { return tz; }
};
// The client's time zone, read once per contact (same lookup as the chat header).
const tzCache = new Map<string, string | null>();
function useClientTz(contactId: string | null | undefined, name: string, known?: string | null): string | null {
  const key = `${contactId ?? ""}|${name}`;
  const [tz, setTz] = useState<string | null>(known ?? tzCache.get(key) ?? null);
  useEffect(() => {
    if (known) { setTz(known); return; }
    if (tzCache.has(key)) { setTz(tzCache.get(key) ?? null); return; }
    if (!contactId && !name) return;
    let off = false;
    fetch(`/api/ghl/contact-tz?contactId=${encodeURIComponent(contactId ?? "")}&name=${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { const z = (j?.timezone as string | null) ?? null; tzCache.set(key, z); if (!off) setTz(z); })
      .catch(() => {});
    return () => { off = true; };
  }, [key, known, contactId, name]);
  return tz;
}

function ScheduleControl({ contactId, contactName, channel, text, disabled, onScheduled, onBusyChange, tz: knownTz }: {
  contactId: string; contactName: string; channel: string; text: string; disabled?: boolean; tz?: string | null;
  onScheduled: (s: { id: string | null; scheduledFor: string; cancellable: boolean }) => void;
  // The parent locks its Send while a schedule is in flight (and passes
  // disabled while a Send is) — doing both would text the client twice.
  onBusyChange?: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const tz = useClientTz(contactId, contactName, knownTz);
  const [at, setAt] = useState(() => defaultWhen(knownTz ?? null));
  const touched = useRef(false);
  // The zone may arrive after the box opened: move the default, never a pick.
  useEffect(() => { if (tz && !touched.current) setAt(defaultWhen(tz)); }, [tz, open]);
  const [busy, setBusyState] = useState(false);
  const setBusy = (b: boolean) => { setBusyState(b); onBusyChange?.(b); };
  const schedule = async () => {
    if (busy || disabled || !text.trim()) return;
    const t = tz ? wallToDate(at, tz) : new Date(at);
    if (isNaN(t.getTime()) || t.getTime() < Date.now() + 60_000) { toast.error("Pick a time at least a minute from now"); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/ghl/reply/send", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId, contactName, message: text.trim(), channel, scheduleAt: t.toISOString() }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Couldn't schedule it");
      toast.success(`Scheduled for ${whenText(j.scheduledFor, tz)}`);
      setOpen(false);
      onScheduled({ id: j.id ?? null, scheduledFor: j.scheduledFor, cancellable: !!j.cancellable });
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
    } finally { setBusy(false); }
  };
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} disabled={disabled}
        title="Send it later — GHL holds the text and sends it at the time you pick"
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#c9dbfb] text-[#34568a] hover:bg-[#f7faff] text-xs font-semibold disabled:opacity-50">
        🕒 Schedule
      </button>
    );
  }
  return (
    <span className="flex items-center gap-1.5 flex-wrap">
      <input type="datetime-local" value={at} min={tz ? inputInTz(new Date(Date.now() + 2 * 60_000), tz) : localInput(new Date(Date.now() + 2 * 60_000))}
        onChange={(e) => { touched.current = true; setAt(e.target.value); }}
        className="px-2 py-1 rounded-lg border border-[#c9dbfb] text-xs text-[#1f3559] bg-white" />
      <span className="text-[11px] font-semibold text-[#34568a]" title={tz ?? "Her time zone is not known — this is your own time"}>
        {tz ? `her time (${tzName(tz)})` : "your time"}
      </span>
      <button onClick={() => void schedule()} disabled={busy || disabled || !at}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#34568a] hover:bg-[#1f3559] text-white text-xs font-semibold disabled:opacity-60">
        {busy ? <Loader2 size={12} className="animate-spin" /> : "🕒"} Schedule
      </button>
      <button onClick={() => setOpen(false)} className="text-[11px] text-[#8595a8] hover:underline">cancel</button>
    </span>
  );
}

// Texts already scheduled for this contact — shown in the open chat, with Cancel.
type ScheduledMsg = { id: string; message: string; scheduled_for: string; created_by: string; ghl_message_id: string | null };
function ScheduledList({ contactId, refreshKey, tz }: { contactId: string; refreshKey: number; tz?: string | null }) {
  const [items, setItems] = useState<ScheduledMsg[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/ghl/reply/scheduled?contactId=${encodeURIComponent(contactId)}`);
      const j = await r.json();
      if (r.ok) setItems(j.scheduled ?? []);
    } catch { /* list stays as is */ }
  }, [contactId]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  const cancel = async (m: ScheduledMsg) => {
    if (!window.confirm(`Cancel the text scheduled for ${whenText(m.scheduled_for, tz)}?`)) return;
    setBusy(m.id);
    try {
      const r = await fetch("/api/ghl/reply/scheduled", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: m.id }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't cancel it");
      toast.success("Scheduled text cancelled");
      await load();
    } catch (e) {
      toast.error(`${e}`.replace("Error: ", ""));
    } finally { setBusy(null); }
  };
  if (!items.length) return null;
  return (
    <div className="mt-2.5 rounded-lg border border-[#c9dbfb] bg-white p-2">
      <p className="text-[11px] font-bold text-[#34568a] mb-1">🕒 Scheduled ({items.length})</p>
      <ul className="space-y-1">
        {items.map((m) => (
          <li key={m.id} className="flex items-start gap-2 text-[12px]">
            <div className="flex-1 min-w-0">
              <span className="font-semibold text-[#1f3559]">{whenText(m.scheduled_for, tz)}</span>
              <span className="text-[#8595a8]"> · by <TeamName name={m.created_by} label={m.created_by.split("@")[0]} /></span>
              <p className="text-[#697a91] whitespace-pre-wrap break-words">{m.message}</p>
            </div>
            <button onClick={() => void cancel(m)} disabled={busy === m.id}
              className="shrink-0 text-[11px] text-[#e11d48] hover:underline disabled:opacity-50">
              {busy === m.id ? "…" : "Cancel"}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DraftCard({ d, busy, onEdit }: { d: Draft; busy?: boolean; onEdit?: (d: Draft, note: string) => void }) {
  const [copied, setCopied] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editNote, setEditNote] = useState("");
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent">("idle");
  const [scheduled, setScheduled] = useState<{ id: string | null; scheduledFor: string; cancellable: boolean } | null>(null);
  const draftTz = useClientTz(d.contactId ?? null, d.contactName);
  const [unscheduling, setUnscheduling] = useState(false);
  const [schedBusy, setSchedBusy] = useState(false);
  // Manual text editing: `text` is the live draft — Send/Copy/AI-edit all use
  // it, so hand-typed changes carry through everywhere.
  const [text, setText] = useState(d.draft);
  const [manualOpen, setManualOpen] = useState(false);
  const copy = useCallback(() => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }, [text]);
  const canEdit = !!(onEdit && d.conversationId);
  // Manual send of THIS exact draft text — one explicit click, no automation.
  const canSend = !!d.contactId && d.channel !== "Email" && d.channel !== "Call";
  // When Send can't be offered, say why — a silently missing button reads as
  // "the feature was removed" (owner asked where it went, 2026-09-22).
  const noSendReason = canSend
    ? ""
    : d.channel === "Email" || d.channel === "Call"
      ? `${d.channel} can't be sent from here — open the chat in GHL`
      : "no contact id on this chat — open it in GHL to reply";
  const sendDraft = useCallback(async () => {
    if (!d.contactId || sendState !== "idle" || schedBusy || !text.trim()) return;
    setSendState("sending");
    try {
      const res = await fetch("/api/ghl/reply/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: d.contactId, message: text.trim(), channel: d.channel }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Send failed");
      setSendState("sent");
      toast.success(`Sent to ${d.contactName}`);
    } catch (e) {
      setSendState("idle");
      toast.error(`${e}`.replace("Error: ", ""));
    }
  }, [d, sendState, schedBusy, text]);
  const submitEdit = () => {
    if (!editNote.trim() || !onEdit) return;
    onEdit({ ...d, draft: text }, editNote); // AI revises the CURRENT text, manual edits included
    setEditOpen(false);
    setEditNote("");
  };
  // Whose real replies the draft copied — "0" means it fell back to a plain
  // style, which explains a draft that doesn't sound like anyone.
  const vi = d.voiceInfo;
  const voiceLine = !vi ? ""
    : [
        // Kept short so it fits one line on a phone (owner, 2026-10-17).
        vi.samplesUsed > 0 ? `${vi.name.split(" ")[0]}'s voice · ${vi.samplesUsed} ${vi.samplesUsed === 1 ? "reply" : "replies"}` : "Plain style",
        vi.learnedFrom ? `${vi.learnedFrom} edit${vi.learnedFrom === 1 ? "" : "s"}` : "",
        vi.knowsClient ? `knows ${d.contactName.split(" ")[0]}` : "",
        d.inviteCall ? "📞 call" : "",
      ].filter(Boolean).join(" · ");
  return (
    <>
    <div className="mt-2.5 rounded-xl border border-[#a7e3df] bg-[#f7fdfc] p-3">
      <p className="text-[10px] font-bold uppercase tracking-wide text-[#0e8f88] mb-1.5">
        Draft for {d.contactName}{d.channel ? ` · ${d.channel}` : ""}{d.voice ? ` · in ${d.voice}'s style` : ""}
      </p>
      {manualOpen ? (
        <div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(3, text.split("\n").length + 1))} autoFocus
            className="w-full px-3 py-2 text-sm text-[#1f3559] bg-white border border-[#a7e3df] rounded-lg focus:outline-none focus:border-[#15B7AE] resize-y" />
          <button onClick={() => setManualOpen(false)} disabled={!text.trim()}
            className="mt-1 px-3 py-1 rounded-lg bg-[#15B7AE] hover:bg-[#0e8f88] text-white text-xs font-semibold disabled:opacity-50">
            Done
          </button>
        </div>
      ) : (
        <p className="text-sm text-[#1f3559] whitespace-pre-wrap">{text}</p>
      )}
      <div className="flex items-center gap-2 mt-2.5 flex-wrap">
        {canSend && scheduled ? (
          <span className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#eef6ff] border border-[#c9dbfb] text-xs font-semibold text-[#185fa5]">
            🕒 Scheduled · {whenText(scheduled.scheduledFor, draftTz)}
            {scheduled.id && scheduled.cancellable && (
              <button disabled={unscheduling} onClick={async () => {
                  if (!window.confirm("Cancel this scheduled text?")) return;
                  setUnscheduling(true);
                  try {
                    const r = await fetch("/api/ghl/reply/scheduled", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: scheduled.id }) });
                    const j = await r.json();
                    if (!r.ok) throw new Error(j.error || "Couldn't cancel it");
                    toast.success("Scheduled text cancelled");
                    setScheduled(null);
                  } catch (e) { toast.error(`${e}`.replace("Error: ", "")); }
                  finally { setUnscheduling(false); }
                }}
                className="text-[11px] font-medium text-[#e11d48] hover:underline disabled:opacity-50">{unscheduling ? "…" : "cancel"}</button>
            )}
          </span>
        ) : canSend && (
          <>
            <button onClick={sendDraft} disabled={sendState !== "idle" || schedBusy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4f46e5] hover:bg-[#4338ca] text-white text-xs font-semibold disabled:opacity-60">
              {sendState === "sending" ? <Loader2 size={12} className="animate-spin" /> : sendState === "sent" ? <Check size={12} /> : <Send size={12} />}
              {sendState === "sent" ? "Sent ✓" : `Send to ${d.contactName}`}
            </button>
            {sendState === "idle" && d.contactId && (
              <ScheduleControl contactId={d.contactId} contactName={d.contactName} channel={d.channel} text={text} tz={draftTz}
                disabled={sendState !== "idle"} onScheduled={setScheduled} onBusyChange={setSchedBusy} />
            )}
          </>
        )}
        <button onClick={() => { copy(); toast.success("Draft copied"); }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#a7e3df] text-[#0e8f88] hover:bg-white text-xs font-semibold">
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
        </button>
        <button onClick={() => setManualOpen((o) => !o)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#c9dbfb] text-[#34568a] hover:bg-[#f7faff] text-xs font-semibold">
          <Pencil size={12} /> {manualOpen ? "Close editor" : "Edit"}
        </button>
        {canEdit && (
          <button onClick={() => setEditOpen((o) => !o)} disabled={busy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#f0d9ae] text-[#c2620a] hover:bg-[#fffaf2] text-xs font-semibold disabled:opacity-50">
            <Sparkles size={12} /> AI edit
          </button>
        )}
        {!canSend && <span className="text-[10px] text-[#8595a8]">{noSendReason}</span>}
      </div>
      {editOpen && canEdit && (
        <div className="mt-2.5 rounded-lg border border-[#ffd8a8] bg-[#fffaf2] p-2">
          <label className="flex items-center gap-1.5 text-[11px] font-bold text-[#c2620a] mb-1">
            📝 What should change? <span className="font-medium text-[#a1783f]">— the AI rewrites this draft with your notes applied</span>
          </label>
          <textarea
            value={editNote}
            onChange={(e) => setEditNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitEdit(); } }}
            rows={2}
            autoFocus
            placeholder="e.g. 'mention the price is $50' or 'make it shorter and add a booking link'"
            className="w-full px-3 py-2 text-sm text-[#1f3559] bg-white border border-[#f0d9ae] rounded-lg focus:outline-none focus:border-[#f0a742] resize-none"
          />
          <div className="flex items-center gap-2 mt-1.5">
            <button onClick={submitEdit} disabled={busy || !editNote.trim()}
              className="px-3 py-1.5 rounded-lg bg-[#15B7AE] hover:bg-[#0e8f88] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Regenerate draft
            </button>
            <span className="text-[10px] text-[#8595a8]">⌘/Ctrl+Enter</span>
          </div>
        </div>
      )}
    </div>
    {voiceLine && <p className="mt-1 px-1 text-[10px] text-[#8595a8] truncate" title={voiceLine}>{voiceLine}</p>}
    </>
  );
}

function QueryDetails({ queries }: { queries: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 pt-2 border-t border-[#f1f5f9]">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 text-[10px] font-semibold text-[#8595a8] hover:text-[#0e8f88]">
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />} {queries.length} {queries.length === 1 ? "query" : "queries"} run
      </button>
      {open && (
        <div className="mt-1.5 space-y-1.5">
          {queries.map((q, i) => (
            <pre key={i} className="text-[10px] leading-snug bg-[#f8fafc] border border-[#eef3f8] rounded-lg p-2 overflow-x-auto text-[#34568a]">{q}</pre>
          ))}
        </div>
      )}
    </div>
  );
}
