import { surveyWithAreas } from "@/lib/treated-area";
import { igChoiceOf } from "@/lib/ig-choice";
import { recordPageEdit } from "@/lib/account-changes";
import { offerOnly } from "@/lib/offer-text";
import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { refreshOneboxConfig, normalizeElfsight, harvestFirstPixel, setOneboxCustomValues, setDepositFunnelUrl, healFunnelPhotos, classifyPhotos, ONEBOX_EDITABLE_CVS, PERSON_DEDUPE_MS, personKeys } from "@/lib/onebox";
import { addOneboxFunnel, seedSurveyFromAccount } from "@/lib/onebox-add";
import { computeFunnelStats, countHitsBySlug, fetchAllRows, PAGE1_TEST_NAME, type StatsWindow } from "@/lib/onebox-insights";
import { findClientProgram, fetchProgramRows, type ProgramRow } from "@/lib/client-program";
import { warmFunnel } from "@/lib/onebox-warm";
import { startFunnelFill } from "@/lib/onebox-fill";
import { patchExtras } from "@/lib/ig-fetch";
import { startTextTest, checkTextTest, type TextTest, type TextTestState } from "@/lib/golive-text-test";
import { liveFunnelTextCheck } from "@/lib/alerts";
import { cleanTyExtra, type TyExtra } from "@/lib/ty-extra";
import { frozenDrift, type OneboxRow } from "@/lib/onebox-page";
import { listCheckoutTransactions } from "@/lib/fanbasis";
import { isValidHookUrlForLocation, clientHookUrl, buildReplayPayload, replayToClientHook } from "@/lib/payment-router";
import { calendarCheck } from "@/lib/open-times-alert";

// Never serve cached fetches: Supabase rows and GHL availability must be live.
export const fetchCache = "force-no-store";

/* 300 not 120: the warm-after-save pings below run up to ~150s AFTER the
   response via waitUntil, and a slow resync (pixel self-heal probing dead
   pages) can eat ~60s before that — the timer must fit what remains. */
export const maxDuration = 300;

// Funnels tab (admin only): manage the one-box funnels.
//   GET                       → all funnels + lead/booking counts
//   POST {action:"add", slug, locationId, clientName, oldFunnelUrl?}
//   POST {action:"resync", slug}                 (B2C only — B2B has no GHL custom values)
//   POST {action:"extras", slug, fanbasisHtml?, elfsightId?, resultImgs?, metaPixelId?, paymentRouter?, fanbasisHookUrl?}   (the two router fields: admin only)
//   POST {action:"extras", slug, b2bMetaPixelId?, b2bCalendarId?, b2bTag?}   (B2B funnels → extras.b2b)
//   POST {action:"routerTest", slug, email?, name?}  → synthetic payment through the stored hook (admin; clean up the test contact + sheet row after)
//   POST {action:"status", slug, status}         (live | paused)
//   POST {action:"health", slug}                 → live checks for one funnel (B2B: its own list)
//   POST {action:"verifyRedirect", slug, adUrl}  → is the ad link redirecting onto this funnel? (Start Setup step 5)

type Extras = {
  faqs?: { q: string; a: string }[];
  fanbasisHtml?: string;
  elfsightId?: string;
  resultImgs?: string;
  metaPixelId?: string;
  oldFunnelUrl?: string;
  ownerName?: string;
  template?: string;
  /* Start Setup step 5: does the ad link (the GHL funnel URL already
     running in the ads) get a GHL URL Redirect onto this funnel? "yes" =
     redirect SOP + live verification gate Go live; "no" = ads use the
     one-box link directly. redirectVerifiedAt is set by verifyRedirect. */
  adRedirect?: "yes" | "no";
  redirectVerifiedAt?: string;
  /* "Instagram on her page?" (owner 12/27/2026) — lib/ig-choice. Saved only
     when someone clicks; until then worked out from the saved link. */
  igChoice?: "yes" | "no";
  /* Dashboard payment routing (replacing the client's Make route):
     fanbasisHookUrl = the client's own "FanBasis to GHL workflow" inbound
     webhook; paymentRouter "yes" = payments hitting /api/webhooks are
     replayed there. Lives in extras because the CV resync replaces config.
     Both fields are admin-only — a redirected hook would leak payment
     payloads — and the URL must belong to this client's own location. */
  paymentRouter?: "yes" | "no";
  fanbasisHookUrl?: string;
  /* The agency's own B2B funnels: every page setting lives here — the
     funnel route serves extras.b2b as the page config (f/[slug]) and never
     reads GHL custom values for them. */
  b2b?: { variant?: string; tag?: string; calendarId?: string; metaPixelId?: string; fieldMap?: Record<string, string> };
  /* The team's own thank-you touch (lib/ty-extra.ts). */
  tyExtra?: TyExtra;
  /* A second studio on the same GHL account: the first funnel's slug. Its own
     address + lead tag live in extras.address / extras.leadTag (onebox-page). */
  twinOf?: string;
  address?: string;
  leadTag?: string;
};

/* What the B2B page sends on a completed application — mirrors
   sendComplete() in public/onebox-b2b.js, per variant. Each key needs a
   GHL field id in extras.b2b.fieldMap or the answer never reaches a
   contact field (ghl-push skips unmapped keys; most still reach the note). */
const B2B_ANSWER_KEYS: Record<"std" | "pps", string[]> = {
  std: ["area", "spots", "weekly", "start", "exp", "rev", "want", "edge", "utm_ad", "utm_adset"],
  pps: ["area", "exp", "services", "browprice", "browflex", "lipprice", "lipflex", "start", "spots", "weekly", "instagram", "reviews", "edge", "program", "utm_ad", "utm_adset"],
};
// The B2B page's pixel list, parsed exactly as onebox-b2b.js does (comma-separated).
function b2bPixelIds(v: unknown): string[] {
  return String(v ?? "").split(",").map((x) => x.replace(/\D/g, "")).filter((x) => /^\d{8,20}$/.test(x));
}
function b2bSummary(b2b: NonNullable<Extras["b2b"]>) {
  const variant = b2b.variant === "pps" ? "pps" : "std";
  const mapped = Object.keys(b2b.fieldMap ?? {}).filter((k) => (b2b.fieldMap ?? {})[k]);
  return {
    variant,
    tag: String(b2b.tag ?? "").trim(),
    calendarId: String(b2b.calendarId ?? "").trim(),
    pixelIds: b2bPixelIds(b2b.metaPixelId),
    answerKeys: B2B_ANSWER_KEYS[variant],
    unmappedKeys: B2B_ANSWER_KEYS[variant].filter((k) => !mapped.includes(k)),
  };
}

// Public funnel URL on the branded domain (book.pmu-care.com is a
// CNAME onto this same Vercel deployment; middleware rewrites the
// short path to /f/<slug> on that host).
const FUNNEL_ORIGIN = "https://book.pmu-care.com";

function funnelUrl(_req: NextRequest, slug: string): string {
  return `${FUNNEL_ORIGIN}/${slug}`;
}

export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Coaches read the list (their Funnels tab); every change below is still admin-only.
  if (auth.role !== "admin" && auth.role !== "editor" && auth.role !== "media_buyer") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const svc = createServiceClient();

  /* ?stats=7|14 → the always-on performance overview (post-A/B era):
     per live client, funnel-wide numbers for the window — no experiment
     needed. Spend comes from performance_overview (spent7/spent14),
     matched by the pinned Extras owner name, else the client name and
     its distinctive words — the same matching the split tables used. */
  const statsWin = req.nextUrl.searchParams.get("stats");
  if (statsWin === "7" || statsWin === "14" || statsWin === "30" || statsWin === "since") {
    /* The fleet traffic table is admin + media-buyer only (owner, 2026-09-26):
       coaches lost the "One-box performance — all clients" box on the Funnels
       tab, and hiding it in the UI alone would leave every client's visitors,
       leads and spend one hand-typed URL away. Gate the DATA, not the box. */
    if (auth.role !== "admin" && auth.role !== "media_buyer") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const days: StatsWindow = statsWin === "since" ? "since" : (Number(statsWin) as 7 | 14 | 30);
    const stats = await computeFunnelStats(svc, days);
    /* Which clients have a page-1 A/B test right now — the table shows
       its button next to the lead rate. */
    const { data: p1 } = await svc.from("onebox_experiments")
      .select("id, slug, status").eq("name", PAGE1_TEST_NAME).eq("status", "running");
    const page1: Record<string, number> = {};
    for (const e of p1 ?? []) page1[e.slug as string] = e.id as number;
    return NextResponse.json({ window: days, stats, page1 });
  }

  const { data: allRows } = await svc
    .from("onebox_clients")
    .select("slug, location_id, client_name, status, cv_synced_at, config, extras, created_at, frozen_at")
    .order("created_at", { ascending: true });
  /* Coaches and the media buyer see CLIENT (B2C) funnels only — the
     agency's own B2B funnels never leave the server for them (owner,
     2026-09-25; the page used to filter client-side). */
  const rows = auth.role === "admin"
    ? allRows
    : (allRows ?? []).filter((r) => ((r.extras ?? {}) as Extras).template !== "b2b");

  /* Leads are paged and visitors are COUNTED per slug — PostgREST caps
     any plain select at 1,000 rows, which silently froze these counters
     once the fleet outgrew that (see lib/onebox-insights). */
  const [leads, hitCounts, { data: expRows }, { data: programRows }] = await Promise.all([
    fetchAllRows((from, to) =>
      svc.from("onebox_leads").select("id, slug, ghl_status, picked_time_at, answers, created_at, phone, full_name")
        .order("id").range(from, to)),
    countHitsBySlug(svc, (rows ?? []).map((r) => r.slug as string)),
    svc.from("onebox_experiments").select("id, slug, status, created_at").order("created_at", { ascending: false }),
    svc.from("client_program_rows").select("sheet_row, business_name, version, owner_name, client_status"),
  ]);

  /* Which program (V3/V2.3/V1) is each funnel's client on? Same matcher
     and same Clients Master rows as the Clients tab and the funnel page
     itself — see lib/client-program. */
  const findProgram = (clientName: string) => findClientProgram((programRows ?? []) as ProgramRow[], clientName);
  /* One word per card: is a split test live right now? "running" beats
     any number of old paused/ended experiments for the same slug. */
  const abStatus: Record<string, string> = {};
  for (const e of expRows ?? []) {
    if (e.status === "running" || !abStatus[e.slug]) abStatus[e.slug] = e.status as string;
  }
  /* Where does traffic actually go? The splitter uses the NEWEST running
     experiment per slug; with none running it forwards every visitor to
     the one-box funnel. The card also needs the newest experiment that
     still has a real external (original-funnel) side, so "send traffic
     back to the original" is a resume, not a full re-setup — which is why
     variants are fetched for all experiments, not just running ones. */
  const newestRunning: Record<string, number> = {};
  const expsBySlug: Record<string, number[]> = {};
  for (const e of expRows ?? []) {
    if (e.status === "running" && newestRunning[e.slug] === undefined) newestRunning[e.slug] = e.id as number;
    (expsBySlug[e.slug] ??= []).push(e.id as number);
  }
  const trafficByExp: Record<number, { vkey: string; label: string; kind: string; weight: number; target: string | null }[]> = {};
  const expIds = (expRows ?? []).map((e) => e.id as number);
  if (expIds.length) {
    const { data: varRows } = await svc
      .from("onebox_variants")
      .select("experiment_id, vkey, label, kind, weight, target")
      .in("experiment_id", expIds)
      .order("vkey");
    for (const v of varRows ?? []) {
      (trafficByExp[v.experiment_id as number] ??= []).push({
        vkey: v.vkey as string, label: v.label as string, kind: v.kind as string, weight: (v.weight as number) ?? 0,
        target: (v.target as string | null) ?? null,
      });
    }
  }
  /* Reconcile against Fanbasis before counting: a deposit paid outside
     our checkout callback is almost always the AI's SMS follow-up
     converting a picked-no-deposit lead (the Michele/Norma pattern) —
     a different channel, so it must NOT count as a funnel deposit, but
     the team must see the lead as paid. Those leads get the distinct
     status "paid-followup": shown in the lead journey, excluded from
     the card's funnel-native deposit count. */
  const isPaid = (st: string | null) => st === "booked" || st === "paid" || st === "paid-not-booked" || st === "paid-followup";
  await Promise.all((rows ?? []).map(async (r) => {
    const pid = String(((r.config ?? {}) as Record<string, string>).fanbasisProductId ?? "").trim();
    if (!pid) return;
    const unpaid = (leads ?? []).filter((l) => l.slug === r.slug && !isPaid(l.ghl_status as string));
    if (!unpaid.length) return;
    try {
      const txns = await listCheckoutTransactions(pid);
      const paidIds: number[] = [];
      for (const l of unpaid) {
        const em = String(((l.answers ?? {}) as { email?: string }).email ?? "").trim().toLowerCase();
        if (!em) continue;
        const leadMs = new Date(l.created_at as string).getTime() - 3_600_000;
        const hit = txns.some((t) => {
          if (t.email !== em) return false;
          const raw = (t.raw ?? {}) as Record<string, unknown>;
          if (/test/i.test(String(((raw.fan ?? {}) as { name?: string }).name ?? ""))) return false;
          const ms = Date.parse(String(raw.transaction_date ?? raw.created_at ?? ""));
          return Number.isFinite(ms) && ms >= leadMs;
        });
        if (hit) { paidIds.push(l.id as number); l.ghl_status = "paid-followup"; }
      }
      if (paidIds.length) await svc.from("onebox_leads").update({ ghl_status: "paid-followup" }).in("id", paidIds);
    } catch { /* Fanbasis unreachable — count from stored statuses */ }
  }));

  // Funnel-stage counts: booked = picked a date+time (cumulative — every
  // payer picked too); paid = FUNNEL-NATIVE deposits only (statuses our
  // checkout callback sets). "paid-followup" (AI-recovered) counts as
  // picked but never as a funnel deposit.
  const counts: Record<string, { leads: number; booked: number; paid: number; quick: number; budgetYes: number; budgetNo: number; lastLeadAt: string | null }> = {};
  /* Unique clients: same person re-submitting/re-paying within 21 days is
     ONE journey (see personKeys); they count again after 3+ weeks. */
  type CardJourney = { ms: number; booked: boolean; paid: boolean; budget?: "yes" | "no" };
  const cardJourneys = new Map<string, CardJourney>();
  const sortedLeads = [...(leads ?? [])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const l of sortedLeads) {
    const c = (counts[l.slug] ??= { leads: 0, booked: 0, paid: 0, quick: 0, budgetYes: 0, budgetNo: 0, lastLeadAt: null });
    if (!c.lastLeadAt || l.created_at > c.lastLeadAt) c.lastLeadAt = l.created_at;
    const ms = new Date(l.created_at as string).getTime();
    const keys = personKeys(l.full_name as string, ((l.answers ?? {}) as { email?: string }).email, l.phone as string)
      .map((k) => `${l.slug}|${k}`);
    let j: CardJourney | undefined;
    for (const key of keys) {
      const hit = cardJourneys.get(key);
      if (hit && ms - hit.ms < PERSON_DEDUPE_MS) { j = hit; break; }
    }
    const depositPaid = l.ghl_status === "booked" || l.ghl_status === "paid" || l.ghl_status === "paid-not-booked";
    const booked = depositPaid || l.ghl_status === "paid-followup" || !!l.picked_time_at;
    if (!j) { j = { ms, booked: false, paid: false }; c.leads++; }
    /* Our own artist pages: which call she booked, and her last answer to "$20 a day for ads?". */
    const own = (l.answers ?? {}) as { path?: string; budget?: string };
    if (depositPaid && !j.paid && own.path === "Quick Start Call") c.quick++;
    if ((own.budget === "yes" || own.budget === "no") && own.budget !== j.budget) {
      if (j.budget) c[j.budget === "yes" ? "budgetYes" : "budgetNo"]--;
      c[own.budget === "yes" ? "budgetYes" : "budgetNo"]++;
      j.budget = own.budget;
    }
    if (depositPaid && !j.paid) { c.paid++; j.paid = true; }
    if (booked && !j.booked) { c.booked++; j.booked = true; }
    for (const key of keys) cardJourneys.set(key, j);
  }

  const out = (rows ?? []).map((r) => {
    const extras = (r.extras ?? {}) as Extras;
    const config = (r.config ?? {}) as Record<string, string>;
    /* B2B: calendar and pixel are read where the B2B page reads them
       (extras.b2b) — config/extras.metaPixelId never reach that page. */
    const b2b = extras.template === "b2b" ? b2bSummary(extras.b2b ?? {}) : null;
    return {
      slug: r.slug,
      locationId: r.location_id,
      clientName: r.client_name,
      status: r.status,
      cvSyncedAt: r.cv_synced_at,
      frozenAt: r.frozen_at ?? null,
      url: funnelUrl(req, r.slug),
      hasCalendar: b2b ? !!b2b.calendarId : !!config.calendarId,
      hasFanbasis: !!(config.fanbasisProductId || config.fanbasisCode || extras.fanbasisHtml),
      // Our own Instagram feed counts too (owner 10/30/2026: Elfsight is gone,
      // so funnels on the in-house feed showed a false ✗).
      hasWidget: !!(config.igWidget || config.googleWidget || config.elfsightId || extras.elfsightId || config.resultImgs || extras.resultImgs
        || (((extras as Record<string, unknown>).igFeed as { imgs?: unknown[] } | undefined)?.imgs?.length ?? 0) > 0),
      hasPixel: b2b ? b2b.pixelIds.length > 0 : !!((config.metaPixelId || extras.metaPixelId || "").replace(/\D/g, "")),
      pixelId: b2b ? b2b.pixelIds.join(",") : (config.metaPixelId || extras.metaPixelId || "").replace(/\D/g, ""),
      b2b,
      /* B2B has no deposits: "booked" on the lead = the call is in the calendar. */
      calls: b2b ? {
        total: counts[r.slug]?.paid ?? 0, quick: counts[r.slug]?.quick ?? 0,
        budgetYes: counts[r.slug]?.budgetYes ?? 0, budgetNo: counts[r.slug]?.budgetNo ?? 0,
        inForm: (extras.b2b as { bookIn?: string } | undefined)?.bookIn === "1",
      } : null,
      oldFunnelUrl: extras.oldFunnelUrl ?? "",
      adRedirect: extras.adRedirect ?? "",
      igChoice: igChoiceOf(config.igLink, extras),
      igChoiceSaved: extras.igChoice === "yes" || extras.igChoice === "no",
      redirectVerifiedAt: extras.redirectVerifiedAt ?? null,
      lastCheck: (extras as { lastCheck?: unknown }).lastCheck ?? null,
      template: extras.template ?? "",
      tyExtra: extras.tyExtra ?? null,
      cv: Object.fromEntries(Object.keys(ONEBOX_EDITABLE_CVS).map((k) => [k, config[k] ?? ""])),
      visitors: hitCounts[r.slug] ?? 0,
      leads: counts[r.slug]?.leads ?? 0,
      booked: counts[r.slug]?.booked ?? 0,
      paid: counts[r.slug]?.paid ?? 0,
      lastLeadAt: counts[r.slug]?.lastLeadAt ?? null,
      abStatus: abStatus[r.slug] ?? null,
      program: r.slug === "demo-v3" || (extras.template ?? "") === "b2b" ? null : findProgram(String(r.client_name ?? "")),
      traffic: (() => {
        const runId = newestRunning[r.slug];
        if (runId !== undefined) return { expId: runId, status: "running", variants: trafficByExp[runId] ?? [] };
        /* Nothing running: the newest paused test with an external side is
           the one-click path back to the original funnel. Newest-first. */
        const resumable = (expsBySlug[r.slug] ?? []).find((eid) =>
          (trafficByExp[eid] ?? []).some((v) => v.kind === "external" && v.target)
        );
        return resumable !== undefined
          ? { expId: resumable, status: "paused", variants: trafficByExp[resumable] ?? [] }
          : null;
      })(),
    };
  });
  return NextResponse.json({ funnels: out });
}

export async function POST(req: NextRequest) {
  const reqStart = Date.now(); // background fills (lib/onebox-fill.ts) budget the 300 s from here
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  /* Client Success Coaches (role "editor") onboard clients: they may add
     a funnel and save Start Setup (custom values + extras). Everything
     that moves traffic or money stays admin-only. */
  // "status" = the Go live / Pause button: coaches publish their own
  // onboardings without waiting on an admin (Netzah, 2026-09-16).
// "thankyou" = the note / website / picture / video on the thank-you step:
  // coaches do it for their artists without the owner (owner, 11/25/2026).
const COACH_ACTIONS = new Set(["add", "cvs", "extras", "status", "health", "verifyRedirect", "intakeLink", "thankyou"]);
  /* The media buyer updates funnel OFFERS (owner, 2026-09-25) and META
     PIXELS (owner, 2026-10-02): "cvs" restricted to the offer field, and
     "extras" restricted to metaPixelId — both enforced in the handlers
     below. Everything else stays admin/coach territory. */
  const MEDIA_BUYER_ACTIONS = new Set(["cvs", "extras"]);
  if (
    auth.role !== "admin" &&
    !(auth.role === "editor" && COACH_ACTIONS.has(String(body.action ?? ""))) &&
    !(auth.role === "media_buyer" && MEDIA_BUYER_ACTIONS.has(String(body.action ?? "")))
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const svc = createServiceClient();
  const action = String(body.action ?? "");
  const slug = String(body.slug ?? "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

  if (action === "add") {
    const r = await addOneboxFunnel(svc, { slug, locationId: String(body.locationId ?? ""), clientName: String(body.clientName ?? ""), oldFunnelUrl: String(body.oldFunnelUrl ?? "") });
    if ("error" in r) return NextResponse.json({ error: r.error, ...(r.conflict ? { conflict: r.conflict } : {}) }, { status: r.status });
    /* A new funnel fills its Instagram grid and Google reviews by itself
       (lib/onebox-fill.ts) — a draft is not on the scheduled jobs' list. */
    const mediaNote = await startFunnelFill(svc, r.slug, reqStart);
    return NextResponse.json({ ...r, ...(mediaNote ? { mediaNote } : {}) });
  }

  if (!slug) return NextResponse.json({ error: "slug required" }, { status: 400 });
  const { data: row } = await svc.from("onebox_clients").select("*").eq("slug", slug).single();
  if (!row) return NextResponse.json({ error: "unknown slug" }, { status: 404 });
  /* Coaches and the media buyer work on CLIENT (B2C) funnels only — the
     agency's own B2B funnels are admin territory (owner, 2026-09-25). */
  if (auth.role !== "admin" && ((row.extras ?? {}) as Extras).template === "b2b") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const isB2BRow = ((row.extras ?? {}) as Extras).template === "b2b";
  /* B2B funnels are set up in Start Setup (extras.b2b), not in GHL custom
     values: a CV sync would only pull the AGENCY sub-account's own values
     (and its photo/survey self-heals would write into that account), and a
     CV save would overwrite the agency's business name, offer, … */
  if (isB2BRow && (action === "resync" || action === "cvs")) {
    return NextResponse.json({ error: "B2B funnels are configured in Start Setup (saved on the funnel), not in GHL custom values" }, { status: 400 });
  }

  if (action === "resync") {
    const config = await refreshOneboxConfig(svc, slug, row.location_id as string);
    /* Pixel self-heal: harvesting only ran at Add-client, so clients
       added before that automation (or whose harvest failed that day)
       stayed pixel-less forever. Sync now retries it whenever the
       pixel is still missing — same candidates as Add-client. */
    const ex = (row.extras ?? {}) as { metaPixelId?: string; oldFunnelUrl?: string };
    const havePixel = ((config?.metaPixelId || ex.metaPixelId || "").replace(/\D/g, "")).length > 0;
    let pixelNote: string | undefined;
    if (!havePixel) {
      const { id } = await harvestFirstPixel(slug, ex.oldFunnelUrl);
      if (id) {
        /* Merge into the extras as they are NOW: the harvest above can take
           a while, and a background fill (lib/onebox-fill.ts) may have stored
           pictures or reviews since this request read the row. */
        await patchExtras(svc, slug, { metaPixelId: id });
        pixelNote = `pixel found (${id})`;
      } else pixelNote = "pixel still not found on the original pages";
    }
    /* Photo self-heal, same idea: stock snapshot pictures in the photo
       CVs are replaced with the client's own from the original funnel. */
    const oldUrlForPhotos = (ex.oldFunnelUrl ?? "").trim();
    const bookingUrl = oldUrlForPhotos
      ? oldUrlForPhotos.replace(/-survey[a-z0-9-]*\/?$/i, "-booking")
      : `https://pmu-care.com/${slug}-booking`;
    /* A frozen funnel keeps its photos and questions: Sync only refreshes. */
    const frozen = row.frozen_engine != null;
    const healed = frozen ? { config, note: "" } : await healFunnelPhotos(svc, slug, row.location_id as string, bookingUrl, config);
    /* Survey self-heal: a funnel still on the default question set gets
       the account's own services (the seed used to skip single-service
       accounts, so those showed "Lips; Eyebrows" — The Wellness Place). */
    const seeded = frozen ? { config: healed.config, seeded: false, note: "" } : await seedSurveyFromAccount(svc, slug, row.location_id as string, healed.config);
    warmFunnel(slug);
    // A link that just arrived from GHL (or was corrected there) is fetched now, live or draft.
    const mediaNote = await startFunnelFill(svc, slug, reqStart);
    return NextResponse.json({ ok: !!seeded.config, config: seeded.config, pixelNote, photoNote: healed.note || undefined, surveyNote: seeded.seeded ? seeded.note : undefined, mediaNote });
  }

  /* Permanently delete a funnel row (admin only — the general gate above
     already limits non-listed actions to admins). A LIVE funnel is refused:
     ads may still point at it, and pausing first is one click. Leads and
     hits stay for reporting; the config travels back in the response so a
     mistaken delete can be re-created from the toast... or the DB backup. */
  if (action === "remove") {
    if (row.status === "live") {
      return NextResponse.json({ error: "Funnel is LIVE — pause it first, then delete." }, { status: 400 });
    }
    const { error } = await svc.from("onebox_clients").delete().eq("slug", slug);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, removed: slug });
  }

  if (action === "status") {
    const status = body.status === "live" ? "live" : "paused";
    await svc.from("onebox_clients").update({ status, updated_at: new Date().toISOString() }).eq("slug", slug);
    /* Going LIVE on a B2C one-box also points the sub-account's
       deposit-funnel-URL custom value at this client's own funnel
       (book.pmu-care.com/<slug>) — the AI's pay link and the template
       workflows read it, and a stale value sends paid traffic to the old
       GHL funnel (owner rule, 2026-09-23). Never blocks the status flip. */
    let depositUrlNote: string | undefined;
    const isB2BStatus = ((row.extras ?? {}) as Extras).template === "b2b";
    /* A second studio's funnel (extras.twinOf) never takes the account's pay
       link: it stays on the first funnel, which sends her on (paylead goSlug). */
    const isTwin = !!((row.extras ?? {}) as Extras).twinOf;
    if (status === "live" && !isB2BStatus && !isTwin) {
      const url = funnelUrl(req, slug);
      const res = await setDepositFunnelUrl(row.location_id as string, url);
      if (res.ok) {
        depositUrlNote = `Deposit funnel URL → ${url}`;
        const cfg = { ...((row.config ?? {}) as Record<string, string>), depositFunnelUrl: url };
        await svc.from("onebox_clients").update({ config: cfg }).eq("slug", slug);
        warmFunnel(slug);
      } else {
        depositUrlNote = `⚠ Deposit funnel URL not updated (${res.error ?? "GHL error"}) — set it in Start Setup`;
      }
    }
    // Going live with pictures or reviews still missing: fetch now instead of waiting for the hourly / daily job.
    const mediaNote = status === "live" ? await startFunnelFill(svc, slug, reqStart) : undefined;
    await recordPageEdit(svc, { slug, locationId: (row.location_id as string | null) ?? null, who: auth.email ?? auth.role ?? "team", title: status === "live" ? "Page set Live" : "Page paused", items: [{ label: "Page", to: status }] });
    return NextResponse.json({ ok: true, status, depositUrlNote, mediaNote });
  }

  /* Info-request link (owner request 2026-10-07): mint (or reuse) the
     client's unguessable intake token and report how many fields their
     form would currently ask. The public form itself re-checks emptiness
     on every load AND save, so a link handed out weeks ago stays safe. */
  if (action === "intakeLink") {
    const { missingIntakeFields, clientIsV3 } = await import("@/lib/intake");
    const ex = { ...((row.extras ?? {}) as Record<string, unknown>) };
    let intakeToken = String(ex.intakeToken ?? "");
    if (!/^[a-f0-9]{32}$/.test(intakeToken)) {
      intakeToken = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => b.toString(16).padStart(2, "0")).join("");
      ex.intakeToken = intakeToken;
      const { error } = await svc.from("onebox_clients").update({ extras: ex }).eq("slug", slug);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const isV3 = await clientIsV3(svc, String(row.client_name ?? ""));
    const missing = missingIntakeFields((row.config ?? {}) as Record<string, string>, isV3);
    /* Branded link on the booking domain with the client's name in the
       path (owner, 2026-10-07) — the slug is cosmetic, the token alone
       authorizes, and old /intake/<token> links keep working. */
    const url = `${FUNNEL_ORIGIN}/intake/${slug}/${intakeToken}`;
    return NextResponse.json({ ok: true, url, missing: missing.map((m) => m.label) });
  }

  if (action === "thankyou") {
    if (isB2BRow) return NextResponse.json({ error: "B2B funnels have no thank-you step" }, { status: 400 });
    const r = cleanTyExtra(body);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
    const extras = { ...(row.extras as Extras) };
    if (r.value) extras.tyExtra = { ...r.value, by: auth.email ?? auth.role ?? "team", at: new Date().toISOString() };
    else delete extras.tyExtra;
    const { error } = await svc.from("onebox_clients").update({ extras, updated_at: new Date().toISOString() }).eq("slug", slug);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    warmFunnel(slug);
    await recordPageEdit(svc, { slug, locationId: (row.location_id as string | null) ?? null, who: auth.email ?? auth.role ?? "team", title: "Thank-you step changed" });
    return NextResponse.json({ ok: true, tyExtra: extras.tyExtra ?? null });
  }

  if (action === "extras") {
    /* Media buyer: pixel only. A real Meta pixel ID is 15-16 digits; the
       buyer can update it but never blank it, and no other extras key
       (payment hook, Fanbasis block, …) may ride along on her request. */
    if (auth.role === "media_buyer") {
      const allowed = new Set(["action", "slug", "metaPixelId"]);
      if (Object.keys(body).some((k) => !allowed.has(k))) {
        return NextResponse.json({ error: "media buyers can only update the pixel" }, { status: 403 });
      }
      const id = String(body.metaPixelId ?? "").replace(/\D/g, "");
      if (id.length < 10 || id.length > 20) {
        return NextResponse.json({ error: "that doesn't look like a Meta pixel ID (expect 15-16 digits)" }, { status: 400 });
      }
    }
    const extras = { ...(row.extras as Extras) };
    if (body.fanbasisHtml !== undefined) extras.fanbasisHtml = String(body.fanbasisHtml);
    if (body.elfsightId !== undefined) extras.elfsightId = normalizeElfsight(body.elfsightId);
    if (body.resultImgs !== undefined) extras.resultImgs = String(body.resultImgs);
    if (body.metaPixelId !== undefined) extras.metaPixelId = String(body.metaPixelId).replace(/\D/g, "");
    if (body.oldFunnelUrl !== undefined) extras.oldFunnelUrl = String(body.oldFunnelUrl).trim();
    if (body.ownerName !== undefined) extras.ownerName = String(body.ownerName).trim();
    if (body.adRedirect !== undefined) {
      const v = String(body.adRedirect);
      if (v === "yes" || v === "no") extras.adRedirect = v; else delete extras.adRedirect;
    }
    if (body.igChoice !== undefined) {
      const v = String(body.igChoice);
      if (v === "yes" || v === "no") extras.igChoice = v; else delete extras.igChoice;
    }
    /* B2B Start Setup: the page reads pixel, calendar and tag from
       extras.b2b (admin only — B2B rows 403 everyone else above). Blank
       values are refused: no calendar takes the booking step down, and
       the agency's GHL workflows trigger on the tag. */
    if (isB2BRow && (body.b2bMetaPixelId !== undefined || body.b2bCalendarId !== undefined || body.b2bTag !== undefined)) {
      const b2b = { ...(extras.b2b ?? {}) };
      if (body.b2bMetaPixelId !== undefined) {
        const ids = b2bPixelIds(body.b2bMetaPixelId);
        if (!ids.length) return NextResponse.json({ error: "enter at least one Meta pixel ID (digits; several separated by commas)" }, { status: 400 });
        b2b.metaPixelId = ids.join(",");
      }
      if (body.b2bCalendarId !== undefined) {
        const c = String(body.b2bCalendarId).trim();
        if (!/^[A-Za-z0-9]{10,40}$/.test(c)) return NextResponse.json({ error: "that doesn't look like a GHL calendar ID" }, { status: 400 });
        b2b.calendarId = c;
      }
      if (body.b2bTag !== undefined) {
        const t = String(body.b2bTag).trim().toLowerCase().slice(0, 60);
        if (!t) return NextResponse.json({ error: "the survey tag can't be empty — the GHL workflows trigger on it" }, { status: 400 });
        b2b.tag = t;
      }
      extras.b2b = b2b;
    }
    if (body.paymentRouter !== undefined || body.fanbasisHookUrl !== undefined) {
      // Admin only: pointing the hook elsewhere would ship every payment
      // payload (name, email, amount) to whatever URL was stored.
      if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden (admin only)" }, { status: 403 });
      if (body.paymentRouter !== undefined) {
        const v = String(body.paymentRouter);
        if (v === "yes" || v === "no") extras.paymentRouter = v; else delete extras.paymentRouter;
      }
      if (body.fanbasisHookUrl !== undefined) {
        const u = String(body.fanbasisHookUrl).trim();
        if (u === "") {
          delete extras.fanbasisHookUrl;
        } else if (isValidHookUrlForLocation(u, String(row.location_id ?? ""))) {
          extras.fanbasisHookUrl = u;
        } else {
          // A bad or wrong-account URL silently stored would misroute a real payment.
          return NextResponse.json({ error: "fanbasisHookUrl must be a leadconnectorhq.com/hooks/ URL for THIS client's location id" }, { status: 400 });
        }
      }
    }
    await svc.from("onebox_clients").update({ extras, updated_at: new Date().toISOString() }).eq("slug", slug);
    warmFunnel(slug);
    await recordPageEdit(svc, { slug, locationId: (row.location_id as string | null) ?? null, who: auth.email ?? auth.role ?? "team", title: "Page settings saved",
      items: Object.keys(body).filter((k) => k !== "action" && k !== "slug").slice(0, 20).map((k) => ({ label: k })) });
    return NextResponse.json({ ok: true, elfsightId: extras.elfsightId ?? "" });
  }

  if (action === "routerTest") {
    /* Admin-only smoke test for dashboard payment routing: sends a synthetic
       test payment through the client's stored hook URL, proving the URL and
       the account's "FanBasis to GHL workflow" work before the router is
       enabled. NOTE: this creates a real test contact on the account and the
       workflow's downstream webhook writes a deposit-sheet row — delete the
       contact and VOID the sheet row after verifying. */
    const hookUrl = clientHookUrl(row.config as Record<string, unknown>, row.extras as Record<string, unknown>);
    if (!isValidHookUrlForLocation(hookUrl, String(row.location_id ?? ""))) {
      return NextResponse.json({ error: "Paste the Fanbasis Webhook URL (Start Setup) or set extras.fanbasisHookUrl first — must be this client's own location" }, { status: 400 });
    }
    const pid = String(((row.config ?? {}) as Record<string, string>).fanbasisProductId ?? "").trim();
    const payload = buildReplayPayload({
      email: String(body.email ?? "router.test.pmu@example.com"),
      name: String(body.name ?? "Router Test"),
      fanbasis_payment_id: `ROUTER-TEST-${Date.now()}`,
      fanbasis_product: pid || "router-test",
      fanbasis_total_price: "1",
    });
    const sent = await replayToClientHook(hookUrl, payload);
    return NextResponse.json({ ok: sent.ok, note: sent.note, payloadSent: payload });
  }

  if (action === "cvs") {
    // Write the submitted values straight into the sub-account's custom
    // values, then resync so the funnel reflects them immediately.
    let values: Record<string, unknown> = {};
    try { values = JSON.parse(String(body.values ?? "{}")); } catch { /* empty */ }
    // The media buyer may change the offer and nothing else.
    if (auth.role === "media_buyer") {
      values = "offer" in values ? { offer: values.offer } : {};
      if (!Object.keys(values).length) return NextResponse.json({ error: "media buyers can only update the offer" }, { status: 403 });
    }
    /* `edited` = the keys actually typed in this save. The rest are values
       re-sent so GHL matches the funnel; they update an existing custom
       value but never create a new one (a fresh one gets a key nothing reads). */
    let edited: string[] | null = null;
    try { const e = JSON.parse(String(body.edited ?? "null")); if (Array.isArray(e)) edited = e.map(String); } catch { /* old client: all edited */ }
    /* `defaults` = keys the form filled in by itself (nobody typed them).
       They are written only where GHL holds nothing yet. */
    let defaults: string[] = [];
    try { const d = JSON.parse(String(body.defaults ?? "[]")); if (Array.isArray(d)) defaults = d.map(String); } catch { /* none */ }
    const entries: { name: string; value: string; noCreate?: boolean; onlyIfEmpty?: boolean }[] = [];
    for (const [key, cvName] of Object.entries(ONEBOX_EDITABLE_CVS)) {
      if (key in values && typeof values[key] === "string") {
        /* The survey's "Which area" answers are saved as body areas, never
           brow styles (lib/treated-area) — the lead's pick is texted back to
           her; the offer is saved without a "(Best for …)" note (lib/offer-text). */
        const typed = (values[key] as string).trim().slice(0, 2000);
        entries.push({ name: cvName, value: key === "surveyRaw" ? surveyWithAreas(typed) : key === "offer" ? offerOnly(typed) : typed, ...(edited && !edited.includes(key) ? { noCreate: true } : {}), ...(defaults.includes(key) ? { onlyIfEmpty: true } : {}) });
      }
    }
    if (!entries.length) return NextResponse.json({ error: "no values" }, { status: 400 });
    const res = await setOneboxCustomValues(row.location_id as string, entries);
    if (res.error) return NextResponse.json({ error: `GHL write failed (${res.error})` }, { status: 502 });
    /* Write-through instead of read-after-write: GHL's custom-values list
       can lag a just-made write, so an immediate resync sometimes came
       back with the OLD values and clobbered the stored config — the
       Values panel then reopened empty even though GHL saved fine
       (Netzah hit this repeatedly with the IG-widget link). What GHL
       just accepted IS the truth; merge it in ourselves and let the
       regular 5-minute resync reconcile once their list catches up. */
    const writtenNames = new Set(res.written);
    /* Re-read with the just-written values merged over GHL's (lagging)
       list, so aggregated fields (resultCvImgs / studioCvImgs from the
       photo slots) are rebuilt in the same request. */
    const justWritten = Object.fromEntries(entries.filter((e) => writtenNames.has(e.name)).map((e) => [e.name, e.value]));
    const cfg = (await refreshOneboxConfig(svc, slug, row.location_id as string, justWritten)) ?? { ...((row.config ?? {}) as Record<string, string>), ...Object.fromEntries(Object.entries(ONEBOX_EDITABLE_CVS).filter(([, n]) => n in justWritten).map(([k, n]) => [k, justWritten[n]])) };
    const failed = entries.filter((e) => !writtenNames.has(e.name) && !e.noCreate && !e.onlyIfEmpty).map((e) => e.name);
    warmFunnel(slug);
    /* Only what really stays behind on a frozen page gets the warning: the
       deposit, calendar and checkout are live, so those saves are just saved. */
    const held = row.frozen_engine != null ? frozenDrift({ ...row, config: cfg } as OneboxRow) : [];
    // An Instagram or Google link saved just now is fetched now (lib/onebox-fill.ts).
    const mediaNote = await startFunnelFill(svc, slug, reqStart);
    {
      const before = (row.config ?? {}) as Record<string, string>;
      const typed = Object.keys(ONEBOX_EDITABLE_CVS).filter((k) => entries.some((e) => e.name === ONEBOX_EDITABLE_CVS[k] && writtenNames.has(e.name)) && (!edited || edited.includes(k)));
      await recordPageEdit(svc, { slug, locationId: (row.location_id as string | null) ?? null, who: auth.email ?? auth.role ?? "team", title: "Page values saved",
        items: typed.slice(0, 30).map((k) => ({ label: k, from: String(before[k] ?? "").slice(0, 80), to: String((cfg as Record<string, string>)[k] ?? "").slice(0, 80) })) });
    }
    return NextResponse.json({
      ok: true, written: res.written.length, failed, config: cfg, mediaNote,
      frozenNote: held.length
        ? `Saved in GHL. This funnel is frozen, so its page keeps the old ${held.map((d) => d.label.toLowerCase()).join(", ")}. ${auth.role === "admin" ? "You can" : "An admin can"} take the new values on the Freeze screen.`
        : undefined,
    });
  }

  /* Start Setup step 5 — live check that the ad link now lands on this
     funnel. Only the ad URL's redirect header is inspected (redirect:
     manual), so a still-draft funnel doesn't fail it: the point is to
     confirm the GHL redirect BEFORE Go live, exactly in the SOP order.
     The renamed original (…-old) is checked too, as information only —
     it is the rollback, not a requirement. On success the ad URL and the
     verification time are stored on the funnel so the card shows it. */
  if (action === "verifyRedirect") {
    const adUrlRaw = String(body.adUrl ?? "").trim();
    let au: URL;
    try { au = new URL(adUrlRaw); } catch { return NextResponse.json({ error: "the ad link is not a valid URL" }, { status: 400 }); }
    au.search = ""; au.hash = "";
    au.pathname = au.pathname.replace(/\/+$/, "");
    /* The redirect target is the splitter (/s/<slug>): with no test running
       it is simply the funnel, and a later split test needs no redirect
       change. The plain and /f/ paths are accepted too. */
    const target = `${FUNNEL_ORIGIN}/s/${slug}`;
    const okPaths = new Set([`/${slug}`, `/s/${slug}`, `/f/${slug}`]);
    const landsHere = (loc: string): boolean => {
      try {
        const lu = new URL(loc, au.toString());
        const path = lu.pathname.replace(/\/+$/, "");
        return lu.hostname === new URL(target).hostname && okPaths.has(path);
      } catch { return false; }
    };
    let redirectLive = false, redirectNote = "", landsOn = "";
    try {
      const r = await fetch(au.toString(), { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(12000) });
      const loc = r.headers.get("location") ?? "";
      landsOn = loc;
      if (r.status >= 300 && r.status < 400 && landsHere(loc)) redirectLive = true;
      else if (r.status >= 300 && r.status < 400) redirectNote = `the ad link redirects to ${loc.slice(0, 120)} — expected ${target}`;
      else if (r.status === 404) redirectNote = "the ad link is a dead 404 right now — ad clicks are being wasted; create the URL Redirect";
      else redirectNote = "no redirect yet — the ad link still opens the GHL page directly";
    } catch { redirectNote = "could not reach the ad link — try again"; }

    const ou = new URL(au.toString());
    ou.pathname = ou.pathname + "-old";
    let originalKept = false, originalNote = "";
    try {
      const r = await fetch(ou.toString(), { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (r.ok && !/book\.pmu-care\.com|\/s\/|\/f\//.test(r.url)) { originalKept = true; originalNote = `original page kept at ${ou.pathname} (rollback ready)`; }
      else if (r.ok) originalNote = `${ou.pathname} also redirects here — the original page was not renamed, fine but no rollback copy`;
      else originalNote = `no page at ${ou.pathname} — the original page was not renamed to -old (optional: keeps a rollback copy)`;
    } catch { originalNote = "could not check the -old page"; }

    let pixelNote: string | undefined;
    if (redirectLive) {
      /* Only this action's keys, merged into the extras as they are when it
         writes: the checks above take seconds, and a background fill (lib/
         onebox-fill.ts) may have stored pictures or reviews meanwhile. */
      const known = (row.extras ?? {}) as Extras;
      const extras: Partial<Extras> & Record<string, unknown> = { oldFunnelUrl: au.toString(), adRedirect: "yes", redirectVerifiedAt: new Date().toISOString() };
      /* This is often the first moment the funnel learns the client's REAL
         GHL URL — Add client runs without it and its slug guesses miss any
         path that differs from the slug (GlamourEyes, Skinsation, custom
         domains…: all left pixel-less, 2026-09-29). Harvest now, -old page
         first, whenever the pixel is still missing. */
      const cfgPixel = String(((row.config ?? {}) as Record<string, string>).metaPixelId ?? "");
      if (!isB2BRow && !(cfgPixel || known.metaPixelId || "").replace(/\D/g, "")) {
        const h = await harvestFirstPixel(slug, au.toString());
        if (h.id) { extras.metaPixelId = h.id; pixelNote = `Meta pixel ${h.id} picked up from the original page`; }
        else pixelNote = "no Meta pixel found on the original pages — pick one in Step 1";
      }
      await patchExtras(svc, slug, extras);
      await svc.from("onebox_clients").update({ updated_at: new Date().toISOString() }).eq("slug", slug);
    }
    return NextResponse.json({
      ok: redirectLive, adUrl: au.toString(), target, landsOn, pixelNote,
      checks: { redirectLive, redirectNote, originalKept, originalNote },
    });
  }

  /* B2B verification: no program, deposit, Commas, client photos or GHL
     custom values — the checks follow what the B2B page and its routes
     actually use: the page, the discovery calendar, the pixel(s) the
     page fires PageView on, the survey tag, the answer→field map. Lead
     and Schedule are NOT fired by the page or by our server for B2B
     (submit/book skip CAPI; the agency's GHL workflows send them), so
     they are listed as manual checks rather than shown green. */
  if (action === "health" && isB2BRow) {
    const b = b2bSummary(((row.extras ?? {}) as Extras).b2b ?? {});
    const checks: { name: string; ok: boolean; note: string; manual?: boolean }[] = [];
    let html = "";
    try {
      const r = await fetch(funnelUrl(req, slug), { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (r.ok) html = await r.text();
    } catch { /* stays empty */ }
    const pageOk = html.includes("onebox-root");
    checks.push({ name: "Funnel page loads", ok: pageOk, note: pageOk ? "200 OK" : "page failed to load" });

    let slotsOk = false, slotNote = "";
    if (b.calendarId) {
      try {
        const start = Date.now(), end = start + 21 * 86400000;
        const r = await fetch(`${req.nextUrl.origin}/api/onebox/slots?slug=${slug}&start=${start}&end=${end}`, { signal: AbortSignal.timeout(20000) });
        const j = (await r.json()) as { ok?: boolean; dates?: Record<string, string[]> };
        const days = Object.keys(j.dates ?? {}).length;
        slotsOk = !!j.ok && days > 0;
        slotNote = slotsOk ? `${days} days with open times (calendar ${b.calendarId})` : `no available slots returned (calendar ${b.calendarId})`;
      } catch { slotNote = "availability check failed"; }
    } else slotNote = "no discovery-call calendar set";
    checks.push({ name: "Calendar availability", ok: slotsOk, note: slotNote });

    // Checked against the live page too: a stale CDN copy would fire the old list.
    const missingOnPage = b.pixelIds.filter((id) => !html.includes(id));
    checks.push({
      name: "Meta pixel — PageView (fired by the page)",
      ok: b.pixelIds.length > 0 && pageOk && missingOnPage.length === 0,
      note: !b.pixelIds.length ? "no pixel set"
        : missingOnPage.length && pageOk ? `${b.pixelIds.join(", ")} set, but the live page doesn't carry ${missingOnPage.join(", ")} yet (cache — re-check in ~2 min)`
        : `PageView on ${b.pixelIds.join(" + ")}`,
    });
    checks.push({
      name: "GHL survey tag",
      ok: !!b.tag,
      note: b.tag ? `leads are tagged "${b.tag}" — the agency's GHL workflows trigger on it` : `no tag set — leads get the fallback "b2b-onebox-survey"`,
    });
    checks.push({
      name: "Answers → GHL fields",
      ok: b.unmappedKeys.length === 0,
      note: b.unmappedKeys.length
        ? `${b.answerKeys.length - b.unmappedKeys.length} of ${b.answerKeys.length} mapped — no field for: ${b.unmappedKeys.join(", ")}`
        : `all ${b.answerKeys.length} answers mapped`,
    });
    const tag = b.tag || "b2b-onebox-survey";
    checks.push({
      name: "Lead event", ok: false, manual: true,
      note: `not fired by the page or our server — the agency's GHL workflow on tag "${tag}" sends it; confirm in Meta Events Manager`,
    });
    checks.push({
      name: "Schedule event", ok: false, manual: true,
      note: `not fired by the page or our server — the agency's GHL appointment workflow on calendar ${b.calendarId || "(none)"} sends it; confirm in Meta Events Manager`,
    });
    return NextResponse.json({ ok: checks.every((c) => c.manual || c.ok), checks });
  }

  if (action === "health") {
    /* A stale copy of the GHL values would fail "GHL content sync" and block
       going live for no real reason: pull them fresh first. */
    let syncedAt = row.cv_synced_at as string | null;
    let config = (row.config ?? {}) as Record<string, string>;
    if (!syncedAt || Date.now() - new Date(syncedAt).getTime() >= 30 * 60000) {
      const fresh = await refreshOneboxConfig(svc, slug, row.location_id as string);
      if (fresh) { config = fresh as Record<string, string>; syncedAt = new Date().toISOString(); }
    }
    const extras = (row.extras ?? {}) as Extras;
    const checks: { name: string; ok: boolean; note: string; pending?: boolean; soft?: boolean }[] = [];
    /* V1 has no deposit checkout, so no Commas product is expected. Same
       version source as the card's program chip. (Photos apply to V1 too
       since 12/05/2026 — see "Photos or Instagram" below.) */
    const program = findClientProgram(await fetchProgramRows(svc), String(row.client_name ?? ""));
    const isV1Client = /v1/i.test(program?.version ?? "");

    // page serves
    let pageOk = false;
    try {
      const r = await fetch(funnelUrl(req, slug), { signal: AbortSignal.timeout(15000) });
      pageOk = r.ok && (await r.text()).includes("onebox-root");
    } catch { /* stays false */ }
    checks.push({ name: "Funnel page loads", ok: pageOk, note: pageOk ? "200 OK" : row.status === "draft" ? "status is draft" : "page failed to load" });

    // availability
    let slotsOk = false, slotNote = "";
    /* V1 funnels end at the thank-you page — no booking step — so the
       calendar doesn't matter there (owner, 12/05/2026: Body Contouring,
       Daisi, OC Irvine were wrongly ✗). */
    let calSoft = false;
    if (isV1Client) { slotsOk = true; slotNote = "V1 — no booking step on the page, calendar not needed"; }
    else if (config.calendarId) {
      try {
        const start = Date.now(), end = start + 21 * 86400000;
        const r = await fetch(`${req.nextUrl.origin}/api/onebox/slots?slug=${slug}&start=${start}&end=${end}`, { signal: AbortSignal.timeout(20000) });
        const j = (await r.json()) as { ok?: boolean; dates?: Record<string, string[]> };
        if (!j.ok) slotNote = "no available slots returned";
        else {
          /* Few open days = red too (owner yes 12/21/2026): none in the next
             4 days, or fewer than 5 days open in 3 weeks. Shown red, but it
             doesn't hold back going live (soft) — the artist opens days. */
          const c = calendarCheck(j.dates ?? {}, start);
          slotsOk = c.ok; slotNote = c.note;
          if (!c.ok && Object.keys(j.dates ?? {}).length > 0) calSoft = true;
        }
      } catch { slotNote = "availability check failed"; }
    } else slotNote = "no calendar id in custom values";
    checks.push({ name: "Calendar availability", ok: slotsOk, note: slotNote, ...(calSoft ? { soft: true } : {}) });

    const fbPid = (config.fanbasisProductId || "").trim();
    const fbCode = (config.fanbasisCode || "").trim() || extras.fanbasisHtml || "";
    if (!isV1Client) checks.push({
      name: "Commas checkout",
      ok: !!(fbPid || fbCode),
      note: fbPid ? `product ${fbPid} (custom value)` : fbCode ? `${fbCode.length} chars` : "add 'CC - Fanbasis Product ID' custom value",
    });
    const pixel = (config.metaPixelId || extras.metaPixelId || "").replace(/\D/g, "");
    checks.push({ name: "Meta pixel", ok: !!pixel, note: pixel ? `pixel ${pixel}` : "no pixel — harvest or set OB - Meta Pixel ID" });
    /* Proof on the page (owner rule, 12/05/2026 — replaces 09/30): every
       version, V1 too, needs at least 3 of the client's OWN before/after
       pictures OR her Instagram feed on the page — either one, or both.
       Stock template pictures no longer count. The Instagram that counts is
       the one the page really shows: our own feed (Elfsight ids are no
       longer sent to the page, 10/26/2026), not switched off. */
    const [baKinds, stKinds] = await Promise.all([
      classifyPhotos(config.resultCvImgs || config.resultImgs || extras.resultImgs),
      classifyPhotos(config.studioCvImgs || config.studioImgs),
    ]);
    const describe = (label: string, kinds: { kind: string }[]) => {
      if (!kinds.length) return `${label}: none`;
      const stock = kinds.filter((k) => k.kind === "stock").length, broken = kinds.filter((k) => k.kind === "broken").length;
      if (!stock && !broken) return `${label}: ${kinds.length} own`;
      return `${label}: ${kinds.length}${stock ? ` (${stock} stock)` : ""}${broken ? ` (${broken} broken)` : ""}`;
    };
    const baOwn = baKinds.filter((k) => k.kind === "own").length;
    const ex = extras as Record<string, unknown> & { photosOkByOwner?: string; igWidgetOff?: boolean; igFeed?: { imgs?: unknown[] }; igFrozen?: boolean; igSnapshot?: { imgs?: unknown[] } };
    const igShown = !ex.igWidgetOff && ((ex.igFeed?.imgs?.length ?? 0) > 0 || (!!ex.igFrozen && (ex.igSnapshot?.imgs?.length ?? 0) > 0));
    /* Owner looked at the page and said the pictures are fine as they are
       (12/05/2026, 17 studios) — her OK stands over the rule. */
    const ownerOk = typeof ex.photosOkByOwner === "string" && !!ex.photosOkByOwner;
    const proofOk = igShown || baOwn >= 3 || ownerOk;
    checks.push({
      name: "Photos or Instagram",
      ok: proofOk,
      note: ownerOk && !(igShown || baOwn >= 3) ? `pictures approved by the owner (${String(ex.photosOkByOwner).slice(0, 10)})`
        : proofOk
        ? `${igShown ? "Instagram feed shown" : "no Instagram feed"} · ${describe("before/after", baKinds)} · ${describe("studio", stKinds)}`
        : `no Instagram feed and only ${baOwn} of her own before/after picture${baOwn === 1 ? "" : "s"} — add 3 of her own before/after pictures or her Instagram`,
    });
    // Which required values are still empty on the account.
    const requiredCfg: [string, string][] = [
      ["biz", "Business Name"], ["phone", "CC - Business Phone Number"],
      ["address", "CC - Full Business Address"], ["offer", "CC - Offer"],
      ...(isV1Client ? [] : [
        ["calendarId", "CC - Permanent Makeup Transformation Calendar ID🔵"] as [string, string],
        ["fanbasisProductId", "CC - Fanbasis Product ID"] as [string, string],
      ]),
    ];
    const missingCvs = requiredCfg.filter(([k]) => !(config[k] ?? "").trim()).map(([, n]) => n);
    checks.push({
      name: "Custom values",
      ok: missingCvs.length === 0,
      note: missingCvs.length ? `empty or missing: ${missingCvs.join(", ")}` : "all required values filled",
    });
    const syncAge = syncedAt ? Date.now() - new Date(syncedAt).getTime() : Infinity;
    checks.push({ name: "GHL content sync", ok: syncAge < 30 * 60000, note: syncedAt ? `synced ${Math.round(syncAge / 60000)}m ago` : "could not read the GHL values" });

    /* The ads land here (Step 5): either the old GHL ad link was redirected
       and verified, or the team chose to put this link in the ads directly. */
    let adOk = extras.adRedirect === "no" || (extras.adRedirect === "yes" && !!extras.redirectVerifiedAt);
    /* Funnels that went live before Step 5 existed never saved a choice.
       Real sign-ups in the last 14 days prove the ads reach the page. */
    let adProof = "";
    if (!adOk && !extras.adRedirect && row.status === "live") {
      const { count } = await svc.from("onebox_leads").select("id", { count: "exact", head: true })
        .eq("slug", slug).gte("created_at", new Date(Date.now() - 14 * 86400000).toISOString());
      if ((count ?? 0) > 0) { adOk = true; adProof = `${count} sign-up${count === 1 ? "" : "s"} in the last 14 days — traffic is arriving`; }
    }
    checks.push({
      name: "Ad link",
      ok: adOk,
      note: adProof ? adProof
        : extras.adRedirect === "no" ? "ads use this funnel's link directly"
        : adOk ? "old ad link redirects here (verified)"
        : extras.adRedirect === "yes" ? "redirect not verified yet — finish Step 5" : "choose in Step 5: redirect the old ad link, or use this link in the ads",
    });

    /* Welcome text (owner, 12/04/2026 — Daisi): a test lead must get the
       first text. Runs last; lib/golive-text-test.ts. */
    const surveyTag = "onebox-survey";
    const prev = (extras as { textTest?: TextTest }).textTest;
    const samePrev = !!prev && prev.locationId === row.location_id;
    if (row.status === "live") {
      /* Already live: no test lead (it would text the artist about a fake
         lead on every check), and an old test pass proves nothing about
         today. Its last real leads are read instead (owner, 12/05/2026 —
         this used to pass without looking). */
      const lt = await liveFunnelTextCheck(svc, slug, String(row.location_id));
      const testPass = samePrev && prev?.passedAt ? ` (test lead got the welcome text on ${new Date(prev.passedAt).toLocaleDateString("en-US", { timeZone: "America/New_York" })})` : "";
      checks.push({ name: "Welcome text", ok: lt.ok, note: /no real leads/.test(lt.note) ? lt.note + testPass : lt.note });
      const allOkLive = checks.every((c) => c.ok || c.soft);
      await patchExtras(svc, slug, { lastCheck: { at: new Date().toISOString(), ok: allOkLive, checks } });
      return NextResponse.json({ ok: allOkLive, checks });
    }
    let tt: TextTestState = samePrev
      ? await checkTextTest(prev)
      : await startTextTest(String(row.location_id), surveyTag);
    let ttNote = tt.note;
    if (tt.state === "failed" && tt.test && !tt.test.passedAt && samePrev) {
      /* Timed out: send a fresh test lead now, so the next check (after the
         fix) reads a new result instead of the old failure. */
      const again = await startTextTest(String(row.location_id), surveyTag);
      if (again.state !== "failed") { ttNote = `${tt.note} (a new test lead was sent just now)`; tt = { ...tt, test: again.test }; }
    }
    if (tt.test) await patchExtras(svc, slug, { textTest: tt.test });
    checks.push({ name: "Welcome text", ok: tt.state === "passed", note: ttNote, ...(tt.state === "waiting" ? { pending: true } : {}) });

    const allOk = checks.every((c) => c.ok || c.soft);
    await patchExtras(svc, slug, { lastCheck: { at: new Date().toISOString(), ok: allOk, checks } });
    return NextResponse.json({ ok: allOk, checks });
  }

  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
