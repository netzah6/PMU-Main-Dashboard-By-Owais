import type { SupabaseClient } from "@supabase/supabase-js";
import { patchExtras, snapshotFunnel, usernameFromLink, type ApifyPost } from "@/lib/ig-fetch";
import { igChoiceOf } from "@/lib/ig-choice";
import { getSettings, saveSettings } from "@/lib/ig-engage";
import { textOwner } from "@/lib/agent-notify";

/* ── Instagram pictures through the Mac Mini (owner, 12/27/2026, INBOX #283) ──
   Our paid picture reader is refused by some studios' accounts ("Restricted
   profile" = Instagram's age / region limit, or "no posts returned"), so their
   page shows no Instagram (Malaroy PMU, OC Irvine Microblading, Brows by
   Susan, Brows By Kali, Inkedbyheysus). The owner sees them fine in his
   signed-in Chrome. The Mac Mini's Chrome is signed in to Instagram as our
   agency account (the engage setup), so it reads them the same way.
   One card a day at most, up to 6 accounts, read only: open the profile,
   read the grid's post links + pictures, never click anything (no follow,
   no like, no message). The pictures then go through the SAME builder as
   every other studio (snapshotFunnel: copied to our storage, ranked, header).
   A private account shows its pictures only if our account already follows
   her; we never ask. Tried again every 13 days, like the normal refresh.
   Card: agent_proposals, conversation_id 'igfeed:<iso>', location
   'instagram-feed' (the worker's prompt switches on it); the report's "ig"
   object comes back in finish's `data`. */

type Svc = SupabaseClient;
export const IGF_PREFIX = "igfeed:";
export const IGF_LOCATION = "instagram-feed";
export const isIgMiniFeedTask = (conversationId: string | null | undefined) => !!conversationId?.startsWith(IGF_PREFIX);

const RETRY_DAYS = 13;
const MAX_PER_CARD = 6;
/* Reader failures the signed-in Mini can get past. "only N posts" is the
   account itself (too few posts) — the Mini can't add posts. */
const MINI_CAN_HELP = /restricted|private|no posts returned/i;

export type IgMiniMark = { at: string; ok: boolean; why?: string; user?: string };
type Row = { slug: string; status: string; config: Record<string, string> | null; frozen_engine: unknown;
  extras: { template?: string; igChoice?: string; igFetch?: { ok?: boolean; why?: string; at?: string }; igMini?: IgMiniMark; igFeed?: { imgs?: unknown[] } } | null };

/* Studios the Mini should read now. Pure, so the rules are tested. */
export function miniDue(rows: Row[], nowMs = Date.now()): Array<{ slug: string; username: string; igLink: string }> {
  const out: Array<{ slug: string; username: string; igLink: string; shown: number }> = [];
  for (const r of rows) {
    const ex = r.extras ?? {};
    if (r.status !== "live" || ex.template === "b2b" || r.frozen_engine != null) continue;
    const igLink = String(r.config?.igLink ?? "").trim();
    const username = usernameFromLink(igLink);
    if (!username || igChoiceOf(igLink, ex) !== "yes") continue;
    if (ex.igFetch?.ok !== false || !MINI_CAN_HELP.test(String(ex.igFetch.why ?? ""))) continue;
    const last = Date.parse(ex.igMini?.at ?? "") || 0;
    /* Same handle tried lately → wait; a corrected link is tried at once. */
    if (ex.igMini?.user === username.toLowerCase() && nowMs - last < RETRY_DAYS * 86400_000) continue;
    out.push({ slug: r.slug, username, igLink, shown: ex.igFeed?.imgs?.length ?? 0 });
  }
  /* Pages showing no Instagram at all first; old pictures still show for the rest. */
  return out.sort((a, b) => a.shown - b.shown).map(({ slug, username, igLink }) => ({ slug, username, igLink }));
}

export function miniFeedPlan(usernames: string[]): string[] {
  return [
    "Open https://www.instagram.com/ and confirm you are signed in as @pmubookings.ondemand. Scroll the home feed for about 15 seconds first, like a person opening the app.",
    ...usernames.map((u, i) => `${i + 1}. @${u} — open https://www.instagram.com/${u}/ , wait for the grid, scroll down once slowly, then READ the grid (see READ in your instructions). Click nothing on this profile.`),
    "Finish by scrolling the home feed for about 10 seconds, then report.",
  ];
}

export async function queueMiniFeed(svc: Svc, by: string, onlySlugs?: string[]): Promise<{ queued: boolean; why?: string; taskId?: string; usernames?: string[] }> {
  /* Instagram pushed back on our account → engage is off; this waits too. */
  const s = await getSettings(svc);
  if (s.pausedReason) return { queued: false, why: `Instagram engagement is paused (${s.pausedReason.slice(0, 80)})` };
  const { data: open } = await svc.from("agent_proposals").select("id").like("conversation_id", `${IGF_PREFIX}%`).in("status", ["queued_browser", "running"]).limit(1).maybeSingle();
  if (open) return { queued: false, why: "a card is already waiting", taskId: (open as { id: string }).id };
  if (!onlySlugs) {
    const since = new Date(Date.now() - 20 * 3600_000).toISOString();
    const { count } = await svc.from("agent_proposals").select("id", { count: "exact", head: true }).like("conversation_id", `${IGF_PREFIX}%`).gte("decided_at", since);
    if ((count ?? 0) > 0) return { queued: false, why: "one card a day" };
  }
  const { data } = await svc.from("onebox_clients").select("slug, status, config, extras, frozen_engine").eq("status", "live");
  let due = miniDue((data ?? []) as Row[]);
  if (onlySlugs) due = due.filter((d) => onlySlugs.includes(d.slug));
  const batch = due.slice(0, MAX_PER_CARD);
  if (!batch.length) return { queued: false, why: "no studio needs it" };
  const ts = new Date().toISOString();
  const { data: ins, error } = await svc.from("agent_proposals").insert({
    conversation_id: `${IGF_PREFIX}${ts}`, message_id: `igfeed#${ts.slice(0, 16)}`, contact_id: null,
    contact_name: "Instagram pictures", channel: null,
    client_message: `Read the Instagram pictures of ${batch.length} studio${batch.length === 1 ? "" : "s"} our picture reader can't open (${batch.map((b) => "@" + b.username).join(", ")}). Read only. Queued by ${by}.`,
    summary: `Instagram: read ${batch.length} studio grid${batch.length === 1 ? "" : "s"} (read only)`,
    action_type: "account_change", proposed_reply: null,
    action_detail: JSON.stringify({ usernames: batch.map((b) => b.username) }),
    action_plan: miniFeedPlan(batch.map((b) => b.username)).map((what) => ({ type: "manual", what })),
    location_id: IGF_LOCATION, status: "queued_browser", decided_by: `${by} (Instagram pictures)`, decided_at: ts, executed_at: ts,
    result: "⏳ Waiting for the AI Agent (Instagram pictures)", browser_attempts: 0,
  }).select("id").maybeSingle();
  if (error || !ins) return { queued: false, why: error?.message ?? "insert failed" };
  return { queued: true, taskId: (ins as { id: string }).id, usernames: batch.map((b) => b.username) };
}

/* ── The Mini's report ─────────────────────────────────────────────────── */
export type MiniFeedReport = {
  blocked?: boolean;
  feeds?: Array<{ username: string; profile_pic?: string | null; header_text?: string | null; followers_title?: string | null; following_title?: string | null; private?: boolean; we_follow?: boolean | null; not_found?: boolean; error?: string | null;
    posts?: Array<{ url?: string; img?: string; alt?: string }> }>;
};

/* "1,234" / "12.5K" / "1.2M" → a whole number (null when unreadable). */
export function igCount(v: string | null | undefined): number | null {
  const m = /^\s*([\d][\d.,]*)\s*([KkMm])?\s*$/.exec(String(v ?? ""));
  if (!m) return null;
  const mult = m[2] ? (/k/i.test(m[2]) ? 1_000 : 1_000_000) : 1;
  const n = mult === 1 ? Number(m[1].replace(/[.,]/g, "")) : Number(m[1].replace(/,/g, "")) * mult;
  return Number.isFinite(n) ? Math.round(n) : null;
}

/* Posts / followers / following from the profile header the Mini read
   (owner 11/03/2026: a header without followers/following looks fake).
   The exact number in the followers link's title wins over the short
   "12.5K" text. */
export function headerCounts(f: { username?: string; header_text?: string | null; followers_title?: string | null; following_title?: string | null }): { postsCount?: number; followersCount?: number; followsCount?: number; fullName?: string } {
  const raw = String(f.header_text ?? "");
  const t = raw.replace(/\s+/g, " ");
  const grab = (word: string) => igCount((new RegExp(`([\\d][\\d.,]*\\s*[KkMm]?)\\s*${word}\\b`, "i").exec(t) ?? [])[1]);
  const out: { postsCount?: number; followersCount?: number; followsCount?: number; fullName?: string } = {};
  /* Header lines: handle, then her display name (when she set one). */
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  if (f.username && lines[0]?.toLowerCase() === f.username.toLowerCase() && lines[1] && !/\d.*\b(posts?|followers?|following)\b|^(follow|message|following)$/i.test(lines[1])) out.fullName = lines[1].slice(0, 80);
  const posts = grab("posts?");
  const followers = igCount(f.followers_title) ?? grab("followers?");
  const following = igCount(f.following_title) ?? grab("following");
  if (posts != null) out.postsCount = posts;
  if (followers != null) out.followersCount = followers;
  if (following != null) out.followsCount = following;
  return out;
}

/* Report posts → the builder's post shape. Only Instagram picture links,
   only real post / reel links of THIS account, no duplicates. */
export function toPosts(username: string, posts: NonNullable<NonNullable<MiniFeedReport["feeds"]>[number]["posts"]>): ApifyPost[] {
  const seen = new Set<string>();
  const out: ApifyPost[] = [];
  for (const p of posts) {
    const img = String(p.img ?? "");
    const m = /\/(p|reel)\/([A-Za-z0-9_-]{5,})/.exec(String(p.url ?? ""));
    if (!m || !/^https:\/\/[^/]*(cdninstagram\.com|fbcdn\.net)\//.test(img) || seen.has(m[2])) continue;
    seen.add(m[2]);
    out.push({
      url: `https://www.instagram.com/${m[1]}/${m[2]}/`, displayUrl: img, caption: String(p.alt ?? "").slice(0, 600),
      type: m[1] === "reel" ? "Video" : "Image", ownerUsername: username,
    });
  }
  return out;
}

export async function onIgMiniFeedClosed(svc: Svc, p: { id: string; status: string; summary: string; data?: unknown }): Promise<{ saved: string[]; failed: Record<string, string> }> {
  const rep = (p.data && typeof p.data === "object" ? p.data : {}) as MiniFeedReport;
  /* Same account as the engage runs: a warning switches both off. */
  if (rep.blocked || /IG_BLOCKED|try again later|action blocked|we restrict certain activity/i.test(p.summary)) {
    await saveSettings(svc, { enabled: false, pausedReason: `Instagram pushed back on ${new Date().toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" })} (reading pictures): ${p.summary.slice(0, 140)}` }, "Mac Mini");
    await textOwner(svc, `📸 Instagram engagement switched OFF: Instagram showed a warning on the Mac Mini while reading studio pictures (${p.summary.slice(0, 100)}). Nothing more will run until you turn it back on in the Instagram tab.`).catch(() => null);
  }
  const saved: string[] = [];
  const failed: Record<string, string> = {};
  const { data } = await svc.from("onebox_clients").select("slug, config").eq("status", "live");
  const byUser = new Map<string, { slug: string; igLink: string }>();
  for (const r of (data ?? []) as Array<{ slug: string; config: Record<string, string> | null }>) {
    const igLink = String(r.config?.igLink ?? "").trim();
    const u = usernameFromLink(igLink).toLowerCase();
    if (u && !byUser.has(u)) byUser.set(u, { slug: r.slug, igLink });
  }
  for (const f of rep.feeds ?? []) {
    const user = String(f.username ?? "").replace(/^@/, "").toLowerCase();
    const hit = byUser.get(user);
    if (!hit) continue;
    const posts = toPosts(user, f.posts ?? []);
    let why = "";
    if (f.not_found) why = "Mac Mini: profile not found";
    else if (posts.length < 3) why = f.private && !f.we_follow ? "Mac Mini: private account we don't follow" : f.error ? `Mac Mini: ${f.error}` : `Mac Mini: only ${posts.length} posts read`;
    else {
      /* Her round profile photo, read from the same page (our picture links only). */
      const pic = String(f.profile_pic ?? "");
      const prof = { username: user, ...(/^https:\/\/[^/]*(cdninstagram\.com|fbcdn\.net)\//.test(pic) ? { profilePicUrl: pic } : {}), ...headerCounts({ ...f, username: user }) };
      /* One studio's error must not stop the others. */
      const r = await snapshotFunnel(svc, hit.slug, prof, posts, hit.igLink).catch((e: unknown) => ({ ok: false as const, why: String((e as Error)?.message ?? e).slice(0, 80) }));
      if (r.ok) saved.push(hit.slug); else why = `Mac Mini: ${r.why}`;
    }
    if (why) failed[hit.slug] = why;
    await patchExtras(svc, hit.slug, { igMini: { at: new Date().toISOString(), ok: !why, ...(why ? { why } : {}), user } satisfies IgMiniMark });
  }
  return { saved, failed };
}
