import type { SupabaseClient } from "@supabase/supabase-js";
import { arrangeFeed, type IgFeed, type IgPicks } from "@/lib/ig-arrange";
import { usernameFromLink, SKIP_SLUGS, type IgFetchMark } from "@/lib/ig-fetch";
import { isProtected, nameGone, OFF_GONE_RE, type RenameMark } from "@/lib/ig-rename";
import { igChoiceOf } from "@/lib/ig-choice";

/* ── 📷 "Instagram link broken" (owner, 12/22/2026) ───────────────────────────
   "Let me know on the alerts main menu tab if we have a situation like that"
   (TMT Beauty renamed her Instagram; her page showed no Instagram for weeks).
   One box per LIVE studio when:
     A. her saved Instagram name no longer exists (our picture reader says
        "Profile does not exist", or her grid was switched off because the
        account was gone) — even if old pictures still show, or
     B. her page shows fewer than 3 Instagram pictures and nobody switched
        the grid off on purpose (no link, not a profile link, private or
        restricted account, under 3 posts, never pulled).
   The box closes by itself once her name works again and 3+ pictures show.
   DB only (every 30 min): the hourly picture job keeps the marks fresh, and
   it also tries to find a renamed account's new name (lib/ig-rename). */

const TYPE = "ig_link";

type Row = { slug: string; client_name: string | null; status: string; config: Record<string, string> | null; frozen_engine: unknown;
  extras: { template?: string; igChoice?: string; igWidgetOff?: boolean; igOffWhy?: string; igFeed?: IgFeed; igPicks?: IgPicks; igFrozen?: boolean; igSnapshot?: { imgs?: string[] }; igFetch?: IgFetchMark; igRename?: RenameMark } | null };

export type IgLinkProblem = { kind: "gone" | "no_photos"; severity: "high" | "medium"; title: string; detail: string };

/* Pictures her page shows now — the same count the page builder uses. */
export function shownTiles(ex: NonNullable<Row["extras"]>): number {
  if (ex.igWidgetOff) return 0;
  if (ex.igFrozen && ex.igSnapshot?.imgs?.length) return ex.igSnapshot.imgs.length;
  return ex.igFeed?.imgs?.length ? arrangeFeed(ex.igFeed, ex.igPicks).imgs.length : 0;
}

/* What is wrong for this studio, or null. Pure, so the rules are tested. */
export function igLinkProblem(r: Row): IgLinkProblem | null {
  const ex = r.extras ?? {};
  if (r.status !== "live" || ex.template === "b2b" || SKIP_SLUGS.has(r.slug)) return null;
  /* A frozen page shows the pictures saved at the click, whatever happens on Instagram. */
  if (r.frozen_engine != null) return null;
  const name = String(r.client_name || r.slug);
  const link = String(r.config?.igLink ?? "").trim();
  /* The team chose no Instagram for her (owner 12/27/2026) → never a box. */
  if (igChoiceOf(link, ex) === "no") return null;
  const handle = usernameFromLink(link);
  const shown = shownTiles(ex);
  const fix = "Fix: get her new Instagram name and put it in “Instagram link” on the Funnels tab. Her pictures are pulled again right away, and this box closes by itself.";

  if (handle && nameGone(ex, handle)) {
    const rn = ex.igRename && ex.igRename.from === handle.toLowerCase() ? ex.igRename : undefined;
    const tried = isProtected(r.slug, r.client_name)
      ? "Protected studio: we never change her page by ourselves."
      : rn && !rn.ok ? `We looked for her new name ourselves and were not sure: ${rn.why}. So nothing was changed.`
      : "We are looking for her new name now (from her old posts); if we find it for sure, we fix it by ourselves.";
    return {
      kind: "gone", severity: "high",
      title: `${name}: Instagram name @${handle} no longer exists`,
      detail: `The Instagram saved for her page (@${handle}) is gone on Instagram — she probably renamed it. ${shown >= 3 ? `Her page still shows ${Math.min(shown, 6)} OLD pictures, but they will not update.` : "Her page shows NO Instagram pictures."}\n\n${tried}\n\n${fix}`,
    };
  }
  /* Switched off by a person for a reason (off-topic feed, too few PMU
     pictures) → on purpose, no box. Off because the account was gone is A. */
  if (ex.igWidgetOff && !OFF_GONE_RE.test(String(ex.igOffWhy ?? ""))) return null;
  if (shown >= 3) return null;

  const why = String(ex.igFetch?.why ?? "");
  const reason = !link ? "No Instagram link is saved for her page."
    : !handle ? `The saved Instagram link is not a profile link (“${link.slice(0, 60)}”).`
    : /restricted/i.test(why) ? `Instagram refuses our picture reader for @${handle} (restricted account, often an age limit). Her account exists.`
    : /private/i.test(why) ? `@${handle} is a private account, so we cannot pull her pictures.`
    : /only \d+ posts?/i.test(why) ? `@${handle} has fewer than 3 posts.`
    : /no posts returned/i.test(why) ? `Our reader got no posts from @${handle} (private, renamed or blocked).`
    : !ex.igFetch ? `Her pictures from @${handle} were never pulled.`
    : ex.igFetch.ok === false ? `Pulling her pictures from @${handle} failed: ${why || "unknown reason"}.`
    : `@${handle} gave us fewer than 3 pictures to show.`;
  return {
    kind: "no_photos", severity: "medium",
    title: `${name}: no Instagram pictures on her page`,
    detail: `${reason}\n\nHer page shows ${shown} Instagram pictures (it needs 3 to show the section).\n\nFix: put her working Instagram link on the Funnels tab, or ask her to make the account public. If she has no Instagram, switch her Instagram section off. This box closes by itself once 3+ pictures show.`,
  };
}

export async function scanIgLink(svc: SupabaseClient, opts: { dry?: boolean } = {}): Promise<{ gone: number; noPhotos: number; filed: number; updated: number; resolved: number; list?: { slug: string; kind: string; title: string }[] }> {
  const { data, error } = await svc.from("onebox_clients").select("slug, client_name, status, config, extras, frozen_engine");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];
  const problems = new Map<string, IgLinkProblem>();
  for (const r of rows) { const p = igLinkProblem(r); if (p) problems.set(r.slug, p); }
  const gone = [...problems.values()].filter((p) => p.kind === "gone").length;
  const noPhotos = problems.size - gone;
  if (opts.dry) return { gone, noPhotos, filed: 0, updated: 0, resolved: 0, list: [...problems].map(([slug, p]) => ({ slug, kind: p.kind, title: p.title })) };

  const { data: open, error: openErr } = await svc.from("alerts").select("id, source_key, detail, title").eq("type", TYPE).eq("status", "open");
  if (openErr) throw new Error(openErr.message);
  const openByKey = new Map((open ?? []).map((o) => [String(o.source_key), o]));
  let filed = 0, updated = 0, resolved = 0;
  for (const [slug, p] of problems) {
    const key = `iglink:${slug}`;
    const cur = openByKey.get(key);
    if (cur) {
      if (cur.detail !== p.detail || cur.title !== p.title) {
        const { error: e } = await svc.from("alerts").update({ title: p.title, detail: p.detail, severity: p.severity, meta: { slug, kind: p.kind } }).eq("id", cur.id);
        if (!e) updated++;
      }
      continue;
    }
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twin?.muted) continue;
    const { error: e } = await svc.from("alerts").insert({ type: TYPE, severity: p.severity, title: p.title, detail: p.detail, source_key: key, meta: { slug, kind: p.kind } });
    if (!e) filed++;
  }
  /* Fixed, or no longer live → the box leaves the tab. */
  const live = new Set(rows.filter((r) => r.status === "live").map((r) => r.slug));
  for (const [key, o] of openByKey) {
    const slug = key.replace(/^iglink:/, "");
    if (problems.has(slug)) continue;
    const { error: e } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${live.has(slug) ? "Instagram pictures show again" : "client not live"})`, resolved_at: new Date().toISOString() }).eq("id", o.id);
    if (!e) resolved++;
  }
  return { gone, noPhotos, filed, updated, resolved };
}
