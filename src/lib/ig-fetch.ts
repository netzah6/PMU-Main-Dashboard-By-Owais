import type { SupabaseClient } from "@supabase/supabase-js";
import { fileApifyLimitAlert, isApifyLimit, resolveApifyLimitAlert } from "@/lib/apify-limit-alert";
import { queueIgPostsCheck } from "@/lib/ig-posts-check";
import { classifyImages } from "@/lib/ig-classify";
import { feedPosts, rankPosts, type FeedPost, type IgFeed, type IgOlder, type IgProfile } from "@/lib/ig-arrange";
import { MAX_REEL_SECONDS, postCode, storeReelVideo } from "@/lib/ig-reels";
import { NO_HASH, imageHash, videoHash } from "@/lib/img-hash";
export type { FeedPost, IgFeed, IgProfile } from "@/lib/ig-arrange";

/* In-house Instagram feed (owner, 10/26/2026): replaces the Elfsight widget
   on the funnels. Nothing is asked of the client — from the Instagram
   username alone, a scraping service (Apify's public-profile scraper)
   returns the profile and the latest posts, we copy the images into our
   own Storage bucket, and the funnel renders them as a 3 × 2 grid with a
   profile header. The copies live in ig_snapshots (one row per funnel per
   day) and the latest set is mirrored into onebox_clients.extras.igFeed,
   which the funnel page reads with no extra query. A fetch that fails
   leaves the previous set in place, so a funnel never goes blank. */

const BUCKET = "onebox-ig";
/* Two scrapers: the profile one gives name / picture / followers (it stopped
   returning posts in 10/2026), the post one gives the latest posts. Both are
   billed per result (~$2.70 / 1,000 on the Free plan), so we take only what
   the 3 × 2 grid shows. */
const PROFILE_ACTOR = "apify~instagram-profile-scraper";
const POST_ACTOR = "apify~instagram-post-scraper";
/* Pull 24, show 6: the sorter picks the 6 best of the latest 24 (owner,
   10/28/2026 — 12 left weak feeds nothing good to choose from). Refreshed
   every two weeks — ~$16/month, inside the Apify Starter credit ($19). */
const POSTS_PER_PROFILE = 24;
const MAX_POSTS = 24;
const REFRESH_DAYS = 13;
const RESULTS_RE = /\b(before|after|brow|brows|eyebrow|lip|lips|liner|eyeliner|lash ?line|heal|healed|healing|microblad|ombre|ombré|powder|nano|hairstroke|hair stroke|combo|permanent makeup|pmu|touch ?up|transformation|result|results|fresh|freshly|done|correction|cover ?up|areola|scalp|smp|beauty mark|freckles)\b/i;
const DOWNLOAD_TIMEOUT_MS = 20_000;
/* The Apify run gets 2 minutes; the daily cron has 5 in total and still
   has to copy the images after the run comes back. */
const APIFY_RUN_TIMEOUT_S = 120;
/* Agency-owned demo funnels — no client Instagram behind them. */
export const SKIP_SLUGS = new Set(["demo-v3", "pmu-bookings", "ppa"]);


/* Results posts first (caption says before/after, brows, lips…), then the
   rest; newest first within each group; a picture beats a video when the
   caption says nothing. */
export function isResultPost(p: ApifyPost): boolean {
  return RESULTS_RE.test(String(p.caption ?? ""));
}
export function orderPosts(latest: ApifyPost[]): ApifyPost[] {
  const ts = (p: ApifyPost) => Date.parse(p.timestamp ?? "") || 0;
  const rank = (p: ApifyPost) => (isResultPost(p) ? 0 : p.type === "Video" ? 2 : 1);
  return [...latest].sort((a, b) => rank(a) - rank(b) || ts(b) - ts(a));
}
/* Last fetch attempt, success or not — the due list is ordered by it so a
   funnel that keeps failing never blocks the others. */
/* `user` = the Instagram handle that attempt asked for, so a save can tell
   a corrected link from one already tried (lib/onebox-fill.ts). */
export type IgFetchMark = { at: string; ok: boolean; why?: string; user?: string };

/* "https://www.instagram.com/blossom.pmu/" or "@blossom.pmu" → "blossom.pmu".
   Anything else (a form link, "Instagram Page Link.", a Facebook URL) → ""
   so it is never sent to the scraper. */
export function usernameFromLink(link: string | null | undefined): string {
  const s = String(link ?? "").trim();
  if (!s) return "";
  const m = s.match(/instagram\.com\/([A-Za-z0-9._]{1,30})(?:[/?#]|$)/i);
  const u = m ? m[1] : /^@?[A-Za-z0-9._]{1,30}$/.test(s) ? s.replace(/^@/, "") : "";
  return /^(p|reel|reels|explore|accounts|stories)$/i.test(u) ? "" : u;
}

/* Elfsight's public Instagram profile endpoint (keyed by username, no
   widget needed) — the same call ig-feed-watch makes. It has the post
   count the scrapers stopped returning, and the whole header (picture,
   name, bio, followers, following) for profiles the profile scraper
   refuses ("Restricted profile", "Profile does not exist" on a live
   account — owner 11/03/2026: a header with no picture or bio looks fake). */
export async function elfsightProfile(username: string): Promise<ApifyProfile | null> {
  if (!username) return null;
  try {
    const r = await fetch(`https://widget-data.service.elfsight.com/api/instagram/profile?username=${encodeURIComponent(username)}`, { signal: AbortSignal.timeout(10_000) });
    const d = ((await r.json()) as { payload?: Record<string, unknown> }).payload;
    if (!d || Array.isArray(d) || typeof d.username !== "string") return null;
    const num = (v: unknown) => (typeof v === "number" ? v : undefined);
    return {
      username: d.username, fullName: cleanText(d.fullName), profilePicUrl: typeof d.pictureUrl === "string" ? d.pictureUrl : "",
      biography: cleanText(d.biography), verified: d.isVerified === true,
      postsCount: num(d.postsCount), followersCount: num(d.followersCount), followsCount: num(d.followingCount),
    };
  } catch { return null; }
}

/* The scraper's profile, with every missing header field taken from
   Elfsight. Elfsight is only asked when something is missing. */
async function completeProfile(prof: ApifyProfile | undefined, username: string): Promise<ApifyProfile | undefined> {
  const full = (prof?.profilePicUrlHD || prof?.profilePicUrl) && prof?.fullName && typeof prof?.followsCount === "number" && typeof prof?.postsCount === "number";
  if (full) return prof;
  const elf = await elfsightProfile(prof?.username || username);
  if (!elf) return prof;
  const p = prof ?? {};
  return {
    ...elf, ...p,
    username: p.username || elf.username,
    fullName: cleanText(p.fullName) || elf.fullName,
    profilePicUrlHD: p.profilePicUrlHD, profilePicUrl: p.profilePicUrlHD || p.profilePicUrl || elf.profilePicUrl,
    biography: cleanText(p.biography) || elf.biography,
    postsCount: p.postsCount ?? elf.postsCount, followersCount: p.followersCount ?? elf.followersCount, followsCount: p.followsCount ?? elf.followsCount,
    verified: p.verified ?? elf.verified,
  };
}

/* The scraper sends "None" / "null" as text for empty fields. */
function cleanText(v: unknown): string {
  const t = typeof v === "string" ? v.trim() : "";
  return /^(none|null|undefined)$/i.test(t) ? "" : t;
}

/* Cut text to n characters without splitting an emoji: a half emoji left at
   the cut makes the database reject the whole save ("Empty or invalid json"). */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
function clip(s: string, n: number): string {
  return s.slice(0, n).replace(LONE_SURROGATE, "");
}

/* Write only the keys we own: re-read extras right before the update so a
   pick the owner saved during a slow fetch/classify is not overwritten. */
export async function patchExtras(svc: SupabaseClient, slug: string, patch: Record<string, unknown>): Promise<string | null> {
  const { data: row } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
  const extras = { ...((row?.extras ?? {}) as Record<string, unknown>), ...patch };
  const { error } = await svc.from("onebox_clients").update({ extras }).eq("slug", slug);
  return error ? error.message : null;
}

/* False only when the funnel's Instagram link now names ANOTHER handle than
   the one this fetch asked for — it was corrected while the fetch ran, and
   the fetch for the new handle decides what is stored (lib/onebox-fill.ts).
   A failed read counts as "still the same", so it never blocks a write. */
export async function stillAsked(svc: SupabaseClient, slug: string, asked: string): Promise<boolean> {
  if (!asked) return true;
  const { data, error } = await svc.from("onebox_clients").select("config").eq("slug", slug).maybeSingle();
  if (error || !data) return true;
  return usernameFromLink((data.config as Record<string, string> | null)?.igLink).toLowerCase() === asked.toLowerCase();
}

export async function markFetch(svc: SupabaseClient, slug: string, ok: boolean, why?: string, user?: string) {
  const mark: IgFetchMark = { at: new Date().toISOString(), ok, ...(why ? { why } : {}), ...(user ? { user: user.toLowerCase() } : {}) };
  await patchExtras(svc, slug, { igFetch: mark });
}

export type ApifyPost = {
  type?: string; url?: string; displayUrl?: string; thumbnailUrl?: string; images?: string[]; childPosts?: ApifyPost[]; timestamp?: string; caption?: string;
  videoUrl?: string; videoDuration?: number;
  ownerUsername?: string; ownerFullName?: string; inputUrl?: string; error?: string; errorDescription?: string;
};

/* The image to show for a post: its own picture, else the first slide of a
   carousel, else the video thumbnail. */
export function postImage(p: ApifyPost): string {
  return p.displayUrl || p.images?.[0] || p.thumbnailUrl || p.childPosts?.[0]?.displayUrl || p.childPosts?.[0]?.images?.[0] || "";
}
export type ApifyProfile = {
  username?: string; fullName?: string; followersCount?: number; followsCount?: number; postsCount?: number; private?: boolean;
  biography?: string; businessCategoryName?: string; verified?: boolean;
  profilePicUrlHD?: string; profilePicUrl?: string; latestPosts?: ApifyPost[]; error?: string; errorDescription?: string;
};

/* One synchronous Apify run; returns the dataset items. */
async function runActor<T>(actor: string, input: Record<string, unknown>, timeoutS = APIFY_RUN_TIMEOUT_S): Promise<T[]> {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("no APIFY_TOKEN");
  const r = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=${timeoutS}&memory=1024&format=json`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout((timeoutS + 20) * 1000),
  });
  if (!r.ok) throw new Error(`apify ${actor} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const items = (await r.json()) as T[];
  return Array.isArray(items) ? items : [];
}

/* Profile details for a batch of usernames → map username(lower) → profile. */
export async function fetchProfiles(usernames: string[]): Promise<Map<string, ApifyProfile>> {
  const out = new Map<string, ApifyProfile>();
  for (const it of await runActor<ApifyProfile>(PROFILE_ACTOR, { usernames })) if (it?.username) out.set(it.username.toLowerCase(), it);
  return out;
}

/* Probe: the general Instagram scraper's "details" mode for the same
   profiles (does it still return postsCount?). Debug only for now. */
export async function fetchDetails(usernames: string[]): Promise<Map<string, ApifyProfile>> {
  const out = new Map<string, ApifyProfile>();
  const items = await runActor<ApifyProfile & { inputUrl?: string }>("apify~instagram-scraper", {
    directUrls: usernames.map((u) => `https://www.instagram.com/${u}/`), resultsType: "details", resultsLimit: 1, addParentData: false,
  });
  for (const it of items) if (it?.username) out.set(it.username.toLowerCase(), it);
  return out;
}

/* Who owns each of these post links NOW (owner, 12/22/2026: an artist who
   renames her Instagram keeps her posts, and their links keep working under
   the new name). One result per link; a deleted post returns nothing.
   → map link → current owner username (lowercase). */
export async function fetchPostOwners(urls: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!urls.length) return out;
  const items = await runActor<ApifyPost & { shortCode?: string }>("apify~instagram-scraper", {
    directUrls: urls, resultsType: "posts", resultsLimit: 1, addParentData: false,
  });
  const code = (u: string | undefined) => String(u ?? "").match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1] ?? "";
  for (const it of items) {
    if (!it?.ownerUsername || it.error) continue;
    const c = it.shortCode || code(it.url) || code(it.inputUrl);
    const link = urls.find((u) => code(u) === c);
    if (link) out.set(link, it.ownerUsername.toLowerCase());
  }
  return out;
}

/* Latest posts for a batch of usernames → map username(lower) → posts
   (newest first, as the scraper returns them). */
export async function fetchPosts(usernames: string[]): Promise<Map<string, ApifyPost[]>> {
  const out = new Map<string, ApifyPost[]>();
  for (const it of await runActor<ApifyPost>(POST_ACTOR, { username: usernames, resultsLimit: POSTS_PER_PROFILE })) {
    const u = (it?.ownerUsername ?? usernameFromLink(it?.inputUrl)).toLowerCase();
    if (!u || !postImage(it)) continue;
    out.set(u, [...(out.get(u) ?? []), it]);
  }
  return out;
}

async function download(url: string): Promise<Buffer | null> {
  try {
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15" }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!r.ok || !/^image\//.test(r.headers.get("content-type") ?? "")) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 1000 ? b : null;
  } catch { return null; }
}

/* Snapshot one funnel from already-fetched posts (+ profile details when
   the profile scraper returned them; otherwise the previous set's details
   stay): copy the images, write the ig_snapshots row for today (replace),
   mirror into extras. */
export async function snapshotFunnel(
  svc: SupabaseClient, slug: string, scraped: ApifyProfile | undefined, latest: ApifyPost[], igLink: string,
): Promise<{ ok: true; imgs: number; results: number } | { ok: false; why: string; superseded?: boolean }> {
  const posts = orderPosts(latest.filter((p) => postImage(p))).slice(0, MAX_POSTS);
  if (posts.length < 3) return { ok: false, why: `only ${posts.length} posts returned` };
  const prof = await completeProfile(scraped, posts[0].ownerUsername || usernameFromLink(igLink));
  const { data: row } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
  const prevExtras = (row?.extras ?? {}) as Record<string, unknown> & { igFeed?: IgFeed };
  const prev = prevExtras.igFeed?.profile;
  const today = new Date().toISOString().slice(0, 10);
  /* Verdicts from the previous set carry over by post URL (below); a reel
     already copied keeps its stored video, so it isn't downloaded again. */
  const known = new Map((prevExtras.igFeed?.posts ?? []).filter((p) => (p.kind || p.video) && p.url).map((p) => [p.url, p]));
  /* Copy every image at once (≤ 25 small files) — one by one would eat
     the cron's time budget. */
  const copy = async (src: string, path: string): Promise<{ img: string; dh: string | null }> => {
    const body = await download(src);
    if (!body) return { img: "", dh: null };
    const [{ error }, dh] = await Promise.all([
      svc.storage.from(BUCKET).upload(path, body, { upsert: true, contentType: "image/jpeg" }),
      imageHash(body),
    ]);
    return error ? { img: "", dh: null } : { img: svc.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, dh };
  };
  /* Reels (owner 10/28/2026): the video is copied now — Instagram's video
     links expire — and judged frame by frame later (ig-reels.ts, its own
     cron); until then the reel shows its cover like any picture. */
  const reelCopy = (p: ApifyPost): Promise<string> => {
    const code = postCode(p.url);
    if (!p.videoUrl || !code || known.get(p.url ?? "")?.video || (p.videoDuration ?? 0) > MAX_REEL_SECONDS) return Promise.resolve("");
    return storeReelVideo(svc, slug, code, p.videoUrl);
  };
  const [[{ img: newPic }, ...copies], videos] = await Promise.all([
    Promise.all([
      copy(prof?.profilePicUrlHD || prof?.profilePicUrl || "", `${slug}/${today}/profile.jpg`),
      /* Named by post, not by position: a second fetch the same day used
         to overwrite "5.jpg" with a different post while a judged reel
         still pointed at it — two posts, one picture (11/03/2026). */
      ...posts.map((p, n) => copy(postImage(p), `${slug}/${today}/${postCode(p.url) || n + 1}.jpg`)),
    ]),
    Promise.all(posts.map(reelCopy)),
  ]);
  const saved: FeedPost[] = copies
    .map(({ img, dh }, n): FeedPost => ({
      img, url: posts[n].url || igLink, result: isResultPost(posts[n]), ...(dh ? { dh, dhFor: img } : {}),
      ...(videos[n] ? { video: videos[n], reel: true, cap: clip(String(posts[n].caption ?? ""), 400) } : {}),
    }))
    .filter((p) => p.img);
  if (saved.length < 3) return { ok: false, why: `only ${saved.length} images downloaded` };
  /* The new pictures are looked at AFTER the set is saved (below), so a
     slow or failed classification never throws the paid fetch away. */
  for (const p of saved) {
    const c = known.get(p.url);
    if (!c) continue;
    if (c.kind) { p.kind = c.kind; p.pmu = c.pmu; p.q = c.q; }
    /* A reel keeps its stored video and, once judged, the frame chosen from
       inside it — the fresh copy is only its cover. Not judged yet: it
       keeps its place in the judge's queue (attempts + caption). */
    if (c.video) {
      p.video = c.video; p.reel = true;
      if (c.useful !== undefined) { p.frame = c.frame; p.useful = c.useful; if (c.jv) p.jv = c.jv; }
      /* Only a chosen frame (reels/<code>-f<n>.jpg, never overwritten) is
         kept; a reel judged not useful shows today's fresh cover. */
      if (c.useful && c.img.includes("/reels/")) {
        p.img = c.img;
        if (c.dh && c.dhFor === c.img) { p.dh = c.dh; p.dhFor = c.img; } else { delete p.dh; delete p.dhFor; }
      }
      if (c.vh) p.vh = c.vh;
      if (c.jt) p.jt = c.jt;
      if (c.cover) p.cover = true;
      p.cap = c.cap ?? p.cap;
    }
  }
  const ordered = rankPosts(saved);
  /* The scrapers stopped returning the post count (10/2026). Elfsight's
     public profile endpoint still has it (live, via completeProfile), then
     the previous set, then the newest Playwright snapshot. */
  let postsCount: number | null = typeof prof?.postsCount === "number" ? prof.postsCount : null;
  if (postsCount == null) postsCount = prev?.posts ?? null;
  if (postsCount == null) {
    const { data: snap } = await svc.from("ig_snapshots").select("posts_count").eq("slug", slug).not("posts_count", "is", null).order("taken_at", { ascending: false }).limit(1).maybeSingle();
    if (typeof snap?.posts_count === "number") postsCount = snap.posts_count;
  }
  const profile: IgProfile = {
    username: prof?.username || posts[0].ownerUsername || usernameFromLink(igLink),
    name: prof?.fullName || posts[0].ownerFullName || prev?.name || "",
    pic: newPic || prev?.pic || "",
    followers: typeof prof?.followersCount === "number" ? prof.followersCount : prev?.followers ?? null,
    posts: postsCount,
    following: typeof prof?.followsCount === "number" ? prof.followsCount : prev?.following ?? null,
    bio: clip(cleanText(prof?.biography) || prev?.bio || "", 300),
    category: cleanText(prof?.businessCategoryName) || prev?.category || "",
    verified: !!(prof?.verified ?? prev?.verified),
  };
  const feed: IgFeed = { imgs: ordered.map((p) => p.img), posts: ordered, profile, at: today };
  const asked = usernameFromLink(igLink).toLowerCase();
  /* The link was corrected while this fetch ran: store nothing (no snapshot,
     no feed, no mark) — the fetch for the new handle does. */
  if (!(await stillAsked(svc, slug, asked))) return { ok: false, why: "Instagram link changed during the fetch", superseded: true };
  await svc.from("ig_snapshots").delete().eq("slug", slug).eq("taken_at", today);
  const { error: insErr } = await svc.from("ig_snapshots").insert({
    slug, taken_at: today, imgs: feed.imgs, posts_count: profile.posts, followers: profile.followers, source: "apify", profile, posts: ordered,
  });
  if (insErr) return { ok: false, why: `insert: ${insErr.message}` };
  const mark: IgFetchMark = { at: new Date().toISOString(), ok: true, ...(asked ? { user: asked } : {}) };
  const upErr = await patchExtras(svc, slug, { igFeed: feed, igFetch: mark });
  /* Still no post count from any source: the Mac Mini reads it off the
     public profile page (owner 10/27/2026: a header without "posts" looks
     fake). One card per funnel; the answer sticks via prev.posts. */
  if (postsCount == null && profile.username) {
    try { await queueIgPostsCheck(svc, { slug, username: profile.username, by: "ig-fetch" }); } catch { /* next run tries again */ }
  }
  if (upErr) return { ok: false, why: `extras: ${upErr}` };
  /* Now look at the new pictures and re-rank (second, separate write). */
  const todo = ordered.filter((p) => !p.kind);
  if (todo.length) {
    const cls = await classifyImages(todo.map((p) => p.img));
    if (cls.size) {
      for (const p of ordered) { const c = cls.get(p.img); if (c) { p.kind = c.kind; p.pmu = c.pmu; p.q = c.q; } }
      const re = rankPosts(ordered);
      /* Only while the feed stored above is still the funnel's: a newer
         fetch (a corrected link) may have stored its own since. */
      const { data: cur } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
      if (((cur?.extras ?? {}) as { igFetch?: IgFetchMark }).igFetch?.at === mark.at) {
        await patchExtras(svc, slug, { igFeed: { ...feed, posts: re, imgs: re.map((p) => p.img) } });
      }
    }
  }
  return { ok: true, imgs: saved.length, results: saved.filter((p) => p.result).length };
}

/* Fingerprints the grid needs to spot re-posted pictures and reels
   (ig-arrange.ts → dropRepeats) that are missing or no longer match the
   picture shown — sets saved by older code, a reel whose tile changed, a
   fetch where ffmpeg failed. The cron's spare time fills them in, the
   funnels with most missing first. */
const needsPicHash = (p: FeedPost) => !!p.img && !(p.dh && p.dhFor === p.img);
const needsVidHash = (p: FeedPost) => !!p.video && !p.vh;
export async function fingerprintFeeds(svc: SupabaseClient, deadline: number): Promise<{ funnels: number; pictures: number; reels: number }> {
  const { data } = await svc.from("onebox_clients").select("slug, extras").eq("status", "live");
  const todo = (data ?? [])
    .map((c) => { const posts = ((c.extras as { igFeed?: IgFeed } | null)?.igFeed?.posts ?? []); return { slug: String(c.slug), n: posts.filter((p) => needsPicHash(p) || needsVidHash(p)).length }; })
    .filter((c) => c.n > 0)
    .sort((a, b) => b.n - a.n);
  let funnels = 0, pictures = 0, reels = 0;
  for (const { slug } of todo) {
    if (Date.now() > deadline) break;
    const { data: row } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
    const posts = ((row?.extras ?? {}) as { igFeed?: IgFeed }).igFeed?.posts ?? [];
    const found = new Map<string, { dh?: string; dhFor?: string; vh?: string }>();
    const queue = posts.filter((p) => needsPicHash(p) || needsVidHash(p));
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        if (Date.now() > deadline) break;
        const f: { dh?: string; dhFor?: string; vh?: string } = {};
        /* A download that fails is retried next time; a picture or reel
           that downloads but gives no fingerprint is marked NO_HASH. */
        if (needsPicHash(p)) { const b = await download(p.img); if (b) { f.dh = (await imageHash(b)) ?? NO_HASH; f.dhFor = p.img; pictures++; } }
        if (needsVidHash(p)) { f.vh = (await videoHash(p.video!)) ?? NO_HASH; reels++; }
        if (f.dh || f.vh) found.set(p.url || p.img, f);
      }
    }));
    if (!found.size) continue;
    /* Write onto the CURRENT feed, only where the picture is still the one
       that was fingerprinted (a refresh or a judge may have landed). */
    const { data: fresh } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
    const feed = ((fresh?.extras ?? {}) as { igFeed?: IgFeed }).igFeed;
    if (!feed?.posts?.length) continue;
    const merged = feed.posts.map((p) => {
      const f = found.get(p.url || p.img);
      if (!f) return p;
      return { ...p, ...(f.dh && f.dhFor === p.img ? { dh: f.dh, dhFor: f.dhFor } : {}), ...(f.vh && p.video ? { vh: f.vh } : {}) };
    });
    if (!(await patchExtras(svc, slug, { igFeed: { ...feed, posts: merged } }))) funnels++;
  }
  return { funnels, pictures, reels };
}

/* The post fetch failed (restricted / "does not exist" on a live profile /
   blocked) but the funnel still shows its kept pictures: refresh only the
   header from Elfsight so it never shows a blank photo, no name, no
   following. Pictures and the failed-fetch mark stay as they are. */
export async function refreshHeader(svc: SupabaseClient, slug: string, igLink: string): Promise<boolean> {
  const username = usernameFromLink(igLink);
  const elf = await elfsightProfile(username);
  if (!elf) return false;
  const { data: row } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
  const feed = ((row?.extras ?? {}) as { igFeed?: IgFeed }).igFeed;
  if (!feed?.imgs?.length) return false;
  const prev = feed.profile ?? ({} as Partial<IgProfile>);
  let pic = "";
  const body = elf.profilePicUrl ? await download(elf.profilePicUrl) : null;
  if (body) {
    const path = `${slug}/${new Date().toISOString().slice(0, 10)}/profile.jpg`;
    const { error } = await svc.storage.from(BUCKET).upload(path, body, { upsert: true, contentType: "image/jpeg" });
    if (!error) pic = svc.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }
  const profile: IgProfile = {
    username: elf.username || prev.username || username,
    name: elf.fullName || prev.name || "",
    pic: pic || prev.pic || "",
    followers: elf.followersCount ?? prev.followers ?? null,
    posts: elf.postsCount ?? prev.posts ?? null,
    following: elf.followsCount ?? prev.following ?? null,
    bio: clip(elf.biography || prev.bio || "", 300),
    category: prev.category || "",
    verified: !!(elf.verified ?? prev.verified),
  };
  /* Read again after the slow picture copy: a set saved meanwhile keeps
     its pictures; only the header changes. */
  const { data: again } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
  const cur = ((again?.extras ?? {}) as { igFeed?: IgFeed }).igFeed;
  if (!cur) return false;
  return !(await patchExtras(svc, slug, { igFeed: { ...cur, profile } }));
}

/* Funnels due for a fresh set: live, with a real Instagram handle, and not
   tried in the last `minAgeDays` (extras.igFetch, written by this fetcher
   only — the Mac Mini's weekly ig_snapshots rows don't count). Never-tried
   first, then the longest ago. */
export async function dueFunnels(svc: SupabaseClient, limit: number, minAgeDays = REFRESH_DAYS): Promise<Array<{ slug: string; igLink: string; username: string }>> {
  /* A frozen funnel keeps its saved pictures, so fetching new ones is money for nothing. */
  const { data: clients } = await svc.from("onebox_clients").select("slug, config, extras").eq("status", "live").is("frozen_engine", null);
  const cutoff = new Date(Date.now() - minAgeDays * 86400_000).toISOString();
  return (clients ?? [])
    .map((c) => {
      const cfg = (c.config ?? {}) as Record<string, string>;
      const ex = (c.extras ?? {}) as { template?: string; igWidgetOff?: boolean; igFetch?: IgFetchMark };
      const igLink = String(cfg.igLink ?? "").trim();
      return { slug: String(c.slug), igLink, username: usernameFromLink(igLink), b2b: ex.template === "b2b", off: !!ex.igWidgetOff, last: ex.igFetch?.at ?? "" };
    })
    .filter((c) => c.username && !c.b2b && !c.off && !SKIP_SLUGS.has(c.slug) && c.last < cutoff)
    .sort((a, b) => a.last.localeCompare(b.last))
    .slice(0, limit)
    .map(({ slug, igLink, username }) => ({ slug, igLink, username }));
}

/* Fetch + classify one funnel right now (the dashboard's "Refresh from
   Instagram" button). Marks the attempt like the cron does. */
export async function refreshFunnel(svc: SupabaseClient, slug: string): Promise<{ ok: true; imgs: number; results: number } | { ok: false; why: string; superseded?: boolean }> {
  const { data: row } = await svc.from("onebox_clients").select("slug, config").eq("slug", slug).maybeSingle();
  const igLink = String((row?.config as Record<string, string> | null)?.igLink ?? "").trim();
  const username = usernameFromLink(igLink);
  if (!username) return { ok: false, why: "no Instagram handle on this funnel" };
  let prof: ApifyProfile | undefined;
  let posts: ApifyPost[] = [];
  try {
    const [profiles, byUser] = await Promise.all([
      fetchProfiles([username]).catch(() => new Map<string, ApifyProfile>()),
      fetchPosts([username]),
    ]);
    prof = profiles.get(username.toLowerCase());
    posts = byUser.get(username.toLowerCase()) ?? [];
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    // Out of money on the picture service → Alerts tab (owner, 11/27/2026).
    if (isApifyLimit(why)) await fileApifyLimitAlert(svc, why, [slug]).catch(() => {});
    return { ok: false, why };
  }
  await resolveApifyLimitAlert(svc).catch(() => {});
  if (!posts.length) {
    const why = prof?.private ? "private account" : "no posts returned (private, renamed, or blocked)";
    // A handle replaced while this ran leaves the newer fetch's mark alone.
    if (!(await stillAsked(svc, slug, username))) return { ok: false, why: "Instagram link changed during the fetch", superseded: true };
    await markFetch(svc, slug, false, why, username);
    await refreshHeader(svc, slug, igLink);
    return { ok: false, why };
  }
  const r = await snapshotFunnel(svc, slug, prof, posts, igLink);
  if (!r.ok && !r.superseded) {
    // Same guard as above: a failure for a handle replaced meanwhile marks nothing.
    if (!(await stillAsked(svc, slug, username))) return { ok: false, why: "Instagram link changed during the fetch", superseded: true };
    await markFetch(svc, slug, false, r.why, username);
    await refreshHeader(svc, slug, igLink);
  }
  return r;
}

/* Classify the pictures a funnel already has (no Apify call) and re-rank
   them. Used to backfill the fleet and by the cron's spare time. Returns
   how many pictures were looked at. */
const CLASSIFY_TRIES = 3;
const needsLook = (p: FeedPost) => !p.kind && (p.tries ?? 0) < CLASSIFY_TRIES;

export async function classifyStoredFeed(svc: SupabaseClient, slug: string, errors: string[] = []): Promise<number> {
  const { data: row } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
  const extras = (row?.extras ?? {}) as Record<string, unknown> & { igFeed?: IgFeed };
  const feed = extras.igFeed;
  if (!feed?.posts?.length) return 0;
  const todo = feed.posts.filter(needsLook);
  if (!todo.length) return 0;
  const cls = await classifyImages(todo.map((p) => p.img), errors);
  for (const p of todo) {
    const c = cls.get(p.img);
    if (c) { p.kind = c.kind; p.pmu = c.pmu; p.q = c.q; delete p.tries; }
    else p.tries = (p.tries ?? 0) + 1; // a picture that keeps failing stops being retried after CLASSIFY_TRIES
  }
  const ordered = rankPosts(feed.posts!);
  await patchExtras(svc, slug, { igFeed: { ...feed, posts: ordered, imgs: ordered.map((p) => p.img) } });
  return cls.size;
}

/* Live funnels whose grid still has pictures to look at — the ones with
   the most unsorted pictures first, so a whole fleet gets its first pass
   before any funnel gets its stragglers. */
export async function unclassifiedFunnels(svc: SupabaseClient, limit: number): Promise<string[]> {
  const { data: clients } = await svc.from("onebox_clients").select("slug, extras").eq("status", "live");
  return (clients ?? [])
    .map((c) => { const f = (c.extras as { igFeed?: IgFeed } | null)?.igFeed; return { slug: String(c.slug), n: f?.posts?.length ? feedPosts(f).filter(needsLook).length : 0 }; })
    .filter((c) => c.n > 0)
    .sort((a, b) => b.n - a.n || a.slug.localeCompare(b.slug))
    .slice(0, limit)
    .map((c) => c.slug);
}

/* "Load older posts" (owner, 12/20/2026: "I want to make sure we have no
   limits here"). The ~12 posts seen on a signed-out Instagram page were
   never our limit: the fetch above takes the newest 24 on purpose (cost).
   This pulls up to OLDER_POSTS of ONE studio's posts on demand (a button in
   the grid picker) and keeps the ones the feed doesn't have in
   extras.igOlder — apart from igFeed, so the two-week refresh never drops
   them and the automatic order never uses them: an older post reaches the
   funnel only when the owner puts it first. Cost: the post scraper bills
   per post returned — about $0.0015 each on our plan, so ~$0.15 a pull. */
export const OLDER_POSTS = 100;
/* New picks when some pins point at posts a pull just added (null = no change). */
export function dropWokenPins<T extends { pinned?: string[] }>(picks: T | null | undefined, addedUrls: string[]): T | null {
  const added = new Set(addedUrls);
  if (!picks?.pinned?.some((u) => added.has(u))) return null;
  return { ...picks, pinned: picks.pinned.filter((u) => !added.has(u)) };
}
const OLDER_RUN_TIMEOUT_S = 240;
export type OlderResult = { ok: true; fetched: number; added: number; total: number; reels: number } | { ok: false; why: string };

export async function loadOlderPosts(svc: SupabaseClient, slug: string, opts: { deadline?: number } = {}): Promise<OlderResult> {
  const deadline = opts.deadline ?? Date.now() + 270_000;
  const { data: row } = await svc.from("onebox_clients").select("config, extras").eq("slug", slug).maybeSingle();
  if (!row) return { ok: false, why: "client not found" };
  const username = usernameFromLink(String((row.config as Record<string, string> | null)?.igLink ?? ""));
  if (!username) return { ok: false, why: "no Instagram handle on this funnel" };
  let posts: ApifyPost[];
  try {
    posts = (await runActor<ApifyPost>(POST_ACTOR, { username: [username], resultsLimit: OLDER_POSTS }, OLDER_RUN_TIMEOUT_S))
      .filter((p) => postImage(p) && p.url);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (isApifyLimit(why)) await fileApifyLimitAlert(svc, why, [slug]).catch(() => {});
    return { ok: false, why };
  }
  await resolveApifyLimitAlert(svc).catch(() => {});
  if (!posts.length) return { ok: false, why: "no posts returned (private, renamed, or blocked)" };
  const extras = (row.extras ?? {}) as { igFeed?: IgFeed; igOlder?: IgOlder };
  const have = new Set([...(extras.igFeed ? feedPosts(extras.igFeed) : []), ...(extras.igOlder?.posts ?? [])].map((p) => p.url).filter(Boolean));
  const fresh = posts.filter((p) => !have.has(p.url!));
  /* Copy pictures (and reels, so they play and their frames can be chosen)
     now: Instagram's links expire. Six at a time, until the deadline —
     whatever is left is simply not added this time. */
  const added: FeedPost[] = [];
  const queue = [...fresh];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      if (Date.now() > deadline - 20_000) break;
      const code = postCode(p.url) || `o${added.length + 1}`;
      const body = await download(postImage(p));
      if (!body) continue;
      const path = `${slug}/older/${code}.jpg`;
      const [{ error }, dh] = await Promise.all([
        svc.storage.from(BUCKET).upload(path, body, { upsert: true, contentType: "image/jpeg" }),
        imageHash(body),
      ]);
      if (error) continue;
      const img = svc.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      const video = p.videoUrl && (p.videoDuration ?? 0) <= MAX_REEL_SECONDS && Date.now() < deadline - 60_000
        ? await storeReelVideo(svc, slug, code, p.videoUrl) : "";
      added.push({
        img, url: p.url!, older: true, result: isResultPost(p), ...(dh ? { dh, dhFor: img } : {}),
        ...(video ? { video, reel: true, cap: clip(String(p.caption ?? ""), 400) } : {}),
      });
    }
  }));
  /* What each picture shows (same classifier as the feed), if time allows. */
  if (added.length && Date.now() < deadline - 30_000) {
    /* At most 40 per pull keeps the button inside its time; the rest show "Not sorted yet". */
    const cls = await classifyImages(added.slice(0, 40).map((p) => p.img)).catch(() => new Map());
    for (const p of added) { const c = cls.get(p.img); if (c) { p.kind = c.kind; p.pmu = c.pmu; p.q = c.q; } }
  }
  /* Newest first, the way Instagram lists them; merged onto what is stored
     NOW (a pick or another pull may have landed meanwhile). */
  const order = new Map(posts.map((p, i) => [p.url!, i]));
  const { data: cur } = await svc.from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
  const prevOlder = ((cur?.extras ?? {}) as { igOlder?: IgOlder }).igOlder?.posts ?? [];
  const merged = [...prevOlder, ...added.filter((a) => !prevOlder.some((o) => o.url === a.url))]
    .sort((a, b) => (order.get(a.url) ?? 1e9) - (order.get(b.url) ?? 1e9));
  const igOlder: IgOlder = { at: new Date().toISOString(), fetched: posts.length, posts: merged };
  /* Old pins of posts that had left the feed did nothing; once their posts
     come back as older posts they would go live again unasked (12/20/2026,
     It's Preeddy: 6 old pins took over her grid). Pins must be fresh: drop
     the ones that point at a post this pull just added. */
  const curPicks = ((cur?.extras ?? {}) as { igPicks?: { hidden?: string[]; pinned?: string[] } }).igPicks;
  const patch: Record<string, unknown> = { igOlder };
  const picks = dropWokenPins(curPicks, added.map((p) => p.url));
  if (picks) patch.igPicks = picks;
  const err = await patchExtras(svc, slug, patch);
  if (err) return { ok: false, why: `extras: ${err}` };
  return { ok: true, fetched: posts.length, added: added.length, total: merged.length, reels: added.filter((p) => p.video).length };
}
