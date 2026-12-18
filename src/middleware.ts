import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

// book.pmu-care.com serves ONLY funnels, so it gets the short client URLs
// (book.pmu-care.com/<slug>) matching the pmu-care.com/BUSINESSNAME pattern.
// The /f/ namespace still exists everywhere — it's what keeps funnel slugs
// from colliding with dashboard routes on the main deployment domain.
const FUNNEL_HOST = "book.pmu-care.com";
/* The agency's own application funnel gets its own host: the root of
   book.pmubookingsondemand.com IS the pay-per-appointment funnel (slug
   "pps"); /<slug> under it works like book.pmu-care.com. */
const AGENCY_HOST = "book.pmubookingsondemand.com";
const AGENCY_ROOT_SLUG = "pps";
const RESERVED = new Set(["intake", "my-billing", "m", "api", "f", "s", "login", "auth", "deck", "roi-calculator", "sign", "welcome", "manifest.webmanifest"]);

/* This repo is deployed by TWO Vercel projects (pmu-main-dashboard-by-owais
   and …-owais1). Production — tokens, custom domains — is the "1" one; the
   other still fires every cron on the same schedule against the same
   database: on 2026-09-14 it re-ran the subscription charges 15 s after the
   real run with no Square token (401 "could not be authorized").
   Crons are refused on the SECONDARY project only. It is recognised by its
   own identity — the bare project URL, which has no custom domain — never by
   what production is called: the first version of this guard allow-listed
   "…owais1.vercel.app", but VERCEL_PROJECT_PRODUCTION_URL on production is
   the custom domain (book.pmu-care.com), so every cron was skipped for 13 h
   on 2026-09-14/15 (deposits, blasts, subscription retries, alerts, Square
   snapshot, CPL). */
const SECONDARY_PROJECT = "pmu-main-dashboard-by-owais";
function cronOnSecondaryProject(): boolean {
  const prod = (process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "").toLowerCase();
  const dep = (process.env.VERCEL_URL ?? "").toLowerCase();
  return prod === `${SECONDARY_PROJECT}.vercel.app` || dep.startsWith(`${SECONDARY_PROJECT}-`);
}

export async function middleware(request: NextRequest, event: NextFetchEvent) {
  if (request.nextUrl.pathname.startsWith("/api/cron/") && cronOnSecondaryProject()) {
    return NextResponse.json({ skipped: "secondary Vercel project — crons run on production only" });
  }
  const host = (request.headers.get("host") ?? "").toLowerCase();
  if (host === AGENCY_HOST && /^\/?$/.test(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = `/f/${AGENCY_ROOT_SLUG}`;
    return NextResponse.rewrite(url);
  }
  if (host === FUNNEL_HOST || host === AGENCY_HOST) {
    /* AI follow-up payment links: /<slug>/confirm (or /last-step) lands the
       returning lead straight on the deposit step. Rewritten to the funnel
       page with pay=1; the personal ?t= token stays in the BROWSER url only
       (the engine reads it client-side), so the server response stays one
       cacheable entry per slug. */
    /* Preferred link shape ends with the friendly word, token in the
       middle: /<slug>/<contactId>/confirm — reads less spammy in a text
       than a trailing ?t= token (Netzah, 2026-09-18). The token stays in
       the BROWSER url; the engine parses it from the path. */
    const pt = request.nextUrl.pathname.match(/^\/([a-z0-9-]+)\/([A-Za-z0-9]{8,40})\/(confirm|last-step)\/?$/);
    if (pt && !RESERVED.has(pt[1].toLowerCase())) {
      const url = request.nextUrl.clone();
      /* The deposit-reminder EMAIL's button carries ?via=email: it goes
         through a tiny click endpoint first (notes the open, then 302s to
         the clean confirm link) — the only way the test card can tell a
         payment that followed the email from one that would have come
         anyway (11/08/2026). Slug + contact ride request headers: params
         added during a rewrite never reach the handler. The pick-time TEXT
         does the same with ?via=sms, counted on its own (11/21/2026), and
         the "your time has passed" text with ?via=rebook (11/29/2026), and
         the next-day "Still want …?" text with ?via=still (12/05/2026), and
         the survey's "time reply" text with ?via=reply (12/06/2026). */
      const via = request.nextUrl.searchParams.get("via");
      if (via === "email" || via === "sms" || via === "rebook" || via === "still" || via === "reply") {
        url.pathname = via === "reply" ? "/api/onebox/time-reply/click" : via === "still" ? "/api/onebox/still-sms/click" : via === "rebook" ? "/api/onebox/rebook-sms/click" : via === "sms" ? "/api/onebox/pick-sms/click" : "/api/onebox/pick-email/click";
        url.search = "";
        const ch = new Headers(request.headers);
        ch.set("x-ob-slug", pt[1].toLowerCase());
        ch.set("x-ob-contact", pt[2]);
        return NextResponse.rewrite(url, { request: { headers: ch } });
      }
      url.pathname = `/f/${pt[1].toLowerCase()}`;
      url.search = "";
      const th = new Headers(request.headers);
      th.set("x-ob-pay", "1");
      return NextResponse.rewrite(url, { request: { headers: th } });
    }
    /* "Ask for a Google review" text (task #94, 12/18/2026):
       /<slug>/<code>/review notes the open, then opens Google's review window. */
    const rv = request.nextUrl.pathname.match(/^\/([a-z0-9-]+)\/([a-f0-9]{12})\/review\/?$/);
    if (rv && !RESERVED.has(rv[1].toLowerCase())) {
      const url = request.nextUrl.clone();
      url.pathname = "/api/client-app/review-open";
      url.search = "";
      const rh = new Headers(request.headers);
      rh.set("x-ob-slug", rv[1]);
      rh.set("x-ob-code", rv[2]);
      return NextResponse.rewrite(url, { request: { headers: rh } });
    }
    const pm = request.nextUrl.pathname.match(/^\/([a-z0-9-]+)\/(confirm|last-step)\/?$/i);
    if (pm && !RESERVED.has(pm[1].toLowerCase())) {
      const url = request.nextUrl.clone();
      url.pathname = `/f/${pm[1].toLowerCase()}`;
      url.search = "";
      /* Query params ADDED during a rewrite don't reach the route handler
         (only the original request's params survive) — the pay signal rides
         a request header instead, like x-ob-orig-search used to. */
      const ph = new Headers(request.headers);
      ph.set("x-ob-pay", "1");
      return NextResponse.rewrite(url, { request: { headers: ph } });
    }
    const m = request.nextUrl.pathname.match(/^\/([a-z0-9-]+)\/?$/i);
    if (m && !RESERVED.has(m[1].toLowerCase())) {
      const url = request.nextUrl.clone();
      url.pathname = `/f/${m[1].toLowerCase()}`;
      /* Ad clicks carry unique junk params (fbclid & friends), which made
         every paid visit its own CDN cache key — the funnel edge-cache
         missed on exactly the traffic we pay for (594ms vs 240ms TTFB).
         The server only reads ob_e/ob_v (+ the team's thank-you preview
         params); the pixel reads fbclid from the browser URL, which a
         rewrite doesn't touch. Everything else is dropped from the key. */
      const KEEP = new Set(["ob_e", "ob_v", "preview", "name"]);
      for (const k of [...url.searchParams.keys()]) {
        if (!KEEP.has(k)) url.searchParams.delete(k);
      }
      return NextResponse.rewrite(url);
    }
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isAuthRoute = request.nextUrl.pathname.startsWith("/login");
  const isApiRoute = request.nextUrl.pathname.startsWith("/api");
  // The invite/recovery callback must run while the user is still unauthenticated
  // (it's what creates the session), so it can't be gated behind the login redirect.
  const isAuthCallback = request.nextUrl.pathname.startsWith("/auth");
  // PWA metadata (manifest + generated icons) must be reachable before login,
  // so the phone can install the app and show its icon.
  const p = request.nextUrl.pathname;
  const isPublicMeta = p === "/manifest.webmanifest" || p.startsWith("/icon") || p.startsWith("/apple-icon")
    /* Apple Pay domain verification: Apple fetches this anonymously and
       the URL must answer 200 with no redirect. */
    || p.startsWith("/.well-known");
  // One-Box funnel pages are client-facing marketing pages — public by design.
  const isPublicFunnel = p.startsWith("/f/") || p.startsWith("/s/");
  /* The proposal deck is a prospect-facing page we hand out as a link, so it
     and its media must load without a dashboard session. */
  /* The ROI calculator (public/roi-calculator, 11/24/2026) is handed out the
     same way: one static page, no data behind it. */
  const isPublicDeck = p === "/deck" || p.startsWith("/deck/") || p === "/roi-calculator" || p.startsWith("/roi-calculator/");
  // Client info-request forms: the artist opens these from a text, no login.
  const isPublicIntake = p.startsWith("/intake/");
  // Client "My Billing" page: read-only, opened by the client's secret link.
  // Client app (/m/<token>) and the standalone My Billing page: read-only,
  // opened by the client's secret link (demo stage — real sign-in comes next).
  const isPublicBilling = p.startsWith("/my-billing/") || p.startsWith("/m/") || p === "/m"; // "/m" = the client app's sign-in screen
  // E-signature page: the client signs their agreement by its secret link (11/26/2026).
  const isPublicSign = p.startsWith("/sign/");
  // "Add to my calendar" page: the client opens it from the booking text, no login (11/28/2026).
  const isPublicCal = p.startsWith("/cal/");
  // "Directions to the studio" page: opened from the 2-hour reminder text, no login (11/28/2026).
  const isPublicGo = p.startsWith("/go/");
  // Pay-per-appointment onboarding by her personal link (12/10/2026).
  const isPublicWelcome = p.startsWith("/welcome/");

  if (!user && !isAuthRoute && !isApiRoute && !isAuthCallback && !isPublicMeta && !isPublicFunnel && !isPublicDeck && !isPublicIntake && !isPublicBilling && !isPublicSign && !isPublicCal && !isPublicGo && !isPublicWelcome) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (user && isAuthRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/clients";
    return NextResponse.redirect(url);
  }

  // ── Admin activity log ──
  // Every CHANGE a logged-in team member makes goes through a mutating /api
  // call — record who did what, fire-and-forget so requests aren't slowed.
  // Cron/automation calls have no user session and are skipped automatically.
  if (user?.email && isApiRoute && ["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) {
    const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (svcKey) {
      event.waitUntil(
        fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/audit_log`, {
          method: "POST",
          headers: { apikey: svcKey, Authorization: `Bearer ${svcKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
          body: JSON.stringify({
            user_email: user.email,
            method: request.method,
            path: request.nextUrl.pathname,
            query: request.nextUrl.search ? request.nextUrl.search.slice(0, 500) : null,
          }),
        }).catch(() => {})
      );
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    // lead-pixel.js + the onebox engines are loaded by anonymous funnel visitors — they must bypass auth.
    // dialer-autopilot.js is loaded inside GHL by a bookmark (no dashboard cookie there).
    "/((?!_next/static|_next/image|favicon.ico|lead-pixel.js|dialer-autopilot.js|onebox.js|onebox-b2b.js|onebox-frozen/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
