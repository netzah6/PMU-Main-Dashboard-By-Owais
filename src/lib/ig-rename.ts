import type { SupabaseClient } from "@supabase/supabase-js";
import type { IgFeed, IgOlder } from "@/lib/ig-arrange";
import { fetchPostOwners, fetchProfiles, patchExtras, refreshFunnel, usernameFromLink, SKIP_SLUGS, type IgFetchMark } from "@/lib/ig-fetch";
import { refreshOneboxConfig, setOneboxCustomValues } from "@/lib/onebox";
import { recordPageEdit } from "@/lib/account-changes";

/* ── A studio renamed her Instagram (owner, 12/22/2026) ───────────────────────
   "Even if the client changed their Instagram link or username, … find the
   new name that they set up so you can fix it automatically." (TMT Beauty:
   tmtbeautyusa → tmtbeautyinc; her page showed no Instagram for 7 weeks.)

   How we know the new name FOR SURE: an Instagram post keeps its link when
   the account is renamed, and that link now shows the NEW owner name. We
   saved her post links when we pulled her pictures. So:
     1. the old name is gone (our reader: "Profile does not exist"),
     2. 2 or more of her saved posts now belong to ONE other name, and none
        belongs to a third name (a shared "collab" post can show a partner),
     3. that account looks like hers: same display name, or nearly the same
        followers (±30%) and posts (not fewer, not wildly more),
     4. it is public, has posts, and no other studio's page uses it.
   All four → we save the new link (her GHL value, like the Funnels tab
   does) and pull her pictures again. Anything less → no change; her box on
   the Alerts tab says what we found, so a person asks her. Never a guess.
   Protected studios (Alluring, Yeni) and frozen pages are never changed. */

const IG_LINK_CV = "CC - IG Business Page Link";
/* Our reader's own words for a name that no longer exists. */
export const GONE_RE = /does not exist|not found|isn'?t available/i;
/* A grid someone switched off because the account was gone (TMT, 11/03). */
export const OFF_GONE_RE = /gone|new handle|does not exist|renamed/i;
export const PROTECTED_RE = /alluring|yeni/i;
const RETRY_DAYS = 7;

export type RenameMark = { at: string; from: string; to?: string; ok: boolean; why: string };

type Ex = { igFetch?: IgFetchMark; igWidgetOff?: boolean; igOffWhy?: string; igFeed?: IgFeed; igOlder?: IgOlder; igRename?: RenameMark; template?: string };

/* The saved name no longer exists on Instagram (as far as we know). */
export function nameGone(ex: Ex, handle: string): boolean {
  const h = handle.toLowerCase();
  if (!h) return false;
  const f = ex.igFetch;
  if (f && f.ok === false && GONE_RE.test(f.why ?? "") && (!f.user || f.user.toLowerCase() === h)) return true;
  /* Switched off by hand because the account vanished: no fetch runs for an
     off grid, so the mark above may be old — the note is the proof. Only
     while the saved name is still the one the grid was pulled from. */
  const feedUser = String(ex.igFeed?.profile?.username ?? "").toLowerCase();
  return !!ex.igWidgetOff && OFF_GONE_RE.test(String(ex.igOffWhy ?? "")) && (!feedUser || feedUser === h);
}

export function isProtected(slug: string, name?: string | null): boolean {
  return PROTECTED_RE.test(slug) || PROTECTED_RE.test(String(name ?? ""));
}

/* Her saved post links (newest set first, then the older ones), max 8. */
export function savedPostLinks(ex: Ex): string[] {
  const all = [...(ex.igFeed?.posts ?? []), ...(ex.igOlder?.posts ?? [])].map((p) => String(p.url ?? ""));
  return [...new Set(all.filter((u) => /instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/[A-Za-z0-9_-]+/.test(u)))].slice(0, 8);
}

export type Candidate = { username: string; fullName?: string; followersCount?: number; postsCount?: number; private?: boolean } | null;
export type SavedProfile = { name?: string; posts?: number | null; followers?: number | null };

const norm = (s: string | undefined) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/* The rule above as one pure check. `owners` = the current owner of each
   saved post that still exists. */
export function decideRename(oldUser: string, owners: string[], cand: Candidate, saved: SavedProfile, takenBy: string | null):
  { ok: true; user: string; why: string } | { ok: false; why: string } {
  const old = oldUser.toLowerCase();
  const own = owners.map((o) => o.toLowerCase()).filter(Boolean);
  if (own.includes(old)) return { ok: false, why: `her old name @${old} still owns her posts — not renamed` };
  if (own.length < 2) return { ok: false, why: own.length ? `only 1 of her saved posts is still on Instagram (now under @${own[0]}) — 2 must agree` : "none of her saved posts is still on Instagram" };
  const names = [...new Set(own)];
  if (names.length > 1) return { ok: false, why: `her saved posts now point to different accounts (${names.map((n) => "@" + n).join(", ")})` };
  const user = names[0];
  if (!cand || cand.username.toLowerCase() !== user) return { ok: false, why: `could not read @${user}` };
  if (cand.private) return { ok: false, why: `@${user} is private` };
  if (cand.postsCount === 0) return { ok: false, why: `@${user} has no posts` };
  if (takenBy) return { ok: false, why: `@${user} is already on ${takenBy}'s page` };
  const sameName = !!norm(saved.name) && norm(saved.name) === norm(cand.fullName);
  const f0 = saved.followers ?? null, f1 = cand.followersCount ?? null;
  const p0 = saved.posts ?? null, p1 = cand.postsCount ?? null;
  const followersClose = f0 != null && f1 != null && f0 > 0 && f1 >= f0 * 0.7 && f1 <= f0 * 1.3;
  /* A renamed account keeps its posts: not fewer (5 deleted at most), not
     wildly more. Unknown post count → followers decide. */
  const postsClose = p0 == null || p1 == null || (p1 >= p0 - 5 && p1 <= p0 * 1.5 + 60);
  if (sameName) return { ok: true, user, why: `${owners.length} saved posts now belong to @${user}, same display name` };
  if (followersClose && postsClose) return { ok: true, user, why: `${owners.length} saved posts now belong to @${user}; followers ${f0}→${f1}${p0 != null && p1 != null ? `, posts ${p0}→${p1}` : ""}` };
  return { ok: false, why: `@${user} owns her old posts but does not look like her account (name “${cand.fullName ?? ""}”, followers ${f1 ?? "?"} vs ${f0 ?? "?"})` };
}

type Row = { slug: string; client_name: string | null; location_id: string | null; status: string; config: Record<string, string> | null; extras: Ex | null; frozen_engine: unknown };

/* Live studios whose saved name is gone and that we may try now. */
export function renameDue(rows: Row[], now = Date.now()): Row[] {
  return rows.filter((r) => {
    const ex = r.extras ?? {};
    const handle = usernameFromLink(r.config?.igLink).toLowerCase();
    if (r.status !== "live" || ex.template === "b2b" || r.frozen_engine != null || SKIP_SLUGS.has(r.slug) || isProtected(r.slug, r.client_name)) return false;
    if (!handle || !nameGone(ex, handle)) return false;
    const m = ex.igRename;
    return !m || m.from !== handle || now - Date.parse(m.at) > RETRY_DAYS * 86400_000;
  });
}

/* Try the studios that are due (hourly, from the Instagram picture job).
   dry = look only, change nothing. */
export async function healRenamedHandles(svc: SupabaseClient, opts: { deadline: number; max?: number; slug?: string; dry?: boolean }): Promise<Record<string, string>> {
  const { data, error } = await svc.from("onebox_clients").select("slug, client_name, location_id, status, config, extras, frozen_engine");
  if (error) return { error: error.message };
  const rows = (data ?? []) as Row[];
  const due = renameDue(rows).filter((r) => !opts.slug || r.slug === opts.slug).slice(0, opts.max ?? 2);
  const out: Record<string, string> = {};
  for (const r of due) {
    if (Date.now() > opts.deadline) break;
    const ex = r.extras ?? {};
    const oldLink = String(r.config?.igLink ?? "").trim();
    const from = usernameFromLink(oldLink).toLowerCase();
    const mark = async (m: Omit<RenameMark, "at" | "from">) => { if (!opts.dry) await patchExtras(svc, r.slug, { igRename: { at: new Date().toISOString(), from, ...m } }); };
    const links = savedPostLinks(ex);
    if (!links.length) { out[r.slug] = "no saved posts to follow"; await mark({ ok: false, why: "we have no saved posts of hers to follow to the new name" }); continue; }
    let owners: Map<string, string>;
    try { owners = await fetchPostOwners(links); } catch (e) { out[r.slug] = `reader error: ${e instanceof Error ? e.message : String(e)}`; continue; } // not marked: next hour tries again
    const list = [...owners.values()];
    const names = [...new Set(list)].filter((n) => n !== from);
    let cand: Candidate = null;
    if (names.length === 1) {
      const p = (await fetchProfiles([names[0]]).catch(() => new Map())).get(names[0]);
      if (p) cand = { username: String(p.username), fullName: p.fullName, followersCount: p.followersCount, postsCount: p.postsCount, private: p.private };
    }
    const other = names.length === 1 ? rows.find((x) => x.slug !== r.slug && x.status === "live" && usernameFromLink(x.config?.igLink).toLowerCase() === names[0]) : undefined;
    const prof = ex.igFeed?.profile;
    const d = decideRename(from, list, cand, { name: prof?.name, posts: prof?.posts ?? null, followers: prof?.followers ?? null }, other ? String(other.client_name ?? other.slug) : null);
    if (!d.ok) { out[r.slug] = `not sure: ${d.why}`; await mark({ ok: false, why: d.why }); continue; }
    const newLink = `https://www.instagram.com/${d.user}/`;
    if (opts.dry) { out[r.slug] = `would change @${from} → @${d.user} (${d.why})`; continue; }
    if (!r.location_id) { out[r.slug] = "no account id"; await mark({ ok: false, to: d.user, why: "found the new name but the studio has no account to save it in" }); continue; }
    const w = await setOneboxCustomValues(r.location_id, [{ name: IG_LINK_CV, value: newLink }]);
    if (w.error || !w.written.includes(IG_LINK_CV)) { out[r.slug] = `save failed: ${w.error ?? "not written"}`; await mark({ ok: false, to: d.user, why: `found @${d.user} but saving failed (${w.error ?? "not written"})` }); continue; }
    await refreshOneboxConfig(svc, r.slug, r.location_id, { [IG_LINK_CV]: newLink });
    /* A grid switched off only because the account vanished comes back on. */
    const patch: Record<string, unknown> = { igRename: { at: new Date().toISOString(), from, to: d.user, ok: true, why: d.why } };
    if (ex.igWidgetOff && OFF_GONE_RE.test(String(ex.igOffWhy ?? ""))) { patch.igWidgetOff = false; patch.igOffWhy = undefined; }
    await patchExtras(svc, r.slug, patch);
    await recordPageEdit(svc, { slug: r.slug, locationId: r.location_id, who: "system (Instagram name changed)", title: "Instagram link updated by itself", items: [{ label: "igLink", from: oldLink.slice(0, 80), to: newLink }] });
    const f = await refreshFunnel(svc, r.slug).catch((e) => ({ ok: false as const, why: e instanceof Error ? e.message : String(e) }));
    out[r.slug] = `changed @${from} → @${d.user} (${d.why}); pictures: ${f.ok ? `${f.imgs} pulled` : f.why}`;
  }
  return out;
}
