/* One-Box B2B funnel engine — the agency's own artist-acquisition funnel
   (pmu-bookings.com rebuilt as a single swapping card). Two variants share
   it: the standard (retainer) application and, with extras.b2b.variant =
   "pps", the pay-per-appointment application (different questions, a
   price-qualification branch and a disqualified screen; 2026-09-17). Phases: 9-question
   application -> territory scan -> discovery-call booking (real GHL
   availability) -> confirmation. Server side: /api/onebox/submit books
   nothing and tags "b2b-onebox-survey"; /api/onebox/book creates the
   confirmed appointment on the Nicolas discovery calendar so the agency's
   "Appointment status" workflows fire natively. Page chrome (results,
   video interviews, guarantee, founder) renders below the card. */
(function () {
  "use strict";
  var C = window.OB_CONFIG || {};

  /* ---------- assets (agency media library + Wistia thumbnails) ---------- */
  var P = "https://images.leadconnectorhq.com/image/f_webp/q_80/";
  var A = "u_https://assets.cdn.filesafe.space/SfpNMJ5YU9lBkxss47lK/media/";
  var IMG = {
    logo: P + "r_240/" + A + "61e6fdcad646e289f9bae363.png",
    hero: P + "r_1200/" + A + "6258a0ec0b05097dae372b08.png",
    stars: P + "r_500/" + A + "6256e3fc0b0509111b363f7b.png",
    res1: P + "r_420/" + A + "6253946b4304fd9f7d996fc5.jpeg",
    res2: P + "r_420/" + A + "6253946b4304fde555996fc3.jpeg",
    res3: P + "r_420/" + A + "6253946b4304fd754e996fc4.jpeg",
    badge: P + "r_300/" + A + "62614338b04d4b0fd51565bd.png",
    founder: P + "r_600/" + A + "61d0b4dc18b96a8317592f73.jpeg",
    /* Owner photo for the booking card (2026-10-23), hosted with the engine. */
    avatar: "https://book.pmu-care.com/nicolas-avatar.jpg",
  };
  var W = "https://embed-ssl.wistia.com/deliveries/";
  var CROP = ".jpg?image_crop_resized=480x270";
  /* Real interview videos (Wistia), surfaced pre-booking — on the original
     funnel these sit on the thank-you page where they can't convert. */
  var VIDEOS = [
    { id: "b5fi6btwv8", head: "Income doubled in 30 days — fully booked 3 months ahead", mins: 17, thumb: W + "a81c5e43c1613f6498b58ceccdde8aac" + CROP, cap: "Interview — Martha, Faces By Design", quote: "“I doubled my income in 30 days, and within 7 months I became fully booked 3 months in advance.”", who: "Martha Jones — Faces By Design", loc: "Whipple, OH, USA" },
    { id: "rgs4u6l8d5", head: "Over six figures a month — without posting on social media", mins: 7, thumb: W + "447d316ac983aac4620af95e0c5402dd" + CROP, cap: "Interview — Lisa Bee, A Natural Beautie", quote: "“I’m making over six figures a month now, and I don’t even have to post consistently on social media!”", who: "Lisa Bee — A Natural Beautie", loc: "Atlanta, GA, USA" },
    { id: "1dfxla3d8c", head: "60+ bookings in under 90 days", mins: 14, thumb: W + "6eec51f79e8b8dc2e27d237976442f692547a625" + CROP, cap: "Interview — Erin, Bombshell Beauty & Lash Bar", quote: "“I hit over 60 bookings in less than 90 days — it completely changed the game for my business.”", who: "Erin Heidecke — Bombshell Beauty & Lash Bar", loc: "Grayslake, IL, USA" },
    { id: "gxdwoxhndt", head: "From $3k to $12k a month in 4 months", mins: 20, thumb: W + "8b08d8de07b81a2a7e34cecfe059f8f2" + CROP, cap: "Interview — Tonni, Timeless Beauty's", quote: "“In just 4 months, I went from making $3k a month to $12k! The strategies were a game-changer.”", who: "Tonni Petty — Timeless Beauty's", loc: "Puyallup, WA, USA" },
    { id: "0hptjpbu24", head: "Tripled her clients", mins: 12, thumb: W + "3ec092a0fc950a95ddccb9238f6f68f8" + CROP, cap: "Interview — Teri, Brow Botanical", quote: "“I’ve literally tripled my clients. It’s been the best decision for my business!”", who: "Teri Foulds — Brow Botanical", loc: "Midland, TX, USA" },
    { id: "0coykd6lw2", head: "3X her bookings with one system", mins: 18, thumb: W + "a13bbb216c74c03477fa7dcc9c21ac3c" + CROP, cap: "Interview — Nahid, Shihan Day Spa", quote: "“The strategy they gave me helped me 3X my bookings. I finally have a system that actually works!”", who: "Nahid Farzinzad — Shihan Day Spa", loc: "Avon, CT, USA" },
  ];
  /* Booked screen only (owner 11/09/2026): Martha already plays inside step 3,
     so her grid card is hidden there and these seven more interviews from the
     original thank-you page are shown instead. Ids + thumbnails verified via
     Wistia oEmbed; two YouTube-import videos on that page (Deyonne, Elena)
     could not be told apart, so they are left out. */
  var VIDEOS_MORE = [
    { id: "4c9y30nhpo", head: "Leads arrive excited and ready to book", mins: 7, thumb: W + "db94fefd39465c1de4facbd15bf27a47" + CROP, cap: "Interview — Tracey, Fine Arts Permanent Cosmetics", quote: "“They make the leads excited, they are more than just a marketing company.”", who: "Tracey Collett — Fine Arts Permanent Cosmetics, LLC", loc: "Chandler, AZ, USA" },
    { id: "cyxu36m8sh", head: "Clients respond better than ever", mins: 9, thumb: W + "438abb6324bf240099334d3b493fe5c1" + CROP, cap: "Interview — Maryam, Eye Select Beauty", quote: "“The training on how to talk to clients has been a game-changer! I feel so much more confident now, my clients are responding better than ever.”", who: "Maryam Thomas — Eye Select Beauty LLC", loc: "Scottsdale, AZ, USA" },
    { id: "cpcevkx0eh", head: "Fully booked 2 months in advance", mins: 19, thumb: W + "70a274d34f83e3dc0ced34ec26165034" + CROP, cap: "Interview — Kelly, Sage Chevelle Beauty", quote: "“I’m now fully booked out two months in advance! PMU Bookings On Demand completely changed the game for me.”", who: "Kelly Giacalone — Sage Chevelle Beauty By Kelly", loc: "San Diego, CA, USA" },
    { id: "nll8940dea", head: "A business that runs easy — time for family", mins: 10, thumb: W + "3136e1a45ec22e404109bfe83ff4b683" + CROP, cap: "Interview — Jenna, It Girl Ink IV", quote: "“Thank you for making my business easy to run, spend time with my family and not worry about having clients.”", who: "Jenna Chaco — It Girl Ink IV", loc: "Henderson, NV, USA" },
    { id: "qmurqsncly", head: "Booked out 2 months straight", mins: 21, thumb: W + "88a77cdbec910515808471c6d2bd9440" + CROP, cap: "Interview — Tanisa, Nakkid Skinn Studio", quote: "“I never imagined I’d be booked out for 2 months straight. PMU Bookings On Demand gave me a predictable system that keeps my calendar full!”", who: "Tanisa Moss — Nakkid Skinn Studio", loc: "Marietta, GA, USA" },
    { id: "bj1741zvza", head: "3X her business with a system to scale", mins: 14, thumb: W + "abadaf37ea28f91399196fcb63962ba9" + CROP, cap: "Interview — Porscha, Alluring PMU & Aesthetics", quote: "“I was able to 3X my business and couldn’t do it alone, they have a system to scale, thank you!”", who: "Porscha Anthony — Alluring PMU & Aesthetics", loc: "Orange Park, FL, USA" },
    { id: "jxhlqg7294", head: "From $1,500 to $9,500 a month in 3 months", mins: 21, thumb: W + "cd4aee4c0eecc3618f43b717988c05a62af54816" + CROP, cap: "Interview — Dulce, Brows Glow Up PMU", quote: "“I went from $1,500 a month to $9,500 in just 3 months. Now my husband and I are buying a new house!”", who: "Dulce Rojas — Brows Glow Up PMU", loc: "San Antonio, TX, USA" },
  ];
  var INTRO_VIDEO = { id: "o009b7n55c", thumb: W + "af2125c514399fa1e7fc6102dbb7eb0f" + CROP };

  var PPS = C.variant === "pps";
  /* New first page + Quick Start path (owner, INBOX 444-459, 01/2027). OFF unless
     the funnel's settings carry quickStart "1" and a Quick Start calendar; off =
     this page exactly as before. On: shorter first question, services + brow price
     instead of current revenue, more room under the box, and an artist who offers
     eyebrows under QS_PRICE goes to the video page with the Quick Start calendar. */
  var NEW = !PPS && C.quickStart === "1" && !!C.quickStartCalendarId;
  /* Second first page (owner, INBOX 479/480, 01/02/2027) for a 50/50 test: same
     survey, same calendars, same booked screens; only what stands around the
     question box changes. OFF unless the test side (or the funnel) carries
     firstPage "new"; the team can look with ?preview=1&first=new. */
  var NP = NEW && (C.firstPage === "new" || (/[?&]preview=/.test(location.search) && /[?&]first=new(&|$)/.test(location.search)));
  /* Booking inside the form (owner 01/02/2027, INBOX 493-495), new first page
     and eyebrows under QS_PRICE only: budget question -> pick a time ->
     confirm -> the same thank-you page as a Discovery booking (INBOX 499). OFF unless the test
     side carries bookIn "1"; the team can look with &book=in. */
  var BK = NP && (C.bookIn === "1" || (/[?&]preview=/.test(location.search) && /[?&]book=in(&|$)/.test(location.search)));
  var BUDGET_NO = "No, not right now", CALL_MIN = 40;
  var QS_PRICE = parseInt(C.quickStartUnder, 10) > 0 ? parseInt(C.quickStartUnder, 10) : 500;
  var STD_FUNNEL = C.standardFunnelUrl || "https://www.pmu-bookings.com/bookings-3-6131";
  var HEADLINE = C.headline || (PPS
    ? "Get Booked With Qualified PMU Clients — <span class=\"hl\">You Only Pay After You Get Paid</span>"
    : "15–30 Financially Qualified Bookings Every Month <span class=\"hl\">On Autopilot</span> With Our AI System");
  /* PPS sub: explicit two-line break + a tighter clamp (PPS CSS below) so
     it never wraps to a third line on a phone — scroll depth matters. */
  var SUB = C.sub || (PPS
    ? "No Retainer. No Upfront Fee."
    : "<mark class=\"subhl\">Without Discount Services… GUARANTEED Or 100% Money-Back</mark>");
  /* Page copy that differs between the two offers. */
  var T = PPS ? {
    /* No hero small line (owner, 2026-09-23) — the box's first question
       carries the "check below" call to action instead. */
    heroSmall: "",
    resultsSub: "Screenshots from client ad accounts — these are the booking opportunities we send, and you only pay for the ones that show up.",
    gTitle: "No Show, No Fee",
    g1: "You pay per appointment that shows up in your chair — <b>not per lead, not per month, not per promise.</b>",
    g2: "No retainer. No long contract. If nobody shows up, you owe nothing.",
    g3: "That’s why we’re careful about who we take on — we only partner with artists we’re confident we can fill.",
    founderGoal: "The goal: give permanent makeup artists an additional <b>3–6 quality bookings every single week</b> — and with pay-per-appointment, you only ever pay for results.",
    finalTitle: "Is a pay-per-appointment spot open in your area?",
    finalSub: "Spots are limited per area. If yours is taken, you can join the waitlist.",
    sticky: "See If You Qualify — 60 sec",
    goodSub: "A <b>pay-per-appointment spot is open in {area}</b>. Book your free 15-minute call to lock it in — we’ll walk you through exactly how it works.",
  } : {
    heroSmall: "One <b>PMU artist per area</b> — check yours below.",
    resultsSub: "Screenshots from client ad accounts — this is what “on autopilot” actually looks like.",
    gTitle: "Guaranteed Bookings — Or It’s Free",
    g1: "Usually, the clients we accept don’t need a money-back guarantee.",
    g2: "However, just to make it a no-brainer for you: <b>you get PMU bookings, or you don’t pay.</b>",
    g3: "We put our money where our mouth is — this is the proof.",
    founderGoal: "The goal: help permanent makeup artists skyrocket their business with an additional <b>3–6 quality bookings every single week</b> — backed by a money-back guarantee.",
    finalTitle: "Is your area still open?",
    finalSub: "We work with only one PMU artist per area. If yours is taken, you can join the waitlist.",
    sticky: "Check Availability In Your Area — 60 sec",
    goodSub: "We have <b>1 spot available in {area}</b>. Book your free 15-minute discovery call to claim it.",
  };

  /* ---------- styles ---------- */
  var CSS = "" +
":root{--teal:#00ccbb;--teal-deep:#00a396;--ink:#14201e;--muted:#5b6b68;--line:#e3eae8;--mist:#f4f8f7;--amber-bg:#fff7e6;--amber-tx:#9a6200;--amber-line:#f3d9a4;--ok:#0e9f6e;--err:#d64545;--grad:linear-gradient(135deg,#00ccbb 0%,#00a396 100%);--shadow-card:0 24px 60px -18px rgba(10,60,55,.28),0 4px 16px rgba(10,60,55,.08);--font-head:'Montserrat',Avenir,'Segoe UI',sans-serif;--font-body:'Lato','Helvetica Neue',Arial,sans-serif}" +
"*,*::before,*::after{box-sizing:border-box}" +
"body{margin:0;font-family:var(--font-body);color:var(--ink);background:#fff;font-size:16.5px;line-height:1.6;-webkit-font-smoothing:antialiased}" +
"#onebox-root img{max-width:100%;display:block}" +
/* :where() = zero specificity, so these resets never beat a class rule (they used to: an id-based reset cancelled every margin:auto and margin-bottom below). */
":where(#onebox-root) h1,:where(#onebox-root) h2,:where(#onebox-root) h3{font-family:var(--font-head);line-height:1.22;text-wrap:balance;margin:0}" +
":where(#onebox-root) p{margin:0}:where(#onebox-root) button{font-family:inherit;cursor:pointer}" +
".topbar{display:flex;align-items:center;justify-content:center;gap:12px;padding:14px 20px;background:#fff}" +
".topbar img{width:52px;height:52px}" +
".topbar .wordmark{font-family:var(--font-head);font-weight:800;font-size:21px;letter-spacing:-.2px}" +
"@media (max-width:560px){.topbar{gap:9px;padding:11px 16px}.topbar img{width:38px;height:38px}.topbar .wordmark{font-size:16px}}" +
/* Owner 11/09/2026: less scrolling on the first screen — tighter top padding,
   headline sized to 3 lines on a phone, guarantee line on a solid highlight bar
   (like the "You only pay us after…" line on the friend's page). */
".hero{position:relative;background:#0c1f1c url(" + IMG.hero + ") center 30%/cover no-repeat;padding:44px 12px 150px;text-align:center}" +
".hero::before{content:\"\";position:absolute;inset:0;background:linear-gradient(180deg,rgba(7,25,22,.72) 0%,rgba(7,25,22,.55) 55%,rgba(7,25,22,.78) 100%)}" +
".hero>*{position:relative}" +
/* Booked screen (owner 11/08/2026): the sales headline is noise once the
   call is booked — keep a slim photo band, drop the words. */
/* Owner 11/08/2026 v2: the booked screen looks like the original funnel's
   thank-you page — no logo band, no hero, flat white page, teal banner on top,
   dashed warning, rectangular teal/black buttons, plain centered lines. */
"body.ob-done .topbar,body.ob-done .hero{display:none}body.ob-done .boxwrap{margin-top:0;padding:0}body.ob-done .obox{max-width:760px;border-radius:0;box-shadow:none}body.ob-done .ob-head{display:none}" +
"body.ob-done .tybanner{border-radius:0;margin:0 -26px 14px;padding:16px 18px;font-size:19px}" +
"body.ob-done .warnbox{border:2px dashed #111;background:#fff;color:#111;font-weight:500;font-size:15px;padding:12px 14px}body.ob-done .warnbox b{color:#dc2626;font-weight:900;font-size:1.08em;letter-spacing:.03em}" +
"body.ob-done .calbtn{border-radius:6px;font-size:14px}" +
"body.ob-done .howcall .hc{display:flex;gap:12px;align-items:flex-start;text-align:left;font-size:15px;line-height:1.45;padding:12px 14px;margin:8px 0;background:#f7fbfa;border:1px solid var(--line);border-radius:12px}" +
"body.ob-done .howcall .n{flex:none;width:30px;height:30px;border-radius:50%;background:var(--grad);color:#fff;font-family:var(--font-head);font-weight:800;font-size:14px;display:grid;place-items:center;box-shadow:0 6px 14px -6px rgba(0,180,165,.6)}" +
"body.ob-done .howcall .hc .vidcard{margin-top:10px}" +
".tyimg{display:block;width:100%;border-radius:10px;border:1px solid var(--line);margin:10px 0 14px}" +
".tycap{font-size:11.5px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;text-align:center;color:#334155;margin:0 0 6px}" +
/* The original thank-you page has only the video reviews under the steps, then the footer. */
".vt-extra{display:none}body.ob-done .vt-extra{display:block}body.ob-done .vt-martha{display:none}" +
"body.ob-done .truststrip,body.ob-done #ob-results,body.ob-done #ob-testimonials,body.ob-done .guarantee,body.ob-done .founder,body.ob-done .finalcta{display:none}" +
/* Owner 11/08/2026: the booked screen mirrors the ORIGINAL funnel's thank-you
   page step by step (banner → video → warning → calendar → email note → how the
   call works) so the A/B test compares like with like. The progress row goes
   (the check already says it) and the check is smaller. */
"body.ob-done .ob-progress{display:none}body.ob-done .bigcheck{width:52px;height:52px;margin:0 auto 8px}body.ob-done .bigcheck svg{width:26px;height:26px}" +
".tybanner{background:var(--teal);color:#fff;font-family:var(--font-head);font-weight:800;font-size:17px;line-height:1.3;text-align:center;border-radius:12px;padding:12px 14px;margin:14px 0 10px}" +
".tyh{font-family:var(--font-head);font-weight:800;font-size:19px;text-align:center;margin:16px 0 8px}" +
".tyor{font-style:italic;font-weight:700;font-size:14.5px;text-align:center;margin:10px 0 2px}" +
".calbtn.g{background:var(--teal);border-color:var(--teal);color:#fff}.calbtn.a{background:#111;border-color:#111;color:#fff}" +
".hero h1{color:#fff;font-size:clamp(25px,6.6vw,46px);line-height:1.1;letter-spacing:-.5px;font-weight:800;max-width:900px;margin:0 auto}" +
/* Owner 11/09/2026: small pill above the headline, like "ONLY FOR MED SPAS…" on the friend's page. */
".hero .onlyfor{display:inline-flex;align-items:center;gap:7px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.08);color:#fff;border-radius:999px;padding:5px 12px;font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;margin:0 auto 14px}" +
".hero .onlyfor i{width:6px;height:6px;border-radius:50%;background:var(--teal);display:inline-block}" +
".hero h1 .hl{color:var(--teal)}" +
".hero .sub{color:#e9f5f3;font-size:clamp(16px,2vw,20px);font-weight:700;margin:16px auto 0;max-width:640px;font-family:var(--font-head)}" +
".hero .subhl{background:none;color:#fff;padding:0 4px;line-height:1.6;box-shadow:inset 0 -.42em 0 0 rgba(0,204,187,.55);-webkit-box-decoration-break:clone;box-decoration-break:clone}" +
".hero .sub small{display:block;font-weight:600;font-size:.86em;opacity:.92;margin-top:6px;font-family:var(--font-body)}" +
".boxwrap{padding:0 16px;margin-top:-108px;position:relative;z-index:5}" +
".obox{max-width:620px;margin:0 auto;background:#fff;border-radius:20px;box-shadow:var(--shadow-card);overflow:hidden}" +
".ob-head{padding:18px 26px 0}" +
".ob-progress{display:flex;align-items:center;gap:12px}" +
".ob-track{flex:1;height:7px;border-radius:99px;background:#e8f0ee;overflow:hidden}" +
".ob-fill{height:100%;border-radius:99px;background:var(--grad);width:8%;transition:width .45s cubic-bezier(.22,1,.36,1)}" +
".ob-steplabel{font-size:12.5px;font-weight:700;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}" +
".ob-body{padding:22px 26px 26px;min-height:330px;position:relative}" +
"@media (max-width:520px){.ob-body{padding:20px 18px 22px}.ob-head{padding:16px 18px 0}}" +
".slide{opacity:0}.slide.in{animation:obslidein .3s cubic-bezier(.22,1,.36,1) forwards}.slide.in.back{animation-name:obslideback}" +
"@keyframes obslidein{from{opacity:0;transform:translateX(28px)}to{opacity:1;transform:none}}" +
"@keyframes obslideback{from{opacity:0;transform:translateX(-28px)}to{opacity:1;transform:none}}" +
"@media (prefers-reduced-motion:reduce){.slide.in{animation:none;opacity:1}}" +
".q-title{font-size:clamp(19px,2.6vw,23px);font-weight:800;margin-bottom:6px}" +
".q-note{color:var(--muted);font-size:14.5px;margin-bottom:16px}" +
".q-frame{background:var(--mist);border:1px solid var(--line);border-radius:12px;padding:12px 16px;font-size:14.5px;color:var(--ink);margin-bottom:16px;line-height:1.55}" +
".q-frame b{color:var(--teal-deep)}" +
".opts{display:flex;flex-direction:column;gap:10px}" +
".opt{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:#fff;border:2px solid var(--line);border-radius:12px;padding:13px 16px;font-size:16px;font-weight:600;color:var(--ink);transition:border-color .15s,background .15s,color .15s,transform .12s}" +
".opt .dot{flex:none;width:20px;height:20px;border-radius:50%;border:2px solid #c6d4d1;position:relative;transition:border-color .15s}" +
".opt:hover{border-color:var(--teal)}" +
".opt.sel{background:var(--grad);border-color:transparent;color:#fff;transform:scale(1.01)}" +
".opt.sel .dot{border-color:#fff}.opt.sel .dot::after{content:\"\";position:absolute;inset:3px;border-radius:50%;background:#fff}" +
".tin{width:100%;border:2px solid var(--line);border-radius:12px;padding:14px 16px;font-size:17px;font-family:var(--font-body);color:var(--ink);background:#fff;outline:none;transition:border-color .15s}" +
".tin:focus{border-color:var(--teal)}.tin.err{border-color:var(--err);background:#fff7f7}" +
"textarea.tin{min-height:110px;resize:vertical;line-height:1.5}" +
".field{margin-bottom:12px}" +
".field label{display:block;font-size:13px;font-weight:700;color:var(--muted);margin-bottom:6px;letter-spacing:.02em}" +
".ferr{display:none;color:var(--err);font-size:13px;margin-top:5px;font-weight:600}" +
".field.bad .ferr{display:block}.field.bad .tin{border-color:var(--err);background:#fff7f7}" +
".microtrust{display:flex;align-items:center;gap:7px;color:var(--muted);font-size:13px;margin-top:10px}" +
".pf{overflow:hidden;max-height:0;opacity:0;transition:max-height .4s cubic-bezier(.22,1,.36,1),opacity .35s ease}" +
".pf.show{max-height:140px;opacity:1}" +
"@media (prefers-reduced-motion:reduce){.pf{transition:none}}" +
(BK ? ".bk-q{margin:0 0 10px;font-size:16.5px;font-weight:700;line-height:1.45}.bk-t{margin:0 0 10px;font-size:16px;line-height:1.45}.bk-note,.bk-good{background:#e4f7ee;color:#0b6b47;font-weight:700}.bk-note{border:1px solid #b5e5cf;border-radius:12px;padding:12px 14px;margin:0 0 14px;font-size:15.5px;line-height:1.45}" +
".bk-nb{white-space:nowrap}.bk-p{text-align:center;margin:12px 0 0;font-size:16.5px;line-height:1.55}.bk-top{text-align:center}.bk-good{display:inline-block;border-radius:99px;padding:7px 16px;font-size:14.5px}.bk-top h2{font-size:clamp(20px,2.8vw,25px);font-weight:800;margin:14px 0 8px;text-wrap:balance}.bk-top em{font-style:normal;color:#00877c}.bk-top p{margin:0;color:var(--muted);font-size:16px}" +
".bk h3{font-size:18px;font-weight:800;margin:24px 0 12px}.bk-days{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 6px}.bk-days button,.bk-times button{border:1.5px solid var(--line);border-radius:12px;background:#fff;color:var(--ink)}.bk-days button{flex:none;width:72px;padding:9px 0;text-align:center}.bk-days span{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}.bk-days b{display:block;font-size:20px;line-height:1.3}.bk-days i{display:block;font-style:normal;font-weight:700;font-size:11.5px;color:#00776d;margin-top:4px}" +
".bk-days button[aria-pressed=true],.bk-times button[aria-pressed=true]{border-color:#00a396;background:#e6f8f6;box-shadow:0 0 0 1px #00a396}.bk-times{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:14px}.bk-times button{min-height:48px;padding:4px 2px;font-weight:700;font-size:14.5px}.bk .cta:disabled{opacity:.5;box-shadow:none;cursor:default}" +
".bk-sum{background:#f3fbfa;border:1px solid var(--line);border-radius:14px;padding:16px}.bk-sum p{margin:0 0 8px;font-size:15.5px;line-height:1.5}.bk-sum b{display:block;font-size:19px;line-height:1.35}.bk-sum i{display:block;font-style:normal;font-weight:700;font-size:14.5px;color:#00776d;margin-top:6px}.bk-alt{width:100%;min-height:50px;margin-top:12px;border:1.5px solid var(--line);border-radius:99px;background:#fff;color:var(--muted);font-weight:700;font-size:15.5px}.bk button:focus-visible{outline:3px solid #ffb000;outline-offset:2px}@media(max-width:359px){.bk-times{grid-template-columns:repeat(2,minmax(0,1fr))}}" : "") +
".cta{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;border:none;border-radius:999px;background:var(--grad);color:#fff;font-family:var(--font-head);font-weight:800;font-size:17.5px;padding:16px 22px;margin-top:16px;box-shadow:0 10px 24px -8px rgba(0,180,165,.55);transition:transform .12s,box-shadow .12s}" +
".cta:hover{transform:translateY(-1px)}.cta:active{transform:translateY(0)}.cta[disabled]{opacity:.45;pointer-events:none}" +
".cta small{display:block;font-family:var(--font-body);font-weight:600;font-size:12.5px;opacity:.92}" +
".cta .stack{display:flex;flex-direction:column;line-height:1.25}" +
".backrow{text-align:center;margin-top:16px}" +
".backlink{background:none;border:none;color:var(--muted);font-size:14px;font-weight:600;text-decoration:underline;text-underline-offset:3px}" +
".backlink:hover{color:var(--ink)}" +
".scan{padding:26px 0 10px;text-align:center}" +
".scan .radar{width:74px;height:74px;margin:0 auto 20px;border-radius:50%;border:3px solid #d9ebe8;border-top-color:var(--teal);animation:obspin 1s linear infinite}" +
"@keyframes obspin{to{transform:rotate(360deg)}}" +
"@media (prefers-reduced-motion:reduce){.scan .radar{animation:none}}" +
".scan-lines{max-width:340px;margin:0 auto;text-align:left;display:flex;flex-direction:column;gap:12px}" +
".scan-line{display:flex;align-items:center;gap:10px;font-size:15.5px;font-weight:600;color:#9fb3af;transition:color .3s}" +
".scan-line .tick{flex:none;width:22px;height:22px;border-radius:50%;border:2px solid #d3e2df;display:grid;place-items:center;font-size:12px;color:transparent;transition:all .3s}" +
".scan-line.done{color:var(--ink)}.scan-line.done .tick{background:var(--ok);border-color:var(--ok);color:#fff}" +
".goodnews{text-align:center;margin-bottom:6px;font-size:clamp(20px,2.8vw,24px);font-weight:800;font-family:var(--font-head)}" +
".goodsub{text-align:center;color:var(--muted);font-size:15px;margin-bottom:14px}.goodsub b{color:var(--ink)}" +
".hold{display:flex;align-items:center;justify-content:center;gap:8px;background:var(--amber-bg);border:1px solid var(--amber-line);color:var(--amber-tx);font-weight:700;font-size:13.5px;border-radius:999px;padding:7px 14px;width:max-content;max-width:100%;margin:0 auto 16px;font-variant-numeric:tabular-nums}" +
".hostrow{display:flex;align-items:center;gap:12px;background:var(--mist);border:1px solid var(--line);border-radius:14px;padding:10px 14px;margin-bottom:16px}" +
".hostrow img{width:44px;height:44px;border-radius:50%;object-fit:cover}" +
".hostrow .hn{font-weight:800;font-family:var(--font-head);font-size:14.5px}" +
".hostrow .hm{color:var(--muted);font-size:13px}" +
".dayrow{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 10px;scrollbar-width:thin}" +
".day{flex:none;width:74px;display:flex;flex-direction:column;align-items:center;gap:1px;border:2px solid var(--line);border-radius:12px;background:#fff;padding:9px 4px;text-align:center;transition:border-color .15s,background .15s,color .15s}" +
".day .dw{display:block;font-size:11.5px;font-weight:700;letter-spacing:.08em;color:var(--muted);text-transform:uppercase}" +
".day .dn{display:block;font-family:var(--font-head);font-weight:800;font-size:19px}" +
".day .dm{display:block;font-size:11.5px;color:var(--muted)}" +
".day:hover{border-color:var(--teal)}" +
".day.sel{background:var(--grad);border-color:transparent;color:#fff}.day.sel .dw,.day.sel .dm{color:#eafffb}" +
".slots{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin-top:8px}" +
"@media (max-width:430px){.slots{grid-template-columns:repeat(2,1fr)}}" +
".slot{border:2px solid #cfe9e5;border-radius:11px;background:#fff;color:var(--teal-deep);font-weight:700;font-size:14.5px;padding:11px 6px;transition:all .13s;font-variant-numeric:tabular-nums}" +
".slot:hover{border-color:var(--teal);background:#f2fffd}" +
".slot.sel{background:var(--grad);border-color:transparent;color:#fff;box-shadow:0 8px 18px -6px rgba(0,180,165,.5)}" +
".slotshim{height:44px;border-radius:11px;background:linear-gradient(90deg,#eef5f3 25%,#f7fbfa 50%,#eef5f3 75%);background-size:200% 100%;animation:obshim 1.1s infinite}" +
"@keyframes obshim{from{background-position:200% 0}to{background-position:-200% 0}}" +
".tznote{color:var(--muted);font-size:12.5px;text-align:center;margin-top:12px}" +
".morerow{text-align:center;margin-top:12px}" +
".donewrap{text-align:center}" +
".bigcheck{width:76px;height:76px;margin:6px auto 14px;border-radius:50%;background:var(--grad);display:grid;place-items:center;box-shadow:0 14px 30px -10px rgba(0,180,165,.55);animation:obpop .5s cubic-bezier(.34,1.56,.64,1)}" +
".bigcheck svg{width:38px;height:38px}" +
"@keyframes obpop{0%{transform:scale(.4);opacity:0}100%{transform:scale(1);opacity:1}}" +
"@media (prefers-reduced-motion:reduce){.bigcheck{animation:none}}" +
".apptcard{background:var(--mist);border:1px solid var(--line);border-radius:14px;padding:16px;margin:16px 0;text-align:left}" +
".apptcard .row{display:flex;gap:10px;align-items:flex-start;padding:6px 0;font-size:15px}" +
".apptcard .row .ic{flex:none;width:22px;text-align:center}" +
/* Owner 11/08/2026: the two calendar buttons sit side by side on one row
   (also on phones) to save scrolling on the booked screen. */
".calbtns{display:flex;gap:8px;flex-wrap:nowrap;justify-content:center;margin:12px 0 4px}" +
".calbtn{flex:1 1 0;justify-content:center;display:inline-flex;align-items:center;gap:6px;border:2px solid var(--line);background:#fff;border-radius:999px;padding:10px 8px;font-weight:700;font-size:13px;line-height:1.2;text-align:center;color:var(--ink);text-decoration:none;transition:border-color .15s}" +
".howcall .hc .vidcard{margin-top:8px}" +
".donevid{margin-top:0}" +
".calbtn:hover{border-color:var(--teal)}" +
/* Louder warning (owner, 2026-09-23): solid red, bigger, unmissable. */
".warnbox{border:2px solid #dc2626;background:#fef2f2;border-radius:12px;padding:14px 18px;font-size:16px;font-weight:600;line-height:1.55;color:#b91c1c;margin:16px 0;text-align:left}" +
".warnbox b{color:#dc2626;font-size:17px;letter-spacing:.03em}" +
".howcall{text-align:left;margin:18px 0 4px}" +
".howcall h3{font-size:16px;margin-bottom:10px}" +
".howcall .hc{display:flex;gap:12px;align-items:flex-start;padding:7px 0;font-size:14.5px}" +
".howcall .n{flex:none;width:26px;height:26px;border-radius:50%;background:var(--grad);color:#fff;font-family:var(--font-head);font-weight:800;font-size:13px;display:grid;place-items:center;margin-top:1px}" +
".vidcard{position:relative;border-radius:14px;overflow:hidden;margin-top:16px;cursor:pointer;border:none;padding:0;display:block;width:100%;background:#0c1f1c}" +
".vidcard img{width:100%;aspect-ratio:16/9;object-fit:cover}" +
/* Owner 11/08/2026: play buttons smaller and see-through so they never hide a face. */
".vidcard .play{position:absolute;inset:0;display:grid;place-items:center;background:rgba(7,25,22,.08);transition:background .15s}" +
".vidcard:hover .play{background:rgba(7,25,22,.12)}" +
".vidcard .ply{width:56px;height:40px;border-radius:9px;background:rgba(39,190,170,.72);display:grid;place-items:center;box-shadow:0 6px 18px -8px rgba(0,0,0,.45)}" +
".vidcard .ply svg{width:20px;height:20px;margin-left:2px}" +
/* Owner 11/09/2026: every video card reacts — image zooms, the play button
   brightens and grows, and a soft pulse ring invites the tap. */
".vidcard img{transition:transform .35s ease}.vidcard:hover img{transform:scale(1.04)}" +
".vidcard .ply{transition:transform .2s ease,background .2s ease;animation:obpulse 2.4s ease-out infinite}.vidcard:hover .ply{transform:scale(1.1);background:rgba(39,190,170,.95)}" +
"@keyframes obpulse{0%{box-shadow:0 6px 18px -8px rgba(0,0,0,.45),0 0 0 0 rgba(39,190,170,.55)}70%{box-shadow:0 6px 18px -8px rgba(0,0,0,.45),0 0 0 14px rgba(39,190,170,0)}100%{box-shadow:0 6px 18px -8px rgba(0,0,0,.45),0 0 0 0 rgba(39,190,170,0)}}" +
"@media (prefers-reduced-motion:reduce){.vidcard .ply{animation:none}}" +
".vidcard .cap{position:absolute;left:0;right:0;bottom:0;padding:22px 14px 10px;background:linear-gradient(transparent,rgba(7,25,22,.85));color:#fff;font-size:13.5px;font-weight:700;text-align:left}" +
".vidcard iframe{width:100%;aspect-ratio:16/9;border:0;display:block}" +
":where(#onebox-root) section{padding:64px 20px;display:block}" +
".wrap{max-width:1020px;margin:0 auto}" +
".eyebrow{font-family:var(--font-head);font-weight:800;font-size:13px;letter-spacing:.18em;color:var(--teal-deep);text-transform:uppercase;text-align:center;margin-bottom:10px}" +
".sec-title{font-size:clamp(24px,3.4vw,34px);font-weight:800;text-align:center;margin-bottom:14px}" +
".sec-sub{color:var(--muted);text-align:center;max-width:620px;margin:0 auto 40px;font-size:16.5px}" +
".truststrip{padding:34px 20px 6px;text-align:center}" +
".truststrip .stars{width:150px;margin:0 auto 8px}" +
".truststrip p{color:var(--muted);font-size:14.5px;font-weight:600}" +
".results-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}" +
"@media (max-width:820px){.results-grid{grid-template-columns:1fr;max-width:420px;margin:0 auto}}" +
".rescard{background:#fff;border:1px solid var(--line);border-radius:16px;overflow:hidden;box-shadow:0 10px 30px -14px rgba(10,60,55,.15)}" +
".rescard .cap{padding:14px 16px;font-weight:700;font-size:15px;text-align:center;font-family:var(--font-head)}" +
".rescard .cap b{color:var(--teal-deep)}" +
".vids-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}" +
"@media (max-width:820px){.vids-grid{grid-template-columns:1fr;max-width:420px;margin:0 auto}}" +
".vt .vidcard{margin-top:0}" +
".vt blockquote{margin:12px 0 6px;font-size:15px;line-height:1.55;color:var(--ink)}" +
".vt .who{font-weight:700;font-family:var(--font-head);font-size:13.5px}" +
".vt .loc{color:var(--muted);font-size:13px}" +
".t-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:36px}" +
"@media (max-width:900px){.t-grid{grid-template-columns:repeat(2,1fr)}}" +
"@media (max-width:620px){.t-grid{grid-template-columns:1fr}}" +
".tcard{background:#fff;border:1px solid var(--line);border-radius:16px;padding:22px}" +
".tcard .st{color:#f5b301;letter-spacing:2px;font-size:14px;margin-bottom:10px}" +
".tcard blockquote{margin:0 0 14px;font-size:15px;line-height:1.6}" +
".tcard .who{display:flex;gap:10px;align-items:center}" +
".tcard .av{width:38px;height:38px;border-radius:50%;background:var(--grad);color:#fff;font-family:var(--font-head);font-weight:800;font-size:14px;display:grid;place-items:center;flex:none}" +
".tcard .nm{font-weight:700;font-size:14px;font-family:var(--font-head)}" +
".tcard .biz{color:var(--muted);font-size:12.5px}" +
".guarantee{background:var(--mist)}" +
".g-card{max-width:720px;margin:0 auto;background:#fff;border:1px solid var(--line);border-radius:20px;padding:38px 34px;text-align:center;box-shadow:0 14px 40px -18px rgba(10,60,55,.18)}" +
".g-card img{width:110px;height:110px;margin:0 auto 16px}" +
".g-card h2{font-size:clamp(22px,3vw,28px);margin-bottom:12px}" +
".g-card p{color:var(--muted);font-size:16px;max-width:520px;margin:0 auto 8px}" +
".g-card p b{color:var(--ink)}" +
".founder .wrap{display:flex;gap:44px;align-items:center;max-width:880px}" +
"@media (max-width:720px){.founder .wrap{flex-direction:column;text-align:center}}" +
".founder img{width:min(270px,78vw);height:auto;border-radius:20px;box-shadow:var(--shadow-card);flex:none}" +
".founder h2{font-size:clamp(22px,3vw,30px);margin-bottom:14px}" +
".founder p{color:var(--muted);margin-bottom:10px}.founder p b{color:var(--ink)}" +
".finalcta{background:var(--grad);text-align:center}" +
".finalcta h2{color:#fff;font-size:clamp(24px,3.4vw,34px);margin-bottom:10px}" +
".finalcta p{color:#e6fffb;margin-bottom:24px;font-size:16.5px}" +
".cta2{display:inline-flex;flex-direction:column;align-items:center;background:#fff;color:var(--teal-deep);border:none;border-radius:999px;padding:16px 40px;font-family:var(--font-head);font-weight:800;font-size:17px;box-shadow:0 16px 40px -12px rgba(0,0,0,.35);transition:transform .12s;text-decoration:none}" +
".cta2 small{font-family:var(--font-body);font-weight:600;font-size:12.5px;color:var(--muted)}" +
".cta2:hover{transform:translateY(-2px)}" +
".obfooter{padding:36px 20px 46px;text-align:center;color:#8fb0ab;font-size:13.5px;background:#0c1f1c}" +
".obfooter .fl{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:12px}" +
".obfooter .fl img{width:40px;height:40px;border-radius:9px}" +
".obfooter .fl span{color:#fff;font-family:var(--font-head);font-weight:700;font-size:16px}" +
".sticky-cta{position:fixed;left:12px;right:12px;bottom:12px;z-index:50;display:none}" +
".sticky-cta.show{display:block;animation:obrise .3s ease}" +
"@keyframes obrise{from{transform:translateY(80px)}to{transform:none}}" +
".sticky-cta button{width:100%;border:none;border-radius:999px;background:var(--grad);color:#fff;font-family:var(--font-head);font-weight:800;font-size:16px;padding:15px;box-shadow:0 12px 30px -6px rgba(7,40,36,.5)}" +
"@media (min-width:721px){.sticky-cta.show{display:none}}" +
".obtoast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(20px);background:#12211f;color:#fff;font-size:14px;font-weight:600;padding:11px 20px;border-radius:999px;opacity:0;pointer-events:none;transition:all .25s;z-index:99;max-width:92vw;text-align:center}" +
".obtoast.show{opacity:1;transform:translateX(-50%)}" +
"#onebox-root :focus-visible{outline:3px solid rgba(0,204,187,.55);outline-offset:2px}" +
/* Checkbox check: neutralize the radio rule's inherited white CIRCLE
   (position/inset/radius/background), or a circle floats in the square. */
".opt.multi .dot{border-radius:6px}.opt.multi.sel .dot::after{content:\"✓\";position:absolute;inset:0;border-radius:0;background:transparent;color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;width:100%;height:100%}" +
".pricewrap{position:relative}.pricewrap .cur{position:absolute;left:16px;top:50%;transform:translateY(-50%);font-weight:800;color:var(--muted);font-size:18px}.pricewrap .tin{padding-left:36px}" +
".q-ask{font-family:var(--font-head);font-weight:700;font-size:17px;margin:-4px 0 6px}" +
/* Shared polish (ported from the PPS variant to both offers, 2026-10-06):
   richer interview cards, direct one-tap slot booking, white footer. */
".vids-grid{gap:28px}.vt{background:#fff;border-radius:22px;padding:14px 14px 20px;box-shadow:0 22px 50px -24px rgba(10,60,55,.35),0 2px 10px rgba(10,60,55,.06);border:1px solid rgba(0,163,150,.08);transition:transform .2s,box-shadow .2s}.vt:hover{transform:translateY(-3px);box-shadow:0 30px 60px -24px rgba(10,60,55,.45),0 4px 14px rgba(10,60,55,.08)}" +
".vt .vidcard{border-radius:16px}.vt .vidcard img{transform:scale(1.02);transition:transform .35s}.vt .vidcard:hover img{transform:scale(1.07)}.vt .vidcard .ply{width:56px;height:40px;box-shadow:0 6px 18px -8px rgba(0,0,0,.45)}.vt .vidcard .cap{padding:34px 16px 12px;font-size:12.5px;letter-spacing:.2px;text-transform:uppercase;background:linear-gradient(transparent,rgba(7,25,22,.9))}" +
/* Interview cards (owner, 2026-09-23): bigger text; stars on their own
   line, name — business on the next. */
/* Owner 11/09/2026: review text centered everywhere; stars bigger and more yellow. */
".vt{text-align:center}.vt blockquote{margin:16px 2px 8px;font-size:17.5px;line-height:1.6;font-style:italic}.vt .who{font-size:15.5px;margin-top:2px}.vt .who::before{content:\"★★★★★\";display:block;margin-bottom:6px;font-size:20px;line-height:1;color:#ffb400;letter-spacing:3px;font-style:normal}.vt .loc{font-size:13.5px}" +
".tcard{text-align:center}.tcard .st{font-size:20px;color:#ffb400;letter-spacing:3px}" +
".vt .vhead{font-family:var(--font-head);font-weight:800;font-size:16.5px;line-height:1.3;color:var(--ink);margin:2px 0 10px}.vt .vlen{display:inline-block;font-family:var(--font-body);font-weight:700;font-size:12px;color:var(--muted);background:var(--mist);border-radius:999px;padding:2px 8px;margin-left:6px;vertical-align:2px}" +
".vidcard.wlazy.ready .play,.vidcard.wlazy.ready .cap{display:none}" +
/* Slot tap books directly — the Claim button only mirrors busy state. */
"#ob-bookgo{display:none}" +
/* White footer: bigger logo stacked over the wordmark, legal links inline. */
".obfooter{background:#fff;color:var(--muted);border-top:1px solid var(--line);padding:40px 20px 46px}" +
".obfooter .fl{flex-direction:column;gap:10px;margin-bottom:10px}" +
".obfooter .fl img{width:84px;height:84px;border-radius:0}" +
".obfooter .fl span{color:var(--ink);font-size:18px}" +
".obfooter .flinks{margin-top:10px;font-size:13px;display:flex;gap:10px;justify-content:center;align-items:center}" +
".obfooter .flinks a{color:var(--muted);text-decoration:underline;text-underline-offset:3px}" +
".obfooter .flinks a:hover{color:var(--ink)}" +
".obfooter .flinks span{color:var(--line)}" +
(PPS ? ".ob-steplabel{display:none}.q-title{margin-bottom:14px}.q-note{margin-bottom:18px}.q-frame{margin-bottom:16px}" +
/* Scroll-depth trims (owner, 2026-09-22): no logo band (the hero carries
   the brand; the footer keeps the logo), tighter hero top, and a sub
   sized to hold its two <br> lines on one row each at phone width. */
".hero{padding-top:40px}" +
".hero .sub{font-size:clamp(11.5px,3.15vw,19px);line-height:1.45}" :
/* Owner 11/09/2026: no "Step 1 of 9" row (bar + label) on any step, and the
   room it freed spread as breathing space, so a phone shows logo → headline →
   "Check My Area" in one screen without crowding. 01/02/2027 (INBOX 507):
   the line is back, without the "Step 1 of 9" words. */
".ob-steplabel{display:none}.ob-head{padding-top:24px}.ob-body{padding-top:20px}@media (max-width:520px){.ob-head{padding-top:22px}.ob-body{padding-top:18px}}" +
".hero .onlyfor{margin-bottom:16px}.hero .sub{margin-top:18px}.hero .sub small{margin-top:10px}.q-title{margin-bottom:8px}") +
(NEW ? ".ob-body{min-height:0}" +
"body:not(.ob-done) #onebox-root>section{padding-top:84px;padding-bottom:84px}" +
".truststrip{padding:34px 20px 222px}body.ob-done .truststrip{padding-bottom:6px}" +
"@media(max-width:600px){#onebox-root .truststrip{padding-left:8px;padding-right:8px}#onebox-root .truststrip p{white-space:nowrap;font-size:min(3.95vw,16px)}}" : "") +
(NP ? '.np{--t:#00ccbb;--mu:#52625f;--h:\'Montserrat\',sans-serif;font:400 17px/1.6 \'Lato\',sans-serif;color:var(--ink)}.np *{margin:0}.np h1,.np h2,.np h3{font-family:var(--h);text-wrap:balance;line-height:1.2;letter-spacing:-.015em}.np img{display:block;max-width:100%}.np .n-lt{background:#fff;text-align:center}.np .n-hero{background:linear-gradient(180deg,#e3f8f5 0,#f4fcfb 100%)}.np .n-hero{padding:0 20px 64px}.np .n-brand{display:flex;gap:10px;align-items:center;justify-content:center;font:800 17px var(--h);background:#fff;margin:0 -20px 30px;padding:11px 16px}.np .n-brand img{width:38px;height:38px}.np .n-pill{display:inline-flex;gap:8px;align-items:center;border:1px solid #9fe3db;background:#fff;border-radius:99px;padding:6px 14px;font-size:13px;font-weight:700}.np .n-pill i{width:7px;height:7px;border-radius:50%;background:var(--t)}.np h1{font-size:32px;font-weight:800;margin:20px auto 18px;max-width:860px}.np h1 span{color:#00a396}.np .n-mark{font:700 21px/1.7 var(--h);display:inline;box-shadow:inset 0 -.45em 0 #00ccbb66;padding:0 5px;-webkit-box-decoration-break:clone;box-decoration-break:clone}.np .n-risk{font:700 18px var(--h);margin:20px 0 28px}.np .n-cta{display:block;max-width:420px;margin:0 auto;background:var(--grad);color:#fff;text-decoration:none;border-radius:999px;padding:17px 20px;font:800 20px/1.3 var(--h);text-align:center;box-shadow:0 10px 24px -8px rgba(0,180,165,.55)}.np .n-cta small{display:block;font:400 15px/1.5 \'Lato\',sans-serif;margin-top:3px}.np .n-cta:focus-visible{outline:3px solid #14201e;outline-offset:3px}.np section{padding:60px 20px}.np h2{font-size:28px;font-weight:800;text-align:center;max-width:720px;margin:0 auto}.np .n-sub{text-align:center;color:var(--mu);max-width:560px;margin:12px auto 0}.np .n-res{background:#f3f8f7}.np .n-grid{display:grid;gap:20px;max-width:1080px;margin:32px auto 0}.np .n-v{background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 14px 36px -20px #0a3c3766}.np .n-im{position:relative}.np .n-im img{width:100%;aspect-ratio:16/9;object-fit:cover}.np .n-im i{position:absolute;left:50%;top:50%;width:62px;height:62px;margin:-31px;border-radius:50%;background:rgba(0,190,174,.92);box-shadow:0 0 0 7px #ffffff66}.np .n-im i::after{content:"";position:absolute;left:25px;top:20px;border:11px solid transparent;border-left:18px solid #fff;border-right:0}.np .n-solo .n-im i{left:15%}.np .n-v h3{font-size:20px;font-weight:600;line-height:1.35;padding:18px 20px 14px}.np .n-v h3 b{font-weight:800}.np .n-w{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:0 20px;padding:12px 0 16px;border-top:1px solid #e3eae8;font-weight:700;font-size:16px}.np .n-w em{display:block;font-style:normal;font-weight:400;font-size:15px;color:var(--mu)}.np .n-st{color:#e39a12;white-space:nowrap;letter-spacing:1px}.np .n-k{display:grid;gap:14px;max-width:1080px;margin:32px auto 0;text-align:left}.np .n-k div{border:1px solid var(--line);background:#f4f8f7;border-radius:18px;padding:22px}.np .n-k svg{width:38px;height:38px;padding:9px;border-radius:50%;background:#d3f5f1}.np .n-k h3{font-size:19px;margin:14px 0 6px}.np .n-k p{color:var(--mu)}.np .n-f{max-width:940px;margin:0 auto;text-align:center}.np .n-f img{width:190px;height:190px;border-radius:50%;object-fit:cover;object-position:50% 15%;margin:26px auto 22px}.np .n-f p{max-width:560px;margin:0 auto 14px}.np .n-f strong{display:block;font:800 18px var(--h);margin-top:20px}.np .n-f span{color:var(--mu)}.np .n-first{display:flex;justify-content:center;align-items:center;gap:9px;margin-top:20px;color:var(--mu);font-size:16px}.np .n-first i{width:9px;height:9px;border-radius:50%;background:#0e9f6e;box-shadow:0 0 0 4px #0e9f6e2e}.np .n-end .n-sub{margin-bottom:28px}.np footer{background:#fff;color:var(--mu);text-align:center;padding:30px 20px;font-size:15px}.np footer .n-brand{color:var(--ink);margin:0 0 10px;padding:0}.np footer a{color:var(--mu)}@media(min-width:800px){.np .n-hero{padding:0 20px 92px}.np h1{font-size:54px}.np .n-mark{font-size:28px}.np .n-risk{font-size:22px}.np section{padding:84px 24px}.np h2{font-size:40px}.np .n-grid{grid-template-columns:repeat(2,1fr);gap:28px}.np .n-k{grid-template-columns:repeat(3,1fr);gap:20px}.np .n-f{display:grid;grid-template-columns:340px 1fr;gap:52px;align-items:center;text-align:left}.np .n-f img{width:340px;height:340px;border-radius:24px;margin:0}.np .n-f h2{text-align:left;margin-bottom:18px}.np .n-f p{margin-left:0}.np .n-f h2.n-m{display:none}}@media(max-width:799px){.np .n-f h2.n-d{display:none}}.np button.n-im{display:block;width:100%;border:0;padding:0;background:#e3eae8;cursor:pointer;aspect-ratio:16/9;overflow:hidden}.np .n-im iframe{position:absolute;inset:0;width:100%;height:100%;border:0}body.np-on:not(.ob-done) #onebox-root>section,body.np-on:not(.ob-done) #onebox-root>.topbar,body.np-on:not(.ob-done) #onebox-root>.hero,body.np-on:not(.ob-done) #onebox-root>.truststrip,body.np-on:not(.ob-done) #onebox-root>.obfooter,body.np-on .sticky-cta,body.ob-done .np{display:none}body.np-on:not(.ob-done) .boxwrap{margin-top:0;padding:0}body.np-on:not(.ob-done) .np-form{background:linear-gradient(135deg,#bdf0ea 0,#def7f4 100%);padding:44px 10px}body.np-on:not(.ob-done) .np-panel{max-width:740px;margin:0 auto;background:#f7fcfb;border-radius:24px;padding:30px 12px 24px;box-shadow:0 24px 60px -24px rgba(10,60,55,.35)}body.np-on:not(.ob-done) .obox{max-width:680px;margin-top:24px;border:1px solid var(--line);box-shadow:0 16px 36px -24px rgba(10,60,55,.35)}.np .n-eye{font:800 13px/1.4 var(--h);letter-spacing:.14em;text-transform:uppercase;color:#00877c;text-align:center;margin-bottom:10px}body.np-on .ob-steplabel{display:none}body.np-on:not(.ob-done) .ob-head{display:block;padding-top:24px}body.np-on .ob-fill{min-width:14%}body.np-on:not(.ob-done) .ob-body{padding-top:20px}body.np-on .q-title:not(:has(+.q-note)):not(:has(+.q-frame)){margin-bottom:14px}body.np-on:not(.ob-done) .ob-body{min-height:0}body.np-on .slide>#ob-qgo{width:auto;min-width:170px;margin-left:auto;padding-left:30px;padding-right:30px}.np-form .np h2{font-size:26px}.np .n-who{background:#f4f8f7}@media(min-width:800px){body.np-on:not(.ob-done) .np-form{padding:76px 24px}body.np-on:not(.ob-done) .np-panel{padding:40px 30px 30px}.np-form .np h2{font-size:38px}}.np .n-w{position:relative}.np .n-w span:first-child{width:100%}.np .n-w b{display:block;font-weight:700;white-space:nowrap;font-size:min(4.3vw - 2.3px,16px)}.np .n-w .n-st{position:absolute;right:0;bottom:16px}@media(max-width:799px){.np .n-hero h1{font-size:min(9vw,46px);margin:20px -10px 26px}.np .n-risk{font-size:min(5.4vw,24px);margin-top:28px}}@media(min-width:800px){.np .n-risk{font-size:26px;margin-top:28px}.np .n-hero h1{font-size:60px;margin-bottom:26px}}.np h2.n-two{white-space:nowrap;max-width:none;font-size:min(5.2vw,40px);margin-left:-10px;margin-right:-10px}@media(max-width:600px) and (orientation:portrait){.np .n-hero{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;min-height:88vh;min-height:100svh;padding-bottom:max(36px,8vh)}.np .n-hero .n-brand{align-self:stretch;margin-bottom:clamp(18px,4.2vh,29px)}.np .n-hero h1{margin-top:clamp(18px,4.2vh,29px);margin-bottom:clamp(18px,4.2vh,29px)}.np .n-hero .n-risk{margin:clamp(18px,4.2vh,29px) 0}.np .n-hero .n-cta{width:100%;padding:clamp(17px,2.6vh,24px) 20px;font-size:clamp(20px,2.6vh,23px)}.np .n-hero>div:not([class]){text-wrap:balance}.np .n-hero .n-mark{font-size:clamp(20px,2.9vh,26px)}}@media(max-width:600px) and (min-height:700px) and (orientation:portrait){.np .n-hero .n-brand{margin-bottom:34px;padding:15px 16px;font-size:18px}.np .n-hero .n-pill{font-size:min(3.6vw,15px);padding:8px 16px}.np .n-hero h1{font-size:min(9vw,46px);line-height:1.26;margin-top:34px;margin-bottom:34px}.np .n-hero .n-mark{font-size:min(6.5vw,28px);line-height:1.55}.np .n-hero .n-risk{font-size:min(6.1vw,27px);margin:34px 0}.np .n-hero .n-cta{padding:clamp(20px,2.9vh,27px) 20px;font-size:clamp(21px,2.7vh,25px)}.np .n-hero .n-cta small{font-size:16px}}' : "");

  /* ---------- page skeleton ---------- */
  var root = document.getElementById("onebox-root");
  if (!root) return;
  var styleEl = document.createElement("style");
  styleEl.textContent = CSS;
  document.head.appendChild(styleEl);

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var PLAY_SVG = '<span class="play"><span class="ply"><svg viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg></span></span>';
  function vidCardHTML(id, thumb, cap) {
    var label = cap.replace(/^Interview — /, "").replace(", ", " · ");
    return '<button type="button" class="vidcard" data-wid="' + esc(id) + '">' +
      '<img src="' + thumb + '" alt="' + esc(cap) + '" loading="lazy">' + PLAY_SVG +
      '<span class="cap">' + esc(label) + "</span></button>";
  }

  var page = (NP ? '<div class="np"><header class="n-lt n-hero"><div class="n-brand"><img src="https://images.leadconnectorhq.com/image/f_webp/q_80/r_240/u_https://assets.cdn.filesafe.space/SfpNMJ5YU9lBkxss47lK/media/61e6fdcad646e289f9bae363.png" alt="">PMU Bookings On Demand</div><div class="n-pill"><i></i>Only for permanent makeup artists</div><h1>Get <span>15-30 financially qualified</span> bookings to your studio</h1><div><span class="n-mark">You only pay us after clients pay you.</span></div><p class="n-risk">Try it for 30 days, risk-free.</p><a class="n-cta" href="#np-check">Check availability<small>See if your territory is already taken</small></a></header><section class="n-res"><div class="n-eye">Client results</div><h2>What our clients say about us</h2><div class="n-grid"><article class="n-v"><button type="button" class="n-im" data-nid="rgs4u6l8d5"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/447d316ac983aac4620af95e0c5402dd.jpg?image_crop_resized=960x540" alt="Play the interview with Lisa Bee"><i></i></button><h3><b>Six figures</b> without needing to post on social media</h3><div class="n-w"><span><b>Lisa Bee · A Natural Beautie</b><em>Atlanta, GA</em></span><span class="n-st">★★★★★</span></div></article><article class="n-v"><button type="button" class="n-im" data-nid="gxdwoxhndt"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/8b08d8de07b81a2a7e34cecfe059f8f2.jpg?image_crop_resized=960x540" alt="Play the interview with Tonni"><i></i></button><h3>From $3k to <b>$12k a month</b> in 4 months</h3><div class="n-w"><span><b>Tonni Petty · Timeless Beauty\'s</b><em>Puyallup, WA</em></span><span class="n-st">★★★★★</span></div></article><article class="n-v n-solo"><button type="button" class="n-im" data-nid="jxhlqg7294"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/cd4aee4c0eecc3618f43b717988c05a62af54816.jpg?image_crop_resized=960x540" alt="Play the interview with Dulce"><i></i></button><h3>From $1,500 to <b>$9,500 a month</b> in 3 months</h3><div class="n-w"><span><b>Dulce Rojas · Brows Glow Up PMU</b><em>San Antonio, TX</em></span><span class="n-st">★★★★★</span></div></article><article class="n-v"><button type="button" class="n-im" data-nid="b5fi6btwv8"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/a81c5e43c1613f6498b58ceccdde8aac.jpg?image_crop_resized=960x540" alt="Play the interview with Martha"><i></i></button><h3><b>Doubled her income</b> in 30 days</h3><div class="n-w"><span><b>Martha Jones · Faces By Design</b><em>Whipple, OH</em></span><span class="n-st">★★★★★</span></div></article><article class="n-v n-solo"><button type="button" class="n-im" data-nid="1dfxla3d8c"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/6eec51f79e8b8dc2e27d237976442f692547a625.jpg?image_crop_resized=960x540" alt="Play the interview with Erin"><i></i></button><h3><b>60+ bookings</b> in under 90 days</h3><div class="n-w"><span><b>Erin Heidecke · Bombshell Beauty &amp; Lash Bar</b><em>Grayslake, IL</em></span><span class="n-st">★★★★★</span></div></article><article class="n-v n-solo"><button type="button" class="n-im" data-nid="qmurqsncly"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/88a77cdbec910515808471c6d2bd9440.jpg?image_crop_resized=960x540" alt="Play the interview with Tanisa"><i></i></button><h3><b>Booked out</b> 2 months straight</h3><div class="n-w"><span><b>Tanisa Moss · Nakkid Skinn Studio</b><em>Marietta, GA</em></span><span class="n-st">★★★★★</span></div></article><article class="n-v n-solo"><button type="button" class="n-im" data-nid="bj1741zvza"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/abadaf37ea28f91399196fcb63962ba9.jpg?image_crop_resized=960x540" alt="Play the interview with Porscha"><i></i></button><h3><b>3X her business</b> with a system to grow</h3><div class="n-w"><span><b>Porscha Anthony · Alluring PMU &amp; Aesthetics</b><em>Orange Park, FL</em></span><span class="n-st">★★★★★</span></div></article><article class="n-v"><button type="button" class="n-im" data-nid="0coykd6lw2"><img loading="lazy" src="https://embed-ssl.wistia.com/deliveries/a13bbb216c74c03477fa7dcc9c21ac3c.jpg?image_crop_resized=960x540" alt="Play the interview with Nahid"><i></i></button><h3><b>3X her bookings</b> with one system</h3><div class="n-w"><span><b>Nahid Farzinzad · Shihan Day Spa</b><em>Avon, CT</em></span><span class="n-st">★★★★★</span></div></article></div></section><section class="n-lt"><h2 class="n-two">You only pay after clients pay you.<br>100% performance based.</h2><p class="n-sub">We bring the clients. You do the work you love.</p><div class="n-k"><div><svg viewBox="0 0 24 24" fill="none" stroke="#00a396" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg><h3>Results come first</h3><p>Your client comes in and pays you. Only then do you pay us.</p></div><div><svg viewBox="0 0 24 24" fill="none" stroke="#00a396" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg><h3>30 days to decide</h3><p>Try it for 30 days, risk-free. Look at the bookings on your calendar and decide.</p></div><div><svg viewBox="0 0 24 24" fill="none" stroke="#00a396" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg><h3>One artist per area</h3><p>We work with one PMU artist per area.</p></div></div></section><section class="n-who"><div class="n-f"><h2 class="n-m">Meet Nicolas, the founder</h2><img src="https://images.leadconnectorhq.com/image/f_webp/q_80/r_1200/u_https://assets.cdn.filesafe.space/SfpNMJ5YU9lBkxss47lK/media/61d0b4dc18b96a8317592f73.jpeg" loading="lazy" alt="Nicolas, founder of PMU Bookings On Demand"><div><h2 class="n-d">Meet Nicolas, the founder</h2><p>We started PMU Bookings On Demand 8 years ago. Since then, we have managed over $5,000,000 in Facebook ads. We currently manage over $200,000 in monthly ad spend.</p><p>Try it for 30 days, and you only pay us after clients pay you.</p><strong>Nicolas</strong><span>Founder &amp; CEO, PMU Bookings On Demand</span></div></div></section></div>' : "") +
    /* PPS: no white logo band — the hero opens the page and the logo still
       lives in the footer; saves a full band of scrolling on phones. */
    (PPS ? "" : '<div class="topbar"><img src="' + IMG.logo + '" alt="PMU Bookings On Demand logo"><span class="wordmark">PMU Bookings On Demand</span></div>') +
    '<header class="hero">' + (PPS ? "" : '<div class="onlyfor"><i></i>Only for permanent makeup artists</div>') + '<h1>' + HEADLINE + '</h1>' +
    '<p class="sub">' + SUB + (T.heroSmall ? '<small>' + T.heroSmall + '</small>' : '') + '</p></header>' +
    /* Form section in the layout the owner asked for (INBOX 487): label, heading,
       one line, the question box, one line under it, all in one soft panel. */
    (NP ? '<div class="np-form" id="np-check"><div class="np-panel"><div class="np"><div class="n-eye">Check availability</div><h2>Is your territory still available?</h2><p class="n-sub" id="np-line">Enter your zip code below to check availability.</p></div>' : "") +
    '<div class="boxwrap" id="boxanchor"><div class="obox" id="obox">' +
    '<div class="ob-head"><div class="ob-progress"><div class="ob-track"><div class="ob-fill" id="obfill"></div></div><div class="ob-steplabel" id="obstep">Step 1</div></div></div>' +
    '<div class="ob-body"><div class="slide" id="obslide"></div></div>' +
    "</div></div>" + (NP ? '<div class="np"><div class="n-first"><i></i>Territories are claimed on a first-come basis</div></div></div></div><div class="np"><section class="n-lt n-end"><h2>This is your defining moment.</h2><p class="n-sub">We bring you 15-30 financially qualified appointments booked on your calendar — and you only pay us after clients pay you. Try it for 30 days, risk-free.</p><a class="n-cta" href="#np-check">Check availability<small>See if your territory is already taken</small></a></section><footer><div class="n-brand"><img src="https://images.leadconnectorhq.com/image/f_webp/q_80/r_240/u_https://assets.cdn.filesafe.space/SfpNMJ5YU9lBkxss47lK/media/61e6fdcad646e289f9bae363.png" alt="">PMU Bookings On Demand</div>© 2027 PMU Bookings On Demand. All rights reserved.<br><a href="https://www.pmu-bookings.com/8-terms" target="_blank" rel="noopener">Terms</a> · <a href="https://www.pmu-bookings.com/7-privacy-policy" target="_blank" rel="noopener">Privacy Policy</a></footer></div>' : "") +
    '<div class="truststrip"><img class="stars" src="' + IMG.stars + '" alt="5 star rating"><p>Rated 5.0 by over 300 ' + (NEW ? "PMU" : "permanent makeup") + ' artists across the USA</p></div>' +
    '<section id="ob-results"><div class="wrap"><div class="eyebrow">Results</div><h2 class="sec-title">Real campaigns. Real booking opportunities.</h2>' +
    '<p class="sec-sub">' + T.resultsSub + '</p><div class="results-grid">' +
    '<div class="rescard"><img src="' + IMG.res1 + '" alt="Ad results" loading="lazy"><div class="cap"><b>183</b> booking opportunities in 30 days — <b>$7.94</b> each</div></div>' +
    '<div class="rescard"><img src="' + IMG.res2 + '" alt="Ad results" loading="lazy"><div class="cap"><b>79</b> booking opportunities in 30 days — <b>$10.50</b> each</div></div>' +
    '<div class="rescard"><img src="' + IMG.res3 + '" alt="Ad results" loading="lazy"><div class="cap"><b>93</b> booking opportunities in 30 days — <b>$8.39</b> each</div></div>' +
    "</div></div></section>" +
    '<section id="ob-videos" style="background:var(--mist)"><div class="wrap"><div class="eyebrow">Video Reviews</div><h2 class="sec-title">Hear it from artists like you</h2>' +
    '<p class="sec-sub">Unscripted interviews with PMU artists using the system today.</p><div class="vids-grid">' +
    /* Owner 11/09/2026: strongest money results first (Lisa Bee, Tonni, Dulce),
       the result line ABOVE the video with the length, and the real Wistia
       player (moving preview) loaded only when the card scrolls into view.
       The first page still shows six cards; the rest appear on the booked screen. */
    (function () {
      var all = VIDEOS.concat(VIDEOS_MORE), by = {};
      all.forEach(function (v) { by[v.id] = v; });
      var order = ["rgs4u6l8d5", "gxdwoxhndt", "jxhlqg7294", "b5fi6btwv8", "1dfxla3d8c", "cpcevkx0eh", "0hptjpbu24", "0coykd6lw2", "qmurqsncly", "bj1741zvza", "4c9y30nhpo", "cyxu36m8sh", "nll8940dea"];
      return order.map(function (id) { return by[id]; }).filter(Boolean);
    })().map(function (v, i) {
      var cls = "vt" + (v.id === VIDEOS[0].id ? " vt-martha" : "") + (i >= VIDEOS.length ? " vt-extra" : "");
      /* Owner 11/09/2026: no result line / length above the video — the card is video, quote, stars, name. */
      return '<div class="' + cls + '">' + vidCardHTML(v.id, v.thumb, v.cap).replace('class="vidcard"', 'class="vidcard wlazy"') +
        "<blockquote>" + v.quote + "</blockquote>" +
        '<div class="who">' + esc(v.who) + '</div><div class="loc">' + esc(v.loc) + "</div></div>";
    }).join("") +
    "</div></div></section>" +
    '<section id="ob-testimonials"><div class="wrap"><div class="eyebrow">What Our Clients Say</div><h2 class="sec-title">Booked-out calendars, in their words</h2><div class="t-grid">' +
    [
      ["KG", "Kelly Giacalone", "Sage Chevelle Beauty · San Diego, CA", "“I’m now fully booked out two months in advance! PMU Bookings On Demand completely changed the game for me.”"],
      ["DH", "Deyonne Hallberg", "Huemon Beauty · Gaithersburg, MD", "“I was able to grow so much that I hired two more artists to join my team. I never thought I’d expand this fast!”"],
      ["LH", "Livia Harrienger", "New Natural · Watertown, NY", "“They educate my clients like no other. My next month is completely booked.”"],
      ["TC", "Tracey Collett", "Fine Arts Permanent Cosmetics · Chandler, AZ", "“They make the leads excited — they are more than just a marketing company.”"],
      ["MT", "Maryam Thomas", "Eye Select Beauty · Scottsdale, AZ", "“The training on how to talk to clients has been a game-changer! My clients are responding better than ever.”"],
      ["JC", "Jenna Chaco", "It Girl Ink IV · Henderson, NV", "“Thank you for making my business easy to run — I spend time with my family and never worry about having clients.”"],
    ].map(function (t) {
      return '<div class="tcard"><div class="st">★★★★★</div><blockquote>' + t[3] + '</blockquote>' +
        '<div class="who"><div class="av">' + t[0] + '</div><div><div class="nm">' + t[1] + '</div><div class="biz">' + t[2] + "</div></div></div></div>";
    }).join("") +
    "</div></div></section>" +
    '<section class="guarantee"><div class="g-card"><img src="' + IMG.badge + '" alt="100% money-back guarantee seal">' +
    "<h2>" + T.gTitle + "</h2>" +
    "<p>" + T.g1 + "</p>" +
    "<p>" + T.g2 + "</p>" +
    "<p>" + T.g3 + "</p></div></section>" +
    '<section class="founder"><div class="wrap"><img src="' + IMG.founder + '" alt="Nicolas, founder of PMU Bookings On Demand" loading="lazy"><div>' +
    '<div class="eyebrow" style="text-align:left">Meet The Founder</div><h2>Nicolas — Founder &amp; CEO</h2>' +
    "<p>After spending over <b>$300,000 on marketing</b> for his businesses, with 6 years of experience in advertising &amp; sales, Nicolas took his digital marketing expertise and passion for beauty and founded PMU Bookings On Demand.</p>" +
    "<p>" + T.founderGoal + "</p>" +
    "</div></div></section>" +
    '<section class="finalcta"><h2>' + T.finalTitle + '</h2><p>' + T.finalSub + '</p>' +
    '<a class="cta2" href="#boxanchor" id="ob-finalbtn">Check Availability<small>takes about 60 seconds</small></a></section>' +
    /* White footer with the legal links (owner, 2026-09-23) — both offers. */
    '<footer class="obfooter"><div class="fl"><img src="' + IMG.logo + '" alt="PMU Bookings On Demand logo"><span>PMU Bookings On Demand</span></div>' +
    "<div>© " + new Date().getFullYear() + " PMU Bookings On Demand. All Rights Reserved.</div>" +
    '<div class="flinks"><a href="https://www.pmu-bookings.com/8-terms" target="_blank" rel="noopener">Terms &amp; Conditions</a><span>|</span><a href="https://www.pmu-bookings.com/7-privacy-policy" target="_blank" rel="noopener">Privacy Policy</a></div></footer>' +
    '<div class="sticky-cta" id="ob-sticky"><button type="button" id="ob-stickybtn">' + T.sticky + '</button></div>' +
    '<div class="obtoast" id="ob-toast"></div>';

  root.innerHTML = page;
  if (NP) document.body.classList.add("np-on");

  /* ---------- shared helpers ---------- */
  var slideEl = document.getElementById("obslide");
  var fillEl = document.getElementById("obfill");
  var stepEl = document.getElementById("obstep");
  function $(id) { return document.getElementById(id); }
  function toast(m) {
    var t = $("ob-toast");
    t.textContent = m;
    t.classList.add("show");
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove("show"); }, 3200);
  }
  function api(path) { return (C.submitUrl || "/api/onebox/submit").replace(/submit$/, path); }

  var params = new URLSearchParams(location.search);
  /* Her own link from our messages (lib/quick-link): straight to the video,
     no survey. The page gets only her first name. */
  var LINK = NEW && /^[A-Za-z0-9]+\.[\w-]+$/.test(params.get("qs") || "") ? params.get("qs") : "";
  var S = {
    step: 0, phase: "qa", answers: {}, area: "", name: "", phone: "", email: "",
    partialSent: false, dayIdx: 0, slot: null, holdEnds: null, holdTimer: null, allTimes: false,
    booked: null, booking: false,
    utm_ad: params.get("utm_ad") || params.get("ad_name") || params.get("utm_content") || "",
    utm_adset: params.get("utm_adset") || params.get("adset_name") || params.get("utm_term") || "",
  };

  /* ---------- meta pixel (PageView only — Lead/appointment events come
     from the agency's GHL workflows, identical to the original funnel,
     so the split test measures both sides the same way) ---------- */
  var pixelIds = String(C.metaPixelId || "").split(",").map(function (s) { return s.replace(/\D/g, ""); }).filter(Boolean);
  if (pixelIds.length) {
    (function (f, b, e, v) {
      if (f.fbq) return; var n = (f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); });
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
      var t = b.createElement(e); t.async = true; t.src = v;
      var s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
    })(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
    pixelIds.forEach(function (id) { window.fbq("init", id); });
    window.fbq("track", "PageView");
  }

  /* ---------- survey definition (mirrors the original GHL survey) ---------- */
  /* PMU-only screen (owner, 2026-10-23): regular makeup artists were booking
     discovery calls the setter then disqualified. The experience question's
     last answer stops them before contact details — no extra step. Values
     match the GHL "PMU experience" field options exactly. */
  var NON_PMU = "I'm not a permanent makeup artist";
  var QS_STD = [
    { key: "area", type: "text", title: "First — what area do you serve?", note: "We partner with one PMU artist per area, so this decides everything.", ph: "e.g. Miami, Austin, Detroit…", btn: "Check My Area" },
    { key: "spots", type: "radio", title: "How many spots do you need?", opts: ["I'm a single PMU artist", "2 locations", "3 locations", "4 locations", "5+ locations"] },
    { key: "weekly", type: "radio", title: "How many bookings can you handle every week?", opts: ["10–20 bookings", "20–50 bookings", "50–100 bookings", "100–200 bookings", "200+ bookings"] },
    { key: "start", type: "radio", title: "If accepted, how soon are you ready to start receiving qualified booking opportunities?", opts: ["I'm ready right now", "I'm ready in a few weeks", "I'm ready in a few months"] },
    { key: "exp", type: "radio", title: "How long have you been a permanent makeup artist?", opts: ["Less than 1 year", "1-2 years", "3-5 years", "More than 5 years", NON_PMU] },
    { key: "rev", type: "radio", title: "What is your current annual revenue?", opts: ["Less than $60k", "$60k–$100k annually", "$100k–$200k annually", "$200k–$500k annually", "$500k–$1m annually", "Over $1m annually"] },
    { key: "want", type: "radio", title: "What is your desired annual revenue?", opts: ["Over $60k annually", "$100–$200k annually", "$200–$500k annually", "$500k–$1m annually", "Over $1m annually"] },
    { key: "edge", type: "textarea", title: "What sets YOU apart from other PMU artists in your area?", frame: "We guarantee bookings or it’s free — if you don’t make money, we don’t either. That’s why we can only work with top artists and accept <b>about 20% of applications</b>.", ph: "Tell us in a sentence or two…" },
    { key: "contact", type: "contact", title: "Where should we send your availability report?" },
  ];
  /* Pay-per-appointment application. Qualification (owner rule 2026-09-23,
     widened from eyebrows-only): must offer permanent-makeup EYEBROWS or
     LIP BLUSH; each offered one's initial treatment must be under $400 —
     or they agree to price it there. */
  var SERVICES = ["Permanent Makeup Eyebrows", "Lip Blush", "Eyeliner", "Scar Camouflage", "Scalp Micropigmentation", "Tattoo Removal"];
  function hasBrows(a) { return (a.services || []).some(function (s) { return /eyebrow/i.test(s); }); }
  function hasLip(a) { return (a.services || []).some(function (s) { return /lip/i.test(s); }); }
  function browPrice(a) { return Number(a.browprice) || 0; }
  function lipPrice(a) { return Number(a.lipprice) || 0; }
  var FLEX_NO = "No — I’d rather keep my current price";
  function disqualifiedReason(a) {
    if (!PPS) return a.exp === NON_PMU ? "nonpmu" : null;
    if (a.services && !hasBrows(a) && !hasLip(a)) return "noservice";
    if (a.browflex === FLEX_NO || a.lipflex === FLEX_NO) return "price";
    return null;
  }
  var QS_PPS = [
    { key: "area", type: "text", title: "Check if your area is still open below:", ask: "What area do you serve?", ph: "e.g. Miami, Austin, Detroit…", btn: "Check My Area" },
    { key: "exp", type: "radio", title: "How long have you been a permanent makeup artist?", opts: ["I just started", "1 year", "2–3 years", "3–5 years", "5–10 years", "10–15 years", "15+ years"] },
    { key: "services", type: "multi", title: "Which services do you offer?", note: "We only serve permanent makeup artists.", opts: SERVICES },
    { key: "browprice", type: "price", when: function (a) { return hasBrows(a); }, title: "How much do you charge for permanent makeup eyebrows?", note: "Your price for a first-time (initial) eyebrow treatment — not the touch-up.", ph: "e.g. 350" },
    { key: "browflex", type: "radio", when: function (a) { return hasBrows(a) && browPrice(a) >= 400; },
      title: "One quick thing about your eyebrow pricing",
      frame: "Our setup converts best when the <b>initial brow treatment is priced below $400</b> — you can charge more on touch-ups and add-ons. Are you open to setting your initial treatment below $400?",
      opts: ["Yes — I’m open to that", "No — I’d rather keep my current price"] },
    { key: "lipprice", type: "price", when: function (a) { return hasLip(a); }, title: "How much do you charge for lip blush?", note: "Your price for a first-time (initial) lip blush treatment — not the touch-up.", ph: "e.g. 350" },
    { key: "lipflex", type: "radio", when: function (a) { return hasLip(a) && lipPrice(a) >= 400; },
      title: "One quick thing about your lip blush pricing",
      frame: "Our setup converts best when the <b>initial lip blush treatment is priced below $400</b> — you can charge more on touch-ups and add-ons. Are you open to setting your initial lip blush treatment below $400?",
      opts: ["Yes — I’m open to that", "No — I’d rather keep my current price"] },
    { key: "start", type: "radio", title: "If accepted, how soon are you ready to start receiving qualified booking opportunities?", opts: ["I'm ready right now", "I'm ready in a few weeks", "I'm ready in a few months"] },
    { key: "spots", type: "radio", title: "How many spots do you need?", opts: ["I'm a single PMU artist", "2 locations", "3 locations", "4 locations", "5+ locations"] },
    { key: "weekly", type: "radio", title: "How many bookings can you handle every week?", opts: ["10–20 bookings", "20–50 bookings", "50–100 bookings", "100–200 bookings", "200+ bookings"] },
    { key: "instagram", type: "text", title: "What’s your Instagram?", note: "We look at your work before the call — a handle or a link is fine.", ph: "@yourstudio or instagram.com/yourstudio", btn: "Continue", skip: "I don’t have one yet" },
    { key: "reviews", type: "radio", title: "Do you have Google reviews?", opts: ["Yes — 50+ reviews", "Yes — 10–50 reviews", "Yes — under 10 reviews", "Not yet"] },
    { key: "edge", type: "textarea", title: "What sets YOU apart from other PMU artists in your area?", frame: "With pay-per-appointment <b>you only pay when a client shows up</b> — so the risk is on us, not you. That’s why we don’t work with everyone: we’re careful about who we take on and only partner with artists we’re confident we can fill.", ph: "Tell us in a sentence or two…" },
    { key: "contact", type: "contact", title: "Where should we send your availability report?" },
  ];
  /* New first page: same questions, minus the long first line and the current
     revenue question, plus services and brow price (words from the PPS survey). */
  var QS_NEW = QS_STD.reduce(function (out, q) {
    if (q.key === "area") out.push(NP
      ? { key: "area", type: "zip", title: "What area do you serve?", note: "Enter your zip code", ph: "e.g. 33130", btn: "Continue" }
      : { key: "area", type: "text", title: "What area do you serve?", ph: q.ph, btn: q.btn });
    else if (q.key === "rev") out.push(QS_PPS[2], QS_PPS[3]);
    else {
      if (BK && q.key === "contact") out.push({ key: "budget", type: "radio", when: function () { return isQuick(); }, title: "Last question: as we mentioned earlier, you only pay us after the clients pay you.", extra: budgetHTML, opts: ["Yes, I can invest $20 a day", BUDGET_NO] });
      out.push(q);
    }
    return out;
  }, []);
  /* The green note: her own price minus what she pays us for that client ($50
     deposit + $65 fee, the terms on the video page), divided by $20 a day,
     rounded down (owner 01/02/2027). Under 5 days it is left out. */
  function budgetHTML() {
    var p = browPrice(S.answers), d = Math.floor((p - 115) / 20);
    return '<p class="bk-t">However, you still need to cover the ad spend cost to social media. You do need to invest a minimum of $20/day ($600/month) in ad spend.</p><p class="bk-q">After you watch a demo of our system, will you be able to invest $20/day in Facebook ad spend for at least 30 days?</p><p class="bk-t">There\'s no commitment. You can try us for 30 days and you can cancel any day.</p>' +
      (d >= 5 ? '<div class="bk-note">Even after our fee, one new client at your price covers about ' + d + " days of ads.</div>" : "");
  }
  function noBudget() { return BK && isQuick() && S.answers.budget === BUDGET_NO; }
  var QS = PPS ? QS_PPS : NEW ? QS_NEW : QS_STD;
  function isQuick() { return NEW && hasBrows(S.answers) && browPrice(S.answers) > 0 && browPrice(S.answers) < QS_PRICE; }
  function visibleSteps() { return QS.filter(function (q) { return !q.when || q.when(S.answers); }); }
  function stepPos() { var v = visibleSteps(); return { i: v.indexOf(QS[S.step]), n: v.length }; }


  function firstName() {
    var n = (S.name || "").trim().split(/\s+/)[0] || "";
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : "";
  }

  function setProgress() {
    var pct, label;
    if (S.phase === "qa") { var sp = stepPos(); 
      /* Owner 01/02/2027 (INBOX 507-509): the line already starts at 30% on the first question, on both surveys. */
      pct = (PPS ? 8 : 30) + Math.round((Math.max(0, sp.i) / (sp.n - 1)) * (PPS ? 80 : 60)); label = "Step " + (sp.i + 1) + " of " + sp.n; }
    else if (S.phase === "dq") { pct = 100; label = "Application reviewed"; }
    else if (S.phase === "checking") { pct = 92; label = "Checking…"; }
    else if (S.phase === "booking") { pct = 96; label = "Almost done"; }
    else { pct = 100; label = "Confirmed ✓"; }
    fillEl.style.width = pct + "%";
    stepEl.textContent = label;
  }

  function render(html, back) {
    slideEl.classList.remove("in", "back");
    void slideEl.offsetWidth;
    slideEl.innerHTML = html;
    if (back) slideEl.classList.add("back");
    slideEl.classList.add("in");
    setProgress();
    updSticky();
    /* New first page: the box sits low on a long page, so after each question
       bring it back into view if it ended up cut off. Never on page load. */
    if (NP && rendered) {
      var bt = $("obox").getBoundingClientRect().top;
      if (bt < 0 || bt > window.innerHeight * 0.4) window.scrollTo({ top: window.scrollY + bt - 24, behavior: "auto" });
    }
    rendered = true;
  }
  var rendered = false;

  /* ---------- server calls ---------- */
  function post(path, body) {
    try {
      return fetch(api(path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify(body),
      });
    } catch (e) { return Promise.reject(e); }
  }
  /* Where artists stop (owner 01/01/2027, INBOX 467): a random visitor number
     and the step reached, nothing personal, no pixel. Not for ?preview pages
     or our own phones (open the link once with ?me=1; ?me=0 undoes it), and a
     "Test Ignore" visit is marked as skipped. Every line is guarded: if this
     fails, the page and the video go on as if it was not here. */
  var watchSec = 0, noCount = false;
  function watch(step, more) {
    try {
      if (!NEW || !VID || noCount || params.has("preview") || params.has("obpreview")) return;
      if (params.get("me") === "1") localStorage.setItem("ob_me", "1");
      if (params.get("me") === "0") localStorage.removeItem("ob_me");
      if (localStorage.getItem("ob_me") === "1") return;
      var b = { slug: C.slug || "", visitorId: VID, step: step };
      for (var k in more || {}) b[k] = more[k];
      if (/\b(test|testing|ignore|demo)\b/i.test(S.name || "")) b.skip = 1;
      var j = JSON.stringify(b);
      if (navigator.sendBeacon && navigator.sendBeacon(api("watch"), new Blob([j], { type: "application/json" }))) return;
      post("watch", b).catch(function () {});
    } catch (e) {}
  }
  /* The furthest second, at most every 15 seconds; "now" = she is leaving. */
  function watchAt(sec, now) {
    sec = Math.floor(sec || 0);
    if (sec > watchSec && (now || sec - watchSec >= 15)) { watchSec = sec; watch("sec", { sec: sec }); }
  }
  /* The visitor's IANA timezone — rides on every submit/book so the GHL
     contact records where the artist actually is (they book a remote call
     from anywhere; reminder timing depends on it). */
  function visitorTz() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; }
  }
  function leadBase() {
    return {
      slug: C.slug || "",
      full_name: S.name,
      phone: S.phone,
      experimentId: C.experimentId || "",
      variantKey: C.variantKey || "",
      visitorId: VID,
      tz: visitorTz(),
    };
  }
  /* The partial (name + valid phone on the last step) adds the survey tag,
     which starts the agency's "1.1 New Hot Leads" workflow at once. Its
     ChatGPT step reads "What area do you serve?" seconds later, so every
     answer rides on the partial too — before 11/19/2026 the partial
     carried only name + phone and the first text said "No location
     provided" (Fatema Urmi, 11/15). All answers are known by then: the
     contact step is the last one. */
  function addAnswers(b) {
    if (PPS) {
      b.services = (S.answers.services || []).join(", ");
      b.browprice = S.answers.browprice || "";
      b.browflex = S.answers.browflex || "";
      b.lipprice = S.answers.lipprice || "";
      b.lipflex = S.answers.lipflex || "";
      b.instagram = S.answers.instagram || "";
      b.reviews = S.answers.reviews || "";
      b.program = "PPS";
    }
    if (NEW) {
      b.services = (S.answers.services || []).join(", ");
      b.browprice = hasBrows(S.answers) ? S.answers.browprice || "" : "";
      b.path = noBudget() ? "No budget" : isQuick() ? "Quick Start Call" : "Discovery Call";
      if (BK && isQuick() && S.answers.budget) b.budget = noBudget() ? "no" : "yes";
    }
    b.area = S.answers.area || "";
    b.spots = S.answers.spots || "";
    b.weekly = S.answers.weekly || "";
    b.start = S.answers.start || "";
    b.exp = S.answers.exp || "";
    b.rev = S.answers.rev || "";
    b.want = S.answers.want || "";
    b.edge = S.answers.edge || "";
    b.utm_ad = S.utm_ad;
    b.utm_adset = S.utm_adset;
    return b;
  }
  function sendPartial() {
    if (S.partialSent || !S.name || S.phone.replace(/\D/g, "").length < 10) return;
    S.partialSent = true;
    var b = addAnswers(leadBase());
    b.stage = "partial";
    post("submit", b).catch(function () {});
  }
  function sendComplete() {
    var b = addAnswers(leadBase());
    b.email = S.email;
    b.pageUrl = location.href;
    post("submit", b).catch(function () {});
    if (!noBudget()) watch("survey", { path: isQuick() ? "quick" : "discovery" });
  }

  /* ---------- QA phase ---------- */
  function showStep(back) {
    S.phase = "qa";
    var q = QS[S.step], h = "";
    if (NP) $("np-line").textContent = S.step ? "Answer a few short questions to find out." : "Enter your zip code below to check availability.";
    h += '<h2 class="q-title">' + q.title + "</h2>";
    if (q.ask) h += '<p class="q-ask">' + q.ask + "</p>";
    if (q.note) h += '<p class="q-note">' + q.note + "</p>";
    if (q.frame) h += '<div class="q-frame">' + q.frame + "</div>";
    if (q.extra) h += q.extra();

    if (q.type === "text") {
      h += '<input class="tin" id="ob-qin" type="text" autocomplete="' + (q.key === "area" ? "address-level2" : "off") + '" placeholder="' + q.ph + '" value="' + esc(S.answers[q.key] || "") + '">';
      h += '<button type="button" class="cta" id="ob-qgo">' + q.btn + " →</button>";
      if (q.skip) h += '<div class="backrow" style="margin-top:6px"><button type="button" class="backlink" id="ob-qskip">' + q.skip + " →</button></div>";
    } else if (q.type === "zip") {
      h += '<div class="field" id="ob-f_zip"><input class="tin" id="ob-qin" type="text" autocomplete="postal-code" autocapitalize="characters" maxlength="12" aria-label="Zip code" aria-describedby="ob-ziperr" placeholder="' + q.ph + '" value="' + esc(S.answers.zip || "") + '"><div class="ferr" id="ob-ziperr" role="alert"></div></div>';
      h += '<button type="button" class="cta" id="ob-qgo">' + q.btn + " →</button>";
    } else if (q.type === "multi") {
      var chosen = S.answers[q.key] || [];
      h += '<div class="opts">';
      q.opts.forEach(function (o, i) {
        var msel = chosen.indexOf(o) >= 0 ? " sel" : "";
        h += '<button type="button" class="opt multi' + msel + '" data-i="' + i + '"><span class="dot"></span>' + esc(o) + "</button>";
      });
      h += "</div>";
      h += '<button type="button" class="cta" id="ob-qgo">Continue →</button>';
    } else if (q.type === "price") {
      h += '<div class="pricewrap"><span class="cur">$</span><input class="tin" id="ob-qin" type="text" inputmode="numeric" placeholder="' + q.ph + '" value="' + esc(S.answers[q.key] || "") + '"></div>';
      h += '<button type="button" class="cta" id="ob-qgo">Continue →</button>';
    } else if (q.type === "radio") {
      h += '<div class="opts">';
      q.opts.forEach(function (o, i) {
        var sel = S.answers[q.key] === o ? " sel" : "";
        h += '<button type="button" class="opt' + sel + '" data-i="' + i + '"><span class="dot"></span>' + esc(o) + "</button>";
      });
      h += "</div>";
    } else if (q.type === "textarea") {
      h += '<textarea class="tin" id="ob-qin" placeholder="' + q.ph + '">' + esc(S.answers[q.key] || "") + "</textarea>";
      h += '<button type="button" class="cta" id="ob-qgo">Continue →</button>';
    } else if (q.type === "contact") {
      var hasName = S.name.length > 2, hasPhone = S.phone.replace(/\D/g, "").length >= 10;
      h += '<div class="field" id="ob-f_name"><label>FULL NAME</label><input class="tin" id="ob-in_name" type="text" autocomplete="name" placeholder="Full Name" value="' + esc(S.name) + '"><div class="ferr">Please enter your full name</div></div>';
      h += '<div class="pf' + (hasName ? " show" : "") + '" id="ob-pf_phone"><div class="field" id="ob-f_phone"><label>PHONE</label><input class="tin" id="ob-in_phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(555) 123-4567" value="' + esc(S.phone) + '"><div class="ferr">Please enter a valid phone number</div></div></div>';
      h += '<div class="pf' + (hasPhone ? " show" : "") + '" id="ob-pf_email"><div class="field" id="ob-f_email"><label>EMAIL</label><input class="tin" id="ob-in_email" type="email" inputmode="email" autocomplete="email" placeholder="you@studio.com" value="' + esc(S.email) + '"><div class="ferr">Please enter a valid email</div></div></div>';
      var aw = S.answers.zip ? S.answers.city : S.answers.area, area = aw ? " In " + esc(aw) : "";
      h += '<div class="pf' + (hasPhone ? " show" : "") + '" id="ob-pf_go"><button type="button" class="cta" id="ob-qgo" style="margin-top:8px"><span class="stack"><span>Check Availability' + area + "</span><small>see if your territory is already taken</small></span></button></div>";
      h += '<div class="microtrust"><svg width="15" height="15" viewBox="0 0 24 24"><path fill="#0e9f6e" d="M12 1.5l8.5 4.2v6.1c0 5.3-3.7 9-8.5 10.7C7.2 20.8 3.5 17.1 3.5 11.8V5.7z"/><path d="M8.2 12l2.6 2.6 4.8-5.2" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg> Your info is private — no spam, ever.</div>';
    }
    if (S.step > 0) h += '<div class="backrow"><button type="button" class="backlink" id="ob-qback">← Back</button></div>';
    render(h, back);

    var go = $("ob-qgo"), bk = $("ob-qback");
    if (bk) bk.onclick = prev;

    if (q.type === "radio") {
      var opts = slideEl.querySelectorAll(".opt");
      Array.prototype.forEach.call(opts, function (b) {
        b.onclick = function () {
          Array.prototype.forEach.call(opts, function (x) { x.classList.remove("sel"); });
          b.classList.add("sel");
          S.answers[q.key] = q.opts[+b.getAttribute("data-i")];
          setTimeout(next, 260);
        };
      });
    } else if (q.type === "multi") {
      var mopts = slideEl.querySelectorAll(".opt");
      Array.prototype.forEach.call(mopts, function (b) {
        b.onclick = function () {
          b.classList.toggle("sel");
          var picked = [];
          Array.prototype.forEach.call(mopts, function (x) { if (x.classList.contains("sel")) picked.push(q.opts[+x.getAttribute("data-i")]); });
          S.answers[q.key] = picked;
        };
      });
      go.onclick = function () {
        if (!(S.answers[q.key] || []).length) { toast("Pick at least one service"); return; }
        next();
      };
    } else if (q.type === "price") {
      var pin = $("ob-qin");
      pin.focus();
      pin.addEventListener("input", function () { pin.value = pin.value.replace(/[^0-9]/g, "").slice(0, 5); });
      pin.addEventListener("keydown", function (e) { if (e.key === "Enter") go.click(); });
      go.onclick = function () {
        var v = pin.value.replace(/[^0-9]/g, "");
        if (!v || +v < 50) { pin.classList.add("err"); pin.focus(); return; }
        pin.classList.remove("err");
        S.answers[q.key] = v;
        /* Lowering a price below 400 retires ITS flex question's answer. */
        if (+v < 400) delete S.answers[q.key === "lipprice" ? "lipflex" : "browflex"];
        next();
      };
    } else if (q.type === "zip") {
      /* Zip code → city (INBOX 486). US and Canada codes only. She is never
         stuck: a code nobody knows is asked once more, then accepted, and a
         lookup that does not answer just means no city name on the page. */
      var zin = $("ob-qin"), asked = "", busy = false;
      if (S.step !== 0 || S.answers.zip) zin.focus({ preventScroll: true });
      var zbad = function (t) { $("ob-ziperr").textContent = t; $("ob-f_zip").classList.add("bad"); zin.focus(); };
      zin.addEventListener("input", function () { $("ob-f_zip").classList.remove("bad"); });
      zin.addEventListener("keydown", function (e) { if (e.key === "Enter") go.click(); });
      go.onclick = function () {
        if (busy) return;
        var v = zin.value.trim().toUpperCase();
        var us = /^(\d{5})([-\s]?\d{4})?$/.exec(v), ca = /^([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])[-\s]?(\d[ABCEGHJ-NPRSTV-Z]\d)$/.exec(v);
        if (!us && !ca) { zbad("Please enter a valid zip code."); return; }
        var code = us ? us[1] : ca[1] + " " + ca[2], over = false;
        function done(j) {
          if (over || !document.body.contains(zin)) return;
          over = true; busy = false;
          if (j && j.found === false && asked !== code) { asked = code; go.innerHTML = q.btn + " →"; zbad("We can’t find this zip code. Please check it."); return; }
          var city = (j && j.city) || "";
          S.answers.zip = code; S.answers.city = city; S.area = city;
          S.answers.area = city ? city + (j.state ? ", " + j.state : "") + " " + code : code;
          next();
        }
        busy = true; go.textContent = "Checking…";
        setTimeout(function () { done(null); }, 3500);
        try { fetch(api("zip?z=" + encodeURIComponent(code))).then(function (r) { return r.json(); }).then(done, function () { done(null); }); } catch (e) { done(null); }
      };
    } else if (q.type === "text" || q.type === "textarea") {
      var inp = $("ob-qin");
      var sk = $("ob-qskip");
      if (sk) sk.onclick = function () { S.answers[q.key] = ""; next(); };
      if (S.step === 0 && !S.answers[q.key]) { /* don't steal focus on load */ }
      else inp.focus();
      if (q.type === "text") inp.addEventListener("keydown", function (e) { if (e.key === "Enter") go.click(); });
      go.onclick = function () {
        var v = inp.value.trim();
        if (!v) { inp.classList.add("err"); inp.focus(); return; }
        inp.classList.remove("err");
        S.answers[q.key] = v;
        if (q.key === "area") S.area = v.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
        next();
      };
    } else if (q.type === "contact") {
      var ip = $("ob-in_phone"), inm = $("ob-in_name");
      function reveal(id) { var e = $(id); if (e && !e.classList.contains("show")) e.classList.add("show"); }
      inm.addEventListener("input", function () {
        S.name = inm.value.trim();
        if (S.name.length > 2) reveal("ob-pf_phone");
      });
      ip.addEventListener("input", function () {
        var d = ip.value.replace(/\D/g, "").slice(0, 11);
        if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
        var f = d;
        if (d.length > 6) f = "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6);
        else if (d.length > 3) f = "(" + d.slice(0, 3) + ") " + d.slice(3);
        ip.value = f;
        S.phone = f;
        if (d.length >= 10) {
          reveal("ob-pf_email"); reveal("ob-pf_go");
          /* Early capture: the lead exists in GHL from this moment, even
             if they never finish — same as the B2C funnels. */
          sendPartial();
        }
      });
      go.onclick = function () {
        var ok = true;
        var nm = $("ob-in_name").value.trim();
        var ph = $("ob-in_phone").value.replace(/\D/g, "");
        var em = $("ob-in_email").value.trim();
        function mark(id, bad) { $(id).classList.toggle("bad", bad); if (bad) ok = false; }
        mark("ob-f_name", nm.length < 2);
        mark("ob-f_phone", !(ph.length === 10 || (ph.length === 11 && ph.charAt(0) === "1")));
        mark("ob-f_email", !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em));
        if (!ok) return;
        S.name = nm; S.phone = $("ob-in_phone").value; S.email = em;
        sendComplete();
        if (noBudget()) showNoBudget(); else startChecking();
      };
    }
  }
  function next() {
    var why = disqualifiedReason(S.answers);
    if (why) { showDisqualified(why); return; }
    var i = S.step + 1;
    while (i < QS.length && QS[i].when && !QS[i].when(S.answers)) i++;
    if (i < QS.length) { S.step = i; showStep(false); }
  }
  function prev() {
    var i = S.step - 1;
    while (i > 0 && QS[i].when && !QS[i].when(S.answers)) i--;
    S.step = Math.max(0, i); showStep(true);
  }
  /* ---------- disqualified (PPS: not a fit for pay-per-appointment) ---------- */
  function showDisqualified(why) {
    S.phase = "dq";
    var f = firstName();
    /* Disqualification happens before contact details are asked, so there
       is nothing to send to GHL here — the standard-program button below
       is the lead's next step. */
    var h = '<div class="donewrap">';
    if (why === "nonpmu") {
      /* Owner copy (2026-10-23), word for word the same as the GHL survey's message. */
      h += '<h2 class="q-title" style="text-align:center">Thanks for your interest!</h2>';
      h += '<p class="q-note" style="text-align:center">We only work with permanent makeup artists right now, so we can’t take the spot at the moment. If you start offering permanent makeup in the future, reach out to us. We’d love to help you fill your calendar.</p>';
      h += '<div class="backrow"><button type="button" class="backlink" id="ob-qback">← Change my answers</button></div></div>';
      render(h, false);
      $("ob-qback").onclick = function () { delete S.answers.exp; S.step = QS.findIndex(function (q) { return q.key === "exp"; }); showStep(true); };
      return;
    }
    h += '<h2 class="q-title" style="text-align:center">Thanks' + (f ? ", " + esc(f) : "") + " — not a match for pay-per-appointment yet</h2>";
    if (why === "noservice") h += '<p class="q-note" style="text-align:center">Our pay-per-appointment program is built around <b>permanent makeup eyebrows and lip blush</b> — that’s what we book on autopilot. Right now we can’t fill a calendar without at least one of them on the menu.</p>';
    else h += '<p class="q-note" style="text-align:center">Pay-per-appointment only works when the <b>initial treatment (eyebrows or lip blush) is under $400</b> — that’s the price point our booking system converts at. At a higher initial price we can’t guarantee the volume, so we don’t take the spot.</p>';
    h += '<div class="q-frame" style="margin-top:14px">You may still be a great fit for our <b>standard program</b> — a full done-for-you setup with a guarantee. Apply there instead:</div>';
    h += '<a class="cta" id="ob-dqstd" href="' + STD_FUNNEL + '" style="display:block;text-align:center;text-decoration:none;margin-top:12px"><span class="stack"><span>Apply For The Standard Program</span><small>takes you to our main application</small></span></a>';
    h += '<div class="backrow"><button type="button" class="backlink" id="ob-qback">← Change my answers</button></div>';
    h += "</div>";
    render(h, false);
    /* Back = a real second chance: drop the answer that disqualified them
       and land on that question again. */
    $("ob-qback").onclick = function () {
      if (why === "price") {
        /* Land on whichever flex question said no, answer cleared. */
        var flexKey = S.answers.browflex === FLEX_NO ? "browflex" : "lipflex";
        delete S.answers[flexKey];
        S.step = QS.findIndex(function (q) { return q.key === flexKey; });
      }
      else { S.step = QS.findIndex(function (q) { return q.key === "services"; }); }
      showStep(true);
    };
  }

  /* ---------- checking phase (territory scan) ---------- */
  function startChecking() {
    S.phase = "checking";
    var area = esc(S.area || "your area");
    var h = '<div class="scan"><div class="radar"></div><div class="scan-lines">' +
      '<div class="scan-line" id="ob-sc0"><span class="tick">✓</span>Checking active partners near <b>&nbsp;' + area + "</b>…</div>" +
      '<div class="scan-line" id="ob-sc1"><span class="tick">✓</span>Scanning open territories…</div>' +
      '<div class="scan-line" id="ob-sc2"><span class="tick">✓</span>Matching your application…</div>' +
      "</div></div>";
    render(h, false);
    setTimeout(function () { var e = $("ob-sc0"); if (e) e.classList.add("done"); }, 700);
    setTimeout(function () { var e = $("ob-sc1"); if (e) e.classList.add("done"); }, 1450);
    setTimeout(function () { var e = $("ob-sc2"); if (e) e.classList.add("done"); }, 2100);
    setTimeout(function () { if (!isQuick()) showBooking(); else if (BK) showPick(); else showQuick(false); }, 2650);
  }

  /* ---------- booking inside the form (INBOX 493-495) ---------- */
  function showNoBudget() {
    S.phase = "dq";
    var f = firstName();
    $("np-line").textContent = "Thank you for your answers.";
    render('<div class="donewrap"><h2 class="q-title" style="text-align:center">Thanks' + (f ? ", " + esc(f) : "") + "!</h2>" +
      '<p class="bk-p">Right now our program needs at least $20 a day for ads, so it’s not a good fit yet.</p>' +
      '<p class="bk-p">When you’re ready, come back and check your area.</p></div>', false);
  }
  /* "PT", "ET"; a long name ("Israel Time") is left out. */
  function tzShort(iso) {
    try {
      var z = new Intl.DateTimeFormat("en-US", { hour: "numeric", timeZoneName: "shortGeneric" }).formatToParts(new Date(iso)).filter(function (p) { return p.type === "timeZoneName"; })[0].value;
      return z.length <= 5 ? " " + z : "";
    } catch (e) { return ""; }
  }
  function inDays(d) {
    var a = new Date(d), b = new Date();
    var n = Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()) - new Date(b.getFullYear(), b.getMonth(), b.getDate())) / 86400000);
    return n <= 0 ? "today" : n === 1 ? "tomorrow" : "in " + n + " days";
  }
  function longWhen(iso) {
    var d = new Date(iso);
    return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) + " at " + (slotLabel(iso) + tzShort(iso)).replace(/ /g, "\u00a0");
  }
  function showPick(back) {
    S.phase = "booking";
    if (!cal.quick) { cal = { days: [], loaded: false, loading: false, error: false, quick: true }; S.slot = null; S.dayIdx = 0; S.allTimes = false; }
    $("np-line").textContent = "Pick a time for your call to claim your territory.";
    var f = firstName();
    render('<div class="bk"><div class="bk-top"><span class="bk-good">Good news' + (f ? ", " + esc(f) : "") + '!</span><h2>We have <em>1 spot available</em> in ' + esc(S.answers.zip || S.answers.area || "your area") + "." +
      "</h2><p>Schedule a call below to claim your territory.</p></div><h3>Schedule your free <span class=\"bk-nb\">" + CALL_MIN + '-minute</span> demo call</h3><div class="bk-days" id="bk-days" role="group" aria-label="Pick a day"></div>' +
      '<div class="bk-times" id="bk-times" role="group" aria-label="Pick a time"></div><div id="bk-state"></div><button type="button" class="cta" id="bk-go">Reserve this time →</button></div>', back);
    $("bk-go").onclick = function () {
      if (!S.slot) return;
      if (LINK) return showConfirm(); // her form is already saved
      var body = leadBase();
      body.stage = "slot";
      body.slotIso = S.slot;
      post("submit", body).catch(function () {});
      showConfirm();
    };
    paintPick();
    if (!cal.loaded) loadSlots(paintPick);
  }
  function paintPick() {
    var days = $("bk-days"), times = $("bk-times"), state = $("bk-state");
    if (!days) return;
    var x = days.scrollLeft;
    days.innerHTML = times.innerHTML = state.innerHTML = "";
    if (!cal.loaded) {
      state.innerHTML = cal.error ? '<p class="bk-p">Couldn’t load available times. <button type="button" class="backlink" id="bk-retry">Try again</button></p>' : '<p class="bk-p">Loading open times…</p>';
      if (cal.error) $("bk-retry").onclick = function () { cal.error = false; loadSlots(paintPick); paintPick(); };
    } else if (!cal.days.length) {
      state.innerHTML = '<p class="bk-p">No open times right now. Please check back soon.</p>';
    } else {
      if (S.dayIdx >= cal.days.length) S.dayIdx = 0;
      cal.days.forEach(function (d, i) {
        var p = dayParts(d.date), b = document.createElement("button");
        b.type = "button";
        b.setAttribute("aria-pressed", i === S.dayIdx);
        b.innerHTML = "<span>" + p.dw + "</span><b>" + p.dn + "</b><span>" + p.dm + "</span><i>" + inDays(d.slots[0]) + "</i>";
        b.onclick = function () { S.dayIdx = i; S.slot = null; S.allTimes = false; paintPick(); };
        days.appendChild(b);
      });
      var day = cal.days[S.dayIdx], shown = S.allTimes ? day.slots : pickSpread(day.slots, 6, day.date);
      if (S.slot && shown.indexOf(S.slot) < 0 && day.slots.indexOf(S.slot) >= 0) shown = shown.concat([S.slot]).sort();
      shown.forEach(function (iso) {
        var b = document.createElement("button");
        b.type = "button";
        b.setAttribute("aria-pressed", S.slot === iso);
        b.textContent = slotLabel(iso) + tzShort(iso);
        b.onclick = function () { S.slot = iso; paintPick(); };
        times.appendChild(b);
      });
      if (shown.length < day.slots.length) {
        state.innerHTML = '<p class="bk-p"><button type="button" class="backlink" id="bk-more">See more times</button></p>';
        $("bk-more").onclick = function () { S.allTimes = true; paintPick(); };
      }
      days.scrollLeft = x;
    }
    $("bk-go").disabled = !S.slot;
  }
  function showConfirm() {
    var n = inDays(S.slot);
    render('<div class="bk"><h3 style="margin-top:0">Please confirm your demo call</h3><div class="bk-sum"><p>Please confirm only if you’re sure you can attend the Zoom call:</p><b>' + longWhen(S.slot) + "</b><i>" +
      n.charAt(0).toUpperCase() + n.slice(1) + " · " + CALL_MIN + '-minute Zoom call</i></div><button type="button" class="cta" id="bk-yes">Yes, I’ll be there →</button><button type="button" class="bk-alt" id="bk-other">Choose a different time</button></div>', false);
    var yes = $("bk-yes"), other = $("bk-other");
    other.onclick = function () { if (!S.booking) showPick(true); };
    yes.onclick = function () {
      if (S.booking) return;
      S.booking = true;
      yes.disabled = other.disabled = true;
      yes.textContent = "Booking your call…";
      post("book", { slug: C.slug || "", call: "quick", ownLink: LINK || undefined, full_name: S.name, phone: S.phone, email: S.email, startTime: S.slot, pageUrl: location.href, tz: visitorTz() })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          S.booking = false;
          if (j && j.ok) { S.booked = { iso: S.slot, demo: true }; watch("booked"); if (LINK) quickSave(); showDone(); return; }
          toast("That time was just taken. Please pick another.");
          S.slot = null;
          cal.loaded = false;
          showPick(true);
        })
        .catch(function () {
          S.booking = false;
          toast("Connection hiccup. Please try again.");
          showConfirm();
        });
    };
  }

  /* ---------- real availability ---------- */
  var cal = { days: [], loaded: false, loading: false, error: false };
  function loadSlots(cb) {
    if (cal.loading) return;
    /* This path's calendar: an answer for the other one that is still on its way must not land here. */
    var cal0 = cal;
    cal0.loading = true;
    /* One request covers the next 3 weeks; starts are rounded to 5-min
       buckets so concurrent visitors share the server's edge cache. */
    var start = Math.ceil(Date.now() / 300000) * 300000;
    var end = start + 21 * 86400000;
    fetch(api("slots") + "?slug=" + encodeURIComponent(C.slug || "") + "&start=" + start + "&end=" + end + (cal0.quick ? "&call=quick" : ""))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        cal0.loading = false;
        if (!j.ok) { cal0.error = true; if (cb) cb(); return; }
        /* Regroup by the VISITOR's local date, not GHL's calendar-timezone
           date key: time labels are visitor-local (slotLabel), so a slot
           near midnight must sit under the day the visitor will see. */
        var byLocal = {};
        Object.keys(j.dates || {}).forEach(function (k) {
          (j.dates[k] || []).forEach(function (iso) {
            if (new Date(iso).getTime() <= Date.now()) return;
            var d = new Date(iso);
            var lk = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
            (byLocal[lk] = byLocal[lk] || []).push(iso);
          });
        });
        var days = Object.keys(byLocal).sort().map(function (k) {
          return { date: k, slots: byLocal[k].sort() };
        });
        cal0.days = days.slice(0, 10);
        cal0.loaded = true;
        cal0.error = false;
        if (cb) cb();
      })
      .catch(function () { cal0.loading = false; cal0.error = true; if (cb) cb(); });
  }
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function dayParts(dstr) {
    var p = dstr.split("-");
    var d = new Date(+p[0], +p[1] - 1, +p[2], 12);
    return { dw: WD[d.getDay()], dn: d.getDate(), dm: MO[d.getMonth()] };
  }
  function slotLabel(iso) {
    var d = new Date(iso);
    var hh = d.getHours(), mm = d.getMinutes();
    var ap = hh >= 12 ? "PM" : "AM";
    var h12 = hh % 12 || 12;
    return h12 + ":" + (mm < 10 ? "0" : "") + mm + " " + ap;
  }

  /* ---------- booking phase ---------- */
  function fmtHold(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2);
  }
  function startHold() {
    if (!S.holdEnds) S.holdEnds = Date.now() + 15 * 60 * 1000;
    clearInterval(S.holdTimer);
    S.holdTimer = setInterval(function () {
      var el = $("ob-holdt");
      if (!el) { clearInterval(S.holdTimer); return; }
      var left = S.holdEnds - Date.now();
      if (left <= 0) { S.holdEnds = Date.now() + 15 * 60 * 1000; left = 15 * 60 * 1000; }
      el.textContent = fmtHold(left);
    }, 500);
  }
  function showBooking(back) {
    S.phase = "booking";
    var f = firstName(), area = esc(S.area || "your area");
    var h = '<h2 class="goodnews">🎉 Good news' + (f ? ", " + esc(f) : "") + "!</h2>";
    h += '<p class="goodsub">' + T.goodSub.replace("{area}", area) + "</p>";
    /* PPS: no countdown — the owner didn't want the pressure line (2026-09-18). */
    if (!PPS) h += '<div class="hold">⏳ We’re holding your ' + (S.area ? area + " " : "") + 'spot for <span id="ob-holdt" style="min-width:44px;text-align:left">15:00</span></div>';
    h += '<div class="hostrow"><img src="' + IMG.avatar + '" alt="Nicolas"><div><div class="hn">Nicolas — Founder &amp; CEO</div><div class="hm">Discovery call · 15 min · Zoom or phone</div></div></div>';
    h += '<div id="ob-calarea"></div>';
    h += '<p class="tznote">All times shown in your local timezone</p>';
    h += '<button type="button" class="cta" id="ob-bookgo" disabled><span class="stack"><span>Claim My ' + (S.area ? area + " " : "") + "Spot</span><small>book the free 15-min call</small></span></button>";
    h += '<div class="backrow"><button type="button" class="backlink" id="ob-qback">← Back to my answers</button></div>';
    render(h, back);
    if (!PPS) startHold();
    $("ob-qback").onclick = function () { S.step = QS.length - 1; showStep(true); };
    $("ob-bookgo").onclick = confirmBooking;
    paintCalArea();
    if (!cal.loaded && !cal.loading) loadSlots(paintCalArea);
  }
  function paintCalArea() {
    var box = $("ob-calarea");
    if (!box) return;
    if (!cal.loaded) {
      if (cal.error) {
        box.innerHTML = '<p style="text-align:center;color:var(--err);font-weight:600;padding:16px 0">Couldn’t load available times. <button type="button" class="backlink" id="ob-retry">Try again</button></p>';
        var rb = $("ob-retry");
        if (rb) rb.onclick = function () { cal.error = false; box.innerHTML = ""; loadSlots(paintCalArea); };
        return;
      }
      var shim = "";
      for (var i = 0; i < 6; i++) shim += '<div class="slotshim"></div>';
      box.innerHTML = '<div class="slots">' + shim + "</div>";
      return;
    }
    if (!cal.days.length) {
      box.innerHTML = '<p style="text-align:center;color:var(--muted);font-weight:600;padding:16px 0">No open times in the next 3 weeks — please check back soon.</p>';
      return;
    }
    if (S.dayIdx >= cal.days.length) S.dayIdx = 0;
    var h = '<div class="dayrow">';
    cal.days.forEach(function (d, i) {
      var p = dayParts(d.date);
      h += '<button type="button" class="day' + (i === S.dayIdx ? " sel" : "") + '" data-i="' + i + '"><span class="dw">' + p.dw + '</span><span class="dn">' + p.dn + '</span><span class="dm">' + p.dm + "</span></button>";
    });
    h += '</div><div class="slots" id="ob-slots"></div><div class="morerow" id="ob-more"></div>';
    box.innerHTML = h;
    Array.prototype.forEach.call(box.querySelectorAll(".day"), function (b) {
      b.onclick = function () {
        Array.prototype.forEach.call(box.querySelectorAll(".day"), function (x) { x.classList.remove("sel"); });
        b.classList.add("sel");
        S.dayIdx = +b.getAttribute("data-i");
        S.slot = null;
        $("ob-bookgo").setAttribute("disabled", "");
        paintSlots();
      };
    });
    paintSlots();
  }
  /* "Look busy" option (variant setting slotCap, e.g. "6"): show only a
     few times per day, spread from morning to evening, plus a link that
     opens every open time — busy artists can still always find one.
     Display only; nothing is blocked. No slotCap = every time (default).
     The day is cut into slotCap equal stretches and one time is taken near
     the middle of each, nudged a step earlier or later by the date — so
     the times are evenly spread but differ from day to day, and the
     calendar doesn't look like a fixed template. */
  var SLOT_CAP = parseInt(C.slotCap, 10) > 0 ? parseInt(C.slotCap, 10) : 0;
  function pickSpread(list, cap, seed) {
    if (!cap || list.length <= cap) return list;
    function hash(str) {
      var x = 2166136261;
      for (var i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; }
      return x;
    }
    var out = [];
    for (var s = 0; s < cap; s++) {
      var from = Math.floor(s * list.length / cap), to = Math.floor((s + 1) * list.length / cap);
      var nudge = (hash(seed + "|" + s) % 3) - 1;
      var idx = Math.min(to - 1, Math.max(from, from + Math.floor((to - from) / 2) + nudge));
      out.push(list[idx]);
    }
    return out;
  }
  function paintSlots() {
    var box = $("ob-slots");
    if (!box) return;
    box.innerHTML = "";
    var more = $("ob-more");
    if (more) more.innerHTML = "";
    var day = cal.days[S.dayIdx];
    if (!day) return;
    var shown = S.allTimes ? day.slots : pickSpread(day.slots, SLOT_CAP, day.date);
    /* A time the visitor already tapped stays visible (e.g. after a
       "just taken" reload put the same day back on screen). */
    if (S.slot && shown.indexOf(S.slot) < 0 && day.slots.indexOf(S.slot) >= 0) shown = shown.concat([S.slot]).sort();
    if (more && shown.length < day.slots.length) {
      more.innerHTML = '<button type="button" class="backlink" id="ob-moretimes">' + esc(C.slotMoreLabel || "None of these work? See more times") + "</button>";
      $("ob-moretimes").onclick = function () { if (S.booking) return; S.allTimes = true; paintSlots(); };
    }
    shown.forEach(function (iso) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "slot" + (S.slot === iso ? " sel" : "");
      b.textContent = slotLabel(iso);
      b.onclick = function () {
        if (S.booking) return;
        Array.prototype.forEach.call(box.querySelectorAll(".slot"), function (x) { x.classList.remove("sel"); });
        b.classList.add("sel");
        S.slot = iso;
        $("ob-bookgo").removeAttribute("disabled");
        var body = leadBase();
        body.stage = "slot";
        body.slotIso = iso;
        post("submit", body).catch(function () {});
        /* Tapping the time IS the booking — no extra Claim click (owner,
           2026-09-22; both offers since 2026-10-06). The tapped chip shows
           the busy state. */
        b.textContent = "Booking…";
        confirmBooking();
      };
      box.appendChild(b);
    });
  }
  function confirmBooking() {
    if (!S.slot || S.booking) return;
    S.booking = true;
    var btn = $("ob-bookgo");
    btn.setAttribute("disabled", "");
    btn.innerHTML = '<span class="stack"><span>Booking your call…</span></span>';
    var body = {
      slug: C.slug || "",
      full_name: S.name,
      phone: S.phone,
      email: S.email,
      startTime: S.slot,
      pageUrl: location.href,
      tz: visitorTz(),
    };
    post("book", body)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        S.booking = false;
        if (j && j.ok) {
          S.booked = { iso: S.slot };
          watch("booked");
          showDone();
        } else {
          toast("That time was just taken — please pick another.");
          cal.loaded = false;
          showBooking(false);
        }
      })
      .catch(function () {
        S.booking = false;
        toast("Connection hiccup — please try again.");
        /* No visible Claim button — repaint the slots so the tapped chip
           loses its "Booking…" label and can be tapped again. */
        showBooking(false);
      });
  }

  /* ---------- Quick Start path (owner, INBOX 444-459): offers eyebrows under
     QS_PRICE -> short video -> terms + the real Quick Start calendar open at
     9:00 in the video. Same lead, same saving; only the calendar differs. ---------- */
  var QV = "/deck/quick-start-video/", QS_OPEN = 540;
  var QS_KEY = "ob_qs_" + (C.slug || "");
  var QCSS = "" +
"body.ob-quick{margin:0;overflow-x:clip;background:#fff}" +
".qsp{--qsoft:#5b6b68;--qline:#e3eae8;--qband:#eafaf8;--qbtn:linear-gradient(135deg,#00ccbb 0%,#00a396 100%);color:#14201e;font:16.5px/1.6 Lato,system-ui,sans-serif}" +
".qsp *{box-sizing:border-box;min-width:0}" +
".qsp h1,.qsp h2,.qsp h3{font-family:Montserrat,system-ui,sans-serif;margin:0;line-height:1.1}" +
".qs-top{background:radial-gradient(120% 90% at 50% 0%,#14534c 0%,#0e3733 55%,#0c1f1c 100%);color:#fff;padding:40px 18px 104px;text-align:center}" +
".qs-tag{display:inline-flex;align-items:center;gap:7px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.45);border-radius:99px;padding:5px 13px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;font-weight:700;margin-bottom:16px;max-width:100%;overflow-wrap:anywhere}" +
".qs-tag i{flex:none;width:6px;height:6px;border-radius:50%;background:#00ccbb}" +
".qsp .qs-top h1{font-size:clamp(25.7px,4.6vw,42px);font-weight:800;letter-spacing:-.5px;color:#fff;text-wrap:balance}" +
".qs-top h1 span{display:block}.qs-top h1 .qs-l2{white-space:nowrap}.qs-top h1 .qs-l3{overflow-wrap:anywhere}.qs-top h1 em{font-style:normal;color:#00ccbb}" +
".qsp .qs-top p{margin:18px auto 0;max-width:640px;font-size:16.5px;text-wrap:balance}" +
".qs-top mark{color:#fff;font:800 clamp(21px,3.2vw,30px)/1.5 Montserrat,system-ui,sans-serif;background:linear-gradient(transparent 62%,rgba(0,163,150,.8) 62%,rgba(0,163,150,.8) 88%,transparent 88%);padding:0 4px}" +
".qsp .qs-top p.qs-next{margin-top:14px;font-weight:700;line-height:1.35}" +
".qs-main{max-width:656px;margin:0 auto;padding:0 18px 34px}" +
".qs-video{margin-top:-72px;position:relative;background:#fff;border-radius:20px;padding:10px;box-shadow:0 24px 60px -18px rgba(10,60,55,.28),0 4px 16px rgba(10,60,55,.08)}" +
".qs-vbox{aspect-ratio:16/9;border-radius:12px;background:#fff;display:grid;place-items:center;position:relative;overflow:hidden;cursor:pointer;box-shadow:0 0 0 1px var(--qline)}" +
".qs-vbox video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#fff}.qs-vbox.on .qs-play{display:none}" +
".qs-play{width:68px;height:68px;border-radius:50%;background:var(--qbtn);display:grid;place-items:center;position:relative;box-shadow:0 4px 18px rgba(0,0,0,.35)}" +
".qs-play::after{content:\"\";border-left:20px solid #fff;border-top:12px solid transparent;border-bottom:12px solid transparent;margin-left:5px}" +
/* Slim locked bar + settings on the video (owner 01/01/2027, INBOX 468-470). */
".qs-wrap{position:relative}.qs-wrap:not(:has(+.qs-lock[hidden])) .qs-vbox{border-radius:12px 12px 0 0}" +
".qs-lock{position:relative;display:block;width:100%;min-height:26px;border:0;margin:0;padding:0 8px;border-radius:0 0 12px 12px;background:#123f3a;overflow:hidden;color:#fff;font:400 12.5px/26px Lato,system-ui,sans-serif;text-align:center;cursor:default}" +
".qs-lock i{position:absolute;left:0;top:0;bottom:0;width:0;background:#00877c}.qs-lock span{position:relative}.qs-lock.open{cursor:pointer}" +
".qs-gear{position:absolute;right:0;bottom:0;width:44px;height:44px;border:0;padding:0;background:none;cursor:pointer;z-index:2;display:grid;place-items:center}" +
".qs-gear span{width:30px;height:30px;border-radius:50%;background:rgba(10,25,23,.78);display:grid;place-items:center}.qs-gear[aria-expanded=true] span{background:#00877c}" +
".qs-menu{position:absolute;right:6px;bottom:44px;width:292px;max-width:calc(100% - 12px);background:#0f2421;border-radius:12px;padding:9px 10px 10px;z-index:3;color:#fff}" +
".qsp .qs-menu p{margin:0 0 5px;font:700 12.5px/1.4 Lato,system-ui,sans-serif;color:#b9d5d1}.qs-menu div{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}.qs-menu div.qs-langs{grid-template-columns:1fr 1fr 1.1fr;margin-bottom:8px}.qs-langs button{font-family:Arial,Helvetica,sans-serif}" +
/* Spanish / Vietnamese words in our own black box, over the English one in the picture (INBOX 468). */
".qs-vbox{container-type:inline-size}.qs-cap{box-sizing:border-box;position:absolute;z-index:1;transform:translateX(-50%);display:flex;align-items:center;justify-content:center;text-align:center;background:#000;color:#fff;border-radius:5px;padding:2px 6px;font:700 max(10.5px,1.75cqw)/1.25 Arial,Helvetica,sans-serif;text-wrap:balance;pointer-events:none}" +
".qs-menu button{min-height:44px;border:0;border-radius:8px;padding:0;background:#2e403d;color:#fff;font:700 14px Lato,system-ui,sans-serif;cursor:pointer}.qs-menu button[aria-pressed=true]{background:#00ccbb;color:#06302d}" +
".qs-hint{font-size:14.5px;font-weight:600;color:var(--qsoft);text-align:center;margin:10px 0 4px}" +
".qs-cal{margin:24px 0 0;background:#fff;border-radius:20px;padding:24px 18px;box-shadow:0 24px 60px -18px rgba(10,60,55,.28),0 4px 16px rgba(10,60,55,.08);animation:qsup .5s ease}.qsp [hidden]{display:none!important}" +
"@keyframes qsup{from{opacity:0;transform:translateY(12px)}}@media(prefers-reduced-motion:reduce){.qs-cal{animation:none}}" +
".qsp .qs-cal h2{font-size:22px}.qs-terms{list-style:none;padding:0;margin:14px 0 6px;display:grid;gap:8px;font-size:16px}" +
".qs-ads{background:var(--qband);border-radius:12px;padding:10px 12px;margin:6px 0 14px;font-size:15px}.qs-who{color:var(--qsoft);font-size:15px;margin:8px 0 14px}" +
".qs-days{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}" +
".qs-days button,.qs-times button{font:700 15px Lato,system-ui,sans-serif;border:2px solid var(--qline);background:#fff;color:#14201e;border-radius:12px;min-height:44px;cursor:pointer}" +
".qs-days button{flex:none;width:68px;padding:6px 0;line-height:1.2}.qs-days button span{display:block;font-size:13px;color:var(--qsoft);font-weight:400}" +
".qs-days button[aria-pressed=true],.qs-times button[aria-pressed=true]{background:#00ccbb;border-color:#00ccbb;color:#06302d}.qs-days button[aria-pressed=true] span{color:#06302d}" +
".qs-times{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:14px}.qs-msg{text-align:center;font-weight:600;color:var(--qsoft);padding:14px 0;margin:0}" +
".qs-go{width:100%;margin-top:16px;min-height:52px;border:0;border-radius:99px;background:var(--qbtn);color:#fff;font:800 17.5px Montserrat,system-ui,sans-serif;box-shadow:0 10px 24px -8px rgba(0,180,165,.55);cursor:pointer}.qs-go:disabled{opacity:.5;box-shadow:none;cursor:default}" +
".qs-note{font-size:13px;color:var(--qsoft);margin:8px 0 0;text-align:center}.qs-done{text-align:center;padding:20px 6px}.qsp .qs-done h3{font-size:22px;margin-bottom:6px}" +
".qsp button:focus-visible,.qs-vbox:focus-visible{outline:3px solid #ffb000;outline-offset:2px}" +
"@media(max-width:600px){.qs-top{padding:18px 12px 88px}.qs-tag{margin-bottom:10px}.qsp .qs-top h1{font-size:min(5.9vw,30px);line-height:1.18;text-wrap:wrap}.qsp .qs-top p{margin-top:8px}.qs-top mark{font-size:min(4.75vw,24px);white-space:nowrap}.qsp .qs-top p.qs-next{margin-top:10px;font-size:16px}.qs-main{padding-left:6px;padding-right:6px}.qs-video{padding:4px;border-radius:16px}.qs-cal{margin-left:6px;margin-right:6px}}";

  /* Her own area, "in Miami"; empty or a whole sentence = the plain headline. */
  function quickArea() {
    var ar = String((S.answers.zip ? S.answers.city : S.answers.area) || "").trim().replace(/\s+/g, " ").replace(/^in /i, "").replace(/[.,!]+$/, "");
    if (ar === ar.toLowerCase()) ar = ar.replace(/(^|[\s-])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); }).replace(/, ([A-Z][a-z])$/, function (m) { return m.toUpperCase(); });
    return ar && ar.length <= 40 ? ar : "";
  }
  /* A refresh during a 9-minute video must not send her back to question 1:
     kept in this browser tab only. */
  var Q = { opened: false, pos: 0 };
  function quickSave() {
    try {
      sessionStorage.setItem(QS_KEY, JSON.stringify({ l: LINK, a: S.answers, n: S.name, p: S.phone, e: S.email, o: Q.opened, t: Q.pos, b: S.booked }));
    } catch (e) {}
  }
  function quickRestore() {
    if (!NEW || BK) return false;
    try {
      var j = JSON.parse(sessionStorage.getItem(QS_KEY) || "null");
      if (!j || !j.a || !j.n || !j.p) return false;
      S.answers = j.a; S.name = j.n; S.phone = j.p; S.email = j.e || ""; S.booked = j.b || null;
      Q.opened = !!j.o; Q.pos = +j.t || 0;
      return isQuick();
    } catch (e) { return false; }
  }
  /* The four interview pages from our messages (pmu-bookings.com/…-success-
     interview), same title, video and button; here the button opens her video
     page instead of the Discovery calendar. Her link + "&i=tonni". */
  var IVS = {
    tonni: ["HOW TONNI WENT FROM $3K/MO TO $12K/MO WORKING JUST 3 DAYS A WEEK IN LESS THAN 4 MONTHS", "a44z0jjBU74"],
    maryam: ["From $6K to Over $20K/Month: What Maryam Did That Changed Her Business Forever", "-anXBo2pPpU"],
    lisa: ["$25,238 In Cash Collected With Us In Less Than 30 Days!", "MW7zuX3eS8k"],
    kelly: ["From 1-2 Clients Per Week To Fully Booked 2 Months In Advance!", "adG8eiQWl84"]
  };
  function showInterview(v) {
    window.scrollTo(0, 0);
    root.innerHTML = "<style>.qiv{font-family:Montserrat,system-ui,sans-serif;font-weight:600;text-align:center;color:#111}" +
      ".qiv h1{margin:0;padding:24px 12px 32px;background:#00ccbb;color:#fff;font:600 19px/1.3 Montserrat,system-ui,sans-serif;text-shadow:1px 1px 2px rgba(0,0,0,.35);box-shadow:0 1px 4px rgba(0,0,0,.5)}" +
      ".qiv main{max-width:900px;margin:0 auto;padding:40px 10px 20px;box-sizing:border-box}.qiv iframe{display:block;width:100%;aspect-ratio:16/9;border:0;background:#000}" +
      ".qiv a{display:block;max-width:560px;margin:40px auto 0;padding:24px 20px;box-sizing:border-box;border:3px solid #8fe6de;border-radius:60px;background:#00ccbb;color:#fff;font-size:19px;line-height:1.3;text-decoration:none;box-shadow:0 2px 6px rgba(0,0,0,.5)}" +
      ".qiv footer{border-top:1px solid #999;padding:28px 12px 40px;font-size:14px}.qiv footer b{display:block;font-size:21px;margin-bottom:10px}" +
      "@media(min-width:800px){.qiv h1{font-size:32px}.qiv a{font-size:24px}}</style>" +
      '<div class="qiv"><h1>' + esc(v[0]) + '</h1><main><iframe src="https://www.youtube.com/embed/' + v[1] + '?autoplay=1&rel=0&controls=1&mute=1" title="Interview" allow="autoplay; fullscreen; encrypted-media" allowfullscreen></iframe>' +
      '<a href="' + esc(location.pathname + "?qs=" + LINK) + '">👉 Book A Call With Our Booking Generation Team</a></main>' +
      '<footer><img src="' + IMG.logo + '" alt="" width="80"><b>PMU Bookings On Demand</b>© All Rights Reserved</footer></div>';
  }
  /* Opened from her own link: a refresh keeps her place. A link that is not
     good any more opens the normal page. */
  function openLink(again) {
    /* The page with booking inside the form (/ppa): straight to picking a time. */
    if (BK) S.phase = "booking"; else S.phase = "quick";
    if (BK && !again) { render('<p class="bk-p">Opening your call times…</p>', false); goBox(); }
    else if (!again) root.innerHTML = '<p style="font:16px Lato,system-ui,sans-serif;text-align:center;padding:40px 16px;color:#5b6b68">Opening your video…</p>';
    fetch(api("own-link") + "?slug=" + encodeURIComponent(C.slug || "") + "&t=" + encodeURIComponent(LINK))
      .then(function (r) { return r.json(); })
      .catch(function () { return null; })
      .then(function (j) {
        if (!j || !j.ok) {
          // A just-saved link or a short hiccup: one more look before giving up.
          if (!again) setTimeout(function () { openLink(true); }, 1500); else location.replace(location.pathname);
          return;
        }
        var iv = params.get("i") || "";
        if (Object.prototype.hasOwnProperty.call(IVS, iv)) return showInterview(IVS[iv]);
        S.name = j.first || "";
        try {
          var k = JSON.parse(sessionStorage.getItem(QS_KEY) || "null");
          if (k && k.l === LINK) { Q.opened = !!k.o; Q.pos = +k.t || 0; S.booked = k.b || null; }
        } catch (e) {}
        if (BK) { if (S.booked) { S.booked.demo = true; showDone(); } else { showPick(); goBox(); } return; }
        showQuick(true);
      });
  }
  function goBox() {
    var b = $("np-check");
    if (b) window.scrollTo(0, window.scrollY + b.getBoundingClientRect().top);
  }
  function quickWhen(iso) {
    var d = new Date(iso);
    return WD[d.getDay()] + " " + (d.getMonth() + 1) + "/" + d.getDate() + " at " + slotLabel(iso);
  }
  function showQuick(restored) {
    S.phase = "quick";
    S.slot = null; S.dayIdx = 0;
    cal = { days: [], loaded: false, loading: false, error: false, quick: true };
    var st = document.createElement("style");
    st.textContent = QCSS;
    document.head.appendChild(st);
    document.body.classList.add("ob-quick");
    var f = firstName(), ar = quickArea();
    root.innerHTML = '<div class="qsp"><header class="qs-top"><span class="qs-tag"><i></i>Good news' + (f ? ", " + esc(f) : "") + "</span>" +
      '<h1>You\'re a fit for our <span class="qs-l2"><em>pay-per-appointment</em> program</span>' + (ar ? '<span class="qs-l3">in ' + esc(ar) + "</span>" : "") + "</h1>" +
      "<p><mark>You only pay us after you get paid</mark></p>" +
      '<p class="qs-next">👇 Next step: watch this short video (9 min) to book your call with us</p></header>' +
      '<main class="qs-main"><div class="qs-video"><div class="qs-wrap"><div class="qs-vbox" id="qs-vbox" role="button" tabindex="0" aria-label="Play video">' +
      '<video id="qs-vid" src="' + QV + 'quick-start-v12.mp4" poster="' + QV + 'poster-v11.jpg" preload="metadata" playsinline></video>' +
      '<div class="qs-play" aria-hidden="true"></div><div class="qs-cap" id="qs-cap" hidden></div></div>' +
      '<button type="button" class="qs-gear" id="qs-gear" aria-label="Video settings" aria-expanded="false"><span><svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6a.5.5 0 0 0 .1-.7l-2-3.4a.5.5 0 0 0-.6-.2l-2.5 1a7.3 7.3 0 0 0-1.7-1l-.4-2.6a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0-.5.5L9 5.1a7.3 7.3 0 0 0-1.7 1l-2.5-1a.5.5 0 0 0-.6.2l-2 3.4a.5.5 0 0 0 .1.7L4.5 11a7.6 7.6 0 0 0 0 2l-2.1 1.6a.5.5 0 0 0-.1.7l2 3.4c.1.2.4.3.6.2l2.5-1a7.3 7.3 0 0 0 1.7 1l.4 2.6c0 .3.2.5.5.5h4c.3 0 .5-.2.5-.5l.4-2.6a7.3 7.3 0 0 0 1.7-1l2.5 1c.2.1.5 0 .6-.2l2-3.4a.5.5 0 0 0-.1-.7L19.4 13zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg></span></button>' +
      '<div class="qs-menu" id="qs-menu" hidden><p>Captions</p><div class="qs-langs" role="group" aria-label="Captions">' + [["en", "English"], ["es", "Español"], ["vi", "Tiếng Việt"]].map(function (l) {
        return '<button type="button" lang="' + l[0] + '" data-l="' + l[0] + '" aria-pressed="' + (l[0] === "en") + '">' + l[1] + "</button>";
      }).join("") + '</div><p>Speed</p><div role="group" aria-label="Video speed">' + [1, 1.25, 1.5, 2].map(function (r) {
        return '<button type="button" data-r="' + r + '" aria-pressed="' + (r === 1) + '">' + r + "x</button>";
      }).join("") + "</div></div></div>" +
      '<button type="button" class="qs-lock" id="qs-lock" aria-disabled="true"><i id="qs-fill"></i><span id="qs-left"></span></button>' +
      '<p class="qs-hint" id="qs-hint" hidden></p></div>' +
      '<div class="qs-cal" id="qs-cal" hidden><div id="qs-pick"><h2>Book your Quick Start Call</h2><ul class="qs-terms">' +
      "<li>✅ $0 upfront and no monthly fee</li>" +
      "<li>✅ We run your ads, follow up with every lead, and book them on your calendar</li>" +
      "<li>✅ The new client pays a $50 deposit when she books. That goes to us</li>" +
      "<li>✅ You pay $65 only after she shows up for her first treatment. No show = you pay nothing</li>" +
      "<li>✅ Her second treatment and all upsells are 100% yours</li></ul>" +
      '<p class="qs-ads">For the ads, we recommend $20 a day. You only pay us after you get paid 🙌</p>' +
      '<div class="qs-who">About 30 minutes on Zoom with our client success coach. We set up your account together.</div>' +
      '<div class="qs-days" id="qs-days" role="group" aria-label="Pick a day"></div><div class="qs-times" id="qs-times" role="group" aria-label="Pick a time"></div><div id="qs-state"></div>' +
      '<button type="button" class="qs-go" id="qs-go" disabled>Pick a time</button><p class="qs-note">All times shown in your local timezone</p></div>' +
      '<div class="qs-done" id="qs-done" hidden><h3>You\'re booked!</h3><p id="qs-when"></p></div></div></main>' +
      '<div class="obtoast" id="ob-toast"></div></div>';
    window.scrollTo(0, 0);

    var vid = $("qs-vid"), box = $("qs-vbox"), lastSave = 0, played = false;
    watch("video");
    watchSec = Math.floor(Q.pos);
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") watchAt(Q.pos, true); });
    window.addEventListener("pagehide", function () { watchAt(Q.pos, true); });
    /* The bar fills up to 9:00 of the VIDEO, so a faster speed gets there sooner. */
    function lockBar() {
      var open = !$("qs-cal").hidden, left = Math.max(1, Math.round((QS_OPEN - Q.pos) / 60));
      $("qs-fill").style.width = (open ? 100 : Math.min(100, Q.pos / QS_OPEN * 100)) + "%";
      var t = open ? "<b>📅 Pick my call time</b> 👇" : "<b>🔒 Pick my call time</b> · opens in " + left + " min";
      if ($("qs-left").getAttribute("data-t") !== t) { $("qs-left").setAttribute("data-t", t); $("qs-left").innerHTML = t; }
      $("qs-lock").classList.toggle("open", open);
      $("qs-lock").setAttribute("aria-disabled", String(!open));
      $("qs-lock").hidden = !!S.booked;
    }
    $("qs-lock").onclick = function () {
      if (!$("qs-cal").hidden) $("qs-cal").scrollIntoView({ behavior: "smooth", block: "start" });
    };
    function menu(show) { $("qs-menu").hidden = !show; $("qs-gear").setAttribute("aria-expanded", String(show)); }
    $("qs-gear").onclick = function () { menu($("qs-menu").hidden); };
    var rate = 1;
    $("qs-menu").addEventListener("click", function (e) {
      var l = e.target.closest("[data-l]");
      if (l) { setLang(l.getAttribute("data-l")); return menu(false); }
      var b = e.target.closest("[data-r]");
      if (!b) return;
      rate = +b.getAttribute("data-r");
      vid.defaultPlaybackRate = vid.playbackRate = rate;
      $("qs-menu").querySelectorAll("[data-r]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      menu(false);
    });
    /* The English words are part of the video picture. CAP.box says where they
       are at every moment (measured from the video, in parts of its width), so
       our box always covers them and grows up, never down. If the file does
       not load, the English captions simply stay. */
    var CAP = null, lang = "en", capBox = -1, capCue = -1;
    function at(list, t, key) {
      var a = 0, z = list.length - 1;
      while (a < z) { var m = (a + z + 1) >> 1; if (key(list[m]) <= t) a = m; else z = m - 1; }
      return a;
    }
    function paintCap(t) {
      var el = $("qs-cap");
      if (lang === "en" || !CAP || !CAP[lang]) { el.hidden = true; return; }
      var i = at(CAP.box, t + 0.01, function (x) { return x[0]; }), c = at(CAP.start, t + 0.01, function (x) { return x; });
      if (!el.hidden && i === capBox && c === capCue) return;
      capBox = i; capCue = c;
      var b = CAP.box[i], mid = (b[1] + b[2]) / 2, w = b[2] - b[1];
      el.hidden = false;
      el.textContent = CAP[lang][c];
      el.lang = lang;
      el.style.left = mid / 19.2 + "%";
      el.style.bottom = (1080 - b[4]) / 10.8 + "%";
      el.style.minWidth = w / 19.2 + "%";
      el.style.minHeight = (b[4] - b[3]) / 10.8 + "%";
      el.style.width = "max-content";
      /* Stay clear of his face on the left. */
      el.style.maxWidth = Math.max(w, Math.min(2 * (mid - 270), 2 * (1900 - mid), 1200)) / 19.2 + "%";
      /* Two lines leave empty black on both sides: pull the box in to the words. */
      var r = document.createRange();
      r.selectNodeContents(el);
      el.style.width = Math.ceil(r.getBoundingClientRect().width) + 14 + "px";
    }
    function setLang(l) {
      lang = l;
      capBox = capCue = -1;
      $("qs-menu").querySelectorAll("[data-l]").forEach(function (x) { x.setAttribute("aria-pressed", String(x.getAttribute("data-l") === l)); });
      if (l === "en" || CAP) return paintCap(vid.currentTime);
      fetch(QV + "captions-v12.json").then(function (r) { if (!r.ok) throw 0; return r.json(); })
        .then(function (j) { CAP = j; paintCap(vid.currentTime); })
        .catch(function () { if (lang !== "en") setLang("en"); });
    }
    (function tick() {
      if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback(function (n, m) { if (lang !== "en") paintCap(m.mediaTime); tick(); });
      else requestAnimationFrame(function () { if (lang !== "en") paintCap(vid.currentTime); tick(); });
    })();
    function openCal() {
      if (!$("qs-cal").hidden) return;
      $("qs-cal").hidden = false;
      lockBar();
      Q.opened = true;
      quickSave();
      if (S.booked) quickDone(); else paintQuick();
    }
    vid.addEventListener("timeupdate", function () {
      if (!vid.duration) return;
      if (vid.currentTime >= QS_OPEN) openCal();
      Q.pos = vid.currentTime;
      lockBar();
      watchAt(Q.pos, Q.pos >= QS_OPEN && watchSec < QS_OPEN);
      if (Math.abs(Q.pos - lastSave) > 5) { lastSave = Q.pos; quickSave(); }
    });
    vid.addEventListener("ended", openCal);
    vid.addEventListener("play", function () { if (vid.playbackRate !== rate) vid.playbackRate = rate; if (!played) { played = true; watch("play"); } box.classList.add("on"); box.setAttribute("aria-label", "Pause video"); });
    vid.addEventListener("pause", function () { watchAt(Q.pos, true); box.classList.remove("on"); box.setAttribute("aria-label", "Play video"); });
    vid.addEventListener("error", function () { $("qs-hint").hidden = false; $("qs-hint").textContent = "The video did not load. Please refresh the page."; });
    if (Q.pos > 1) vid.addEventListener("loadedmetadata", function () { if (Q.pos < vid.duration - 1) vid.currentTime = Q.pos; }, { once: true });
    function play() { if (!$("qs-menu").hidden) return menu(false); if (vid.paused) { var p = vid.play(); if (p && p.catch) p.catch(function () {}); } else vid.pause(); }
    box.addEventListener("click", play);
    box.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); play(); } });
    $("qs-go").onclick = bookQuick;

    quickSave();
    /* The phone's Back button returns to the survey instead of leaving the site. */
    if (!LINK && (!restored || !(history.state && history.state.obqs))) { try { history.pushState({ obqs: 1 }, ""); } catch (e) {} }
    if (!LINK) window.addEventListener("popstate", function () {
      try { sessionStorage.removeItem(QS_KEY); } catch (e) {}
      location.reload();
    });
    lockBar();
    if (Q.opened || S.booked) openCal();
    if (!S.booked) loadSlots(paintQuick);
  }
  function paintQuick() {
    var days = $("qs-days"), times = $("qs-times"), state = $("qs-state"), go = $("qs-go");
    if (!days || S.booked) return;
    days.innerHTML = times.innerHTML = state.innerHTML = "";
    if (!cal.loaded) {
      state.innerHTML = cal.error
        ? '<p class="qs-msg">Couldn’t load available times. <button type="button" class="backlink" id="qs-retry">Try again</button></p>'
        : '<p class="qs-msg">Loading open times…</p>';
      if (cal.error) $("qs-retry").onclick = function () { cal.error = false; loadSlots(paintQuick); paintQuick(); };
    } else if (!cal.days.length) {
      state.innerHTML = '<p class="qs-msg">No open times right now — please check back soon.</p>';
    } else {
      if (S.dayIdx >= cal.days.length) S.dayIdx = 0;
      cal.days.forEach(function (d, i) {
        var p = d.date.split("-"), b = document.createElement("button");
        b.type = "button";
        b.setAttribute("aria-pressed", i === S.dayIdx);
        b.innerHTML = dayParts(d.date).dw + "<span>" + +p[1] + "/" + +p[2] + "</span>";
        b.onclick = function () { if (S.booking) return; var x = days.scrollLeft; S.dayIdx = i; S.slot = null; paintQuick(); days.scrollLeft = x; };
        days.appendChild(b);
      });
      cal.days[S.dayIdx].slots.forEach(function (iso) {
        var b = document.createElement("button");
        b.type = "button";
        b.setAttribute("aria-pressed", S.slot === iso);
        b.textContent = slotLabel(iso);
        b.onclick = function () {
          if (S.booking) return;
          var x = days.scrollLeft;
          S.slot = iso;
          if (!LINK) {
            var body = leadBase();
            body.stage = "slot";
            body.slotIso = iso;
            post("submit", body).catch(function () {});
          }
          paintQuick();
          days.scrollLeft = x;
        };
        times.appendChild(b);
      });
    }
    go.disabled = !S.slot || S.booking;
    go.textContent = S.booking ? "Booking your call…" : S.slot ? "Book " + quickWhen(S.slot) : "Pick a time";
  }
  function bookQuick() {
    if (!S.slot || S.booking) return;
    S.booking = true;
    paintQuick();
    post("book", { slug: C.slug || "", call: "quick", ownLink: LINK, full_name: S.name, phone: S.phone, email: S.email, startTime: S.slot, pageUrl: location.href, tz: visitorTz() })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        S.booking = false;
        if (j && j.ok) { S.booked = { iso: S.slot }; watch("booked"); quickSave(); quickDone(); return; }
        toast("That time was just taken — please pick another.");
        S.slot = null;
        cal.loaded = false;
        loadSlots(paintQuick);
        paintQuick();
      })
      .catch(function () { S.booking = false; toast("Connection hiccup — please try again."); paintQuick(); });
  }
  function quickDone() {
    $("qs-pick").hidden = true;
    $("qs-lock").hidden = true;
    $("qs-done").hidden = false;
    $("qs-when").textContent = "Your Quick Start Call is " + quickWhen(S.booked.iso) + ". You'll get a text and an email with the Zoom link.";
  }

  /* ---------- done phase ---------- */
  function fmtWhen(iso) {
    var d = new Date(iso);
    return WD[d.getDay()] + ", " + MO[d.getMonth()] + " " + d.getDate() + " at " + slotLabel(iso);
  }
  /* What she puts in her own calendar: title, minutes, words. */
  function callInfo() {
    return S.booked.demo
      ? ["Demo Call — PMU Bookings On Demand", CALL_MIN, CALL_MIN + "-minute demo call on Zoom. You will get a text and an email with the Zoom link."]
      : ["Discovery Call — PMU Bookings On Demand", 15, "15-minute discovery call with Nicolas (CEO). We will text you to confirm."];
  }
  function gcalLink() {
    var st = new Date(S.booked.iso), ci = callInfo();
    var en = new Date(st.getTime() + ci[1] * 60000);
    function z(x) { return x.toISOString().replace(/[-:]|\.\d{3}/g, ""); }
    return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" +
      encodeURIComponent(ci[0]) +
      "&dates=" + z(st) + "/" + z(en) +
      "&details=" + encodeURIComponent(ci[2]);
  }
  function icsHref() {
    var st = new Date(S.booked.iso), ci = callInfo();
    var en = new Date(st.getTime() + ci[1] * 60000);
    function z(x) { return x.toISOString().replace(/[-:]|\.\d{3}/g, ""); }
    var ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//PMU Bookings On Demand//EN\r\nBEGIN:VEVENT\r\nUID:" +
      Date.now() + "@pmu-bookings.com\r\nDTSTAMP:" + z(new Date()) + "\r\nDTSTART:" + z(st) + "\r\nDTEND:" + z(en) +
      "\r\nSUMMARY:" + ci[0] + "\r\nDESCRIPTION:" + ci[2] + "\r\nEND:VEVENT\r\nEND:VCALENDAR";
    return "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
  }
  function showDone() {
    S.phase = "done";
    clearInterval(S.holdTimer);
    document.body.classList.add("ob-done");
    var h = '<div class="donewrap">';
    /* Same order and words as the original funnel's thank-you page
       (pmu-bookings.com thank-you step, owner 11/08/2026). */
    h += '<div class="tybanner">Watch The Video Below OR You Won\'t Be Able To Attend The Call.</div>';
    h += vidCardHTML(INTRO_VIDEO.id, INTRO_VIDEO.thumb, "Nicolas").replace('class="vidcard"', 'class="vidcard donevid"');
    h += '<div class="warnbox"><b>WARNING:</b> Time is our highest standard. We don’t reschedule, and we partner only with those who honor commitment.</div>';
    h += '<div class="tyh">Add The Call To Your Calendar By Clicking Below</div>';
    h += '<div class="calbtns"><a class="calbtn g" href="' + gcalLink() + '" target="_blank" rel="noopener">📅 Add to Google Calendar</a><a class="calbtn a" href="' + icsHref() + '" download="' + (S.booked.demo ? "demo" : "discovery") + '-call.ics"> Add to Apple Calendar</a></div>';
    h += '<p class="tyor">OR check your email and click "I know the sender" in your event email we just sent you!</p>';
    h += '<img class="tyimg" src="/b2b/know-sender.webp" alt="Press the I know the sender button in the calendar invite email" loading="lazy">';
    h += '<div class="howcall"><h3 style="text-align:center;font-size:19px">How The Call Will Work:</h3>';
    h += '<div class="hc"><span class="n">1</span><div>We will text you a message via cell phone to confirm the call.</div></div>';
    h += '<div class="hc"><span class="n">2</span><div>Be at your desk or in a quiet place or we will politely end the call.</div></div>';
    h += '<div class="hc"><span class="n">3</span><div>Watch the interview below showing how we helped Martha double her income in 30 days — and within 7 months she became fully booked 3 months in advance.' + vidCardHTML(VIDEOS[0].id, VIDEOS[0].thumb, VIDEOS[0].cap) + '</div></div></div>';
    h += "</div>";
    render(h, false);
    /* The bottom "check availability" band makes no sense once the call is
       booked (owner, 2026-09-23) — swap it for a booked-state message that
       points back up to the confirmation details. */
    var fc = root.querySelector(".finalcta");
    if (fc) {
      fc.innerHTML = "<h2>You’re all set — your call is booked ✅</h2>" +
        "<p>Add it to your calendar and watch the short video above so you’re ready.</p>" +
        '<a class="cta2" href="#boxanchor" id="ob-donecta">See My Booking Details<small>date, time &amp; calendar links</small></a>';
      var dc = document.getElementById("ob-donecta");
      if (dc) dc.addEventListener("click", function (e) { e.preventDefault(); toBox(); });
    }
    window.scrollTo(0, 0);
  }

  /* ---------- real Wistia players for the interview grid (owner 11/09/2026):
     the iframe is inserted when a card comes within 300px of the viewport,
     so Wistia's own moving preview shows without loading 13 players at once.
     The still image stays underneath until the player paints. ---------- */
  (function () {
    function arm(card) {
      var id = card.getAttribute("data-wid");
      if (!id) return;
      card.removeAttribute("data-wid");
      var f = document.createElement("iframe");
      f.src = "https://fast.wistia.net/embed/iframe/" + id + "?videoFoam=true";
      f.title = "Interview"; f.setAttribute("allow", "autoplay; fullscreen"); f.setAttribute("allowtransparency", "true"); f.setAttribute("allowfullscreen", "");
      f.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0";
      card.style.aspectRatio = "16/9";
      card.appendChild(f);
      card.classList.add("ready");
    }
    var cards = root.querySelectorAll(".vidcard.wlazy[data-wid]");
    if (!("IntersectionObserver" in window)) { cards.forEach(arm); return; }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { io.unobserve(en.target); arm(en.target); } });
    }, { rootMargin: "300px 0px" });
    cards.forEach(function (c) { io.observe(c); });
  })();

  /* ---------- Wistia click-to-play (event delegation covers cards
     rendered later, e.g. on the confirmation step) ---------- */
  root.addEventListener("click", function (e) {
    var card = e.target && e.target.closest ? e.target.closest(".vidcard[data-wid]") : null;
    if (!card) return;
    var id = card.getAttribute("data-wid");
    card.removeAttribute("data-wid");
    card.innerHTML = '<iframe src="https://fast.wistia.net/embed/iframe/' + esc(id) +
      '?autoPlay=true&videoFoam=true&playbar=false" title="Video" allow="autoplay; fullscreen" allowtransparency="true" allowfullscreen></iframe>';
  });

  /* ---------- sticky CTA / final CTA ---------- */
  var sticky = $("ob-sticky");
  var boxEl = $("obox");
  function updSticky() {
    if (!sticky || !boxEl) return;
    var r = boxEl.getBoundingClientRect();
    /* Owner 11/09/2026: show the floating button earlier — as soon as the
       bottom of the box passes the middle of the screen, not only once the
       whole box has scrolled away — so nobody misses it. */
    var out = r.bottom < window.innerHeight * 0.55 || r.top > window.innerHeight;
    sticky.classList.toggle("show", out && S.phase !== "done");
  }
  window.addEventListener("scroll", updSticky, { passive: true });
  window.addEventListener("resize", updSticky);
  function toBox() {
    var smooth = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    $(NP && S.phase !== "done" ? "np-check" : "boxanchor").scrollIntoView({ behavior: smooth ? "smooth" : "auto" });
  }
  $("ob-stickybtn").onclick = toBox;
  $("ob-finalbtn").addEventListener("click", function (e) { e.preventDefault(); toBox(); });

  if (NP) root.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest(".np a.n-cta,.np button.n-im") : null;
    if (!t) return;
    if (t.tagName === "A") { e.preventDefault(); return toBox(); }
    var f = document.createElement("iframe");
    f.src = "https://fast.wistia.net/embed/iframe/" + t.getAttribute("data-nid") + "?autoPlay=true&videoFoam=true";
    f.title = "Interview"; f.setAttribute("allow", "autoplay; fullscreen"); f.setAttribute("allowfullscreen", "");
    var box = document.createElement("div");
    box.className = "n-im"; box.style.aspectRatio = "16/9"; box.appendChild(f);
    t.parentNode.replaceChild(box, t);
  });

  /* ---------- visit beacon (one per visitor per day, same as B2C) ---------- */
  var VID = "";
  try {
    VID = localStorage.getItem("ob_vid") || "";
    if (!VID) {
      VID = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : "v-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
      localStorage.setItem("ob_vid", VID);
      if (LINK) localStorage.setItem("ob_link", "1"); // a new device on her link is not a new visitor
    }
    if (LINK) noCount = localStorage.getItem("ob_link") === "1";
    else localStorage.removeItem("ob_link");
    var day = new Date().toISOString().slice(0, 10);
    var hitKey = "ob_hit_" + (C.slug || "") + "_" + day;
    if (!LINK && !sessionStorage.getItem(hitKey)) {
      sessionStorage.setItem(hitKey, "1");
      post("hit", { slug: C.slug || "", visitorId: VID, experimentId: C.experimentId || "", variantKey: C.variantKey || "" }).catch(function () {});
    }
  } catch (e) {}
  watch("view");

  /* ---------- boot ---------- */
  if ("scrollRestoration" in history) { try { history.scrollRestoration = "manual"; } catch (e) {} }
  window.scrollTo(0, 0);
  /* ?obpreview=done renders the booked screen with sample data, so the
     owner can review it without booking a real call (11/08/2026). */
  if (params.get("obpreview") === "done") {
    var pv = new Date(); pv.setDate(pv.getDate() + 1); pv.setHours(10, 0, 0, 0);
    S.name = "Preview"; S.area = "your area"; S.email = "you@example.com"; S.booked = { iso: pv.toISOString() };
    showDone();
  } else if (LINK) openLink();
  else if (quickRestore()) showQuick(true);
  else showStep(false);
  /* Warm the calendar during the survey — by the time the visitor reaches
     the booking step, availability is already in memory. */
  setTimeout(function () { if (S.phase !== "quick" && !cal.loaded && !cal.loading) loadSlots(null); }, 2500);
})();
