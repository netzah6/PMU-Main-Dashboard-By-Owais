/* One-Box Funnel engine — survey → booking → deposit in a single card.
 *
 * Served from the dashboard (like lead-pixel.js). Each client funnel embeds a
 * tiny custom-code snippet that fills window.OB_CONFIG from GHL merge tags and
 * loads this script; updating this file updates every client's funnel at once.
 *
 * Config (all strings; populated by {{ custom_values.* }} in the snippet):
 *   biz         {{ custom_values.business_name }}
 *   phone       {{ custom_values.business_phone_number }}
 *   address     {{ custom_values.full_business_address }}
 *   offer       {{ custom_values.offer }}               e.g. "$200 OFF!"
 *   deposit     {{ custom_values.cc__deposit_amount_ }} e.g. "$50"
 *   logo        {{ custom_values.logo }}
 *   igLink      {{ custom_values.ig_business_page_link }}
 *   calendarId  {{ custom_values.cc__permanent_makeup_transformation_calendar_id }}
 *   locationId  {{ location.id }}
 *   surveyId    per-funnel: the GHL survey that receives the lead (existing
 *               V2/V3 survey id, so today's automations fire unchanged)
 *   fanbasisSelector  CSS selector of the (hidden) Fanbasis wrapper element on
 *               the page; the deposit step reveals it inside the box.
 *   resultImgs  comma-separated image URLs for "See Real Client Results"
 *   studioImgs  comma-separated studio photo URLs (shown with the map)
 *   elfsightId  optional Elfsight app id for the real IG/reviews widget
 */
(function () {
  "use strict";
  var C = window.OB_CONFIG || {};
  var root = document.getElementById("onebox-root");
  if (!root) return;

  /* V2 IS the one-box now (Netzah, 2026-09-11): scarcity calendar,
     sticky hold bar, focused deposit step ship by default — no
     experiment or config flag needed. The old layout stays reachable
     for future version tests via config v1:"1" (variant override) or
     ?obv1=1 (team preview). ?obv2=1 stays accepted as a no-op. */
  var V2 = !(/[?&]obv1=1/.test(location.search) || String(C.v1 || "") === "1");
  /* Program-driven flow: (V1) clients run survey → thank-you ONLY — no
     booking page, no deposit page (the AI books them by text instead).
     The server sets flow:"v1" from the client's Clients Master program;
     ?obflow=v1 is the team's preview override. */
  var FLOW_V1 = String(C.flow || "") === "v1" || /[?&]obflow=v1/.test(location.search);
  /* Team preview (?preview=booking / ?preview=thankyou, owner 10/28/2026:
     "see every client's booking page in one click"): strictly read-only —
     no Meta pixel, no lead / slot / booking calls, no real checkout session.
     The calendar still shows the client's real open times. */
  var PREVIEW_MODE = /[?&]preview=/.test(location.search);
  /* Per-client framing: consultMode:"video" (set in the client's dashboard
     extras — e.g. Brows By Kali) presents the calendar slot as a VIDEO
     CONSULTATION: same flow, same calendar, same deposit — only the wording
     and the show-up/address promises change. Off for everyone else. */
  var VIDEO = String(C.consultMode || "") === "video";
  var APPT = VIDEO ? "video consultation" : "appointment";
  /* Free booking (owner, 10/27/2026, Brows By Kali's video calls): no
     deposit step — picking a time books and confirms the appointment at
     once and lands on the thank-you page. Per client (extras.freeBooking). */
  var FREE = !!C.freeBooking;
  var BIZ = (C.biz || "").trim() || "Our Studio";
  var PHONE = (C.phone || "").trim();
  var ADDR = (C.address || "").trim();
  var OFFERR = (C.offer || "").trim();
  var DEPOSIT = (C.deposit || "").trim() || "$50";
  var LOGO = (C.logo || "").trim();
  var IGLINK = (C.igLink || "").trim();
  var CAL = (C.calendarId || "").trim();
  /* GHL's image proxy serves resized webps for media-library files (it
     rejects documents/download URLs, so those pass through untouched).
     Keeps 1MB client uploads from stalling the page on cellular. */
  function fastImg(u, w) {
    if (/^https:\/\/(assets\.cdn\.filesafe\.space|storage\.googleapis\.com\/msgsndr)\//.test(u)) {
      return "https://images.leadconnectorhq.com/image/f_webp/q_80/r_" + w + "/u_" + u;
    }
    return u;
  }

  function imgList() {
    var seen = {}, out = [];
    for (var i = 0; i < arguments.length; i++) {
      (arguments[i] || "").split(",").forEach(function (s) {
        s = s.trim();
        if (s && !seen[s]) { seen[s] = 1; out.push(s); }
      });
    }
    return out;
  }
  /* Template CV slots first (Eyebrows/Lip blush/Eyeliner B&A 1-3, Picture
     of Studio 1-3, aggregated server-side), then dashboard extras, deduped. */
  var RESULTS = imgList(C.resultCvImgs, C.resultImgs);
  var STUDIO = imgList(C.studioCvImgs, C.studioImgs);

  /* Meta pixel: the client's own pixel id (harvested from their existing
     funnel or set via the "OB - Meta Pixel ID" custom value). Fires
     PageView here, Lead on survey completion, Schedule on booking. */
  var PIXEL = PREVIEW_MODE ? "" : (C.metaPixelId || "").replace(/\D/g, "");
  /* Pay-link page (/<slug>/<contactId>/confirm, from the AI's text): about
     6 in 10 deposits are paid here, usually in a browser with no Facebook
     cookie (audit 11/10/2026). The pixel then starts once the page knows
     who it is (paylead), with that person's details as advanced matching,
     so the Purchase can still be matched to the ad click. One init only —
     a second init with user data is not reliable. A 6 s fallback starts
     it plain if the lookup stalls. */
  var PIXEL_ON = false;
  function pixelStart(ud) {
    if (!PIXEL || PIXEL_ON) return;
    PIXEL_ON = true;
    (function (f, b, e, v, n, t, s) {
      if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = "2.0"; n.queue = [];
      t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
    })(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
    if (ud) window.fbq("init", PIXEL, ud); else window.fbq("init", PIXEL);
    window.fbq("track", "PageView");
  }
  /* Meta's advanced-matching keys: lowercase, phone as digits with the
     country code. The pixel hashes them before sending. */
  function pixelUser(name, phone, email) {
    var ud = {}, n = String(name || "").trim().toLowerCase().split(/\s+/);
    var d = String(phone || "").replace(/\D/g, "");
    if (d.length === 10) d = "1" + d;
    var e = String(email || "").trim().toLowerCase();
    if (e && e.indexOf("@") > 0) ud.em = e;
    if (d.length >= 11) ud.ph = d;
    if (n[0]) ud.fn = n[0];
    if (n.length > 1) ud.ln = n.slice(1).join(" ");
    return ud;
  }
  var PAY_DEFER = String(C.pay || "") === "1" && !FLOW_V1 &&
    (/[?&]t=[A-Za-z0-9]{8,40}/.test(location.search) || /\/[A-Za-z0-9]{8,40}\/(confirm|last-step)\/?$/.test(location.pathname));
  if (!PAY_DEFER) pixelStart();
  else setTimeout(function () { pixelStart(); }, 6000);
  function newEventId() {
    try { return crypto.randomUUID(); } catch (e) {}
    return "ob-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
  }
  /* The same event_id goes to the browser pixel and to our server, so the
     Conversions API copy is deduplicated against this one by Meta. */
  function pixelTrack(ev, params) {
    var id = newEventId();
    state.eventIds[ev] = id;
    if (PIXEL && window.fbq) {
      try { window.fbq("track", ev, params || {}, { eventID: id }); } catch (e) {}
    }
    return id;
  }
  function cookie(name) {
    var m = document.cookie.match("(^|; )" + name + "=([^;]*)");
    return m ? decodeURIComponent(m[2]) : "";
  }

  /* "Call Us Today" bar: hidden everywhere. It was a fleet-wide 50/50 from
     2026-10-01 to 2026-10-18 — bar hidden won on completed surveys (2,590
     vs 2,444, 11.3% vs 10.7% of visitors) and on deposits (119 vs 93);
     the owner locked "b". No longer reported on leads (answers.topbar),
     so the ended test's numbers stay frozen. */
  var TOPBAR_V = "b";

  /* A/B pair #2, starting 2026-10-13T07:00Z (the moment the deposit-line
     test's window closes) — both run in parallel, independent coins:
       scar   — calendar scarcity: a = show up to 5 slots/day (current),
                b = show up to 3 ("only 3 openings left").
       shortq — survey length: a = full survey (current), b = drops the
                commutable + aftercare-kit questions (2 fewer taps). Owner
                rule 2026-10-13: every other question stays (area, had PMU,
                age, seriousness all feed the AI's quote/qualification).
                Leads not asked about commuting are never distance-
                disqualified; the server sets GHL's Commutable field to
                "Yes" for them so the survey workflow runs unchanged.
                Re-cut from the first draft (which dropped had_pmu/age) —
                new coin + tag "shortq2" so the first-draft leads don't mix in.
     Sticky per visitor, recorded on every lead via the submit payload's
     generic extras (answers.scar / answers.shortq2); before the start date
     both read "a" and nothing is recorded. */
  var AB2_ON = Date.now() >= Date.parse("2026-10-13T07:00:00Z");
  /* Scarcity LOCKED to "b" (owner, 10/26/2026): 10/13–10/26 fleet 50/50,
     74 deposits from 2,069 leads (3.6%) vs 53 from 2,167 (2.5%) for the
     5-slot original — judged on deposits, never leads. Leads still carry
     scar:"b" so the readout stays consistent. */
  var SCAR_V = "b";
  /* Survey length LOCKED to "a", the full survey (owner, 11/02/2026):
     10/13–11/02 fleet 50/50 was a tie on deposits (3.4 vs 3.6 paid per
     100 leads), and the commutable question keeps leads who can't come
     to the studio out of the artists' calendars. Leads still carry
     shortq2:"a"; the readout stops at the lock. */
  var SHORTQ_V = "a";
  /* A/B #3 — calendar urgency (owner, 10/18/2026), fleet 50/50 on
     funnels whose offer is a plain "$X OFF" (optionally "for new
     clients"), with no custom booking headline. Only the calendar step:
       a = "Book Your Appointment NOW — to Claim $150 OFF" (current),
       c = the same + "for the First 5 Clients — Until Sunday, Oct 25"
     (a plain "This Month" arm was dropped before launch; the tag stays
     "c" so the arms read unambiguously).
     The deadline is the coming Sunday (today when it is Sunday): a real
     weekly cut-off, the same date all week — never a moving countdown.
     Same offer, same price. Recorded on every lead as answers.offer3;
     judged on paid deposits per 100 leads (the step comes after the lead). */
  var OFFER_M = String(OFFERR).match(/^\$?\s*(\d[\d,]*)\s*OFF(\s+for\s+new\s+clients)?\s*!?$/i);
  /* ENDED 11/02/2026 (owner): a tie (3.9 vs 3.9 paid per 100 leads) —
     A kept, the "First 5 Clients — Until Sunday" line is retired. Eligible
     funnels' leads still carry offer3:"a"; the readout stops at the lock. */
  var OFFER_V = OFFER_M && !C.bookingHead && AB2_ON ? "a" : "";
  /* A/B #4 — Instagram widget layout (owner, 10/26/2026), 50/50 on the
     funnels that carry a Grid copy of their widget (igWidgetGrid):
       a = the live widget as it is (Slider / Thumbnail Carousel: 1–2 posts
           per phone screen),
       b = the Grid copy (3 columns × 2 rows on phones: 6 posts at once).
     Sticky per visitor, recorded as answers.igw; judged on paid deposits
     per 100 leads (the widget sits under the calendar, after the lead). */
  /* A/B #4 ended 10/26/2026 (owner): every visitor gets the in-house grid;
     Elfsight is no longer loaded for Instagram. The tag stays in the lead
     payload (empty) so old readers don't break. */
  var IGW_V = "";
  /* Next test, PREVIEW ONLY (owner, 11/02/2026: "show me first how it
     should look before we apply it to the clients"): a "First time?
     Here's what happens" box on the deposit step for visitors who never
     had PMU (69% of leads; they pay for 6.2% of picked times vs 10.5% for
     returning clients). Only team ?preview= links with &whn=b show it —
     real visitors never see it until the owner approves the 50/50. */
  var WHN_V = PREVIEW_MODE && /[?&]whn=b/.test(location.search) ? "b" : "";

  /* A/B #6 — "Price on the booking page" (owner, 12/12/2026; see
     src/lib/price-head.ts). Three groups by the studio's brows discounted
     rate (C.priceGrp, set by the server: A under $300, B $300–349,
     C $350–399), each its own 50/50:
       a = today's booking heading,
       p = one short header: "Book now, save $X · Your price for eyebrows"
           with the old price struck and her price large.
     Sticky per visitor (localStorage ob_price), recorded on every lead as
     answers.price + answers.priceGrp. Runs only while the server says so
     (C.priceTest, app_settings price_head_test). Out: FLOW_V1, free
     booking, the keep-out list (C.noSoon). A pay link shows the side saved
     on her lead (paylead returns it). Team ?preview= links never flip the
     coin: &price=p shows side p, anything else today's page. */
  var PRICE_GRP = /^[ABC]$/.test(String(C.priceGrp || "")) ? String(C.priceGrp) : "";
  /* C.priceIn: a keep-out studio the owner put back into this test only (Yeni, 12/12/2026). */
  var PRICE_ON = String(C.priceTest || "") === "1" && !!PRICE_GRP && !FLOW_V1 && !FREE && (!C.noSoon || String(C.priceIn || "") === "1");
  var PRICE_V = PREVIEW_MODE ? (PRICE_GRP && /[?&]price=p/.test(location.search) ? "p" : "")
    : !PRICE_ON ? "" : (function () {
      try {
        var v = localStorage.getItem("ob_price");
        if (v !== "a" && v !== "p") { v = Math.random() < 0.5 ? "a" : "p"; localStorage.setItem("ob_price", v); }
        return v;
      } catch (e) { return ""; }
    })();

  /* A/B #7 — "Trust box on the pay page" (owner, 12/19/2026; see
     src/lib/trust-box.ts). Side b adds a small box right above the card
     box (studio photo, name, real Google rating, address, and a refund
     line only when the studio's own rule is on file) and turns the top
     bar's ticking clock into a calm "held for you · N min". The side is
     per LEAD (her phone), so the deposit step after her pick and every
     later pay link agree; saved as answers.trust. Runs only while the
     server says so (C.trustTest). Out: FLOW_V1, free booking, video
     consultations, the keep-out list (C.noSoon). Team ?preview= links
     never count: &trust=b shows side b, anything else today's page. */
  var TRUST = null;
  try { TRUST = C.trust ? JSON.parse(C.trust) : null; } catch (e) { TRUST = null; }
  var TRUST_ON = String(C.trustTest || "") === "1" && !!TRUST && !FLOW_V1 && !FREE && !VIDEO && !C.noSoon;
  /* Same sum as trustArm() in src/lib/trust-box.ts — keep the two equal. */
  function trustArm(phone) {
    var d = String(phone || "").replace(/\D/g, "").slice(-10);
    if (d.length < 10) return "";
    var s = "trust-v1:" + d, h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h & 1 ? "b" : "a";
  }
  /* A pay link shows the side saved on her lead (null = not a pay link). */
  var TRUST_PAY_V = null;
  function trustSide() {
    if (PREVIEW_MODE) return TRUST && /[?&]trust=b/.test(location.search) ? "b" : "";
    if (!TRUST_ON) return "";
    if (TRUST_PAY_V !== null) return TRUST_PAY_V;
    return trustArm(state.answers.phone);
  }

  /* A/B #8 — "Total price on the pay page" (owner, 12/19/2026; see
     src/lib/total-price.ts). Side t adds one short line above the card box:
     her total for the area she picked and that the deposit comes off it.
     Per LEAD (her phone, own salt), saved as answers.total; only when the
     page knows a price for her area. Runs only while the server says so
     (C.totalTest). Same keep-outs as the trust box. Team ?preview= links
     never count: &total=t shows side t. */
  var TOTAL_ON = String(C.totalTest || "") === "1" && !FLOW_V1 && !FREE && !VIDEO && !C.noSoon;
  /* Same sum as totalArm() in src/lib/total-price.ts — keep the two equal. */
  function totalArm(phone) {
    var d = String(phone || "").replace(/\D/g, "").slice(-10);
    if (d.length < 10) return "";
    var s = "total-v1:" + d, h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0; h ^= h >>> 15;
    return h & 1 ? "t" : "a";
  }
  var TOTAL_PAY_V = null;
  function totalSide() {
    if (PREVIEW_MODE) return /[?&]total=t/.test(location.search) ? "t" : "";
    if (!TOTAL_ON) return "";
    if (TOTAL_PAY_V !== null) return TOTAL_PAY_V;
    return totalArm(state.answers.phone);
  }

  /* Fonts: real Google Fonts on GHL (no CSP here). */
  var fl = document.createElement("link");
  fl.rel = "stylesheet";
  fl.href = "https://fonts.googleapis.com/css2?family=Montserrat:wght@400;700&family=Lato:wght@400;700&family=Inter:wght@400;600&display=swap";
  /* The page already links these (server-rendered, so they download in
     parallel with this file) — only inject when embedded elsewhere. */
  if (!document.querySelector('link[href*="fonts.googleapis.com/css2"]')) document.head.appendChild(fl);

  var css = "" +
    "#onebox-root{--teal:#17c3c3;--teal-deep:#0e9c9c;--ink:#111315;--ink-soft:#3d4348;--muted:#6f777d;--line:#e4e7e9;--mint-bg:#d8f5de;--mint-line:#8fd7a1;--mint-ink:#186b2f;--amber:#e8a33d;--gold:#ffc107;--footer:#2b2d2f;--headline:'Montserrat','Helvetica Neue',Arial,sans-serif;--content:'Lato','Helvetica Neue',Arial,sans-serif;--form:'Inter',system-ui,sans-serif;font-family:var(--content);color:var(--ink);background:#fff}" +
    "#onebox-root *{box-sizing:border-box}" +
    "#onebox-root .topbar{background:var(--teal);min-height:30px;display:flex;align-items:center;justify-content:center;gap:6px;padding:6px 14px;text-align:center}" +
    "#onebox-root .topbar svg{width:13px;height:13px;fill:#111;flex:none}" +
    "#onebox-root .topbar span{font-family:var(--headline);font-weight:400;font-size:13.5px;color:#111;line-height:1.3}" +
    "#onebox-root .callbar{border-bottom:1px solid var(--line);padding:11px 20px;text-align:center;font-size:15px;font-weight:700;font-family:var(--headline)}" +
    "#onebox-root .wrap{padding:20px 20px 44px;max-width:720px;margin:0 auto;min-height:calc(100vh - 74px);min-height:calc(100svh - 74px)}" +
    "#onebox-root .biglogo{display:block;margin:0 auto 12px;max-height:64px;width:auto}" +
    "#onebox-root .lede{text-align:center;margin:0 auto;max-width:none;font-family:var(--headline);font-weight:400;font-size:clamp(15px,4.5vw,22px);line-height:1.3;letter-spacing:-.01em;color:#000}" +
    "#onebox-root .ledeoffer{color:inherit;font-weight:inherit}" +
    /* Per-client (extras.bigOffer, owner 11/05/2026: A Natural Beautie): the offer gets its own big line. */
    "#onebox-root.bigoffer .ledeoffer{display:block;font-weight:800;font-size:1.65em;line-height:1.15;margin:.12em 0 .16em;white-space:nowrap}#onebox-root.bigoffer .lede br{display:none}" +
    "#onebox-root h1.page{font-family:var(--headline);font-weight:700;font-size:clamp(22px,6.2vw,32px);line-height:1.25;text-align:center;margin:10px auto 0;max-width:22ch;text-wrap:balance;color:#000}" +
    "#onebox-root .sub{font-family:var(--headline);font-weight:400;font-size:20px;text-align:center;margin:6px 0 0;color:var(--ink-soft)}" +
    "#onebox-root .trust{text-align:center;padding:0 20px;margin-bottom:12px}" +
    "#onebox-root.nohero .lede,#onebox-root.nohero h1.page,#onebox-root.nohero .sub,#onebox-root.nohero .biglogo{display:none}" +
    "#onebox-root.nohero .wrap{padding-top:8px}" +
    "#onebox-root.nohero .trust{margin-bottom:0}" +
    "#onebox-root.nohero .box{margin-top:10px}" +
    "#onebox-root .trust p{margin:0;font-size:14px;color:var(--ink-soft)}" +
    "#onebox-root .stars{color:var(--gold);letter-spacing:.14em;font-size:15px;margin-top:3px}" +
    "#onebox-root .box{position:relative;margin:20px auto 0;max-width:560px;background:#fff;border-radius:12px;border:1px solid var(--line);box-shadow:0 24px 48px -20px rgba(17,19,21,.28),0 4px 14px -8px rgba(17,19,21,.14);overflow:hidden;font-family:var(--form)}" +
    "#onebox-root .rail{margin:14px 16px 0;height:24px;border-radius:999px;background:#e9edef;overflow:hidden}" +
    "#onebox-root .rail span{display:grid;place-items:center;height:100%;border-radius:999px;background:repeating-linear-gradient(135deg,var(--teal) 0 11px,var(--teal-deep) 11px 22px);color:#fff;font-size:11px;font-weight:600;white-space:nowrap;transition:width .45s cubic-bezier(.4,0,.2,1);min-width:44px;animation:ob-railmove 1.1s linear infinite}" +
    "@keyframes ob-railmove{to{background-position:31.11px 0}}" +
    "@media(min-width:768px){#onebox-root .wrap{padding-top:34px}#onebox-root .biglogo{max-height:86px;margin-bottom:22px}#onebox-root h1.page{margin-top:16px}#onebox-root .sub{margin-top:10px}#onebox-root .trust{margin-bottom:18px}#onebox-root .box{margin-top:32px}" +
    /* desktop: the 3 studio portraits share one cropped row - no tall gaps */
    "#onebox-root .studio{grid-template-columns:repeat(3,1fr)}#onebox-root .studio img{aspect-ratio:3/4;object-fit:cover}}" +
    "#onebox-root .slide{padding:22px 26px 26px;min-height:210px}" +
    "#onebox-root .slide.anim-next{animation:ob-in-next .3s ease both}" +
    "#onebox-root .slide.anim-prev{animation:ob-in-prev .3s ease both}" +
    "@keyframes ob-in-next{from{opacity:0;transform:translateX(46px)}to{opacity:1;transform:none}}" +
    "@keyframes ob-in-prev{from{opacity:0;transform:translateX(-46px)}to{opacity:1;transform:none}}" +
    "#onebox-root .qlabel{font-size:16px;font-weight:600;margin:0 0 16px;line-height:1.45;letter-spacing:-.01em}" +
    "#onebox-root .qlabel em{font-style:normal;color:#d33}" +
    "#onebox-root label.qlabel{margin-bottom:24px;display:block}" +
    "#onebox-root .opts{display:flex;flex-direction:column;gap:9px}" +
    "#onebox-root .opt{display:flex;align-items:center;gap:12px;padding:13px 15px;cursor:pointer;font-size:14.5px;font-weight:500;border:1.5px solid #cdeeed;border-radius:10px;background:#f4fbfb;transition:border-color .15s,background .15s,box-shadow .15s}" +
    "#onebox-root .opt:hover{border-color:var(--teal);background:#e4f6f6}" +
    "#onebox-root .opt:has(input:checked){border-color:var(--teal);background:#eefafa;box-shadow:0 0 0 3px rgba(23,195,195,.14)}" +
    "#onebox-root .opt input{accent-color:var(--teal-deep);width:16px;height:16px;margin:0;cursor:pointer;flex:none}" +
    "#onebox-root .field{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:4px;font:inherit;font-size:16px;color:var(--ink)}" +
    "#onebox-root .err{color:#d33;font-size:12px;margin:8px 0 0;min-height:1.1em}" +
    "#onebox-root .field.err-f{border-color:#d33;box-shadow:0 0 0 3px rgba(221,51,51,.08)}" +
    "#onebox-root .trustnote{margin:10px 0 0;font-size:12px;color:var(--muted);font-family:var(--form);display:flex;align-items:center;gap:6px}" +
    "#onebox-root .skel{max-width:340px;margin:8px auto}" +
    "#onebox-root .skel div{height:16px;border-radius:8px;margin:10px 0;background:linear-gradient(90deg,#eef1f2 25%,#f7f9f9 50%,#eef1f2 75%);background-size:200% 100%;animation:ob-shimmer 1.2s infinite}" +
    "#onebox-root .skel div:nth-child(2){width:75%}#onebox-root .skel div:nth-child(3){width:55%}" +
    "@keyframes ob-shimmer{from{background-position:200% 0}to{background-position:-200% 0}}" +
    "#onebox-root .obslots button.booking{background:var(--teal);border-color:var(--teal);color:#fff;cursor:wait}" +
    "#onebox-root .spin{display:inline-block;width:12px;height:12px;border:2px solid rgba(255,255,255,.45);border-top-color:#fff;border-radius:50%;animation:ob-spin .7s linear infinite;vertical-align:-2px;margin-right:6px}" +
    "@keyframes ob-spin{to{transform:rotate(360deg)}}" +
    "#onebox-root .backlink{background:none;border:0;color:var(--muted);font-family:var(--form);font-size:12.5px;cursor:pointer;padding:0;margin:16px auto 0;display:flex;align-items:center;justify-content:center;gap:4px;transition:color .15s;width:100%}" +
    "#onebox-root .backlink:hover{color:var(--teal-deep)}" +
    "#onebox-root .vlabel{text-align:center;font-family:var(--form);font-size:11px;font-weight:600;letter-spacing:.12em;color:var(--muted);margin:2px 0 10px;text-transform:uppercase}" +
    "#onebox-root .chips{display:flex;justify-content:center;gap:10px;margin:0 0 18px}" +
    "#onebox-root .chips div{border:1px solid var(--line);border-radius:10px;padding:9px 0;width:72px;text-align:center;box-shadow:0 3px 8px -6px rgba(17,19,21,.25)}" +
    "#onebox-root .chips b{display:block;font-size:22px;font-weight:700;font-family:var(--headline);line-height:1;font-variant-numeric:tabular-nums}" +
    "#onebox-root .chips span{font-size:9px;font-weight:600;letter-spacing:.08em;color:var(--muted);font-family:var(--form);text-transform:uppercase}" +
    "#onebox-root .confcard{background:#f7f9f9;border:1px solid var(--line);border-radius:12px;padding:18px 18px 16px;margin:0 0 16px}" +
    "#onebox-root .confcard h3{margin:0 0 10px;font-family:var(--headline);font-weight:700;font-size:16.5px;color:#000}" +
    "#onebox-root .confcard p{margin:0 0 10px;font-family:var(--content);font-size:13.5px;line-height:1.55;color:var(--ink-soft)}" +
    "#onebox-root .confwhen{font-family:var(--headline);font-weight:700;font-size:16px;color:#000!important;margin:0 0 2px!important}" +
    "#onebox-root .confrel{color:var(--teal-deep)!important;font-weight:700;font-size:13px!important;font-family:var(--form)!important;margin:0 0 8px!important}" +
    "#onebox-root .confaddr{font-size:12.5px!important;color:var(--muted)!important;margin:0!important}" +
    "#onebox-root .confyes{display:block;width:100%;border:0;border-radius:12px;padding:13px;cursor:pointer;background:linear-gradient(100deg,#5adbd4,var(--teal) 60%,var(--teal-deep));box-shadow:0 10px 22px -10px rgba(23,195,195,.55);transition:filter .15s;margin:0 0 10px}" +
    "#onebox-root .stickycta{position:fixed;left:14px;right:14px;bottom:14px;z-index:2147483000;display:flex;justify-content:center;opacity:0;pointer-events:none;transform:translateY(12px);transition:opacity .25s,transform .25s}" +
    "#onebox-root .stickycta.on{opacity:1;pointer-events:auto;transform:none}" +
    "#onebox-root .stickycta button{width:100%;max-width:560px;cursor:pointer;border-radius:14px;padding:13px 18px;background:linear-gradient(100deg,#5adbd4,var(--teal) 60%,var(--teal-deep));border:2px solid rgba(255,255,255,.75);box-shadow:0 0 0 3px rgba(13,43,51,.9),0 16px 34px -10px rgba(17,19,21,.5);font-family:var(--form);text-align:center;transition:transform .12s,filter .12s}" +
    "#onebox-root .stickycta button:active{transform:scale(.97);filter:brightness(.96)}" +
    "#onebox-root .stickycta b{display:block;font-size:17px;font-weight:800;color:#0d2b33;letter-spacing:-.01em}" +
    "#onebox-root .stickycta span{display:block;font-size:12px;font-weight:600;color:#0d3b40;opacity:.85;margin-top:2px}" +
    "#onebox-root .confyes:hover:not(:disabled){filter:brightness(1.05)}" +
    "#onebox-root .bookerr{margin:0 0 10px;padding:10px 12px;border-radius:10px;background:#fef2f2;border:1px solid #fca5a5;color:#b91c1c;font-family:var(--form);font-size:13.5px;text-align:center}" +
    "#onebox-root .bookwait{margin:0 0 10px;padding:10px 12px;border-radius:10px;background:#ecfeff;border:1px solid #a5f3fc;color:#155e75;font-family:var(--form);font-size:13.5px;text-align:center}" +
    "#onebox-root .confyes:disabled{cursor:not-allowed;filter:saturate(.35);opacity:.75;box-shadow:none}" +
    "#onebox-root .confyes b{display:block;font-family:var(--headline);font-weight:700;font-size:15.5px;color:#083b3b}" +
    "#onebox-root .confyes span{display:block;font-family:var(--form);font-size:11.5px;color:#0b4f4d;margin-top:2px}" +
    "#onebox-root .confalt{display:block;width:100%;border:1.5px solid var(--line);border-radius:12px;padding:12px;background:#fff;cursor:pointer;font-family:var(--form);font-size:13.5px;font-weight:600;color:var(--ink-soft);transition:border-color .15s}" +
    "#onebox-root .confalt:hover{border-color:var(--teal)}" +
    "#onebox-root .fbslot{position:relative;min-height:400px}" +
    "#onebox-root .fbhost{position:absolute;left:-9999px;top:0;width:100%;visibility:hidden}" +
    "#onebox-root .fbhost.on{position:relative;left:auto;top:auto;visibility:visible;padding:0 26px;margin-top:-36px}" +
    "#onebox-root .fbhost.ready::before,#onebox-root .fbhost.ready::after{display:none}" +
    "#onebox-root .fbslot::before{content:'';position:absolute;top:56px;left:50%;margin-left:-14px;width:28px;height:28px;border:3px solid #e4e7e9;border-top-color:var(--teal);border-radius:50%;animation:ob-spin .8s linear infinite}" +
    "#onebox-root .fbslot::after{content:'Loading secure checkout\u2026';position:absolute;top:98px;left:0;right:0;text-align:center;font-family:var(--form);font-size:12.5px;color:var(--muted)}" +
    "#onebox-root .fbslot>*{position:relative;z-index:1}" +
    "#onebox-root .bar{background:var(--ink);display:flex;justify-content:space-between;align-items:center;padding:13px 22px;gap:12px}" +
    "#onebox-root .bar button{background:none;border:0;color:#fff;font-family:var(--form);font-size:13px;font-weight:600;letter-spacing:.08em;cursor:pointer;padding:6px 8px;border-radius:6px;opacity:.92;transition:opacity .15s,background .15s}" +
    "#onebox-root .bar button:hover:not(:disabled){opacity:1;background:rgba(255,255,255,.09)}" +
    "#onebox-root .bar button[hidden]{visibility:hidden;display:block}" +
    "#onebox-root .phead{font-family:var(--headline);font-weight:700;font-size:17px;line-height:1.3;text-align:center;text-wrap:balance;margin:0 0 4px;color:#000}" +
    "#onebox-root .pheadoffer{display:block;margin-top:2px;color:#12b9b9;font-size:19px}" +
    "#onebox-root .obprice{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:2px 0 14px;padding:10px 14px;border:1.5px solid #bfe7e7;border-radius:14px;background:#f2fbfb;text-align:left}" +
    "#onebox-root .obprice p{margin:0}" +
    "#onebox-root .obprice-t{font-family:var(--form);font-weight:800;font-size:clamp(15px,4.6vw,18px);line-height:1.15;color:#000}" +
    "#onebox-root .obprice:not(.obprice-m) .obprice-t{white-space:nowrap}" +
    "#onebox-root .obprice-s{margin-top:2px!important;font-size:14px;color:#55606a}" +
    "#onebox-root .obprice-n{text-align:right;white-space:nowrap}" +
    "#onebox-root .obprice-n s{display:block;font-size:14px;color:#8a9399}" +
    "#onebox-root .obprice-n b{display:block;font-size:28px;font-weight:800;line-height:1;color:var(--teal-deep,#0e9c9c)}" +
    "#onebox-root .obprice-m{display:block}" +
    "#onebox-root .obprice-r{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-top:6px;font-size:15px;color:#1c2b3a}" +
    "#onebox-root .obprice-r s{color:#8a9399;font-size:13px;margin-right:6px}" +
    "#onebox-root .obprice-r b{font-size:19px;font-weight:800;color:var(--teal-deep,#0e9c9c)}" +
    "#onebox-root .psub{text-align:center;font-family:var(--content);font-size:13px;color:var(--muted);margin:0 0 14px}" +
    "#onebox-root .cal-nav{display:flex;align-items:center;justify-content:center;gap:16px;margin:2px 0 10px}" +
    "#onebox-root .cal-nav button{width:29px;height:29px;border-radius:50%;border:0;background:#eef7f7;color:var(--teal-deep);font-size:16px;line-height:1;cursor:pointer}" +
    "#onebox-root .cal-nav button:hover:not(:disabled){background:#dcf0f0}" +
    "#onebox-root .cal-nav button:disabled{opacity:.35;cursor:default}" +
    "#onebox-root .cal-nav strong{font-size:14px;font-weight:600;min-width:8.5em;text-align:center;font-family:var(--form)}" +
    "#onebox-root .obgrid{display:grid;grid-template-columns:repeat(7,1fr);gap:3px;text-align:center;max-width:340px;margin:0 auto}" +
    "#onebox-root .obgrid .dow{font-size:10px;color:var(--muted);padding:4px 0;font-weight:600}" +
    "#onebox-root .obgrid button{aspect-ratio:1;border:0;background:#f2fbfb;border-radius:50%;font:inherit;font-size:13px;color:var(--teal-deep);font-weight:600;cursor:pointer;font-variant-numeric:tabular-nums}" +
    "#onebox-root .obgrid button:hover:not(:disabled){background:#d8f3f2}" +
    "#onebox-root .obgrid button:disabled{color:#c9ced2;background:none;font-weight:400;cursor:default}" +
    "#onebox-root .obgrid button[aria-pressed=true],#onebox-root .obgrid button[aria-pressed=true]:hover{background:linear-gradient(135deg,#3ed2cb,var(--teal-deep));color:#fff;font-weight:700;box-shadow:0 5px 12px -4px rgba(23,195,195,.65)}" +
    "#onebox-root .obslotwrap{position:relative;margin-top:12px}" +
    "#onebox-root .obslots{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:7px;max-height:176px;overflow-y:auto;padding-bottom:6px}" +
    "#onebox-root .obfade{position:absolute;left:0;right:0;bottom:0;height:38px;background:linear-gradient(180deg,rgba(255,255,255,0),#fff 88%);pointer-events:none;opacity:0;transition:opacity .2s}" +
    "#onebox-root .obslotwrap.can .obfade{opacity:1}" +
    "#onebox-root .obmore{margin:4px 0 0;text-align:center;font-size:14.5px;font-weight:600;color:var(--teal-deep);font-family:var(--form)}" +
    "#onebox-root .obslots button{padding:12px 4px;border:1px solid var(--line);border-radius:10px;background:#fff;font:inherit;font-size:13.5px;color:var(--ink);font-weight:600;cursor:pointer;font-variant-numeric:tabular-nums;transition:border-color .15s,background .15s,box-shadow .15s;box-shadow:0 3px 8px -6px rgba(17,19,21,.18)}" +
    "#onebox-root .obslots button:hover:not(:disabled){border-color:var(--teal);background:#f2fbfb}" +
    "#onebox-root .obslots button.sel,#onebox-root .obslots button.sel:hover{background:linear-gradient(100deg,#3ed2cb,var(--teal) 55%,var(--teal-deep));color:#fff;border-color:transparent;box-shadow:0 8px 18px -8px rgba(23,195,195,.65)}" +
    "#onebox-root .obreserve{margin:14px auto 0;max-width:340px}" +
    "#onebox-root .obslots button:disabled{opacity:.5;cursor:wait}" +
    "#onebox-root .obslots p{margin:0;font-size:13px;color:var(--muted);text-align:center;padding:16px 0;grid-column:1/-1}" +
    /* V2 experiment layout */
    "#onebox-root .v2scarce{margin:7px 0 0;font-size:12.5px;font-weight:700;color:#c2410c;text-align:center}" +
    /* V2: the call line stays as a trust cue while people decide (survey,
       calendar) but leaves the DEPOSIT step — a phone call there is an
       exit ramp out of the checkout; the footer keeps the number. */
    "#onebox-root.v2-dep .callbar{display:none}" +
    /* V2: the checkout iframe opens with a tall blank band above its own
       "Billing Information" — crop it so the form starts right under the
       guarantee row. Test-only: the vendor can reshape their checkout, so
       this offset lives and dies with the V2 experiment. */
    "#onebox-root.v2 .fbhost.on{overflow:hidden}" +
    "#onebox-root.v2 .fbhost.on iframe{margin-top:-72px}" +
    /* Bar wears the funnel's own brand teal (var(--teal), same as the
       progress rail and buttons) so it matches every page by definition
       instead of a hand-picked hex fighting the design system. */
    "#ob-v2bar{position:fixed;top:0;left:0;right:0;z-index:60;display:none;align-items:center;justify-content:center;gap:10px;padding:9px 10px;background:var(--teal,#17c3c3);color:#111;font-family:var(--form);font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;box-shadow:0 4px 14px -6px rgba(0,0,0,.35)}" +
    "#ob-v2bar span{white-space:nowrap}" +
    "#ob-v2bar.on{display:flex}" +
    "#ob-v2bar .v2hold b{font-variant-numeric:tabular-nums;background:rgba(255,255,255,.45);border-radius:6px;padding:2px 7px;margin-left:4px}" +
    "#ob-v2bar .v2hold.soft b{font-weight:600;background:none;padding:0;margin-left:2px}" +
    /* Short on purpose (owner 12/19/2026): one row, so the card box still
       shows without scrolling on a 390 px phone. */
    "#onebox-root .trustbox{margin:8px 0 10px;border:1px solid var(--line);border-radius:12px;background:#fafbfb;padding:7px 10px;font-family:var(--form);text-align:left}" +
    "#onebox-root .trustbox .trow{display:flex;align-items:center;gap:10px}" +
    "#onebox-root .trustbox .tpic{width:38px;height:38px;border-radius:50%;object-fit:cover;flex:none;background:#fff;border:1px solid var(--line)}" +
    "#onebox-root .trustbox .tmid{min-width:0;flex:1}" +
    "#onebox-root .trustbox .tname{font-weight:600;font-size:14px;color:var(--ink);line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#onebox-root .trustbox .tstars b{color:#f5a623;font-weight:400}" +
    "#onebox-root .trustbox .tstars,#onebox-root .trustbox .taddr,#onebox-root .trustbox .tref{margin:1px 0 0;font-size:12px;line-height:1.35;color:var(--ink-soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#onebox-root .trustbox .tref{color:var(--mint-ink);white-space:normal}" +
    "#onebox-root .totline{margin:8px 0 10px;padding:8px 12px;border-radius:12px;background:#f4f7ff;border:1px solid #dbe3f5;font-family:var(--form);font-size:14px;line-height:1.4;color:var(--ink);text-align:left}" +
    "#onebox-root .totline b{font-weight:700}" +
    "#onebox-root .totline span{display:block;color:var(--ink-soft);font-size:13px;margin-top:1px}" +
    "#onebox-root h2.phead.v2dephead{margin-bottom:8px;font-size:clamp(19px,5.6vw,26px);line-height:1.25;overflow-wrap:break-word;white-space:normal}" +
    "#onebox-root .v2deprow{display:flex;align-items:center;justify-content:center;gap:8px;margin:0 0 10px;padding:9px 12px;border:1px solid #cdeae4;border-radius:10px;background:#f2fbf8;font-size:13px;color:#116b52;font-weight:600;text-align:center}" +
    "#onebox-root .v2deprow.depb{border-color:#9ed9b5;background:#e2f6e9;color:#0d6b3f;box-shadow:0 1px 2px rgba(13,107,63,.08)}" +
    "#onebox-root .whnbox{margin:0 0 10px;padding:9px 12px 7px;border:1px solid var(--line);border-radius:10px;background:#fafcfd;font-family:var(--content);text-align:left}" +
    "#onebox-root .whnhead{margin:0 0 4px;font-size:13.5px;font-weight:700;color:var(--ink)}" +
    "#onebox-root .whnbox ol{margin:0;padding:0 0 0 18px;font-size:12.5px;line-height:1.45;color:var(--ink-soft)}" +
    "#onebox-root .whnbox li{margin:0 0 3px}" +
    "#onebox-root .whnbox b{color:var(--ink)}" +
        "#onebox-root .obcal-note{text-align:center;font-size:12px;color:var(--muted);margin:10px 0 0;font-family:var(--form);min-height:1.2em}" +
    "#onebox-root .depmeta{border:1.5px solid var(--teal);background:#f2fbfb;border-radius:7px;padding:6px 10px;text-align:center;margin:0 0 7px;font-family:var(--content)}" +
    "#onebox-root .depwhen{margin:0;font-size:14.5px;font-weight:700;color:var(--teal-deep);line-height:1.35}" +
    "#onebox-root .deprow{display:flex;align-items:center;justify-content:center;gap:9px;flex-wrap:wrap;margin:0 0 10px;font-family:var(--form);font-size:17px}" +
    "#onebox-root .depsafe{background:var(--mint-bg);border:1px solid var(--mint-line);border-radius:7px;padding:7px 10px;text-align:center;margin:0 0 7px;font-family:var(--content)}" +
    "#onebox-root .depsafe strong{display:block;color:var(--mint-ink);font-size:clamp(10.5px,3.3vw,14px);font-family:var(--headline);line-height:1.3;white-space:nowrap}" +
    "#onebox-root .depsafe p{margin:2px 0 0;font-size:12.5px;color:#2c5c39;line-height:1.4}" +
    "#onebox-root .dephold{color:var(--ink-soft);font-weight:600}" +
    "#onebox-root .dephold b{font-variant-numeric:tabular-nums;font-weight:800;font-size:17px;letter-spacing:-.01em;color:var(--ink)}" +
    "#onebox-root .dephead{font-size:clamp(12px,4.4vw,20px);margin:0 0 7px;white-space:nowrap}" +
    "@media(min-width:768px){#onebox-root .dephead{font-size:22px}}" +
    "#onebox-root .fbslot{min-height:400px}" +
    "#onebox-root .done{text-align:center;padding:6px 0}" +
    "#onebox-root .done .tick{width:58px;height:58px;border-radius:50%;background:var(--mint-bg);border:1px solid var(--mint-line);color:var(--mint-ink);display:grid;place-items:center;margin:0 auto 14px;font-size:26px}" +
    "#onebox-root .done strong{font-family:var(--headline);font-size:17px}" +
    "#onebox-root .done p{font-family:var(--content);font-size:13.5px;color:var(--ink-soft)}" +
    "#onebox-root .xsec{margin-top:38px}" +
    "#onebox-root .xhead{font-family:var(--headline);font-weight:700;font-size:clamp(18px,2.6vw,22px);line-height:1.25;text-align:center;text-wrap:balance;margin:0 0 16px;color:#000}" +
    "#onebox-root .igcard{max-width:640px;margin:0 auto;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 8px 20px -12px rgba(17,19,21,.25)}" +
    "#onebox-root .ighead{display:flex;align-items:center;gap:11px;padding:11px 14px;border-bottom:1px solid var(--line)}" +
    "#onebox-root .ighead .avatar{width:38px;height:38px;border-radius:50%;padding:2px;flex:none;background:radial-gradient(circle at 30% 110%,#fdf497 0%,#fd5949 45%,#d6249f 60%,#285AEB 90%)}" +
    "#onebox-root .ighead .avatar img{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;background:#fff;border:2px solid #fff}" +
    "#onebox-root .ighead .who{flex:1;min-width:0}" +
    "#onebox-root .ighead .who b{display:block;font-family:var(--form);font-size:13.5px}" +
    "#onebox-root .ighead .who span{font-family:var(--form);font-size:11.5px;color:var(--muted)}" +
    "#onebox-root .ighead a{flex:none;padding:7px 16px;border-radius:8px;background:#0095f6;color:#fff;text-decoration:none;font-family:var(--form);font-size:12.5px;font-weight:600}" +
    "#onebox-root .results{display:grid;grid-template-columns:repeat(3,1fr);gap:3px}" +
    "#onebox-root .results img{width:100%;height:100%;aspect-ratio:4/5;object-fit:cover;display:block}" +
    "#onebox-root .mapcard{max-width:640px;margin:0 auto;border:1px solid var(--line);border-radius:12px;overflow:hidden;box-shadow:0 8px 20px -12px rgba(17,19,21,.25)}" +
    "#onebox-root .mapcard iframe{width:100%;height:280px;border:0;display:block;pointer-events:none}" +
    "#onebox-root .faqs{max-width:640px;margin:0 auto}" +
    "#onebox-root .faqs details{border-bottom:1px solid var(--line)}" +
    "#onebox-root .faqs summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 2px;font-family:var(--form);font-size:14.5px;font-weight:600}" +
    "#onebox-root .faqs summary::-webkit-details-marker{display:none}" +
    "#onebox-root .faqs summary::after{content:'+';font-size:18px;color:var(--muted);flex:none}" +
    "#onebox-root .faqs details[open] summary::after{content:'\\2212'}" +
    "#onebox-root .faqs .fa{margin:0;padding:0 2px 15px;font-family:var(--content);font-size:13.5px;line-height:1.6;color:var(--ink-soft)}" +
    "#onebox-root .studio{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px;max-width:640px;margin:10px auto 0}" +
    "#onebox-root .results.solo{max-width:640px;margin:0 auto;border-radius:12px;overflow:hidden}" +
    "#onebox-root .results .bavid{position:relative;display:block;cursor:pointer;background:#000}" +
    "#onebox-root .results .bavid img,#onebox-root .results .bavid video{width:100%;aspect-ratio:4/5;object-fit:cover;display:block;pointer-events:none}" +
    "#onebox-root .results .bavid .vplay{width:40px;height:40px;font-size:15px}" +
    /* Thank-you testimonial videos (extras.tyVideos): two portrait tiles per
       row on phones, four across on wide screens; tap opens the viewer. */
    "#onebox-root .tyvids{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}" +
    "@media (min-width:700px){#onebox-root .tyvids{grid-template-columns:repeat(4,1fr)}}" +
    "#onebox-root .tyvids .bavid{position:relative;display:block;cursor:pointer;background:#000;border-radius:10px;overflow:hidden}" +
    "#onebox-root .tyvids .bavid img{width:100%;aspect-ratio:9/16;object-fit:cover;display:block;pointer-events:none}" +
    /* The team's own thank-you touch (extras.tyExtra, owner 11/25/2026). */
    "#onebox-root .tyx{margin:14px 0 0;text-align:center}" +
    "#onebox-root .tyx .tynote{margin:0 0 12px;font-family:var(--content);font-size:14.5px;line-height:1.6;color:var(--ink-soft);white-space:pre-line}" +
    "#onebox-root .tyx img,#onebox-root .tyx video{display:block;width:100%;max-width:520px;margin:0 auto 12px;border-radius:12px;background:#000}" +
    /* Shared thank-you video after payment (cfg.tyVideo, owner 12/16/2026). */
    "#onebox-root .tyvid{margin:0 auto 14px;max-width:520px;text-align:center}" +
    "#onebox-root .tyvid .tyvlbl{margin:0 0 6px;font-family:var(--form);font-size:14px;font-weight:700;color:#000}" +
    "#onebox-root .tyvid video{display:block;width:100%;aspect-ratio:16/9;border-radius:12px;background:#000;object-fit:cover}" +
    "#onebox-root .tyx .tylink{display:inline-block;padding:12px 22px;border-radius:12px;background:var(--teal-deep);color:#fff;font-family:var(--form);font-weight:700;font-size:14.5px;text-decoration:none}" +
    /* Meet-your-artist card + per-service photo sets on the thank-you step
       (extras.tyArtist, owner 11/25/2026 — Fine Arts asked for her website's
       thank-you look inside our brand). */
    "#onebox-root .tyart{margin:18px 0 0;padding:20px 18px;border:1px solid var(--line);border-radius:14px;text-align:center;background:#fff;box-shadow:0 8px 20px -14px rgba(17,19,21,.25)}" +
    "#onebox-root .tyart .tyartpic{width:112px;height:112px;border-radius:50%;object-fit:cover;display:block;margin:0 auto 12px;border:3px solid #fff;box-shadow:0 0 0 2px var(--teal)}" +
    "#onebox-root .tyart .tyartlbl{margin:0 0 4px;font-family:var(--form);font-size:11.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--teal-deep)}" +
    "#onebox-root .tyart h3{margin:0 0 10px;font-family:var(--headline);font-size:20px;font-weight:700;color:#000;text-wrap:balance}" +
    "#onebox-root .tyart p.tyartbio{margin:0 0 10px;font-family:var(--content);font-size:14.5px;line-height:1.6;color:var(--ink-soft);white-space:pre-line;text-align:left}" +
    "#onebox-root .tyart .tylink{display:inline-block;margin-top:4px;padding:12px 22px;border-radius:12px;background:var(--teal-deep);color:#fff;font-family:var(--form);font-weight:700;font-size:14.5px;text-decoration:none}" +
    "#onebox-root .tygal{max-width:640px;margin:0 auto}" +
    "#onebox-root .tygal + .tygal{margin-top:26px}" +
    "#onebox-root .tygal h3{margin:0 0 2px;font-family:var(--headline);font-size:17px;font-weight:700;text-align:center;color:#000}" +
    "#onebox-root .tygal .tygsub{margin:0 0 10px;font-family:var(--content);font-size:13px;text-align:center;color:var(--muted)}" +
    "#onebox-root .tygal .results{border-radius:12px;overflow:hidden}" +
    "#onebox-root .igwrap{margin-top:14px}" +
    "#onebox-root .igself{max-width:640px;margin:0 auto}" +
    /* Profile header laid out like the Instagram app: handle on top, photo
       beside the three counts, then the name, category and bio. */
    "#onebox-root .igself,#onebox-root .igself *{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#000}" +
    /* Measured off the Instagram app on a 390 pt iPhone: 17 pt bold handle after a
       thin 24 pt chevron; 86 pt photo; name 15.5 pt semibold beside it with the
       three counts (17 pt semibold over 14.5 pt labels) left-aligned under it. */
    "#onebox-root .igtop{display:flex;align-items:center;gap:7px;font-weight:700;font-size:18.5px;padding:6px 2px 16px;letter-spacing:-.01em}" +
    "#onebox-root .igtop .igcheck{width:18px;height:18px;flex:none;margin-left:-3px}" +
    "#onebox-root .igself .ighead{display:flex;align-items:center;gap:20px;padding:0 6px 14px 2px;border-bottom:0}#onebox-root .igright{flex:1;min-width:0;display:grid;gap:9px;align-content:center}" +
    "#onebox-root .igpic{width:82px;height:82px;border-radius:50%;object-fit:cover;flex:none;border:1px solid #dbdbdb;background:#fafafa;box-shadow:0 0 0 2px #fff,0 0 0 3px #e6e6e6;margin:3px}" +
    "#onebox-root .igpic-empty{display:flex;align-items:center;justify-content:center;font-size:30px}" +
    "#onebox-root .igstats{display:flex;justify-content:flex-start;text-align:left;gap:35px;padding:0 12px 0 0}" +
    "#onebox-root .igstats div{line-height:1.2;min-width:0}#onebox-root .igstats b{display:block;font-size:15.5px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.01em}#onebox-root .igstats span{display:block;font-size:14px;margin-top:1px}" +
    "#onebox-root .igname{font-weight:700;font-size:14px;line-height:1.25;overflow-wrap:anywhere}" +
    "#onebox-root .igcat{font-size:14px;color:#737373;padding:0 6px 0 2px;line-height:1.3}" +
    "#onebox-root .igbio{font-size:14px;margin:2px 6px 10px 2px;line-height:1.35;white-space:pre-line;overflow-wrap:anywhere}" +
    "#onebox-root .igtop-d,#onebox-root .igcat-d,#onebox-root .igbio-d{display:none}" +
    /* Desktop = instagram.com's profile header: 150 px photo on the left; to
       its right the handle (20 px), the name, the three counts on ONE line
       ("40 posts  329 followers  97 following"), then category and bio.
       Nothing above or below the photo. */
    "@media(min-width:768px){#onebox-root .igself>.igtop,#onebox-root .igself>.igcat,#onebox-root .igself>.igbio{display:none}" +
    "#onebox-root .igtop-d{display:flex;padding:0;font-size:20px;font-weight:600}#onebox-root .igcat-d,#onebox-root .igbio-d{display:block;margin:0;padding:0}" +
    "#onebox-root .igself .ighead{align-items:flex-start;gap:44px;padding:8px 10px 22px 10px}#onebox-root .igright{gap:12px;align-content:start;padding-top:2px}" +
    "#onebox-root .igpic{width:150px;height:150px;margin:0;box-shadow:none;border:1px solid #dbdbdb}" +
    "#onebox-root .igpic-empty{font-size:54px}" +
    "#onebox-root .igstats{gap:40px;padding:0}#onebox-root .igstats div{display:flex;align-items:baseline;gap:5px;font-size:16px}#onebox-root .igstats b{display:inline;font-size:16px}#onebox-root .igstats span{display:inline;font-size:16px;margin:0}" +
    "#onebox-root .igname{font-size:14px;font-weight:600}}" +
    /* In-funnel picture viewer: tap a tile → full picture, swipe or arrows
       between all the posts, X / backdrop / Esc to close. No link out. */
    "#onebox-root.lb-open .stickycta{display:none}" +
    "#onebox-root .iglb{position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.94);display:flex;align-items:center;justify-content:center;touch-action:pan-y;-webkit-user-select:none;user-select:none}" +
    "#onebox-root .iglb img{max-width:100vw;max-height:88vh;object-fit:contain;display:block}" +
    "#onebox-root .iglb .lbx{position:absolute;top:env(safe-area-inset-top,0px);right:0;padding:12px 18px;color:#fff;font-size:30px;line-height:1;background:none;border:0;cursor:pointer}" +
    "#onebox-root .iglb .lbp,#onebox-root .iglb .lbn{position:absolute;top:50%;transform:translateY(-50%);padding:18px 10px;color:#fff;font-size:36px;line-height:1;background:none;border:0;opacity:.8;cursor:pointer}#onebox-root .iglb .lbp{left:0}#onebox-root .iglb .lbn{right:0}" +
    "#onebox-root .iggrid span{cursor:pointer}" +
    "#onebox-root .iggrid>span{position:relative}#onebox-root .iggrid .igreel{position:absolute;top:6px;right:6px;width:19px;height:19px;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))}" +
    "#onebox-root .iglb .lbmedia{display:flex;align-items:center;justify-content:center;max-width:100vw}#onebox-root .iglb video{max-width:100vw;max-height:88vh;display:block;background:#000}" +
    /* Google reviews cards */
    "#onebox-root .grev{max-width:640px;margin:0 auto}" +
    "#onebox-root .grevhead{display:flex;align-items:center;gap:14px;padding:0 6px 12px}" +
    "#onebox-root .grevg{font-family:Arial,Helvetica,sans-serif;font-weight:700;font-size:24px;letter-spacing:-.5px;line-height:1}" +
    "#onebox-root .grevscore{font-size:30px;font-weight:700;line-height:1;color:#1c2b3a}" +
    "#onebox-root .grevstars{color:#fbbc04;font-size:17px;letter-spacing:1px;line-height:1.2}#onebox-root .grevstars.small{font-size:14px;margin-top:8px}" +
    "#onebox-root .grevcount{font-size:13px;color:#697a91;margin-top:2px}" +
    "#onebox-root .grevrow{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;padding:2px 6px 12px;-webkit-overflow-scrolling:touch;scrollbar-width:none}#onebox-root .grevrow::-webkit-scrollbar{display:none}" +
    "#onebox-root .grevcard{flex:0 0 84%;max-width:360px;scroll-snap-align:start;background:#fff;border:1px solid #e4ebf2;border-radius:14px;padding:14px;box-shadow:0 6px 18px -12px rgba(0,0,0,.25)}" +
    "#onebox-root .grevwho{display:flex;align-items:center;gap:10px}" +
    "#onebox-root .grevav{position:relative;width:40px;height:40px;border-radius:50%;flex:none;display:grid;place-items:center;color:#fff;font-weight:700;font-size:17px;overflow:hidden}#onebox-root .grevav img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}" +
    "#onebox-root .grevname{font-weight:600;font-size:14px;color:#1c2b3a}#onebox-root .grevwhen{font-size:12px;color:#697a91}" +
    "#onebox-root .grevtxt{font-size:14px;line-height:1.45;margin:6px 0 0;color:#1c2b3a;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-line}#onebox-root .grevcard.open .grevtxt{display:block;-webkit-line-clamp:unset}" +
    "#onebox-root .grevmore{margin-top:4px;font-size:13px;color:#697a91;background:none;border:0;padding:0;cursor:pointer;font-family:inherit}" +
    "@media(min-width:640px){#onebox-root .grevrow{flex-wrap:wrap;overflow:visible}#onebox-root .grevcard{flex:1 1 46%;max-width:none}}" +
    "#onebox-root .iggrid{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin-top:14px}#onebox-root .iggrid>*{display:block;aspect-ratio:1/1;overflow:hidden;background:#f1f3f6}#onebox-root .iggrid img{width:100%;height:100%;object-fit:cover;display:block}" +
    /* Elfsight IG header: put the Follow button beside the stats row
       (their CSS stacks the header as a column) to save a scroll. */
    "#onebox-root .eapps-instagram-feed-header-inner{display:flex!important;flex-direction:row!important;flex-wrap:wrap!important;align-items:center;justify-content:center;column-gap:12px;row-gap:6px}" +
    "#onebox-root .eapps-instagram-feed-header-inner > :first-child{flex-basis:100%}" +
    "#onebox-root .eapps-instagram-feed-header-stats{margin:0!important;flex:0 1 auto;min-width:0}" +
    "#onebox-root .eapps-instagram-feed-header-follow-button-wrapper,[class*=\"eapps-\"][class*=\"follow-button\"]{display:none!important}" +
    "#onebox-root .doneburst{font-size:54px;text-align:center;margin:2px 0 4px;line-height:1;animation:obpop .45s cubic-bezier(.2,1.6,.4,1) both}" +
    "@keyframes obpop{0%{transform:scale(.3);opacity:0}100%{transform:scale(1);opacity:1}}" +
    "#onebox-root .donehead{font-size:clamp(22px,4vw,27px);color:var(--teal-deep)}" +
    "#onebox-root .donesub{text-align:center;font-family:var(--form);font-size:14.5px;color:var(--ink-soft);margin:6px 0 14px}" +
    "#onebox-root .donecard{border-color:var(--teal);background:#f0fbfa;box-shadow:0 10px 24px -14px rgba(18,181,176,.55)}" +
    "#onebox-root .donecard h3{color:var(--teal-deep)}" +
    "#onebox-root .donecard .confwhen{font-size:18px}" +
    /* Owner 11/29/2026: the date and "Your appointment is confirmed" each stay
       on ONE line; fitOneLine() shrinks the type a little on narrow phones. */
    "#onebox-root .donecard h3,#onebox-root .donecard .confwhen{white-space:nowrap}" +
    "#onebox-root .donefollow{display:block;text-align:center;margin:16px auto 0;max-width:340px;padding:12px 18px;border-radius:12px;color:#fff;font-family:var(--form);font-weight:700;font-size:14.5px;text-decoration:none;background:linear-gradient(45deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888);box-shadow:0 8px 18px -10px rgba(204,35,102,.6)}" +
    "#onebox-root .donecal{display:block;width:100%;text-align:center;margin:16px auto 0;max-width:340px;padding:12px 18px;border:0;border-radius:12px;cursor:pointer;color:#fff;font-family:var(--form);font-weight:700;font-size:14.5px;background:var(--teal-deep);box-shadow:0 8px 18px -10px rgba(14,156,156,.6)}" +
    "#onebox-root .donecal:active{filter:brightness(.95)}" +
    /* Apple + Google side by side (cal_direct studios, owner 12/17/2026). */
    "#onebox-root .donecal2{display:flex;gap:8px;max-width:340px;margin:16px auto 0}" +
    "#onebox-root .donecal2 .donecal{flex:1 1 0;min-width:0;margin:0;display:flex;align-items:center;justify-content:center;gap:6px;padding:12px 6px;font-size:14px;white-space:nowrap;text-decoration:none}" +
    "#onebox-root .donecal2 svg{width:16px;height:16px;flex:none}" +
    "#onebox-root .donecal2 .donecal-a{background:#111315;color:#fff;box-shadow:0 8px 18px -10px rgba(0,0,0,.55)}" +
    "#onebox-root .donecal2 .donecal-g{background:#fff;color:#111315;border:1.5px solid var(--teal);box-shadow:none}" +
    "#onebox-root .donecalhint{text-align:center;font-family:var(--form);font-size:12px;color:var(--ink-soft);margin:6px 0 0}" +
    "#onebox-root .donenote{text-align:center;font-family:var(--form);font-size:13.5px;color:var(--ink-soft);margin:14px 0 0}" +
    "#onebox-root .confetti{position:absolute;left:0;right:0;top:0;height:0;pointer-events:none}" +
    "#onebox-root .confetti i{position:absolute;top:-14px;width:8px;height:14px;border-radius:2px;opacity:0;animation-name:obfall;animation-timing-function:linear;animation-fill-mode:forwards}" +
    "@keyframes obfall{0%{transform:translateY(0) rotate(0);opacity:1}100%{transform:translateY(72vh) rotate(560deg);opacity:0}}" +
    "@media(prefers-reduced-motion:reduce){#onebox-root .confetti{display:none}#onebox-root .doneburst{animation:none}}" +
    /* Thank-you step WITH the shared video (owner 12/16/2026: "fit one
       mobile screen", calendar + Instagram buttons visible without
       scrolling on his iPhone). Only pages showing the video get the
       tyv-on class; every other page keeps the layout above. */
    "#onebox-root.tyv-on .trust{margin-bottom:8px}" +
    "#onebox-root.tyv-on .trust p{font-size:12.5px}" +
    "#onebox-root.tyv-on .slide{padding-top:10px;padding-bottom:16px}" +
    "#onebox-root.tyv-on .donehead{margin-bottom:8px}" +
    "#onebox-root.tyv-on .donesub{display:none}" +
    /* Owner 12/17/2026: "video in a bigger size like the other boxes":
       full width of the confirmed card and buttons. */
    "#onebox-root.tyv-on .tyvid{max-width:340px;margin:0 auto 10px}" +
    "#onebox-root.tyv-on .tyvid .tyvlbl{font-size:12.5px;margin:0 0 4px}" +
    "#onebox-root.tyv-on .tyvid video{border-radius:10px}" +
    "#onebox-root.tyv-on .donecard{padding:11px 14px 10px;margin-bottom:0}" +
    "#onebox-root.tyv-on .donecard h3{margin-bottom:4px;font-size:15px}" +
    "#onebox-root.tyv-on .donecard .confwhen{font-size:17px}" +
    "#onebox-root.tyv-on .donecard .confrel{margin:0 0 4px!important}" +
    "#onebox-root.tyv-on .donecard p{margin-bottom:4px}" +
    "#onebox-root.tyv-on .donecard p:last-child{margin-bottom:0;font-size:12px;line-height:1.4}" +
    "#onebox-root.tyv-on .donecal{margin-top:10px;padding:10px 16px}" +
    "#onebox-root.tyv-on .donecal2{margin-top:10px}" +
    "#onebox-root.tyv-on .donecal2 .donecal{padding:10px 6px}" +
    "#onebox-root.tyv-on .donefollow{margin-top:8px;padding:10px 16px;font-size:14px}" +
    "#onebox-root.tyv-on .donenote{margin-top:10px;font-size:12.5px}" +
    /* Small phones (iPhone SE: ~560px visible in Safari): drop the
       "Trusted by" line and the small line above the video. */
    "@media (max-height:620px){#onebox-root.tyv-on .trust,#onebox-root.tyv-on .tyvid .tyvlbl{display:none}}" +
    "#onebox-root .slide{position:relative}" +
    "#onebox-root .studio img{width:100%;display:block;border-radius:10px}" +
    "#onebox-root .vidbox{position:relative;cursor:pointer;margin:0 2px 14px;border-radius:10px;overflow:hidden;background:#000}" +
    "#onebox-root .vidbox img{width:100%;display:block;opacity:.92}" +
    "#onebox-root .vplay{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;padding-left:4px}" +
    "#onebox-root .vidplayer{width:100%;display:block;border-radius:10px;margin:0 2px 14px}" +
    "#onebox-root .contactblock{text-align:center;padding:30px 20px 34px;border-top:1px solid var(--line)}" +
    "#onebox-root .contactblock img{max-height:70px;width:auto;margin:0 auto 12px;display:block}" +
    "#onebox-root .contactblock p{margin:2px 0;font-family:var(--headline);font-weight:700;font-size:16px;color:#000}" +
    "#onebox-root .footer{background:var(--footer);color:#c6cacd;text-align:center;padding:26px 20px;font-size:13px}";
  var st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  var DEFAULT_SURVEY = [
    { k: "area", q: "Which Area(s) Would You Like Treated?", o: ["Lips", "Eyebrows"] },
    { k: "had_pmu", q: "Have You Ever Had Permanent Makeup Before?", o: ["Yes", "No"] },
    { k: "age", q: "What Age Group Are You In?", o: ["18-24", "24-30", "30-36", "36-42", "42-54", "54-65", "65+"] },
    { k: "commute", q: "Our Address is " + ADDR + ". Is This commutable for you?", o: ["Yes", "No"] },
    { k: "serious", q: "On A Scale From 1-10 How Serious Are You About Getting This Treatment?", o: ["0-2", "3-6", "7-9", "10 I Want This Treatment!"] },
    { k: "aftercare", q: "Would you like a FREE Aftercare Kit?", o: ["Yes", "No"] }
  ];
  /* Per-client survey (OB - Survey Questions custom value, edited on the
     dashboard's Start Setup panel): one question per line, in the form
       Question text? | Option 1; Option 2; Option 3
     {address} in the text becomes the studio address. Lines that don't
     parse (no "|", fewer than 2 options) are skipped; an empty value
     keeps the standard six. Name/phone/email always close the survey —
     the lead submission depends on them. */
  var CUSTOM_SURVEY = [];
  /* A custom question that IS one of the standard six (options edited,
     wording tweaked) must keep the standard KEY: the submit payload, the
     server's disqualify rules, and the GHL contact-field mapping all
     depend on those keys. Slug keys are only for genuinely new questions
     (bitten 2026-09-17: Brows By Kali's rebuilt survey slug-keyed all six
     answers, so every contact field arrived empty and her workflows and
     the disqualify gate silently broke). */
  var CANON = [
    [/which area/i, "area"],
    [/(permanent makeup|pmu|smp|micropigmentation) before/i, "had_pmu"],  // SMP by Rosell asks "had SMP before" (10/28/2026)
    [/age group/i, "age"],
    [/commutable/i, "commute"],
    [/how serious/i, "serious"],
    [/aftercare kit/i, "aftercare"],
    /* Two questions of the older GHL survey pages (CC Styling, 12/16/2026):
       a studio that asks them again gets the answers in its own contact
       fields (lib/onebox SURVEY_FIELD_MATCHERS), so its new-lead text that
       reads those fields is full again. */
    [/how soon do you want/i, "when_ready"],
    [/best day and time to call/i, "best_time"]
  ];
  var usedK = {};
  String(C.surveyRaw || "").split(/\r?\n/).forEach(function (line, i) {
    if (/^\s*\/\//.test(line)) return; // question paused on the dashboard
    var bar = line.indexOf("|");
    if (bar < 0) return;
    var q = line.slice(0, bar).trim().replace(/\{address\}/gi, ADDR);
    var o = line.slice(bar + 1).split(";").map(function (s) { return s.trim(); }).filter(Boolean);
    /* A single-option question still matters (a one-service artist's
       "Which Area?" = Eyebrows): dropping it silently removed the question
       from Two.FacedxBae's funnel and left the contact field empty. Only a
       line with NO options is skipped. */
    if (!q || o.length < 1) return;
    var k = null;
    for (var ci = 0; ci < CANON.length; ci++) {
      if (CANON[ci][0].test(q)) { k = CANON[ci][1]; break; }
    }
    if (!k || usedK[k]) {
      k = q.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 28) || "q" + (i + 1);
      if (usedK[k]) k = k.slice(0, 25) + "_q" + (i + 1);
    }
    usedK[k] = 1;
    /* "Question | (text)" = the lead types the answer (e.g. "What is the
       best day and time to call?") instead of picking an option. */
    if (o.length === 1 && /^\(text\)$/i.test(o[0])) {
      CUSTOM_SURVEY.push({ k: k, q: q, type: "text", ph: "Type your answer", free: true });
      return;
    }
    CUSTOM_SURVEY.push({ k: k, q: q, o: o });
  });
  var QUESTIONS = (CUSTOM_SURVEY.length ? CUSTOM_SURVEY : DEFAULT_SURVEY).concat([
    { k: "full_name", q: "Full Name", type: "text", ph: "Full Name" },
    { k: "phone", q: "Phone Number", type: "tel", ph: "Phone Number" },
    { k: "email", q: "Email Address", type: "email", ph: "Email Address" }
  ]);
  if (SHORTQ_V === "b") {
    QUESTIONS = QUESTIONS.filter(function (x) { return x.k !== "commute" && x.k !== "aftercare"; });
  }
  var N = QUESTIONS.length;
  var state = { eventIds: {}, answers: {}, submitted: false };
  var qi = 0, phase = "survey";

  /* -- lead submission ------------------------------------------------
     Sends the finished survey into GHL so the contact is created and the
     sub-account's automations fire. Endpoint + payload are confirmed
     during the Ivan pilot (captured from the live survey's own submit);
     until then failures are logged, never shown to the lead.            */
  function sendLead(stage) {
    if (PREVIEW_MODE) return;
    var a = state.answers;
    var payload = {
      stage: stage,
      slug: C.slug || "",
      experimentId: C.experimentId || "",
      variantKey: C.variantKey || "",
      eventId: state.eventIds.Lead || "",
      fbp: cookie("_fbp"),
      fbc: cookie("_fbc"),
      pageUrl: location.href,
      firstAdUrl: firstAd.u,
      firstAdAt: firstAd.t,
      surveyId: C.surveyId || "",
      locationId: C.locationId || "",
      full_name: a.full_name || "",
      phone: a.phone || "",
      email: a.email || "",
      area: a.area || "",
      had_pmu: a.had_pmu || "",
      age: a.age || "",
      commutable: a.commute || "",
      seriousness: a.serious || "",
      aftercare_kit: a.aftercare || "",
      deprow: DEPROW_V,
      scar: AB2_ON ? SCAR_V : "",
      shortq2: AB2_ON ? SHORTQ_V : "",
      offer3: OFFER_V,
      igw: IGW_V,
      price: PRICE_V === "a" || PRICE_V === "p" ? PRICE_V : "",
      priceGrp: PRICE_V === "a" || PRICE_V === "p" ? PRICE_GRP : "",
      trust: TRUST_ON && !PREVIEW_MODE ? trustArm(a.phone) : "",
      total: TOTAL_ON && !PREVIEW_MODE && priceRows().length ? totalArm(a.phone) : "",
      source: "onebox"
    };
    /* Genuinely new custom-survey questions ride along too — anything in
       the answers state the fixed fields above don't already carry. */
    var FIXED = { full_name: 1, phone: 1, email: 1, area: 1, had_pmu: 1, age: 1, commute: 1, serious: 1, aftercare: 1 };
    for (var ak in a) {
      if (a[ak] && !FIXED[ak] && payload[ak] === undefined) payload[ak] = String(a[ak]).slice(0, 200);
    }
    try {
      var url = C.submitUrl || "";
      if (!url) { console.warn("[onebox] no submitUrl configured; lead:", payload); return; }
      payload.email = a.email || "";
      /* The visitor id the page beacons use (visit, render, Instagram
         slider), so slider use can be matched to who picked a time / paid
         (owner, 10/29/2026). */
      try { payload.visitorId = localStorage.getItem("ob_vid") || ""; } catch (e) {}
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(function (e) { console.warn("[onebox] submit failed", e); });
    } catch (e) { console.warn("[onebox] submit failed", e); }
  }

  function submitLead() {
    if (state.submitted) return;
    state.submitted = true;
    pixelTrack("Lead");
    sendLead("complete");
  }
  function partialLead() {
    if (state.partialSent || state.submitted) return;
    state.partialSent = true;
    sendLead("partial");
  }

  /* ------------------------------------------------------------------ */
  if (V2) root.classList.add("v2");
  if (C.bigOffer) root.classList.add("bigoffer");
  root.innerHTML =
    '<div class="topbar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg><span>' + esc(ADDR) + "</span></div>" +
    (TOPBAR_V === "b" ? "" : '<div class="callbar">Call Us Today:' + (PHONE ? " " + esc(PHONE) : "") + "</div>") +
    '<div class="wrap">' +
    (LOGO ? '<img class="biglogo" src="' + esc(fastImg(LOGO, 320)) + '" fetchpriority="high" alt="' + esc(BIZ) + ' logo">' : "") +
    /* Per-studio (extras.noTrustCount, owner 12/10/2026: House Of Elegance Salon): stars only, no "Trusted by" line. */
    '<div class="trust">' + (C.noTrustCount ? "" : "<p>Trusted by 5,600+ Happy Clients</p>") + '<div class="stars">&#9733;&#9733;&#9733;&#9733;&#9733;</div></div>' +
    '<p class="lede">' + (C.congrats ? esc(C.congrats)
      : "Congrats on claiming " + (OFFERR ? '<b class="ledeoffer">' + esc(OFFERR) + "</b>" : "") + "<br>All Permanent Makeup Packages!") + "</p>" +
    '<h1 class="page">' + esc(C.headline || "Fill Out Our Quiz To See If You Qualify") + "</h1>" +
    '<p class="sub">' + esc(C.sub || "(30 Seconds)") + "</p>" +
    '<div class="box"><div class="rail"><span id="ob-rail">&nbsp;</span></div>' +
    '<div class="slide" id="ob-slide"></div></div>' +
    '<div id="ob-extras"></div>' +
    "</div>" +
    '<div class="contactblock">' +
    (LOGO ? '<img src="' + esc(fastImg(LOGO, 160)) + '" alt="" loading="lazy">' : "") +
    (PHONE ? "<p>" + esc(PHONE) + "</p>" : "") +
    (ADDR ? "<p>" + esc(ADDR) + "</p>" : "") +
    "</div>" +
    '<div class="footer">&copy; ' + new Date().getFullYear() + " " + esc(BIZ) + ". All Rights Reserved.</div>";

  var railEl = document.getElementById("ob-rail");
  var slideEl = document.getElementById("ob-slide");
  var boxEl = root.querySelector(".box");

  /* The Fanbasis checkout boots into a persistent host OUTSIDE the slide
     (the slide's innerHTML is wiped on every phase change, and moving an
     iframe reloads it — killing its one-time session). Booting starts at
     the CONFIRM step, so the visitor's read-and-decide dwell time overlaps
     the vendor's slow boot; the deposit step just reveals it. Backing out
     to confirm/booking keeps it warm — only returning to the survey (where
     name/email can change) tears it down. */
  var fbHost = document.createElement("div");
  fbHost.className = "fbslot fbhost";
  if (boxEl) boxEl.appendChild(fbHost);
  var fbBack = document.createElement("button");
  fbBack.type = "button";
  fbBack.className = "backlink";
  fbBack.innerHTML = "&larr; Back";
  fbBack.style.display = "none";
  fbBack.style.marginBottom = "20px";
  fbBack.onclick = function () { show("booking", "prev"); };
  if (boxEl) boxEl.appendChild(fbBack);
  /* The congrats headline is a forced two-liner ("Congrats on claiming
     <offer>" / "All Permanent Makeup Packages!"). A long offer custom
     value or a narrow phone would wrap a third line - shrink the font
     until both halves hold their line (re-run after webfont load, since
     metrics shift). */
  (function fitLede() {
    var el = root.querySelector(".lede");
    if (!el) return;
    /* Big offer line: three lines on purpose, so only keep the offer inside the page width. */
    if (C.bigOffer) {
      var big = el.querySelector(".ledeoffer");
      if (!big) return;
      var fitBig = function () {
        big.style.fontSize = "";
        var w = el.clientWidth, px = parseFloat(getComputedStyle(big).fontSize);
        while (px > 14 && big.scrollWidth > w) {
          px -= 1;
          big.style.fontSize = px + "px";
        }
      };
      fitBig();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitBig);
      return;
    }
    function fit() {
      el.style.fontSize = "";
      var fs = parseFloat(getComputedStyle(el).fontSize);
      while (fs > 11 && el.getBoundingClientRect().height / (fs * 1.3) > 2.1) {
        fs -= 1;
        el.style.fontSize = fs + "px";
      }
    }
    fit();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  })();

  var fbPreconnected = false;
  function fbPreconnect() {
    if (fbPreconnected) return;
    fbPreconnected = true;
    ["https://cdn.embedded.fanbasis.io", "https://www.fanbasis.com", "https://embedded.fanbasis.io"].forEach(function (h) {
      var l = document.createElement("link");
      l.rel = "preconnect";
      l.href = h;
      document.head.appendChild(l);
    });
  }

  /* FAQ videos are click-to-play: a poster + play button until tapped, so
     six mp4s never weigh down the page load. */
  /* Keep visitors in the funnel: any Instagram-bound link in the widget
     (Follow button, username, post tiles, the post lightbox — which can
     mount on <body>) stays visible but never navigates away. Elfsight's
     own popup-open handler still runs, so posts keep opening in the
     lightbox. Bound on document so the portaled popup is covered too. */
  document.addEventListener("click", function (e) {
    if (phase === "done") return; // paid — following on Instagram is welcome now
    if (!e.target || !e.target.closest) return;
    /* Any Instagram-bound anchor, anywhere (some widget templates render
       the header links CLASSLESS, so ancestor-class selectors miss them).
       Post links (/p/, /reel/) only cancel navigation — Elfsight's own
       handler still opens the on-page lightbox; profile/header/follow
       links die completely. */
    var ig = e.target.closest('a[href*="instagram.com"]');
    if (ig) {
      e.preventDefault();
      if (!/instagram\.com\/(p|reel|tv)\//i.test(String(ig.href || ""))) e.stopImmediatePropagation();
      return;
    }
    /* Anything else that would carry the visitor OUT of the funnel from a
       widget (Follow buttons the CSS missed, profile links, Google-review
       "view on Google" links) dies completely — Elfsight opens these via
       its own JS, so preventDefault alone was not enough (bitten: the
       Follow button kept leaking visitors mid-booking, Netzah 2026-09-19). */
    var leak = e.target.closest('[class*="eapps-"] a[target="_blank"], [class*="eapps-"] [class*="follow"], [class*="es-popup"] a[target="_blank"]');
    if (leak) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  /* Elfsight navigates via window.open, which no click handler can veto —
     filter the destinations instead. Checkout popups (Commas 3-D Secure)
     are untouched. */
  (function () {
    var realOpen = window.open;
    window.open = function (u) {
      if (phase !== "done" && /instagram\.com|facebook\.com|google\.[a-z.]+\/(maps|search)|goo\.gl/i.test(String(u || ""))) return null;
      return realOpen.apply(window, arguments);
    };
  })();

  document.getElementById("ob-extras").addEventListener("click", function (e) {
    var bv = e.target && e.target.closest ? e.target.closest(".bavid") : null;
    if (bv) { e.preventDefault(); baVidOpen(bv.getAttribute("data-v"), bv.getAttribute("data-p")); return; }
    var t = e.target;
    while (t && t !== document && !(t.className && String(t.className).indexOf("vidbox") > -1)) t = t.parentNode;
    if (!t || t === document) return;
    var v = document.createElement("video");
    v.className = "vidplayer";
    v.controls = true; v.autoplay = true; v.playsInline = true; v.preload = "metadata";
    v.src = t.getAttribute("data-v");
    t.parentNode.replaceChild(v, t);
  });
  /* Before/after video viewer: same dark overlay as the IG slider; the
     video is created only now, so nothing downloads until the tap. */
  function baVidOpen(src, poster) {
    if (!src) return;
    var ov = document.createElement("div"); ov.className = "iglb";
    ov.innerHTML = '<button class="lbx" type="button" aria-label="Close">&#215;</button>' +
      '<div class="lbmedia"><video playsinline controls preload="auto"></video></div>';
    var v = ov.querySelector("video");
    if (poster) v.poster = poster;
    v.src = src;
    var close = function () {
      if (!ov.parentNode) return;
      try { v.pause(); } catch (e2) {}
      ov.parentNode.removeChild(ov); root.classList.remove("lb-open"); document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
    };
    var onKey = function (k) { if (k.key === "Escape") close(); };
    ov.addEventListener("click", function (k) { if (k.target === ov || (k.target.closest && k.target.closest(".lbx"))) close(); });
    document.addEventListener("keydown", onKey);
    root.appendChild(ov); root.classList.add("lb-open"); document.body.style.overflow = "hidden";
    try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () { v.muted = true; v.play().catch(function () {}); }); } catch (e3) {}
  }
  var firstShow = true;
  var interacted = false;
  root.addEventListener("pointerdown", function () { interacted = true; }, { passive: true });
  root.addEventListener("keydown", function () { interacted = true; });
  function focusBox() {
    try {
      var tall = phase === "deposit" || phase === "booking" ||
        boxEl.getBoundingClientRect().height >= window.innerHeight - 40;
      /* "Reduce Motion" turns smooth scrolling into a no-op, which would
         drop the focus behaviour entirely — jump instantly instead. */
      var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      boxEl.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: tall ? "start" : "end" });
    } catch (e) {}
  }

  function rail() {
    var wrap = railEl.parentNode;
    wrap.style.display = phase === "survey" ? "none" : "";
    if (phase === "survey") return;
    var pct, label;
    if (phase === "booking") { pct = 85; label = "You’re Almost Done…"; }
    else if (phase === "confirm") { pct = 88; label = "You\u2019re Almost Done\u2026"; }
    else if (phase === "deposit") { pct = 90; label = "Last Step…"; }
    else if (phase === "done") { pct = 100; label = FLOW_V1 ? "All Set ✓" : "Confirmed ✓"; }
    else { pct = 100; label = "100%"; }
    railEl.style.width = pct + "%";
    railEl.textContent = label;
  }

  function slideSurvey() {
    var q = QUESTIONS[qi];
    var back = qi > 0 ? '<button type="button" class="backlink" id="ob-prev">&larr; Back</button>' : "";
    if (q.type) {
      var extra = q.k === "full_name"
        ? ' autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="next"'
        : q.k === "phone" ? ' inputmode="tel" enterkeyhint="next"'
        : ' autocapitalize="none" spellcheck="false" enterkeyhint="done"';
      var note = (q.k === "phone" || q.k === "email")
        ? '<p class="trustnote">&#128274; Only used to confirm your ' + APPT + ' &mdash; no spam.</p>' : "";
      var submitBtn = qi === N - 1
        ? (FLOW_V1
          /* V1 flow ends here — no booking step to promise. */
          ? '<button type="button" class="confyes" id="ob-submit" style="margin-top:16px"><b>Claim My Offer &rarr;</b></button>'
          : '<button type="button" class="confyes" id="ob-submit" style="margin-top:16px"><b>See My Available Times</b>' +
            '<span>Next: pick your ' + APPT + "</span></button>")
        : '<button type="button" class="confyes" id="ob-submit" style="margin-top:16px"><b>Continue &rarr;</b></button>';
      return '<label class="qlabel" for="ob-f">' + esc(q.q) + '\u00A0<em>*</em></label>' +
        '<input class="field" id="ob-f" type="' + q.type + '" placeholder="' + esc(q.ph) + '" value="' +
        esc(state.answers[q.k] || "") + '" autocomplete="' + (q.free ? "off" : q.k === "phone" ? "tel" : q.k === "email" ? "email" : "name") + '"' + (q.free ? ' maxlength="200"' : "") +
        extra + '><p class="err" id="ob-err"></p>' + note + submitBtn + back;
    }
    return '<p class="qlabel">' + esc(q.q) + '\u00A0<em>*</em></p><div class="opts">' +
      q.o.map(function (o) {
        return '<label class="opt"><input type="radio" name="ob-o" value="' + esc(o) + '"' +
          (state.answers[q.k] === o ? " checked" : "") + ">" + esc(o) + "</label>";
      }).join("") + '</div><p class="err" id="ob-err"></p>' + back;
  }

  /* Native date & time picker fed by the calendar's real availability
     (our /api/onebox/slots proxy of GHL free-slots). Picking a time books
     the appointment server-side with the survey's data — no extra form —
     and only a confirmed booking advances to the deposit step. */
  var calState = { y: 0, m: 0, day: null, dates: {}, loading: false, error: "", booking: false, memo: {}, hopped: false };

  function monthKeyDates() {
    var out = [];
    for (var k in calState.dates) if (calState.dates[k] && calState.dates[k].length) out.push(k);
    return out;
  }

  /* Side p of the price test: the prices for the area(s) she picked, from
     the same studio settings the AI quotes. Brows of a returning client use
     the "had PMU" price when the studio set one. Empty = no known price,
     so the page keeps today's heading. */
  function priceMoney(v) { var n = parseFloat(String(v || "").replace(/[^0-9.]/g, "")); return n > 0 ? n : 0; }
  function priceFmt(n) { return "$" + (n % 1 ? n.toFixed(2) : String(n)); }
  function priceRows() {
    var area = String(state.answers.area || "") || (PREVIEW_MODE ? "Eyebrows" : "");
    var had = /^yes/i.test(String(state.answers.had_pmu || ""));
    var out = [];
    var add = function (label, o, d) { var dn = priceMoney(d), on = priceMoney(o); if (dn) out.push({ l: label, o: on > dn ? on : 0, d: dn }); };
    if (/brow/i.test(area)) {
      if (had && priceMoney(C.discountedPriceBrowsHadPmu)) add("eyebrows", C.originalPriceBrowsHadPmu, C.discountedPriceBrowsHadPmu);
      else add("eyebrows", C.originalPrice, C.discountedPrice);
    }
    if (/lip/i.test(area)) add("lips", C.originalPriceLips, C.discountedPriceLips);
    if (/liner/i.test(area)) add("eyeliner", C.originalPriceEyeliner, C.discountedPriceEyeliner);
    return out;
  }
  function priceHeadHTML(bookNoun) {
    if (PRICE_V !== "p") return "";
    var rows = priceRows();
    if (!rows.length) return "";
    if (rows.length === 1) {
      var r = rows[0];
      return '<div class="obprice"><div><p class="obprice-t">' +
        (r.o ? "Book now, save " + priceFmt(r.o - r.d) : "Book Your " + bookNoun + " NOW") + "</p>" +
        '<p class="obprice-s">Your price for ' + r.l + "</p></div>" +
        '<div class="obprice-n">' + (r.o ? "<s>" + priceFmt(r.o) + "</s>" : "") + "<b>" + priceFmt(r.d) + "</b></div></div>";
    }
    return '<div class="obprice obprice-m"><p class="obprice-t">Book now &amp; claim your prices</p>' +
      rows.map(function (r) {
        return '<div class="obprice-r"><span>' + r.l.charAt(0).toUpperCase() + r.l.slice(1) + "</span><span>" +
          (r.o ? "<s>" + priceFmt(r.o) + "</s>" : "") + "<b>" + priceFmt(r.d) + "</b></span></div>";
      }).join("") + "</div>";
  }

  function slideBooking() {
    if (!calState.y) {
      var n = new Date();
      calState.y = n.getFullYear(); calState.m = n.getMonth();
    }
    var bookNoun = VIDEO ? "Video Consultation" : "Appointment";
    var priceHead = priceHeadHTML(bookNoun);
    return (state.bookErr ? '<p class="bookerr">' + state.bookErr + "</p>" : "") +
      (priceHead || '<h2 class="phead">' + (C.bookingHead ? esc(C.bookingHead) : OFFERR
      ? "Book Your " + bookNoun + ' NOW<br><span class="pheadoffer">to Claim ' + esc(OFFERR) + "</span>"
      : "Book Your " + bookNoun + " NOW!") + "</h2>") +
      '<div id="ob-calbox">' + calHTML() + "</div>" +
      '<button type="button" class="backlink" id="ob-prev">&larr; Back</button>';
  }

  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function calHTML() {
    if (calState.loading) return '<div class="skel"><div></div><div></div><div></div></div>' +
      '<p class="obcal-note">Finding open times&hellip;</p>';
    if (calState.error) {
      return '<p class="obcal-note">' + esc(calState.error) + '</p>' +
        '<div class="cal-nav"><button type="button" id="ob-retry" style="width:auto;padding:0 14px;border-radius:8px">Try again</button></div>';
    }
    var y = calState.y, m = calState.m;
    var first = new Date(y, m, 1).getDay();
    var days = new Date(y, m + 1, 0).getDate();
    var cells = "";
    ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].forEach(function (d) { cells += '<div class="dow">' + d + "</div>"; });
    for (var i = 0; i < first; i++) cells += "<div></div>";
    for (var d = 1; d <= days; d++) {
      var key = y + "-" + pad2(m + 1) + "-" + pad2(d);
      var has = calState.dates[key] && calState.dates[key].length;
      cells += '<button type="button" data-day="' + key + '"' + (has ? "" : " disabled") +
        ' aria-pressed="' + (calState.day === key) + '">' + d + "</button>";
    }
    var slots = "";
    var scarce = "";
    if (calState.day && calState.dates[calState.day]) {
      var dayList = calState.dates[calState.day];
      /* V2: show at most 5 openings per day — a near-full calendar books
         better than a wide-open one (the "Look Busy" rule from the
         calendar-insights data). Display only; nothing is blocked. */
      var scarCap = SCAR_V === "b" ? 3 : 5;
      if (V2 && dayList.length > scarCap) {
        dayList = pickSlots(dayList, scarCap);
        scarce = '<p class="v2scarce">&#128293; This day is almost full &mdash; ' + dayList.length + ' openings left</p>';
      } else if (V2) {
        scarce = '<p class="v2scarce">&#128293; Only ' + dayList.length + (dayList.length === 1 ? ' opening' : ' openings') + ' left this day</p>';
      }
      slots = dayList.map(function (iso) {
        return '<button type="button" data-slot="' + esc(iso) + '" class="' +
          (calState.selIso === iso ? "sel" : "") + '">' + fmtTime(iso) + "</button>";
      }).join("");
    } else {
      slots = "<p>Pick a day to see open times.</p>";
    }
    return '<div class="cal-nav">' +
        '<button type="button" id="ob-pm" aria-label="Previous month">&lsaquo;</button>' +
        "<strong>" + MONTHS[m] + " " + y + "</strong>" +
        '<button type="button" id="ob-nm" aria-label="Next month">&rsaquo;</button>' +
      "</div>" +
      '<div class="obgrid" id="ob-grid">' + cells + "</div>" +
      '<div class="obslotwrap"><div class="obslots" id="ob-slots">' + slots + '</div><div class="obfade"></div></div>' +
      scarce +
      '<p class="obmore" id="ob-more">&darr; Scroll for more times</p>' +
      '<p class="obcal-note" id="ob-note"></p>';
  }

  /* Which openings to show when the day is capped. Taking the first N
     showed mornings only (PhiMaker, 2026-10-17: 9:00–11:00 of a 9–5:30
     day). Instead split the day into N equal stretches and show the most
     popular time in each, so every day offers morning, midday and
     afternoon. Popularity = local start hour of fleet bookings (GHL
     appointments + one-box picks from before the cap): 11am and 1pm
     peak, 10am–4pm strong, edges weak. Ties go to on-the-hour times. */
  var HOUR_WEIGHT = { 8: 15, 9: 40, 10: 85, 11: 100, 12: 90, 13: 100, 14: 95, 15: 85, 16: 70, 17: 35, 18: 20, 19: 10 };
  function pickSlots(list, cap) {
    if (list.length <= cap) return list;
    var out = [];
    for (var s = 0; s < cap; s++) {
      var from = Math.floor(s * list.length / cap), to = Math.floor((s + 1) * list.length / cap);
      var best = null, bestScore = -1;
      for (var i = from; i < to; i++) {
        var iso = list[i];
        var score = (HOUR_WEIGHT[parseInt(iso.slice(11, 13), 10)] || 5) * 2 + (iso.slice(14, 16) === "00" ? 1 : 0);
        if (score > bestScore) { best = iso; bestScore = score; }
      }
      out.push(best);
    }
    return out;
  }

  var DAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  /* Compact form for the V2 hold bar: "Wed, Sep 9 \u00b7 1:00 AM" — the
     full sentence wrapped to two lines on phones (Netzah 2026-09-17). */
  function fmtWhenShort(iso) {
    var y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
    var wd = DAYS[new Date(y, m - 1, d).getDay()].slice(0, 3);
    return wd + ", " + MONTHS[m - 1].slice(0, 3) + " " + d + " \u00b7 " + fmtTime(iso);
  }
  function fmtWhen(iso) {
    var y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
    var wd = DAYS[new Date(y, m - 1, d).getDay()];
    return wd + ", " + MONTHS[m - 1] + " " + d + " at " + fmtTime(iso);
  }

  function fmtTime(iso) {
    /* The ISO string is already in the calendar's own timezone — read the
       wall-clock time straight from it. */
    var hh = parseInt(iso.slice(11, 13), 10), mm = iso.slice(14, 16);
    var ap = hh >= 12 ? "PM" : "AM";
    hh = hh % 12 || 12;
    return hh + ":" + mm + " " + ap;
  }

  function paintCal() {
    var box = document.getElementById("ob-calbox");
    if (!box) return;
    box.innerHTML = calHTML();
    bindCal();
  }

  function fetchMonth(y, m, cb) {
    var start = new Date(y, m, 1).getTime();
    var now = Date.now();
    /* Round "now" up to a 5-minute bucket so concurrent visitors share
       the same slots URL — the server edge-caches each key for 30s. */
    if (start < now) start = Math.ceil(now / 300000) * 300000;
    var end = new Date(y, m + 1, 1).getTime();
    if (end <= start) { cb(null); return; }
    fetch((C.submitUrl || "").replace(/submit$/, "slots") + "?slug=" + encodeURIComponent(C.slug || "") +
      "&start=" + start + "&end=" + end)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) { cb(null); return; }
        calState.memo[y + "-" + m] = { ts: Date.now(), dates: j.dates || {} };
        cb(j.dates || {});
      })
      .catch(function () { cb(null); });
  }

  function applyMonth(dates) {
    calState.dates = dates;
    var ks = monthKeyDates().sort();
    calState.day = ks.length ? ks[0] : null;
    /* Nothing open this month (common late in a month): hop forward once
       instead of stranding the visitor on a fully-disabled grid. */
    if (!ks.length && !calState.hopped) {
      calState.hopped = true;
      calState.m++; if (calState.m > 11) { calState.m = 0; calState.y++; }
      loadMonth();
      return;
    }
    paintCal();
    // Warm the following month in the background — the arrows feel instant.
    var ny = calState.y, nm = calState.m + 1;
    if (nm > 11) { nm = 0; ny++; }
    if (!calState.memo[ny + "-" + nm]) fetchMonth(ny, nm, function () {});
  }

  function loadMonth() {
    var y = calState.y, m = calState.m;
    calState.error = ""; calState.day = null; calState.selIso = null;
    var memo = calState.memo[y + "-" + m];
    if (memo && Date.now() - memo.ts < 120000) {
      // Prefetched during the quiz (or a month already visited) — instant.
      calState.loading = false;
      applyMonth(memo.dates);
      return;
    }
    calState.loading = true; calState.dates = {};
    paintCal();
    fetchMonth(y, m, function (dates) {
      calState.loading = false;
      if (dates === null) {
        calState.error = "Couldn’t load available times.";
        paintCal();
      } else {
        applyMonth(dates);
      }
    });
  }

  function bindCal() {
    var pm = document.getElementById("ob-pm"), nm = document.getElementById("ob-nm");
    if (pm) pm.onclick = function () {
      calState.m--; if (calState.m < 0) { calState.m = 11; calState.y--; }
      loadMonth();
    };
    if (nm) nm.onclick = function () {
      calState.m++; if (calState.m > 11) { calState.m = 0; calState.y++; }
      loadMonth();
    };
    var retry = document.getElementById("ob-retry");
    if (retry) retry.onclick = loadMonth;
    var grid = document.getElementById("ob-grid");
    if (grid) grid.onclick = function (e) {
      var b = e.target.closest("button[data-day]");
      if (!b || b.disabled) return;
      calState.day = b.getAttribute("data-day");
      calState.selIso = null;
      paintCal();
    };
    var slots = document.getElementById("ob-slots");
    if (slots) slots.onclick = function (e) {
      var b = e.target.closest("button[data-slot]");
      if (!b || calState.booking) return;
      calState.selIso = b.getAttribute("data-slot");
      paintCal();
      // straight to the deposit step — no confirm interstitial, matching
      // the original funnel's pick -> pay shape (Netzah, 2026-08-22)
      setTimeout(function () {
        if (calState.booking || !calState.selIso) return;
        book(calState.selIso);
      }, 250);
    };
    var more = document.getElementById("ob-more");
    var se = document.getElementById("ob-slots");
    if (more && se) {
      var can = se.scrollHeight > se.clientHeight + 4;
      more.style.display = can ? "" : "none";
      se.parentNode.classList.toggle("can", can);
      se.onscroll = function () {
        se.parentNode.classList.toggle("can", se.scrollTop + se.clientHeight < se.scrollHeight - 6);
      };
    }
  }

  function relDay(iso) {
    var y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
    var t = new Date(); t.setHours(0, 0, 0, 0);
    var diff = Math.round((new Date(y, m - 1, d) - t) / 86400000);
    if (diff <= 0) return "Today";
    if (diff === 1) return "Tomorrow";
    return "In " + diff + " days";
  }

  function slideConfirm() {
    var first = (state.answers.full_name || "").split(/\s+/)[0] || "Hey";
    return '<p class="vlabel">Your spot is saved for:</p>' +
      '<div class="chips" id="ob-vclock"></div>' +
      '<div class="confcard">' +
        "<h3>" + esc(first) + ", please confirm your " + APPT + "</h3>" +
        "<p>We&rsquo;ll set this time aside exclusively for you and prepare in advance &mdash; please confirm you can attend:</p>" +
        '<p class="confwhen">' + esc(fmtWhen(state.pendingIso)) + "</p>" +
        '<p class="confrel">' + esc(relDay(state.pendingIso)) + "</p>" +
        (ADDR && !VIDEO ? '<p class="confaddr">' + esc(ADDR) + "</p>" : "") +
      "</div>" +
      '<button type="button" class="confyes" id="ob-yes"><b>' + (VIDEO ? "Yes, I&rsquo;ll attend" : "Yes, I&rsquo;ll be there") + "</b>" +
      '<span>Continue to securing my ' + APPT + "</span></button>" +
      '<button type="button" class="confalt" id="ob-alt">Choose a different time</button>';
  }

  /* Choosing a time books nothing yet. The appointment is created once,
     already confirmed, only after the deposit clears (see OB_ONPAID) —
     unconfirmed holds on the calendar were confusing the clients. */
  function bookFree(iso) {
    calState.booking = true; state.bookErr = ""; paintCal();
    /* "Confirming…" at the top of the calendar while the booking lands. */
    if (!slideEl.querySelector(".bookwait")) {
      var w = document.createElement("p"); w.className = "bookwait"; w.innerHTML = "Confirming your " + APPT + "&hellip;";
      slideEl.insertBefore(w, slideEl.firstChild); w.scrollIntoView({ block: "center" });
    }
    var fail = function (msg) { calState.booking = false; calState.selIso = ""; state.bookErr = msg; show("booking"); };
    try {
      fetch((C.submitUrl || "").replace(/submit$/, "book"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: C.slug || "",
          full_name: state.answers.full_name || "",
          phone: state.answers.phone || "",
          email: state.answers.email || "",
          startTime: iso,
          fbp: cookie("_fbp"),
          fbc: cookie("_fbc"),
          pageUrl: location.href,
        }),
      }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (j) {
        if (j && j.ok) { calState.booking = false; state.paidSent = true; show("done"); }
        else fail("We couldn&rsquo;t confirm that time &mdash; please pick another.");
      }).catch(function () { fail("Connection problem &mdash; please pick the time again."); });
    } catch (e) { fail("Connection problem &mdash; please pick the time again."); }
  }

  function book(iso) {
    state.slotIso = iso;
    if (PREVIEW_MODE) { show(FREE ? "done" : "deposit"); return; }
    pixelTrack("Schedule");
    try {
      fetch(C.submitUrl || "", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          stage: "slot",
          slug: C.slug || "",
          full_name: state.answers.full_name || "",
          phone: state.answers.phone || "",
          slotIso: iso,
        }),
      }).catch(function () {});
    } catch (e) {}
    if (FREE) { bookFree(iso); return; }
    show("deposit");
  }

  /* The Fanbasis block ships inert in a <template> — booting it at page
     load and moving it later reloads the iframe and kills its one-time
     checkout session (symptom: endless 'Loading secure checkout').
     Instead the block is instantiated fresh, scripts and all, the moment
     the deposit step opens — same lifecycle as on a GHL page. */
  function bootFanbasis(slot) {
    if (!slot || state.fbBooted) return;
    if (PREVIEW_MODE) {
      state.fbBooted = true;
      slot.classList.add("ready"); // no "Loading secure checkout" spinner under the placeholder
      slot.innerHTML = '<div style="text-align:center;padding:28px 16px;font-family:sans-serif;border:2px dashed #cbd5e1;border-radius:12px;color:#475569">' +
        '<p style="margin:0 0 6px;font-weight:700">Preview — the secure $' + esc(String(C.deposit || "50").replace(/[^0-9.]/g, "") || "50") + ' checkout shows here for real visitors.</p>' +
        '<p style="margin:0;font-size:13px">Nothing is booked or charged in preview.</p></div>';
      return;
    }
    var tpl = document.getElementById("onebox-fanbasis-holder");
    if (!tpl || !tpl.content) {
      /* No checkout is configured for this funnel (no product id and no
         pasted block) — an honest message beats an endless spinner. */
      slot.innerHTML = '<div style="text-align:center;padding:30px 16px;font-family:sans-serif">' +
        '<p style="margin:0 0 6px;font-weight:700">We couldn\u2019t load the secure checkout.</p>' +
        '<p style="margin:0;color:#667">Please refresh the page' +
        (C.phone ? ' \u2014 or call us at <b>' + esc(C.phone) + '</b> and we\u2019ll reserve your spot' : '') +
        ".</p></div>";
      state.fbBooted = true;
      return;
    }
    state.fbBooted = true;
    window.OB_LEAD = { name: state.answers.full_name || "", email: state.answers.email || "" };
    /* Fallback landing when no external thank-you page is configured:
       the checkout's success handler calls this to show the in-funnel
       confirmation step (date, time, address). */
    window.OB_DONE = function () { show("done", "next"); window.scrollTo(0, 0); };
    /* The checkout calls this the moment the deposit clears — that's when
       the appointment goes from held to confirmed. */
    window.OB_ONPAID = function () {
      if (state.paidSent) return;
      state.paidSent = true;
      // The deposit cleared — tell Meta, so campaigns can optimise for
      // clients who actually pay, not just form fills. This fires on EVERY
      // cleared deposit (owner, 2026-10-13: "track the purchase so we know
      // exactly which ad brings paying clients"); the booking call below
      // still needs a held time.
      var amt = parseFloat(String(C.deposit || "").replace(/[^0-9.]/g, ""));
      var purchaseId = pixelTrack("Purchase", { value: isNaN(amt) ? 0 : amt, currency: "USD" });
      if (!state.slotIso) return;
      try {
        fetch((C.submitUrl || "").replace(/submit$/, "book"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({
            slug: C.slug || "",
            full_name: state.answers.full_name || "",
            phone: state.answers.phone || "",
            email: state.answers.email || "",
            startTime: state.slotIso,
            eventId: purchaseId,
            fbp: cookie("_fbp"),
            fbc: cookie("_fbc"),
            pageUrl: location.href,
          }),
        }).then(function (r) { return r.json(); }).then(function (j) {
          /* "Add to my calendar" (owner 11/29/2026): the booking answers with a
             signed link to THIS appointment; the thank-you step shows the
             button the moment it arrives. */
          if (j && j.ok && j.cal) { state.calUrl = String(j.cal); fillCal(); }
        }).catch(function () {});
      } catch (e) {}
    };
    var nodes = Array.prototype.slice.call(tpl.content.childNodes);
    var scripts = [];
    nodes.forEach(function (n) {
      if (n.tagName === "SCRIPT") scripts.push(n);
      else slot.appendChild(n.cloneNode(true));
    });
    var readyPoll = setInterval(function () {
      if (slot.querySelector("iframe")) { slot.classList.add("ready"); clearInterval(readyPoll); }
    }, 400);
    setTimeout(function () { clearInterval(readyPoll); }, 60000);
    setTimeout(function () {
      if (!slot.querySelector("iframe")) {
        var note = document.createElement("p");
        note.style.cssText = "text-align:center;font-size:12.5px;color:#667;font-family:sans-serif;margin:8px 0 0";
        note.innerHTML = "Still loading\u2026 if it doesn\u2019t appear, refresh the page" +
          (C.phone ? " or call <b>" + esc(C.phone) + "</b>" : "") + ".";
        slot.appendChild(note);
      }
    }, 50000);
    (function runNext(i) {
      if (i >= scripts.length) return;
      var s = document.createElement("script");
      if (scripts[i].src) {
        s.src = scripts[i].src;
        s.onload = function () { runNext(i + 1); };
        s.onerror = function () { runNext(i + 1); };
        slot.appendChild(s);
      } else {
        s.textContent = scripts[i].textContent;
        slot.appendChild(s);
        runNext(i + 1);
      }
    })(0);
  }

  /* The Commas checkout hides the wallet buttons behind "More" on phones
     (device-based, not width — verified 2026-09-21: even an 800px-wide
     iframe under a mobile identity shows Card+More only), and clients
     missed them entirely. We can't restyle inside their iframe, so the
     page itself says what's available, leading with the visitor's own
     wallet. Shown on narrow screens only — desktop shows all tiles. */
  /* "First time? Here's what happens" (WHN_V, preview only for now):
     three plain steps for visitors who never had PMU — returning clients
     know the drill and see nothing new. Every line restates the agency's
     deposit policy (refundable; free consultation first, then the fee is
     applied or refunded — the deposit step's own guarantee); the comfort
     line only where this funnel's own FAQ already promises numbing cream
     (the agency template's FAQ does). */
  function whnBox() {
    if (WHN_V !== "b" || /^yes/i.test(String(state.answers.had_pmu || ""))) return "";
    var numb = false;
    try { numb = /numbing (cream|gel)/i.test(JSON.stringify(window.OB_FAQS || [])); } catch (e) {}
    return '<div class="whnbox"><p class="whnhead">First time? Here&rsquo;s what happens &#128071;</p><ol>' +
      "<li><b>Today:</b> " + esc(DEPOSIT) + " holds your time &mdash; 100% refundable.</li>" +
      "<li><b>At your " + (VIDEO ? "video consultation" : "visit") + ":</b> a free consultation &mdash; you and your artist design the shape and color together.</li>" +
      "<li><b>Love it?</b> You begin" + (numb && !VIDEO ? ", with numbing cream for comfort" : "") +
        ". <b>Not sure?</b> Full " + esc(DEPOSIT) + " refund.</li>" +
      "</ol></div>";
  }
  function trustBox() {
    if (trustSide() !== "b" || !TRUST) return "";
    var t = TRUST, img = t.pic || t.logo;
    var pic = img ? '<img class="tpic" src="' + esc(fastImg(img, 160)) + '" alt=""' +
      (t.pic && t.logo ? ' onerror="this.onerror=null;this.src=\'' + esc(fastImg(t.logo, 160)) + '\'"' : ' onerror="this.style.display=\'none\'"') + ">" : "";
    var stars = t.rating && t.count ? '<p class="tstars"><b>&#9733;</b> ' + esc(String(t.rating)) + " &middot; " + esc(String(t.count)) + " Google reviews</p>" : "";
    var name = t.name || BIZ;
    return '<div class="trustbox"><div class="trow">' + pic + '<div class="tmid">' +
      '<div class="tname">' + esc(name) + "</div>" + stars +
      (t.addr && !VIDEO ? '<p class="taddr">&#128205; ' + esc(t.addr) + "</p>" : "") +
      (t.refund ? '<p class="tref">&#10003; ' + esc(t.refund) + "</p>" : "") +
      "</div></div>" +
      "</div>";
  }
  function totalLine() {
    if (totalSide() !== "t") return "";
    var rows = priceRows();
    if (!rows.length) return "";
    var sum = 0, names = [];
    rows.forEach(function (r) { sum += r.d; names.push(r.l); });
    var dep = priceMoney(DEPOSIT) || 50, rest = Math.max(0, sum - dep);
    return '<div class="totline">Your total for ' + esc(names.join(" + ")) + ": <b>" + priceFmt(sum) + "</b> &mdash; your " +
      priceFmt(dep) + " deposit comes off it." +
      (rest ? "<span>You pay " + priceFmt(rest) + " at your appointment.</span>" : "") + "</div>";
  }
  function slideDeposit() {
    /* V2: everything above the checkout compresses into two short rows —
       the payment box lands (nearly) above the fold, the countdown moves
       to the sticky bar, and nothing competes with paying. */
    if (V2) {
      return '<h2 class="phead dephead v2dephead">' + (C.depositHead ? esc(C.depositHead)
        : "Lock In Your " + (VIDEO ? "Video Consultation" : "Spot") + " &mdash; " + esc(DEPOSIT) + ", Fully Refundable") + "</h2>" +
        '<div class="v2deprow' + (DEPROW_V === "b" ? " depb" : "") + '">' +
          /* The winning "b" line everywhere (owner, 10/17/2026: the old
             guarantee line is retired). Wide screens show every wallet tile
             already, so they get the line without "tap More". */
          "<span>" + (window.innerWidth > 700
            ? "&#128274; Secure checkout &middot; 100% refundable &middot; card, <b>Apple&nbsp;Pay</b>, <b>Google&nbsp;Pay</b> &amp; <b>Cash&nbsp;App</b> accepted"
            : "&#128274; Secure checkout &middot; 100% refundable &middot; " +
              (/iPhone|iPad|iPod/i.test(navigator.userAgent)
                ? "<b>&#63743;&nbsp;Pay</b> &amp; <b>Cash&nbsp;App</b>"
                : "<b>G&nbsp;Pay</b> &amp; <b>Cash&nbsp;App</b>") +
              " accepted &mdash; tap &ldquo;More&rdquo;") + "</span>" +
        "</div>" + whnBox() + trustBox() + totalLine();
    }
    return '<h2 class="phead dephead">' + (C.depositHead ? esc(C.depositHead)
      : esc(DEPOSIT) + " Refundable Reservation Fee") + "</h2>" +
      (state.slotIso ? '<div class="depmeta"><p class="depwhen">&#128197; ' +
        esc(fmtWhen(state.slotIso)) + "</p></div>" : "") +
      '<div class="depsafe">' +
        '<strong>&#10004; 100% Guaranteed &mdash; Fully Refundable</strong>' +
        "<p>After your free consultation, we&rsquo;ll apply your fee to your service &mdash; or refund it in full. Either way, you&rsquo;re 100% covered.</p>" +
      "</div>" + whnBox() + trustBox() + totalLine() +
      '<p class="vlabel">&#9203; Your spot is held for:</p>' +
      '<div class="chips" id="ob-clock"></div>';
  }

  /* In-funnel thank-you step, shown after the deposit clears when the
     funnel has no external thank-you page configured. */
  function confettiHtml() {
    var colors = ["#12b5b0", "#ffd166", "#ef476f", "#06d6a0", "#118ab2", "#f4a261"];
    var out = "";
    for (var i = 0; i < 22; i++) {
      out += '<i style="left:' + (2 + i * 4.4) + "%;background:" + colors[i % 6] +
        ";animation-delay:" + ((i % 7) * 0.22).toFixed(2) + "s;animation-duration:" +
        (2.4 + (i % 5) * 0.45).toFixed(2) + 's"></i>';
    }
    return '<div class="confetti" aria-hidden="true">' + out + "</div>";
  }
  /* The team's own thank-you touch (owner, 11/25/2026): a note, a picture,
     a video and a website button, set per client in the dashboard's Funnels
     tab (extras.tyExtra). Shown under the confirmed card on every program. */
  var TYX = null;
  try { TYX = C.tyExtra ? JSON.parse(C.tyExtra) : null; } catch (e) { TYX = null; }
  function tyExtraHtml() {
    if (!TYX) return "";
    var safe = function (u) { return /^https?:\/\//i.test(String(u || "")) ? String(u) : ""; };
    var out = "";
    if (TYX.note) out += '<p class="tynote">' + esc(TYX.note) + "</p>";
    if (safe(TYX.img)) out += '<img src="' + esc(fastImg(TYX.img, 1080)) + '" alt="" loading="lazy">';
    if (safe(TYX.video)) out += '<video src="' + esc(TYX.video) + '#t=0.1" controls playsinline preload="metadata"></video>';
    if (safe(TYX.linkUrl)) out += '<a class="tylink" href="' + esc(TYX.linkUrl) + '" target="_blank" rel="noopener">' + esc(TYX.linkLabel || "Visit our website") + "</a>";
    return out ? '<div class="tyx">' + out + "</div>" : "";
  }
  /* One shared thank-you video (owner 12/16/2026, #104): the server sends
     cfg.tyVideo only with the switch on and the studio on the checked list
     (src/lib/ty-video.ts). Paid bookings only — never V1, free bookings or
     video consultations. No autoplay: the visitor taps play, with sound;
     preload="none" keeps the page as fast as before (cover picture only). */
  var TYVD = null;
  try { TYVD = C.tyVideo ? JSON.parse(C.tyVideo) : null; } catch (e) { TYVD = null; }
  function tyVideoHtml() {
    if (!TYVD || FLOW_V1 || VIDEO || FREE) return "";
    if (!/^https:\/\//i.test(String(TYVD.v || ""))) return "";
    var poster = /^https:\/\//i.test(String(TYVD.p || "")) ? ' poster="' + esc(TYVD.p) + '"' : "";
    return '<div class="tyvid"><p class="tyvlbl">' + esc(TYVD.label || "\u25B6 A quick message before your visit") + "</p>" +
      '<video src="' + esc(TYVD.v) + '"' + poster + ' controls playsinline preload="none"></video></div>';
  }
  /* Meet-your-artist card, custom thank-you headline and per-service photo
     sets (extras.tyArtist, owner 11/25/2026). All optional, per client. */
  var TYA = null;
  try { TYA = C.tyArtist ? JSON.parse(C.tyArtist) : null; } catch (e) { TYA = null; }
  function tyArtistHtml() {
    var a = TYA && TYA.artist;
    if (!a || !(a.title || a.bio)) return "";
    var pic = /^https?:\/\//i.test(String(a.img || "")) ? '<img class="tyartpic" src="' + esc(fastImg(a.img, 400)) + '" alt="' + esc(a.name || "Your artist") + '" loading="lazy">' : "";
    var tel = String(PHONE || "").replace(/[^\d+]/g, "");
    return '<div class="tyart">' + pic +
      (a.label ? '<p class="tyartlbl">' + esc(a.label) + "</p>" : "") +
      (a.title ? "<h3>" + esc(a.title) + "</h3>" : "") +
      String(a.bio || "").split(/\n\s*\n/).filter(Boolean).map(function (para) { return '<p class="tyartbio">' + esc(para.trim()) + "</p>"; }).join("") +
      (a.callLabel && tel ? '<a class="tylink" href="tel:' + esc(tel) + '">&#128222; ' + esc(a.callLabel) + "</a>" : "") +
      "</div>";
  }
  function tyGalleriesHtml() {
    var g = TYA && Array.isArray(TYA.galleries) ? TYA.galleries : [];
    var out = g.map(function (x) {
      var imgs = (Array.isArray(x.imgs) ? x.imgs : []).filter(function (u) { return /^https?:\/\//i.test(String(u || "")); });
      if (!imgs.length) return "";
      return '<div class="tygal">' + (x.title ? "<h3>" + esc(x.title) + "</h3>" : "") +
        (x.sub ? '<p class="tygsub">' + esc(x.sub) + "</p>" : "") +
        '<div class="results">' + imgs.map(function (u) {
          return '<img src="' + esc(fastImg(u, 640)) + '" alt="' + esc(x.title || "Client result") + '" loading="lazy">';
        }).join("") + "</div></div>";
    }).join("");
    return out ? '<div class="xsec"><h2 class="xhead">' + esc((TYA && TYA.galleriesHead) || "Real Client Results") + " &#128071;</h2>" + out + "</div>" : "";
  }
  /* "Add to my calendar" button on the thank-you step (owner 11/29/2026).
     Only for a paid booking with a real appointment: never V1 (no
     appointment), video consultations or free bookings. The preview link
     (?preview=thankyou) shows a sample that does nothing. It is a <button>
     (not a link), so nothing on the page reads the link's address. */
  function calBtnHtml() {
    if (FLOW_V1 || VIDEO || FREE) return "";
    if (!PREVIEW_MODE && !state.calUrl) return "";
    /* Two buttons side by side (owner 12/17/2026: "two buttons next to each
       other ... the Google Calendar and the Apple Calendar instead of opening
       another page"), studios on the cal_direct list only. Plain links: the
       phone itself opens the Apple Calendar file / Google Calendar. The team
       preview gets the same row with the made-up sample appointment. */
    if (C.calDirect === "1") {
      var ap, gg;
      if (PREVIEW_MODE) { ap = "/api/cal/sample"; gg = "/cal/sample?go=google"; }
      else { ap = state.calUrl.replace(/\/cal\/a\//, "/api/cal/a/"); gg = state.calUrl + (state.calUrl.indexOf("?") < 0 ? "?go=google" : "&go=google"); }
      try { ap = new URL(ap, C.submitUrl || location.href).href; } catch (x) {}
      try { gg = new URL(gg, C.submitUrl || location.href).href; } catch (x) {}
      var ua = navigator.userAgent || "";
      var inApp = /iPhone|iPad|iPod/i.test(ua) && /FBAN|FBAV|FBIOS|FB_IAB|Instagram/i.test(ua);
      return '<div class="donecal2">' +
          '<a class="donecal donecal-a" href="' + esc(ap) + '">' +
            '<svg viewBox="0 0 384 512" aria-hidden="true"><path fill="currentColor" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></svg>Apple Calendar</a>' +
          '<a class="donecal donecal-g" href="' + esc(gg) + '" target="_blank" rel="noopener">' +
            '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>Google Calendar</a>' +
        "</div>" +
        (inApp ? '<p class="donecalhint">Apple not opening? Tap &bull;&bull;&bull; &rarr; Open in Safari</p>' : "");
    }
    return '<button type="button" class="donecal">&#128197; Add to my calendar</button>';
  }
  /* Shrink a one-line heading until it fits its card (never below 12px). */
  function fitOneLine() {
    var els = root.querySelectorAll(".donecard h3, .donecard .confwhen");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      el.style.fontSize = "";
      el.style.whiteSpace = "";
      var size = parseFloat(getComputedStyle(el).fontSize) || 16;
      while (el.scrollWidth > el.clientWidth + 1 && size > 12) { size -= 0.5; el.style.fontSize = size + "px"; }
      // A very narrow phone: rather two readable lines than cut-off text.
      if (el.scrollWidth > el.clientWidth + 1) { el.style.fontSize = ""; el.style.whiteSpace = "normal"; }
    }
  }
  window.addEventListener("resize", function () { if (phase === "done") fitOneLine(); });
  function fillCal() {
    var slot = root.querySelector(".donecal-slot");
    if (slot) slot.innerHTML = calBtnHtml();
  }
  root.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest(".donecal") : null;
    if (!b || b.tagName === "A") return; // the two calendar links open by themselves
    /* Team preview (owner 12/17/2026 tapped it and nothing happened): open
       the sample calendar page, made-up data only. Real clients never have
       PREVIEW_MODE, so their button works exactly as before. */
    if (PREVIEW_MODE) {
      var su = "/cal/sample";
      try { su = new URL("/cal/sample", C.submitUrl || location.href).href; } catch (x) {}
      var sw = null;
      try { sw = window.open(su, "_blank"); } catch (x) {}
      if (!sw) location.href = su;
      return;
    }
    if (!state.calUrl) return;
    var url = state.calUrl;
    try { url = new URL(state.calUrl, C.submitUrl || location.href).href; } catch (x) {}
    var w = null;
    try { w = window.open(url, "_blank"); } catch (x) {}
    if (!w) location.href = url;
  });
  function slideDone() {
    var first = (state.answers.full_name || "").split(/\s+/)[0] || "";
    if (FLOW_V1) {
      /* V1 thank-you: no appointment, no deposit — just the qualify
         message; booking happens over text like the original V1 funnel. */
      return confettiHtml() +
        '<div class="doneburst">&#127881;</div>' +
        '<h2 class="phead donehead">' + (first ? esc(first) + ", you" : "You") + "&rsquo;re in!</h2>" +
        '<p class="donesub">Your answers are in &mdash; you qualify for the offer.</p>' +
        '<div class="confcard donecard">' +
          "<h3>&#10004; We got your request</h3>" +
          (ADDR ? '<p class="confaddr">&#128205; ' + esc(ADDR) + "</p>" : "") +
          "<p>We&rsquo;ll text you shortly to lock in your appointment time. Keep an eye on your phone! &#128241;</p>" +
        "</div>" +
        tyArtistHtml() + tyExtraHtml() +
        ((C.igWidget || C.elfsightId || C.igFrozenImgs || C.igFeed) && IGLINK ? '<a class="donefollow" href="' + esc(IGLINK) + '" target="_blank" rel="noopener">' +
          "&#128248; Follow us on Instagram for daily results</a>" : "");
    }
    /* With the shared video on, it sits right under the headline (owner
       12/16/2026: "save some scrolling space and make the video more up"):
       the party-popper emoji makes room for it, the confirmed card and
       the calendar button follow right under the video. */
    var tv = tyVideoHtml();
    return confettiHtml() +
      (tv ? "" : '<div class="doneburst">&#127881;</div>') +
      (TYA && TYA.head ? '<h2 class="phead donehead">' + esc(TYA.head.replace(/\{name\}/g, first || "").replace(/,\s*!/, "!").replace(/\s+!/, "!")) + "</h2>" +
        (TYA.sub ? '<p class="donesub">' + esc(TYA.sub) + "</p>" : "") :
      '<h2 class="phead donehead">' + (first ? esc(first) + ", you" : "You") + "&rsquo;re booked!</h2>" +
      '<p class="donesub">' + (FREE ? "Get excited &mdash; your " + APPT + " is officially on the calendar." : "Get excited &mdash; your transformation is officially on the calendar.") + "</p>") +
      tv +
      '<div class="confcard donecard">' +
        "<h3>&#10004; Your " + APPT + " is confirmed</h3>" +
        (state.slotIso ? '<p class="confwhen">' + esc(fmtWhen(state.slotIso)) + "</p>" +
          '<p class="confrel">' + esc(relDay(state.slotIso)) + "</p>" : "") +
        (ADDR && !VIDEO ? '<p class="confaddr">&#128205; ' + esc(ADDR) + "</p>" : "") +
        (FREE ? "" : "<p>Your " + esc(DEPOSIT) + " reservation fee is fully refundable &mdash; we&rsquo;ll apply it to your service" + (VIDEO ? "" : " at your visit") + ".</p>") +
      "</div>" +
      '<div class="donecal-slot">' + calBtnHtml() + "</div>" +
      tyArtistHtml() + tyExtraHtml() +
      /* Video pages: shorter one-line button text to save space (owner 12/17/2026). */
      ((C.igWidget || C.elfsightId || C.igFrozenImgs || C.igFeed) && IGLINK ? '<a class="donefollow" href="' + esc(IGLINK) + '" target="_blank" rel="noopener">' +
        (tv ? "&#128248; Follow us on Instagram</a>" : "&#128248; Follow us on Instagram for daily results</a>") : "") +
      '<p class="donenote">' + (FREE && VIDEO ? "We&rsquo;ll text you the details for your video consultation before the call. Keep an eye on your phone! &#128241;" : "We&rsquo;ll be in touch shortly to prepare everything for your visit. Keep an eye on your phone! &#128241;") + "</p>";
  }

  /* One continuous hold countdown: starts on the confirmation screen and
     keeps running into the deposit step, so the timers always agree. */
  var holdTimer = null, holdLeft = 600;
  function paintHold() {
    var hh = Math.floor(holdLeft / 3600), mm = Math.floor((holdLeft % 3600) / 60), ss = holdLeft % 60;
    function two(n) { return (n < 10 ? "0" : "") + n; }
    var chips = "<div><b>" + two(hh) + "</b><span>hours</span></div><div><b>" + two(mm) +
      "</b><span>minutes</span></div><div><b>" + two(ss) + "</b><span>seconds</span></div>";
    var v = document.getElementById("ob-vclock");
    if (v) v.innerHTML = chips;
    var c = document.getElementById("ob-clock");
    if (c) c.innerHTML = chips;
    var mini = document.getElementById("ob-clock-mini");
    /* Trust box side b: no ticking seconds, just the minutes left. */
    if (mini) mini.textContent = trustSide() === "b"
      ? "held for you \u00b7 " + Math.max(1, Math.ceil(holdLeft / 60)) + " min"
      : (hh ? two(hh) + ":" : "") + two(mm) + ":" + two(ss);
  }
  function ensureHold(reset) {
    if (reset || holdLeft <= 0) holdLeft = 600;
    paintHold();
    if (holdTimer) return;
    holdTimer = setInterval(function () {
      holdLeft--; if (holdLeft <= 0) { holdLeft = 0; clearInterval(holdTimer); holdTimer = null; }
      paintHold();
    }, 1000);
  }
  function stopHold() {
    if (holdTimer) { clearInterval(holdTimer); holdTimer = null; }
  }

  function show(p, dir) {
    if (p === "survey" && state.fbBooted) {
      /* Back on the survey the name/email can change, which makes the
         prefilled checkout session stale — rebuild it on the next pass. */
      fbHost.innerHTML = "";
      fbHost.classList.remove("ready");
      state.fbBooted = false;
    }
    phase = p;
    fbHost.classList.toggle("on", phase === "deposit");
    fbBack.style.display = phase === "deposit" ? "" : "none";
    if (phase === "survey" || phase === "booking" || phase === "done") stopHold();
    slideEl.className = "slide";
    void slideEl.offsetWidth;
    slideEl.classList.add(dir === "prev" ? "anim-prev" : "anim-next");
    slideEl.innerHTML = phase === "survey" ? slideSurvey()
      : phase === "booking" ? slideBooking()
      : phase === "done" ? slideDone()
      : slideDeposit();
    root.classList.toggle("tyv-on", phase === "done" && !!slideEl.querySelector(".tyvid"));
    if (phase === "done") {
      fitOneLine();
      // Again once the web fonts are in (they are wider than the fallback).
      try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (phase === "done") fitOneLine(); }); } catch (e) {}
    }

    var prev = document.getElementById("ob-prev");
    if (prev) prev.onclick = function () {
      if (phase === "survey") { if (qi > 0) { qi--; show("survey", "prev"); } }
      else if (phase === "booking") { qi = N - 1; show("survey", "prev"); }
      else if (phase === "deposit") show("booking", "prev");
      else if (FLOW_V1) { /* done is the end of the V1 flow — no booking page to go back to */ }
      else show("booking", "prev");
    };
    if (phase === "survey") bindSurvey();
    if (phase === "booking") {
      /* With no confirm interstitial the checkout warms here instead:
         session mint + iframe boot run while the visitor browses the
         calendar, so the deposit step still opens (nearly) ready. Name
         and email are already complete — the quiz precedes booking.
         A free-booking funnel has no deposit step: nothing to warm. */
      if (!FREE) { fbPreconnect(); bootFanbasis(fbHost); }
      bindCal();
      if (!calState.loading && !monthKeyDates().length && !calState.error) loadMonth();
    }
    if (phase === "deposit") {
      ensureHold(state.holdFor !== state.slotIso);
      state.holdFor = state.slotIso;
      bootFanbasis(fbHost);
    }
    /* V2 sticky hold bar: the picked slot + live countdown stay pinned
       to the top of the screen for the whole checkout scroll, so the
       urgency never leaves the visitor's sight. paintHold() feeds the
       #ob-clock-mini element every second. */
    if (V2) {
      root.classList.toggle("v2-dep", phase === "deposit");
      var bar = document.getElementById("ob-v2bar");
      if (phase === "deposit") {
        if (!bar) {
          bar = document.createElement("div");
          bar.id = "ob-v2bar";
          root.appendChild(bar);
        }
        bar.innerHTML = '<span class="v2when">&#128197; ' +
          (state.slotIso ? esc(fmtWhenShort(state.slotIso)) : "Your " + APPT) + "</span>" +
          '<span class="v2hold' + (trustSide() === "b" ? " soft" : "") + '">&#9203; <b id="ob-clock-mini"></b></span>';
        bar.classList.add("on");
        paintHold();
      } else if (bar) {
        bar.classList.remove("on");
      }
    }
    /* Survey-stage copy: hidden from the calendar onward so the booking,
       confirm and deposit steps sit as high as possible. */
    root.classList.toggle("nohero", phase !== "survey");
    if (typeof cta !== "undefined" && cta && phase === "done") cta.classList.remove("on");
    rail(); renderExtras();
    if (firstShow) firstShow = false;
    else if (interacted) { focusBox(); setTimeout(focusBox, 700); }
  }

  function bindSurvey() {
    var advanced = false;
    function advance() {
      if (advanced) return;
      advanced = true;
      if (qi < N - 1) { qi++; show("survey"); }
      else { submitLead(); show(FLOW_V1 ? "done" : "booking"); }
    }
    function submit() {
      var q = QUESTIONS[qi], val;
      if (q.type) val = document.getElementById("ob-f").value.trim();
      else {
        var sel = slideEl.querySelector('input[name="ob-o"]:checked');
        val = sel ? sel.value : "";
      }
      var err = document.getElementById("ob-err");
      var fld = document.getElementById("ob-f");
      function fail(msg) { err.textContent = msg; if (fld) fld.classList.add("err-f"); }
      if (!val) { fail(q.free ? "Please type your answer to continue" : q.type ? q.q + " is required" : "Please choose an option to continue"); return; }
      if (q.k === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val)) {
        fail("Please enter a valid email address"); return;
      }
      /* First AND last name: the checkout requires a last name, and Apple
         Pay / Google Pay fail SILENTLY when it's blank (no error shown by
         the payment sheet — owner-reported, 2026-10-01). Requiring both
         words here means the checkout prefill is always complete. */
      if (q.k === "full_name" && !/\S+\s+\S\S*/.test(val)) {
        fail("Please enter your first and last name"); return;
      }
      if (q.k === "phone") {
        var digits = val.replace(/\D/g, "");
        if (digits.length === 11 && digits.charAt(0) === "1") digits = digits.slice(1);
        /* Real US number: 10 digits, area code + exchange can't start 0/1 —
           catches "1 + 9 digits" and other missing-digit variants. */
        if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
          fail("Please enter a valid phone number"); return;
        }
      }
      state.answers[q.k] = val;
      if (q.k === "phone") partialLead();
      advance();
    }
    var submitBtn = document.getElementById("ob-submit");
    if (submitBtn) submitBtn.onclick = submit;
    slideEl.querySelectorAll('input[name="ob-o"]').forEach(function (r) {
      r.onclick = function () {
        state.answers[QUESTIONS[qi].k] = r.value;
        setTimeout(advance, 250);
      };
    });
    slideEl.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); submit(); } };
    var f = document.getElementById("ob-f");
    if (f) {
      f.oninput = function () {
        f.classList.remove("err-f");
        document.getElementById("ob-err").textContent = "";
        if (f.type === "tel") {
          var d = f.value.replace(/\D/g, "").slice(0, 11);
          if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
          if (d.length > 6) f.value = "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6);
          else if (d.length > 3) f.value = "(" + d.slice(0, 3) + ") " + d.slice(3);
          else if (d.length > 0) f.value = "(" + d;
        }
      };
      f.focus();
    }
  }

  /* below-the-box sections, phase by phase: the survey step is the quiz
     alone — nothing below the box competes with finishing it. From the
     booking step: results + reviews + studio/map + FAQs with their
     educational videos. The deposit step drops the FAQs so nothing
     competes with the checkout. */
  /* Widget health (owner, 10/28/2026: "make sure the Instagram widget and
     Google reviews work"). What this visitor's browser really drew on the
     booking step, plus any grid/profile picture that failed to load and any
     error while drawing them, goes to /api/onebox/render — the funnel-health
     cron turns it into Alerts. Never in ?preview, never more than once per
     page per kind, and nothing here can break the page. */
  var ENGINE_V = "148";
  var obReported = {};
  function obReport(kind, data, once) {
    try {
      if (/[?&]preview=/.test(location.search)) return;
      if (once && obReported[once]) return;
      if (once) obReported[once] = 1;
      var vid = "";
      try { vid = localStorage.getItem("ob_vid") || ""; } catch (e) {}
      if (!vid) { vid = window.__obTmpVid = window.__obTmpVid || ("t-" + Date.now() + "-" + Math.floor(Math.random() * 1e9)); }
      var body = { slug: C.slug || "", visitorId: vid, kind: kind, v: ENGINE_V };
      for (var k in data) body[k] = data[k];
      var url = (C.submitUrl || "").replace(/submit$/, "render");
      if (!url) return;
      var json = JSON.stringify(body);
      if (navigator.sendBeacon && navigator.sendBeacon(url, json)) return;
      fetch(url, { method: "POST", body: json, keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  if (!window.__obImgErr) {
    window.__obImgErr = true;
    /* error events don't bubble — listen in the capture phase. */
    document.addEventListener("error", function (e) {
      var t = e.target;
      if (!t || t.tagName !== "IMG" || !t.closest) return;
      if (!t.closest(".iggrid") && !t.classList.contains("igpic")) return;
      var src = t.currentSrc || t.src || "";
      if (/^https:\/\//.test(src)) obReport("imgerr", { url: src }, "img:" + src);
    }, true);
  }

  function renderExtras() {
    var el = document.getElementById("ob-extras");
    if (phase === "survey") { el.innerHTML = ""; return; }
    /* V2 deposit step is pay-only: no photo grid, map or widgets under
       the checkout — one decision on the screen, nothing to wander to. */
    if (V2 && phase === "deposit") { el.innerHTML = ""; return; }
    /* Instagram is our own feed only (owner, 10/26/2026): the client's
       posts + profile, fetched from the username alone and sorted by what
       each picture shows, rendered as a 3 × 2 grid. The Elfsight Instagram
       widget is never loaded any more. A frozen funnel shows its frozen set. */
    var FEED = null;
    try { FEED = C.igFeed ? JSON.parse(C.igFeed) : null; } catch (e) { FEED = null; }
    /* Frozen feed: the dashboard snapshotted the posts that were live when
       the funnel converted well, and serves them instead of the live
       widget — new IG posts can't change the page any more. */
    var FROZEN = (C.igFrozenImgs || "").split(",").filter(function (u) { return u.trim(); });
    var SELF = FROZEN.length ? { imgs: FROZEN, posts: [], profile: FEED && FEED.profile } : (FEED || null);
    /* The viewer's pictures live on window: the handlers are registered once,
       the grid re-renders on every step. */
    window.__obIgImgs = window.__obIgImgs || [];
    /* Counts the way the Instagram app prints them: 9,999 with a comma,
       10K and up abbreviated (11.2K, 112K, 1.2M). */
    function fmtK(n) {
      n = Number(n) || 0;
      if (n >= 1000000) return String(Math.floor(n / 100000) / 10).replace(/\.0$/, "") + "M";
      if (n >= 100000) return Math.floor(n / 1000) + "K";
      if (n >= 10000) return String(Math.floor(n / 100) / 10).replace(/\.0$/, "") + "K";
      return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
    var IG_REEL = '<svg class="igreel" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M8 5.6v12.8c0 .8.9 1.3 1.5.8l10.2-6.4c.6-.4.6-1.3 0-1.7L9.5 4.8C8.9 4.3 8 4.8 8 5.6z"/></svg>';
    var IG_CHECK = '<svg viewBox="0 0 24 24" aria-label="Verified"><path fill="#0095f6" d="M12 1.5l2.6 2.4 3.5-.5 1 3.4 3.1 1.7-1.3 3.3 1.3 3.3-3.1 1.7-1 3.4-3.5-.5L12 22.5l-2.6-2.4-3.5.5-1-3.4L1.8 15.5l1.3-3.3-1.3-3.3 3.1-1.7 1-3.4 3.5.5z"/><path fill="#fff" d="M10.4 16.1l-3.5-3.4 1.4-1.4 2.1 2 5.3-5.4 1.4 1.4z"/></svg>';
    /* Bio minus its call-to-action / contact lines (owner, 10/26/2026):
       "Book now 👇", phone numbers, links, "DM us" would pull the visitor
       off the funnel — the funnel IS the booking. */
    var BIO_CTA = /\b(book(ing|ings|ed)?\b|appointments?\b|call\b|text (us|me|now)|dm\b|link in bio|click|tap\b|schedule|whatsapp|e-?mail|website|visit us|inquir)|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|https?:|www\.|[\w-]+\.(com|co|me|ee|io|net|org|link|site|page|app|bio|shop|us|uk|ca|info|biz|store|online)(\/|\b)|@[\w.]+\.\w{2,}|[\u{1F447}\u{2B07}\u{1F446}\u{1F4F2}\u{1F4DE}\u{260E}\u{1F4E7}\u{2709}\u{1F517}]/iu;
    function bioText(bio) {
      return String(bio || "").split(/\n/).filter(function (l) { return l.trim() && !BIO_CTA.test(l); }).join("\n").trim();
    }
    function igSelfHtml(f) {
      var pr = f.profile || {};
      var all = (f.posts && f.posts.length ? f.posts : (f.imgs || []).map(function (u) { return { img: u, url: IGLINK }; }));
      window.__obIgImgs = all.map(function (p) { return p.img; });
      /* Reels (owner, 10/28/2026): the tile shows the best frame from inside
         the reel; the video itself loads only when the visitor taps it. */
      window.__obIgVids = all.map(function (p) { return p.video || ""; });
      var items = all.slice(0, 6);
      /* A count of 0 is shown like Instagram does ("0 following"); only a
         count we don't have is left out. */
      function stat(n, label) { return n == null || n === "" ? "" : "<div><b>" + fmtK(n) + "</b><span>" + label + "</span></div>"; }
      /* Laid out like the Instagram app's profile: top bar with the handle,
         then photo | name + counts, then category and bio. */
      /* Desktop (owner, 10/27/2026: it looked like the phone app on a laptop)
         is laid out like instagram.com: photo on the left, and everything
         else — handle, name, counts, category, bio — in one column beside it.
         The handle/category/bio exist twice (outside the row for the phone
         layout, inside .igright for desktop); CSS shows one set per width. */
      var top = '<div class="igtop">' + esc(pr.username) + (pr.verified ? IG_CHECK.replace("<svg ", '<svg class="igcheck" ') : "") + "</div>";
      var cat = pr.category ? '<div class="igcat">' + esc(pr.category) + "</div>" : "";
      var bio = bioText(pr.bio) ? '<div class="igbio">' + esc(bioText(pr.bio)) + "</div>" : "";
      var desk = function (h) { return h.replace(/^<div class="ig(top|cat|bio)"/, '<div class="ig$1 ig$1-d"'); };
      var head = pr.username
        ? top +
          '<div class="ighead">' + (pr.pic ? '<img class="igpic" src="' + esc(pr.pic) + '" alt="">' : '<span class="igpic igpic-empty">&#128248;</span>') +
          '<div class="igright">' + desk(top) + (pr.name ? '<div class="igname">' + esc(pr.name) + "</div>" : "") +
          '<div class="igstats">' + stat(pr.posts, "posts") + stat(pr.followers, "followers") + stat(pr.following, "following") + "</div>" +
          desk(cat) + desk(bio) + "</div></div>" +
          cat + bio
        : "";
      /* No way out of the funnel here (owner, 10/26/2026): no Follow button,
         no "See more", tiles are plain pictures. The thank-you step after
         the deposit is the only place with a Follow link. */
      return '<div class="igself">' + head +
        '<div class="iggrid">' + items.map(function (p, i) {
          return '<span data-i="' + i + '" role="button" aria-label="' + (p.video ? "Play video" : "Open picture") + '"><img src="' + esc(p.img) + '" alt="Instagram post" loading="lazy">' +
            (p.video ? IG_REEL : "") + "</span>";
        }).join("") + "</div></div>";
    }
    /* Google reviews, in-house (owner, 10/27/2026): rating, count and the
       best reviews fetched from Google Places by the server; rendered
       here like Google's own cards. No Elfsight, nothing links out. */
    var GREV = null;
    try { GREV = C.gReviews ? JSON.parse(C.gReviews) : null; } catch (e) { GREV = null; }
    if (!window.__obGrev) {
      window.__obGrev = true;
      document.addEventListener("click", function (e) {
        var m = e.target && e.target.closest ? e.target.closest(".grevmore") : null;
        if (!m) return;
        var card = m.closest(".grevcard"); card.classList.toggle("open");
        m.textContent = card.classList.contains("open") ? "Show less" : "Read more";
      });
    }
    function grevFit() {
      var cards = root.querySelectorAll(".grevcard");
      for (var i = 0; i < cards.length; i++) {
        var t = cards[i].querySelector(".grevtxt"), b = cards[i].querySelector(".grevmore");
        if (!t || !b) continue;
        if (cards[i].classList.contains("open")) { b.hidden = false; continue; }
        b.hidden = !(t.scrollHeight > t.clientHeight + 1);
      }
    }
    if (!window.__obGrevFit) { window.__obGrevFit = true; window.addEventListener("resize", function () { setTimeout(grevFit, 0); }); }
    function grevHtml(g) {
      var stars = function (n) { var t = ""; for (var i = 0; i < 5; i++) t += i < n ? "&#9733;" : "&#9734;"; return t; };
      var tones = ["#5b7fe6", "#e0745a", "#3fa37a", "#b56cc9", "#e3a23b", "#2a9db8"];
      var cards = (g.reviews || []).map(function (r) {
        var name = String(r.name || "Google user"); var ini = (Array.from ? Array.from(name)[0] : name.charAt(0)) || "G";
        var tone = tones[(name.charCodeAt(0) + name.length) % tones.length];
        /* The initial is always there; a photo sits on top and simply
           vanishes if it fails to load. */
        var av = esc(String(ini).toUpperCase()) + (r.pic ? '<img src="' + esc(r.pic) + '" alt="" loading="lazy">' : "");
        var txt = String(r.text || "").slice(0, 700);
        return '<div class="grevcard"><div class="grevwho"><div class="grevav" style="background:' + tone + '">' + av + '</div>' +
          '<div><div class="grevname">' + esc(name) + '</div><div class="grevwhen">' + esc(r.when || "") + '</div></div></div>' +
          '<div class="grevstars small">' + stars(r.stars || 5) + '</div><p class="grevtxt">' + esc(txt) + "</p>" +
          '<button type="button" class="grevmore" hidden>Read more</button></div>';
      }).join("");
      /* Show "Read more" only where the text really is clipped (decided
         after paint, and again on resize). */
      setTimeout(grevFit, 0);
      var score = g.rating != null ? Number(g.rating).toFixed(1) : "";
      return '<div class="grev"><div class="grevhead">' +
        '<div class="grevg"><span style="color:#4285F4">G</span><span style="color:#EA4335">o</span><span style="color:#FBBC05">o</span><span style="color:#4285F4">g</span><span style="color:#34A853">l</span><span style="color:#EA4335">e</span></div>' +
        (score ? '<div class="grevscore">' + score + "</div>" : "") +
        '<div><div class="grevstars">' + stars(Math.round(Number(g.rating) || 5)) + "</div>" +
        (g.count ? '<div class="grevcount">Based on ' + Number(g.count).toLocaleString("en-US") + " reviews</div>" : "") + "</div></div>" +
        '<div class="grevrow">' + cards + "</div></div>";
    }
    if (!window.__obIgLb) {
      window.__obIgLb = true;
      var lbIdx = 0, lbEl = null, lbX0 = null;
      /* Slider usage (owner, 10/29/2026: do visitors tap a post and keep
         swiping past the 6 tiles?). The day's running totals live in
         localStorage and go to /api/onebox/igview when the slider closes or
         the page is left — one tiny beacon, nothing loaded up front. Never
         in ?preview; nothing here can break the page. */
      var igvDay = new Date().toISOString().slice(0, 10);
      var igvKey = "ob_igv_" + (C.slug || "") + "_" + igvDay;
      var igv = null, igvDirty = false;
      try { igv = JSON.parse(localStorage.getItem(igvKey) || "null"); } catch (e) {}
      if (!igv || typeof igv !== "object" || !igv.s || !igv.r) igv = { o: 0, f: 0, s: [], w: 0, r: [] };
      var igvOff = function () { return /[?&]preview=/.test(location.search); };
      var igvSave = function () { if (igvOff()) return; igvDirty = true; try { localStorage.setItem(igvKey, JSON.stringify(igv)); } catch (e) {} };
      var igvSend = function () {
        try {
          if (!igvDirty || !igv.o || igvOff()) return;
          igvDirty = false;
          var vid = "";
          try { vid = localStorage.getItem("ob_vid") || ""; } catch (e) {}
          if (!vid) vid = window.__obTmpVid = window.__obTmpVid || ("t-" + Date.now() + "-" + Math.floor(Math.random() * 1e9));
          var deep = 0, past = 0;
          for (var k = 0; k < igv.s.length; k++) { deep = Math.max(deep, igv.s[k] + 1); if (igv.s[k] >= 6) past++; }
          var url = (C.submitUrl || "").replace(/submit$/, "igview");
          if (!url) return;
          var json = JSON.stringify({ slug: C.slug || "", visitorId: vid, day: igvDay, v: ENGINE_V, opens: igv.o, firstTile: igv.f,
            seen: igv.s.length, deepest: deep, past6: past, avail: window.__obIgImgs.length, swipes: igv.w, reels: igv.r.length });
          if (navigator.sendBeacon && navigator.sendBeacon(url, json)) return;
          fetch(url, { method: "POST", body: json, keepalive: true }).catch(function () {});
        } catch (e) {}
      };
      document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") igvSend(); });
      window.addEventListener("pagehide", igvSend);
      /* A reel plays (sound on — the tap that opened the viewer allows it;
         muted if the browser refuses); a picture shows as before. Moving to
         another item drops the previous video, which stops it. */
      var lbShow = function () {
        var box = lbEl.querySelector(".lbmedia");
        var vid = (window.__obIgVids || [])[lbIdx] || "";
        var img = window.__obIgImgs[lbIdx];
        if (igv.s.indexOf(lbIdx) < 0) igv.s.push(lbIdx);
        if (vid && igv.r.indexOf(lbIdx) < 0) igv.r.push(lbIdx);
        igvSave();
        if (vid) {
          box.innerHTML = '<video playsinline controls preload="auto"></video>';
          var v = box.firstChild; v.poster = img; v.src = vid;
          try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () { v.muted = true; v.play().catch(function () {}); }); } catch (e) {}
        } else {
          box.innerHTML = '<img alt="Instagram post">'; box.firstChild.src = img;
        }
      };
      var lbClose = function () { if (!lbEl) return; lbEl.parentNode.removeChild(lbEl); lbEl = null; document.body.style.overflow = ""; root.classList.remove("lb-open"); igvSend(); };
      var lbGo = function (d) { var n = window.__obIgImgs.length; lbIdx = (lbIdx + d + n) % n; igv.w++; lbShow(); };
      var lbOpen = function (i) {
        if (!window.__obIgImgs.length) return;
        lbIdx = Math.max(0, Math.min(window.__obIgImgs.length - 1, i));
        igv.o++; if (!igv.f) igv.f = lbIdx + 1;
        lbEl = document.createElement("div"); lbEl.className = "iglb";
        lbEl.innerHTML = '<button class="lbx" type="button" aria-label="Close">&#215;</button>' +
          (window.__obIgImgs.length > 1 ? '<button class="lbp" type="button" aria-label="Previous">&#8249;</button><button class="lbn" type="button" aria-label="Next">&#8250;</button>' : "") +
          '<div class="lbmedia"></div>';
        root.appendChild(lbEl); root.classList.add("lb-open"); document.body.style.overflow = "hidden"; lbShow();
        lbEl.addEventListener("click", function (e) {
          if (e.target.closest(".lbx") || e.target === lbEl) { lbClose(); return; }
          if (e.target.closest(".lbp")) lbGo(-1);
          if (e.target.closest(".lbn")) lbGo(1);
        });
        lbEl.addEventListener("touchstart", function (e) { lbX0 = e.touches[0].clientX; }, { passive: true });
        lbEl.addEventListener("touchend", function (e) {
          if (lbX0 == null) return; var dx = e.changedTouches[0].clientX - lbX0; lbX0 = null;
          if (Math.abs(dx) < 40 || window.__obIgImgs.length < 2) return;
          lbGo(dx < 0 ? 1 : -1);
        }, { passive: true });
      };
      document.addEventListener("keydown", function (e) {
        if (!lbEl) return;
        if (e.key === "Escape") lbClose();
        if (e.key === "ArrowRight") lbGo(1);
        if (e.key === "ArrowLeft") lbGo(-1);
      });
      document.addEventListener("click", function (e) {
        var t = e.target && e.target.closest ? e.target.closest(".iggrid span[data-i]") : null;
        if (!t) return;
        e.preventDefault(); lbOpen(Number(t.getAttribute("data-i")) || 0);
      });
    }
    var htmlStr = "";
    /* Client video testimonials (owner, 11/22/2026): only on the thank-you
       step, at the top — the payer just booked, these reassure her. Posters
       load with the page; each video streams only after a tap. */
    var TYV = null;
    try { TYV = C.tyVideos ? JSON.parse(C.tyVideos) : null; } catch (e) { TYV = null; }
    if (phase === "done" && TYV && TYV.length) {
      htmlStr += '<div class="xsec"><h2 class="xhead">What Our Clients Say by Video &#127909;</h2><div class="tyvids">' +
        TYV.map(function (t) {
          return '<span class="bavid" data-v="' + esc(t.v) + '" data-p="' + esc(t.p || "") + '">' +
            (t.p ? '<img src="' + esc(fastImg(t.p, 640)) + '" alt="Client testimonial" loading="lazy">' : "") +
            '<span class="vplay">&#9654;</span></span>';
        }).join("") + "</div></div>";
    }
    if (phase === "done") htmlStr += tyGalleriesHtml();
    /* Template order: the client's own before/after photos (the 9 CV
       slots) first, the live Instagram widget right under them. */
    if (RESULTS.length || SELF) {
      htmlStr += '<div class="xsec"><h2 class="xhead">See Real Client Results &#128071;</h2>';
      if (RESULTS.length) {
        htmlStr += '<div class="results solo">' + RESULTS.map(function (u) {
          /* A before/after slot may hold a VIDEO (dashboard upload stores
             "<video>#poster=<jpg>"). Only the small poster loads with the
             page; the video itself streams after a tap, like the IG reels
             (owner, 11/03/2026). */
          if (/\.(mp4|mov|m4v|webm)(\?|#|$)/i.test(u)) {
            var vp = u.split("#poster="), vsrc = vp[0], vpos = vp[1] || "";
            return '<span class="bavid" data-v="' + esc(vsrc) + '" data-p="' + esc(vpos) + '">' +
              (vpos ? '<img src="' + esc(fastImg(vpos, 640)) + '" alt="Client result video" loading="lazy">'
                : '<video src="' + esc(vsrc) + '#t=0.1" preload="metadata" muted playsinline></video>') +
              '<span class="vplay">&#9654;</span></span>';
          }
          return '<img src="' + esc(fastImg(u, 640)) + '" alt="Client result" loading="lazy">';
        }).join("") + "</div>";
      }
      if (SELF) {
        var igH = "";
        try { igH = igSelfHtml(SELF); } catch (e) { obReport("jserr", { error: "ig: " + String(e && e.message || e) }, "jserr-ig"); }
        htmlStr += (RESULTS.length ? '<div class="igwrap">' : "") + igH + (RESULTS.length ? "</div>" : "");
      }
      htmlStr += "</div>";
    }
    /* Location: map first, the studio photos below it — template order,
       and the Google-reviews widget only AFTER the studio (matches the
       original GHL pages; Netzah 2026-08-23). */
    htmlStr += '<div class="xsec"><h2 class="xhead">&#128205;We are located at ' + esc(ADDR) + "</h2>" +
      '<div class="mapcard"><iframe loading="lazy" src="https://www.google.com/maps?q=' +
      encodeURIComponent(ADDR) + '&output=embed"></iframe></div>' +
      (STUDIO.length ? '<div class="studio">' + STUDIO.map(function (u) {
        return '<img src="' + esc(fastImg(u, 640)) + '" alt="Our studio" loading="lazy">';
      }).join("") + "</div>" : "") + "</div>";
    if (GREV && GREV.reviews && GREV.reviews.length) {
      var grH = "";
      try { grH = grevHtml(GREV); } catch (e) { obReport("jserr", { error: "reviews: " + String(e && e.message || e) }, "jserr-rev"); }
      if (grH) htmlStr += '<div class="xsec"><h2 class="xhead">What Our Clients Say &#11088;</h2>' + grH + "</div>";
    }
    /* FAQs + education videos sit under the booking page; a V1 funnel has
       no booking page, so its thank-you carries them instead (user,
       2026-09-15). The IG widget above already renders on every non-survey
       step, thank-you included. */
    if ((phase === "booking" || (FLOW_V1 && phase === "done")) && Array.isArray(window.OB_FAQS) && window.OB_FAQS.length) {
      htmlStr += '<div class="xsec"><h2 class="xhead">FAQs &#128071;</h2><div class="faqs">' +
        window.OB_FAQS.map(function (f) {
          return "<details><summary>" + esc(f.q) + '</summary><p class="fa">' + esc(f.a) + "</p>" +
            (f.v ? '<div class="vidbox" data-v="' + esc(f.v) + '">' +
              (f.p ? '<img src="' + esc(fastImg(f.p, 640)) + '" alt="" loading="lazy">' : "") +
              '<span class="vplay">&#9654;</span></div>' : "") +
            "</details>";
        }).join("") + "</div></div>";
    }
    el.innerHTML = htmlStr;
    /* Counted right away: innerHTML is synchronous, and a timer could fire
       after the visitor already moved on (the deposit step empties this
       box), which would report a grid that was in fact shown. */
    if (phase === "booking" || (FLOW_V1 && phase === "done")) {
      try {
        obReport("render", {
          gridExpected: !!(SELF && ((SELF.posts && SELF.posts.length) || (SELF.imgs && SELF.imgs.length)) >= 3),
          gridTiles: el.querySelectorAll(".iggrid span[data-i]").length,
          revExpected: !!(GREV && GREV.reviews && GREV.reviews.length),
          revCards: el.querySelectorAll(".grevcard").length,
        }, "render");
      } catch (e) {}
    }
  }

  var cta = document.createElement("div");
  cta.className = "stickycta";
  cta.innerHTML = '<button type="button" id="ob-cta"><b>Receive My Voucher</b>' +
    '<span>Limited to the next 20 clients only</span></button>';
  root.appendChild(cta);
  document.getElementById("ob-cta").onclick = focusBox;
  var hasScrolled = false;
  function ctaCheck() {
    /* Nothing left to claim on the thank-you step — the voucher CTA
       stays hidden once the deposit is paid. */
    if (phase === "done") { cta.classList.remove("on"); return; }
    hasScrolled = true;
    var b = boxEl.getBoundingClientRect();
    var away = b.bottom < window.innerHeight * 0.35 || b.top > window.innerHeight * 0.85;
    cta.classList.toggle("on", hasScrolled && away);
  }
  window.addEventListener("scroll", ctaCheck, { passive: true });
  window.addEventListener("resize", function () { if (hasScrolled) ctaCheck(); });

  if ("scrollRestoration" in history) { try { history.scrollRestoration = "manual"; } catch (e) {} }
  window.scrollTo(0, 0);
  window.addEventListener("load", function () { if (!interacted) window.scrollTo(0, 0); });

  /* Team preview: ?preview=thankyou jumps straight to the post-payment
     celebration with sample data (&name= to personalize) — no lead is
     created and no visit is counted. ?preview=booking opens the booking
     step (calendar + Instagram grid) the same way. */
  var PREVIEW = new URLSearchParams(location.search).get("preview") || "";

  /* First ad click (owner yes 12/19/2026, Task 135b): a woman who clicks an ad, leaves, and comes back
     days later through the studio's page or a post still credits that ad. The first visit from an ad
     (its link carries the ad number) is remembered in her browser for this studio for 28 days and sent
     with the form only when the current visit did NOT come from an ad. Nothing else is stored. */
  var firstAd = { u: "", t: 0 };
  if (!PREVIEW) try {
    var faKey = "ob_firstad_" + (C.slug || "");
    var nowAd = /^\d{6,}$/.test(new URLSearchParams(location.search).get("utm_content") || "");
    var faOld = JSON.parse(localStorage.getItem(faKey) || "null");
    if (faOld && !(Date.now() - faOld.t < 28 * 86400000)) { faOld = null; localStorage.removeItem(faKey); }
    if (nowAd && !faOld) localStorage.setItem(faKey, JSON.stringify({ u: location.href.slice(0, 1500), t: Date.now() }));
    if (!nowAd && faOld && faOld.u) firstAd = { u: String(faOld.u), t: Number(faOld.t) || 0 };
  } catch (e) {}

  /* Visit beacon: one report per visitor per day (the page itself is
     CDN-cached, so the server can't count views). localStorage id keeps
     refreshes from double counting; the server dedupes per day too. */
  if (!PREVIEW) try {
    var vid = localStorage.getItem("ob_vid");
    if (!vid) {
      vid = (crypto.randomUUID ? crypto.randomUUID() : "v-" + Date.now() + "-" + Math.floor(Math.random() * 1e9));
      localStorage.setItem("ob_vid", vid);
    }
    var day = new Date().toISOString().slice(0, 10);
    var hitKey = "ob_hit_" + (C.slug || "") + "_" + day;
    if (!sessionStorage.getItem(hitKey)) {
      sessionStorage.setItem(hitKey, "1");
      fetch((C.submitUrl || "").replace(/submit$/, "hit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          slug: C.slug || "",
          visitorId: vid,
          experimentId: C.experimentId || "",
          variantKey: C.variantKey || "",
        }),
      }).catch(function () {});
    }
  } catch (e) {}

  /* Payment-link flow (/​<slug>/confirm?t=<contact id>, sent by the
     follow-up AI): look the lead up, fill their identity, and jump straight
     to the deposit step with their reserved slot — or to the calendar when
     no time exists yet. Any failure (missing/unknown token, network) simply
     leaves the normal funnel, which is already on screen. */
  /* Deposit-row line: the secure-green wallet line ("b") is now the default
     everywhere. It was a fleet-wide 50/50 against the original guarantee
     line from 2026-09-21 to 2026-10-13 — 134 vs 128 deposits over ~27k
     visitors a side, a tie — and the owner locked "b" (judged on deposits,
     never leads). Leads still carry deprow:"b" so the old readout stays
     consistent. */
  var DEPROW_V = "b";

  var PAY = String(C.pay || "") === "1";
  var PAY_T = "";
  if (PAY && !FLOW_V1) {
    PAY_T = new URLSearchParams(location.search).get("t") || "";
    if (!PAY_T) {
      /* Preferred link shape: /<slug>/<contactId>/confirm */
      var payPm = location.pathname.match(/\/([A-Za-z0-9]{8,40})\/(confirm|last-step)\/?$/);
      if (payPm) PAY_T = payPm[1];
    }
  }
  if (PAY_T) {
    (function () {
      /* The page injected an early fetch before this script even loaded
         (window.OB_PAYFETCH), so the lookup overlaps engine parse time. */
      var pf = window.OB_PAYFETCH ||
        fetch((C.submitUrl || "").replace(/submit$/, "paylead") +
              "?slug=" + encodeURIComponent(C.slug || "") + "&t=" + encodeURIComponent(PAY_T))
          .then(function (r) { return r.ok ? r.json() : null; })
          .catch(function () { return null; });
      var payReveal = function () {
        var v = document.getElementById("ob-pay-veil");
        if (v && v.parentNode) v.parentNode.removeChild(v);
      };
      /* Never leave the cover up if anything stalls. */
      setTimeout(payReveal, 6000);
      Promise.resolve(pf).then(function (j) {
        /* Her lead came through the account's other studio funnel: open
           that one, so she sees her own studio's address. */
        if (j && j.ok && j.goSlug && j.goSlug !== C.slug && /^[a-z0-9-]+$/.test(j.goSlug)) {
          location.replace(/^\/f\//.test(location.pathname)
            ? "/f/" + j.goSlug + "?pay=1&t=" + encodeURIComponent(PAY_T)
            : "/" + j.goSlug + "/" + encodeURIComponent(PAY_T) + "/confirm");
          return;
        }
        if (!j || !j.ok || !j.phone) { pixelStart(); PAY_T = ""; show("survey"); payReveal(); return; }
        state.answers.full_name = j.name || state.answers.full_name || "";
        state.answers.phone = j.phone;
        state.answers.email = j.email || state.answers.email || "";
        /* Before book(): its Schedule and the Purchase carry this person,
           her original ad click (this browser has no _fbc of its own) and
           the external_id her server Lead carried. */
        var pud = pixelUser(state.answers.full_name, j.phone, state.answers.email);
        if (/^[0-9a-f]{64}$/.test(String(j.xid || ""))) pud.external_id = j.xid;
        if (/^fb\.\d\.\d+\.[A-Za-z0-9_-]+$/.test(String(j.fbc || "")) && !cookie("_fbc")) {
          try { document.cookie = "_fbc=" + j.fbc + "; path=/; max-age=7776000; SameSite=Lax"; } catch (e) {}
        }
        pixelStart(pud);
        /* Price test: the side her lead is counted under ("" = today's page). */
        if (!PREVIEW_MODE) {
          PRICE_V = PRICE_ON && (j.price === "a" || j.price === "p") ? j.price : "";
          /* Trust box test: only a lead saved in the test sees a side. */
          TRUST_PAY_V = TRUST_ON && (j.trust === "a" || j.trust === "b") ? j.trust : "";
          /* Total price test: only a lead saved in the test sees a side. */
          TOTAL_PAY_V = TOTAL_ON && (j.total === "a" || j.total === "t") ? j.total : "";
          if (j.area && !state.answers.area) state.answers.area = j.area;
          if (j.hadPmu && !state.answers.had_pmu) state.answers.had_pmu = j.hadPmu;
        }
        if (j.slotIso) {
          /* book() re-syncs the slot to the server (idempotent) and
             opens the deposit step with the hold + checkout. */
          book(j.slotIso);
        } else {
          show("booking");
        }
        window.scrollTo(0, 0);
        payReveal();
      });
    })();
  }
  /* Pay page opened without a token (shared/trimmed link): nothing to look
     up — lift the cover immediately and serve the normal funnel. */
  if (PAY && !PAY_T) {
    var v0 = document.getElementById("ob-pay-veil");
    if (v0 && v0.parentNode) v0.parentNode.removeChild(v0);
  }

  /* Sample time for the previews: 2 PM, two days out. */
  var previewSlot = function () {
    var pvd = new Date(Date.now() + 2 * 86400000);
    var pad2 = function (n) { return (n < 10 ? "0" : "") + n; };
    return pvd.getFullYear() + "-" + pad2(pvd.getMonth() + 1) + "-" + pad2(pvd.getDate()) + "T14:00:00";
  };
  if (PREVIEW === "thankyou") {
    state.answers.full_name = new URLSearchParams(location.search).get("name") || "Gorgeous";
    state.slotIso = previewSlot();
    show("done");
  } else if (PREVIEW === "deposit" && !FLOW_V1 && !FREE) {
    /* ?preview=deposit opens the deposit step with the sample time, as a
       first-timer (&had_pmu=Yes previews a returning client). Read-only
       like every preview: placeholder checkout, nothing held or charged. */
    var pq = new URLSearchParams(location.search);
    state.answers.full_name = pq.get("name") || "Gorgeous";
    state.answers.had_pmu = pq.get("had_pmu") || "No";
    state.slotIso = previewSlot();
    show("deposit");
  } else if (PREVIEW === "booking" && !FLOW_V1) {
    state.answers.full_name = new URLSearchParams(location.search).get("name") || "Gorgeous";
    show("booking");
  } else {
    show("survey");
    /* Payment link: never flash the survey while the lead lookup runs —
       the loader below replaces it in the same frame, and the lookup's
       failure path calls show("survey") to bring the real survey back. */
    if (PAY_T) {
      slideEl.innerHTML = '<div style="text-align:center;padding:56px 16px">' +
        '<p style="margin:0 0 6px;font-weight:700;font-size:18px">One moment&hellip;</p>' +
        '<p style="margin:0;color:#667">Loading your reservation</p></div>';
    }
    /* Warm the calendar during the quiz: by the time the visitor finishes
       (~30s), the month is memoized and the booking step paints with zero
       wait. The 2.5s delay keeps it off the first-paint critical path. */
    setTimeout(function () {
      if (FLOW_V1) return; // no booking page — nothing to warm
      if (phase !== "survey") return;
      if (!calState.y) {
        var seedNow = new Date();
        calState.y = seedNow.getFullYear();
        calState.m = seedNow.getMonth();
      }
      if (!calState.memo[calState.y + "-" + calState.m]) {
        fetchMonth(calState.y, calState.m, function () {});
      }
    }, 2500);
  }
})();
