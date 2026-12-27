import { createServiceClient } from "@/lib/supabase/server";
import { arrangeFeed, type IgFeed, type IgPicks } from "@/lib/ig-arrange";
import { igChoiceOf } from "@/lib/ig-choice";
import { usernameFromLink } from "@/lib/ig-fetch";
import { loadNormalRules } from "@/lib/alert-rules";

/* Funnel widget health (owner, 10/28/2026: "I'm afraid the change we did with
   the Instagram widget and Google reviews won't work properly").

   Every few hours, for every live B2C funnel:
   1. Open the page the way a visitor gets it (book.pmu-care.com/f/<slug>,
      through the CDN) and read the config it ships: does it carry the
      Instagram grid and the Google reviews we have stored for this client?
   2. Load every grid picture + the profile photo the page points at: each
      must answer 200 with an image.
   3. Read what REAL visitors' browsers reported in the last 24 h
      (onebox_render_reports, sent by the engine): grid tiles and review cards
      actually drawn, pictures that failed, errors while drawing.
   4. Check the two refresh jobs are still running (both refresh every 13
      days; > 20 days old = the job stopped for this client).

   Anything broken → one "funnel_widgets" alert per client on the Alerts tab
   (updated as the problem changes, closed automatically once it's fine).
   Things only the client can fix (private Instagram, too few posts, no
   Google listing, no written 4–5★ reviews) are NOT alerts — they're listed
   as "not showing, and why" on the Funnels-tab card. */

type Svc = ReturnType<typeof createServiceClient>;
const BASE = process.env.FUNNEL_BASE_URL || "https://book.pmu-care.com";
const STALE_DAYS = 20;
const CONCURRENCY = 6;

export type Issue = { code: string; severity: "high" | "medium"; text: string; fix: string };
export type GapReason = { slug: string; name: string; what: "instagram" | "reviews"; why: string };
type Row = { slug: string; client_name: string | null; config: Record<string, string> | null; extras: Record<string, unknown> | null };
type Report = { slug: string; visitor_id: string; kind: string; grid_expected: boolean | null; grid_tiles: number | null; rev_expected: boolean | null; rev_cards: number | null; url: string | null; error: string | null };

/** Pull window.OB_CONFIG={...} out of the served page (balanced-brace scan, string-aware). */
export function servedConfig(html: string): Record<string, string> | null {
  const at = html.indexOf("window.OB_CONFIG=");
  if (at < 0) return null;
  const start = html.indexOf("{", at);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)) as Record<string, string>; } catch { return null; }
      }
    }
  }
  return null;
}

async function timedFetch(url: string, init: RequestInit = {}, ms = 15_000): Promise<Response | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, cache: "no-store", redirect: "follow" });
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** true = the picture loads (200 + image/*). One retry for a flaky network. */
async function imageOk(url: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await timedFetch(url, { method: "GET", headers: { Range: "bytes=0-1023" } }, 10_000);
    if (r && (r.status === 200 || r.status === 206) && /^image\//i.test(r.headers.get("content-type") ?? "")) {
      try { await r.body?.cancel(); } catch { /* ignore */ }
      return true;
    }
    try { await r?.body?.cancel(); } catch { /* ignore */ }
  }
  return false;
}

async function videoOk(url: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await timedFetch(url, { method: "GET", headers: { Range: "bytes=0-1023" } }, 10_000);
    const ok = !!r && (r.status === 200 || r.status === 206) && /^video\//i.test(r.headers.get("content-type") ?? "");
    try { await r?.body?.cancel(); } catch { /* ignore */ }
    if (ok) return true;
  }
  return false;
}

const daysSince = (iso: string | null | undefined) => (iso ? (Date.now() - Date.parse(iso)) / 86400_000 : Infinity);

function igGap(row: Row): string | null {
  const ex = (row.extras ?? {}) as { igWidgetOff?: boolean; igOffWhy?: string; igFetch?: { ok?: boolean; why?: string } };
  const link = String(row.config?.igLink ?? "").trim();
  if (ex.igWidgetOff) return `switched off by us (${String(ex.igOffWhy ?? "").trim() || "off-topic feed"})`;
  if (!link) return "no Instagram link from the client";
  if (!usernameFromLink(link)) return "the Instagram link isn't an Instagram profile";
  const why = String(ex.igFetch?.why ?? "");
  if (/restricted|private|no posts returned/i.test(why)) return "profile is private or restricted — ask the client to make it public";
  if (/only \d+ posts? returned/i.test(why)) return "too few posts on the profile (needs 3+)";
  if (ex.igFetch?.ok === false) return `Instagram fetch failed: ${why || "unknown"}`;
  return "not fetched yet";
}

function reviewsGap(row: Row): string | null {
  const ex = (row.extras ?? {}) as { gWidgetOff?: boolean; gFetch?: { ok?: boolean; why?: string } };
  if (ex.gWidgetOff) return "switched off by us";
  const why = String(ex.gFetch?.why ?? "");
  if (/no 4\+ star reviews/i.test(why)) return "no written 4–5★ reviews on Google yet";
  if (/place not found/i.test(why)) return "no Google listing found — ask the client for their Google Business link";
  if (ex.gFetch?.ok === false) return `Google fetch failed: ${why || "unknown"}`;
  if (!ex.gFetch) return "not fetched yet";
  return "no reviews to show";
}

export async function runFunnelHealth(svc: Svc, opts: { dry?: boolean; slug?: string; deadlineMs?: number } = {}) {
  const started = Date.now();
  const deadline = opts.deadlineMs ?? 260_000;
  let q = svc.from("onebox_clients").select("slug, client_name, config, extras, frozen_page").eq("status", "live");
  if (opts.slug) q = q.eq("slug", opts.slug);
  const { data: rows, error } = await q;
  if (error) throw new Error(error.message);
  const clients = ((rows ?? []) as Row[]).filter((r) => (r.extras as { template?: string } | null)?.template !== "b2b" && r.slug !== "demo-v3"); // demo-v3 = our test page (owner, 11/14/2026)

  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const reports: Report[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await svc.from("onebox_render_reports").select("slug, visitor_id, kind, grid_expected, grid_tiles, rev_expected, rev_cards, url, error").gte("created_at", since).range(from, from + 999);
    reports.push(...((data ?? []) as Report[]));
    if (!data || data.length < 1000) break;
  }
  const repBySlug = new Map<string, Report[]>();
  for (const r of reports) repBySlug.set(r.slug, [...(repBySlug.get(r.slug) ?? []), r]);

  type Result = { slug: string; name: string; checked: boolean; gridOk: boolean; reviewsOk: boolean; issues: Issue[]; gaps: GapReason[]; visits: number; noPixel?: boolean };
  const results: Result[] = [];
  const queue = [...clients];
  const worker = async () => {
    for (;;) {
      const c = queue.shift();
      if (!c) return;
      const name = c.client_name || c.slug;
      if (Date.now() - started > deadline) { results.push({ slug: c.slug, name, checked: false, gridOk: false, reviewsOk: false, issues: [], gaps: [], visits: 0 }); continue; }
      const ex = (c.extras ?? {}) as { igWidgetOff?: boolean; igFeed?: IgFeed; igPicks?: IgPicks; igFrozen?: boolean; igSnapshot?: { imgs?: string[] }; gWidgetOff?: boolean; gReviews?: { reviews?: unknown[] }; gFetch?: { at?: string }; igFetch?: { at?: string } };
      /* A frozen funnel shows what was saved at the click, whatever has been
         fetched since: judge the page against that, not the live feed. */
      const frozenCfg = ((c as { frozen_page?: { cfg?: Record<string, string> } | null }).frozen_page)?.cfg;
      const frozenTiles = (): number => {
        const fixed = String(frozenCfg?.igFrozenImgs ?? "").split(",").filter((u) => u.trim()).length;
        if (fixed) return fixed;
        try { return (JSON.parse(frozenCfg?.igFeed || "{}") as { imgs?: string[] }).imgs?.length ?? 0; } catch { return 0; }
      };
      const storedGrid = frozenCfg ? frozenTiles() : ex.igWidgetOff ? 0 : ex.igFrozen && ex.igSnapshot?.imgs?.length ? ex.igSnapshot.imgs.length : ex.igFeed?.imgs?.length ? arrangeFeed(ex.igFeed, ex.igPicks).imgs.length : 0;
      const igExpected = storedGrid >= 3;
      const revExpected = frozenCfg ? !!frozenCfg.gReviews : !ex.gWidgetOff && (ex.gReviews?.reviews?.length ?? 0) > 0;
      const issues: Issue[] = [];
      const gaps: GapReason[] = [];
      if (!igExpected && !frozenCfg) { const g = igGap(c); if (g) gaps.push({ slug: c.slug, name, what: "instagram", why: g }); }
      if (!revExpected && !frozenCfg) { const g = reviewsGap(c); if (g) gaps.push({ slug: c.slug, name, what: "reviews", why: g }); }

      // 1. The page as visitors get it. "ob-warm" is in the funnel route's
      //    bot list, so this visit never mints an A/B assignment row (it
      //    would count as a fake visitor in running page tests).
      const getPage = async (bust: boolean) => {
        const r = await timedFetch(`${BASE}/f/${c.slug}${bust ? `?hc=${Date.now()}` : ""}`, { headers: { "User-Agent": "ob-warm/1 (funnel-health)" } });
        const text = r && r.ok ? await r.text().catch(() => "") : "";
        return { r, text, cfg: text ? servedConfig(text) : null };
      };
      let pg = await getPage(false);
      if (!pg.r || !pg.r.ok || !pg.cfg) { await new Promise((res) => setTimeout(res, 4000)); pg = await getPage(true); }
      const page = pg.r, html = pg.text, cfg = pg.cfg;
      let servedImgs: string[] = [];
      let servedVideos: string[] = [];
      let servedPic = "";
      let servedBare = false;
      let servedReviews = 0;
      if (!page || !page.ok || !cfg || !/\/onebox\.js\?v=/.test(html)) {
        issues.push({ code: "page_down", severity: "high", text: `The funnel page didn't load properly (${page ? `HTTP ${page.status}` : "no response"}${page?.ok && !cfg ? ", no page config" : ""}).`, fix: "Open the funnel link yourself; if it's down, tell Netzah/dev right away — every lead is lost while it's down." });
      } else {
        try {
          const f = cfg.igFeed ? (JSON.parse(cfg.igFeed) as { imgs?: string[]; posts?: { video?: string }[]; profile?: { pic?: string; followers?: number | null; following?: number | null } }) : null;
          servedVideos = (f?.posts ?? []).slice(0, 6).map((p) => p.video ?? "").filter(Boolean);
          servedImgs = String(cfg.igFrozenImgs ?? "").split(",").map((u) => u.trim()).filter(Boolean);
          if (!servedImgs.length) servedImgs = f?.imgs ?? [];
          servedPic = f?.profile?.pic ?? "";
          servedBare = !!f?.profile && (!servedPic || f.profile.followers == null || f.profile.following == null);
        } catch { servedImgs = []; }
        try { servedReviews = cfg.gReviews ? ((JSON.parse(cfg.gReviews) as { reviews?: unknown[] }).reviews?.length ?? 0) : 0; } catch { servedReviews = 0; }
        if (igExpected && servedImgs.length < 3) issues.push({ code: "ig_missing_on_page", severity: "high", text: `We have ${storedGrid} Instagram pictures for this client but the live page shows ${servedImgs.length}.`, fix: "Open the CPD → client → Instagram grid panel and press Refresh from Instagram now; if it still doesn't show, it's a code problem — tell dev." });
        // Owner 11/03/2026: a header with no photo / following looks fake.
        if (igExpected && servedImgs.length >= 3 && servedBare) issues.push({ code: "ig_header_bare", severity: "high", text: "The Instagram header on the page has no profile photo or no followers/following — it looks fake.", fix: "Press Refresh from Instagram now in the CPD Instagram grid panel; if the account was renamed or deleted, get the new handle from the client (or switch the Instagram section off)." });
        if (revExpected && servedReviews === 0) issues.push({ code: "rev_missing_on_page", severity: "high", text: "We have Google reviews for this client but the live page doesn't show them.", fix: "Code or cache problem — tell dev." });
      }

      // 2. Every picture the page points at.
      const urls = [...servedImgs.slice(0, 6), ...(servedPic ? [servedPic] : [])];
      if (urls.length) {
        const oks = await Promise.all(urls.map((u) => imageOk(u)));
        const bad = urls.filter((_, i) => !oks[i]);
        if (bad.length) issues.push({ code: "ig_imgs_broken", severity: "high", text: `${bad.length} of ${urls.length} Instagram pictures on the page don't load — visitors see empty squares.`, fix: "Press Refresh from Instagram now in the CPD Instagram grid panel (re-saves the pictures)." });
      }

      // 2b. Reels on the first six tiles must actually play (a video file, not a 404).
      if (servedVideos.length) {
        const vok = await Promise.all(servedVideos.map((u) => videoOk(u)));
        const vbad = servedVideos.filter((_, i) => !vok[i]);
        if (vbad.length) issues.push({ code: "ig_videos_broken", severity: "high", text: `${vbad.length} of ${servedVideos.length} reels on the page don't play — tapping them shows a black box.`, fix: "Tell dev: the stored reel file is missing; re-run the reel step for this client." });
      }

      // 3. What real visitors' browsers drew in the last 24 h.
      const reps = repBySlug.get(c.slug) ?? [];
      const renders = reps.filter((r) => r.kind === "render");
      const visitors = new Set(renders.map((r) => r.visitor_id)).size;
      const gridRenders = renders.filter((r) => r.grid_expected);
      const gridFails = gridRenders.filter((r) => (r.grid_tiles ?? 0) < 3);
      if (gridRenders.length >= 3 && gridFails.length * 2 >= gridRenders.length) issues.push({ code: "visitors_no_grid", severity: "high", text: `${gridFails.length} of ${gridRenders.length} visitors in the last 24 h did NOT see the Instagram grid.`, fix: "Engine problem — tell dev (the page has the grid but browsers don't draw it)." });
      const revRenders = renders.filter((r) => r.rev_expected);
      const revFails = revRenders.filter((r) => (r.rev_cards ?? 0) === 0);
      if (revRenders.length >= 3 && revFails.length * 2 >= revRenders.length) issues.push({ code: "visitors_no_reviews", severity: "high", text: `${revFails.length} of ${revRenders.length} visitors in the last 24 h did NOT see the Google reviews.`, fix: "Engine problem — tell dev." });
      // A phone on a bad connection drops a picture now and then — only the
      // SAME picture the page still serves failing for 2+ visitors counts.
      const served = new Set(urls);
      const errBy = new Map<string, Set<string>>();
      for (const r of reps) if (r.kind === "imgerr" && r.url && served.has(r.url)) errBy.set(r.url, (errBy.get(r.url) ?? new Set()).add(r.visitor_id));
      const badForVisitors = [...errBy.values()].filter((v) => v.size >= 2);
      if (badForVisitors.length && !issues.some((i) => i.code === "ig_imgs_broken")) {
        const who = new Set(badForVisitors.flatMap((v) => [...v])).size;
        issues.push({ code: "visitors_img_errors", severity: "high", text: `${badForVisitors.length} Instagram picture${badForVisitors.length === 1 ? "" : "s"} failed to load for ${who} visitors in the last 24 h.`, fix: "Press Refresh from Instagram now in the CPD Instagram grid panel." });
      }
      const jsErr = reps.filter((r) => r.kind === "jserr");
      const jsVisitors = new Set(jsErr.map((r) => r.visitor_id)).size;
      if (jsVisitors >= 1) issues.push({ code: "visitors_js_error", severity: jsVisitors >= 2 ? "high" : "medium", text: `Drawing the ${/reviews/.test(jsErr[0]?.error ?? "") ? "Google reviews" : "Instagram grid"} crashed for ${jsVisitors} visitor${jsVisitors === 1 ? "" : "s"}: “${String(jsErr[0]?.error ?? "").slice(0, 120)}”.`, fix: "Code problem — tell dev. The booking step itself keeps working (the widget is skipped)." });

      // 4. The refresh jobs are still running.
      if (igExpected && !frozenCfg && !ex.igFrozen && daysSince(ex.igFetch?.at ?? ex.igFeed?.at) > STALE_DAYS) {
        /* No handle in the Instagram link (Body-Soul-Beautiful, 12/21/2026:
           the field says "Don't add it") → the refresh skips her for good
           and the page keeps the last pictures. Say that, not "job stopped". */
        const igLink = String((c.config as Record<string, string> | null)?.igLink ?? "").trim();
        const noHandle = !usernameFromLink(igLink);
        /* "No Instagram on her page" chosen (owner 12/27/2026): no alert. */
        if (igChoiceOf(igLink, ex as { igChoice?: unknown }) === "yes") issues.push({ code: "ig_stale", severity: "medium",
          text: `The Instagram pictures on the page are ${Math.round(daysSince(ex.igFetch?.at ?? ex.igFeed?.at))} days old (they should refresh every 13). The pictures still show.`,
          fix: noHandle
            ? `The Instagram link on her account says “${igLink.slice(0, 60) || "nothing"}”, not a link, so the refresh skips her. Put her real Instagram link in, or turn her Instagram section off.`
            : "The hourly Instagram refresh job may have stopped — tell dev; Refresh from Instagram now fixes this client meanwhile." });
      }
      if (revExpected && daysSince(ex.gFetch?.at) > STALE_DAYS) issues.push({ code: "rev_stale", severity: "medium", text: `Google reviews haven't refreshed in ${Math.round(daysSince(ex.gFetch?.at))} days (should be every 13).`, fix: "The daily Google reviews job may have stopped — tell dev." });

      /* Refresh is refused on a frozen funnel, so the advice has to say so. */
      if (frozenCfg) for (const i of issues) {
        if (/Refresh from Instagram/.test(i.fix)) i.fix = "This funnel is frozen, so unfreeze it on the Freeze screen first. Then press Refresh from Instagram in the CPD Instagram panel; if it still doesn't show, it's a code problem, tell dev.";
      }

      const pageUp = !issues.some((i) => i.code === "page_down");
      /* Ad tracking code (owner, 12/05/2026): read from the page visitors
         really get, so a pixel saved somewhere the page doesn't read still
         counts as missing. Unknown when the page didn't load. */
      const noPixel = pageUp && cfg ? !String(cfg.metaPixelId ?? "").replace(/\D/g, "") : undefined;
      results.push({
        slug: c.slug, name, checked: true, visits: visitors, noPixel,
        gridOk: pageUp && igExpected && servedImgs.length >= 3 && !issues.some((i) => /^ig_imgs|visitors_no_grid|visitors_img/.test(i.code)),
        reviewsOk: pageUp && revExpected && servedReviews > 0 && !issues.some((i) => i.code === "visitors_no_reviews"),
        issues, gaps,
      });
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  let filed = 0, updated = 0, resolved = 0;
  const checked = results.filter((r) => r.checked);
  /* Fleet guard: if lots of pages fail at once it's one outage (deploy,
     Supabase, Vercel), not 40 separate client problems — one alert. */
  const downSlugs = checked.filter((r) => r.issues.some((i) => i.code === "page_down"));
  const fleetDown = !opts.slug && checked.length >= 10 && downSlugs.length / checked.length > 0.2;
  if (fleetDown) for (const r of downSlugs) r.issues = r.issues.filter((i) => i.code !== "page_down");
  /* The engine stopped reporting entirely (e.g. a broken engine build):
     reports existed before, leads keep coming, but none in 24 h. */
  let engineSilent = false;
  if (!opts.slug && reports.length === 0) {
    const { count: everReported } = await svc.from("onebox_render_reports").select("id", { count: "exact", head: true });
    const { count: leads24 } = await svc.from("onebox_leads").select("id", { count: "exact", head: true }).gte("created_at", since);
    engineSilent = (everReported ?? 0) > 0 && (leads24 ?? 0) >= 50;
  }
  if (!opts.dry) {
    for (const [on, key, title, detail] of [
      [fleetDown, "widgets:fleet-down", `${downSlugs.length} of ${checked.length} funnel pages failed to load`, `The health check couldn't load ${downSlugs.length} funnel pages (e.g. ${downSlugs.slice(0, 5).map((r) => r.name).join(", ")}). That's an outage, not a client problem — check Vercel / Supabase now; every lead is lost while it lasts.`],
      [engineSilent, "widgets:engine-silent", "Funnels stopped reporting what visitors see", "Leads keep coming in, but no funnel has reported what its booking step drew for 24 hours. The funnel engine may be failing in browsers — tell dev now."],
    ] as const) {
      const { data: openFleet } = await svc.from("alerts").select("id").eq("type", "funnel_widgets").eq("source_key", key).eq("status", "open").maybeSingle();
      if (on && !openFleet) { await svc.from("alerts").insert({ type: "funnel_widgets", severity: "high", title, detail, source_key: key, meta: { fleet: true } }); filed++; }
      if (!on && openFleet && !opts.slug) { await svc.from("alerts").update({ status: "resolved", resolved_by: "system (fleet back to normal)", resolved_at: new Date().toISOString() }).eq("id", openFleet.id); resolved++; }
    }
    // Funnels that are no longer live (paused, offboarded, B2B) can't be checked — close their alerts.
    if (!opts.slug) {
      const liveKeys = new Set(clients.map((c) => `widgets:${c.slug}`));
      const { data: openAll } = await svc.from("alerts").select("id, source_key").eq("type", "funnel_widgets").eq("status", "open");
      const gone = (openAll ?? []).filter((a) => !String(a.source_key).startsWith("widgets:fleet") && !String(a.source_key).startsWith("widgets:engine") && !liveKeys.has(String(a.source_key))).map((a) => a.id);
      if (gone.length) { await svc.from("alerts").update({ status: "resolved", resolved_by: "system (funnel no longer live)", resolved_at: new Date().toISOString() }).in("id", gone); resolved += gone.length; }
    }
    const { data: open } = await svc.from("alerts").select("id, source_key, detail").eq("type", "funnel_widgets").eq("status", "open");
    const openByKey = new Map((open ?? []).map((o) => [String(o.source_key), o as { id: string; detail: string | null }]));
    const downSet = new Set(downSlugs.map((r) => r.slug));
    for (const r of checked) {
      // During a fleet outage the per-funnel picture is meaningless — leave those alerts as they are.
      if (fleetDown && downSet.has(r.slug)) continue;
      const key = `widgets:${r.slug}`;
      if (!r.issues.length) {
        const o = openByKey.get(key);
        if (o) {
          await svc.from("alerts").update({ status: "resolved", resolved_by: "system (Instagram grid / Google reviews showing fine again)", resolved_at: new Date().toISOString() }).eq("id", o.id);
          resolved++;
        }
        continue;
      }
      const sev = r.issues.some((i) => i.severity === "high") ? "high" : "medium";
      // Old pictures still show, so that one says "old", not "not working" (owner, 12/21/2026).
      const label = (code: string) => code === "ig_stale" ? "Instagram pictures are old"
        : code.startsWith("rev") || code === "visitors_no_reviews" ? "Google reviews not working"
        : code === "page_down" ? "funnel page not working" : "Instagram grid not working";
      const labels = r.issues.map((i) => label(i.code)).filter((v, i, a) => a.indexOf(v) === i);
      // A broken grid already covers the old pictures.
      const title = `${r.name}: ${(labels.includes("Instagram grid not working") ? labels.filter((l) => l !== "Instagram pictures are old") : labels).join(" + ")}`;
      const detail = r.issues.map((i) => `• ${i.text}\n  What to do: ${i.fix}`).join("\n\n") + `\n\nFunnel: ${BASE}/f/${r.slug}?preview=booking`;
      const meta = { slug: r.slug, business: r.name, codes: r.issues.map((i) => i.code) };
      const o = openByKey.get(key);
      if (o) {
        if ((o.detail ?? "") !== detail) {
          await svc.from("alerts").update({ title: title.slice(0, 300), detail: detail.slice(0, 2000), severity: sev, meta }).eq("id", o.id);
          updated++;
        }
        continue;
      }
      // A muted alert ("don't show again") or one closed by hand in the last
      // day stays quiet — but only for the SAME problems. Anything new
      // (e.g. the page going down) files a fresh alert regardless.
      const { data: twin } = await svc.from("alerts").select("id, muted, resolved_at, resolved_by, meta").eq("type", "funnel_widgets").eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
      const prevCodes = new Set(((twin?.meta as { codes?: string[] } | null)?.codes ?? []));
      const nothingNew = r.issues.every((i) => prevCodes.has(i.code));
      if (twin?.muted && nothingNew) continue;
      if (twin && nothingNew && !/^system/i.test(String(twin.resolved_by ?? "")) && daysSince(twin.resolved_at) < 1) continue;
      const { error: insErr } = await svc.from("alerts").insert({ type: "funnel_widgets", severity: sev, title: title.slice(0, 300), detail: detail.slice(0, 2000), source_key: key, meta });
      if (!insErr) filed++;
    }
  }

  if (!opts.dry) {
    const px = await syncPixelAlerts(svc, checked, clients.map((c) => c.slug), !opts.slug);
    filed += px.filed; resolved += px.resolved;
  }

  const summary = {
    checked: checked.length,
    noPixel: checked.filter((r) => r.noPixel).map((r) => r.slug),
    skipped: results.length - checked.length,
    gridOk: checked.filter((r) => r.gridOk).length,
    reviewsOk: checked.filter((r) => r.reviewsOk).length,
    problems: checked.filter((r) => r.issues.length).length,
    visitReports: reports.length,
  };
  const details = {
    problems: checked.filter((r) => r.issues.length).map((r) => ({ slug: r.slug, name: r.name, issues: r.issues.map((i) => ({ code: i.code, severity: i.severity, text: i.text })) })),
    gaps: checked.flatMap((r) => r.gaps),
  };
  if (!opts.dry && !opts.slug) {
    await svc.from("funnel_health_runs").insert({ checked: summary.checked, grid_ok: summary.gridOk, reviews_ok: summary.reviewsOk, problems: summary.problems, details });
  }
  return { ...summary, fleetDown, engineSilent, filed, updated, resolved, details };
}

/* One "funnel_pixel" alert per live funnel whose page has no Meta pixel
   (owner, 12/05/2026): without it the ads can't learn from sign-ups and
   we can't see which ads bring clients. Closes by itself once the page
   carries a pixel, or when the funnel stops being live. */
async function syncPixelAlerts(
  svc: Svc,
  checked: { slug: string; name: string; noPixel?: boolean }[],
  liveSlugs: string[],
  fullRun: boolean,
): Promise<{ filed: number; resolved: number }> {
  let filed = 0, resolved = 0;
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "funnel_pixel").eq("status", "open");
  const openByKey = new Map((open ?? []).map((o) => [String(o.source_key), String(o.id)]));
  const close = async (id: string, why: string) => {
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${why})`, resolved_at: new Date().toISOString() }).eq("id", id);
    if (!error) resolved++;
  };
  if (fullRun) {
    const live = new Set(liveSlugs.map((s) => `pixel:${s}`));
    for (const [key, id] of openByKey) if (!live.has(key)) await close(id, "funnel no longer live");
  }
  /* What makes this normal (lib/alert-rules): a client still Onboarding (not
     Live on Clients Master) has no ads running yet — the pixel is a later
     setup step (owner 12/11/2026: Julia Aesthetics + Forever Beautiful were
     flagged during setup). Clients Master unreadable → file nothing. */
  let rules: Awaited<ReturnType<typeof loadNormalRules>> | null = null;
  try { rules = await loadNormalRules(svc); } catch { /* rules stays null: no new alerts this run */ }
  for (const r of checked) {
    if (r.noPixel === undefined) continue; // page didn't load — can't tell
    const key = `pixel:${r.slug}`;
    const id = openByKey.get(key);
    if (!r.noPixel) { if (id) await close(id, "tracking code is on the page now"); continue; }
    if (!rules) continue;
    if (rules.isLive(r.name) === false) { if (id) await close(id, "client not Live yet — ads not running"); continue; }
    if (id) continue;
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", "funnel_pixel").eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twin?.muted) continue;
    const { error } = await svc.from("alerts").insert({
      type: "funnel_pixel", severity: "high",
      title: `${r.name}: funnel page has no ad tracking code`,
      detail: `Her booking page has no Meta pixel, so Facebook can't see who signs up from the ads, and we can't see which ads bring clients.\n\nWhat to do: add her Meta pixel in the Funnels tab → her card → Step 1 (or the "OB - Meta Pixel ID" value in her account). This alert closes by itself within 3 hours once the page has it.\n\nFunnel: ${BASE}/f/${r.slug}`,
      source_key: key, meta: { slug: r.slug, business: r.name },
    });
    if (!error) filed++;
  }
  return { filed, resolved };
}
