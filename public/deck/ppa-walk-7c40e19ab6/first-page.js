/* DEMO COPY of the first funnel page (owner walk-through, INBOX 444, 01/01/2027).
   Fixed copy of the look and the survey. All sending, booking, counting and
   tracking code is removed, and index.html also blocks every outgoing request
   (connect-src 'none'). Two questions are added so the price can be known. */
(function () {
  "use strict";
  var C = {};
  var PRICE_LINE = 500; /* under this + offers eyebrows = pay-per-appointment page */

  /* ---------- assets (agency media library + Wistia thumbnails) ---------- */
  var IMG = {
    logo: "img/logo.webp",
    hero: "img/hero.webp",
    stars: "img/stars.webp",
    res1: "img/res1.webp",
    res2: "img/res2.webp",
    res3: "img/res3.webp",
    badge: "img/badge.webp",
    founder: "img/founder.webp",
    /* Owner photo for the booking card (2026-10-23), hosted with the engine. */
    avatar: "img/avatar.jpg",
  };
  /* Real interview videos (Wistia), surfaced pre-booking — on the original
     funnel these sit on the thank-you page where they can't convert. */
  var VIDEOS = [
    { id: "b5fi6btwv8", head: "Income doubled in 30 days — fully booked 3 months ahead", mins: 17, thumb: "img/b5fi6btwv8.jpg", cap: "Interview — Martha, Faces By Design", quote: "“I doubled my income in 30 days, and within 7 months I became fully booked 3 months in advance.”", who: "Martha Jones — Faces By Design", loc: "Whipple, OH, USA" },
    { id: "rgs4u6l8d5", head: "Over six figures a month — without posting on social media", mins: 7, thumb: "img/rgs4u6l8d5.jpg", cap: "Interview — Lisa Bee, A Natural Beautie", quote: "“I’m making over six figures a month now, and I don’t even have to post consistently on social media!”", who: "Lisa Bee — A Natural Beautie", loc: "Atlanta, GA, USA" },
    { id: "1dfxla3d8c", head: "60+ bookings in under 90 days", mins: 14, thumb: "img/1dfxla3d8c.jpg", cap: "Interview — Erin, Bombshell Beauty & Lash Bar", quote: "“I hit over 60 bookings in less than 90 days — it completely changed the game for my business.”", who: "Erin Heidecke — Bombshell Beauty & Lash Bar", loc: "Grayslake, IL, USA" },
    { id: "gxdwoxhndt", head: "From $3k to $12k a month in 4 months", mins: 20, thumb: "img/gxdwoxhndt.jpg", cap: "Interview — Tonni, Timeless Beauty's", quote: "“In just 4 months, I went from making $3k a month to $12k! The strategies were a game-changer.”", who: "Tonni Petty — Timeless Beauty's", loc: "Puyallup, WA, USA" },
    { id: "0hptjpbu24", head: "Tripled her clients", mins: 12, thumb: "img/0hptjpbu24.jpg", cap: "Interview — Teri, Brow Botanical", quote: "“I’ve literally tripled my clients. It’s been the best decision for my business!”", who: "Teri Foulds — Brow Botanical", loc: "Midland, TX, USA" },
    { id: "0coykd6lw2", head: "3X her bookings with one system", mins: 18, thumb: "img/0coykd6lw2.jpg", cap: "Interview — Nahid, Shihan Day Spa", quote: "“The strategy they gave me helped me 3X my bookings. I finally have a system that actually works!”", who: "Nahid Farzinzad — Shihan Day Spa", loc: "Avon, CT, USA" },
  ];
  /* Booked screen only (owner 11/09/2026): Martha already plays inside step 3,
     so her grid card is hidden there and these seven more interviews from the
     original thank-you page are shown instead. Ids + thumbnails verified via
     Wistia oEmbed; two YouTube-import videos on that page (Deyonne, Elena)
     could not be told apart, so they are left out. */
  var VIDEOS_MORE = [
    { id: "4c9y30nhpo", head: "Leads arrive excited and ready to book", mins: 7, thumb: "img/4c9y30nhpo.jpg", cap: "Interview — Tracey, Fine Arts Permanent Cosmetics", quote: "“They make the leads excited, they are more than just a marketing company.”", who: "Tracey Collett — Fine Arts Permanent Cosmetics, LLC", loc: "Chandler, AZ, USA" },
    { id: "cyxu36m8sh", head: "Clients respond better than ever", mins: 9, thumb: "img/cyxu36m8sh.jpg", cap: "Interview — Maryam, Eye Select Beauty", quote: "“The training on how to talk to clients has been a game-changer! I feel so much more confident now, my clients are responding better than ever.”", who: "Maryam Thomas — Eye Select Beauty LLC", loc: "Scottsdale, AZ, USA" },
    { id: "cpcevkx0eh", head: "Fully booked 2 months in advance", mins: 19, thumb: "img/cpcevkx0eh.jpg", cap: "Interview — Kelly, Sage Chevelle Beauty", quote: "“I’m now fully booked out two months in advance! PMU Bookings On Demand completely changed the game for me.”", who: "Kelly Giacalone — Sage Chevelle Beauty By Kelly", loc: "San Diego, CA, USA" },
    { id: "nll8940dea", head: "A business that runs easy — time for family", mins: 10, thumb: "img/nll8940dea.jpg", cap: "Interview — Jenna, It Girl Ink IV", quote: "“Thank you for making my business easy to run, spend time with my family and not worry about having clients.”", who: "Jenna Chaco — It Girl Ink IV", loc: "Henderson, NV, USA" },
    { id: "qmurqsncly", head: "Booked out 2 months straight", mins: 21, thumb: "img/qmurqsncly.jpg", cap: "Interview — Tanisa, Nakkid Skinn Studio", quote: "“I never imagined I’d be booked out for 2 months straight. PMU Bookings On Demand gave me a predictable system that keeps my calendar full!”", who: "Tanisa Moss — Nakkid Skinn Studio", loc: "Marietta, GA, USA" },
    { id: "bj1741zvza", head: "3X her business with a system to scale", mins: 14, thumb: "img/bj1741zvza.jpg", cap: "Interview — Porscha, Alluring PMU & Aesthetics", quote: "“I was able to 3X my business and couldn’t do it alone, they have a system to scale, thank you!”", who: "Porscha Anthony — Alluring PMU & Aesthetics", loc: "Orange Park, FL, USA" },
    { id: "jxhlqg7294", head: "From $1,500 to $9,500 a month in 3 months", mins: 21, thumb: "img/jxhlqg7294.jpg", cap: "Interview — Dulce, Brows Glow Up PMU", quote: "“I went from $1,500 a month to $9,500 in just 3 months. Now my husband and I are buying a new house!”", who: "Dulce Rojas — Brows Glow Up PMU", loc: "San Antonio, TX, USA" },
  ];


  var PPS = C.variant === "pps";
  var STD_FUNNEL = "#";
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
".ob-body{padding:22px 26px 26px;position:relative}" +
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
".truststrip{padding:34px 20px 30px;text-align:center}" +
".truststrip .stars{width:150px;margin:0 auto 8px}" +
/* Owner 01/01/2027: only the survey on this page — results, videos, reviews, guarantee, founder and the last button are hidden on every step. A small legal line stays. */
"#onebox-root>section{display:none!important}#onebox-root .truststrip{padding-bottom:14px}#onebox-root .obfooter{padding:10px 16px 18px;font-size:12px;border:0;background:none}#onebox-root .obfooter .fl{display:none}#onebox-root .obfooter>div{margin-top:4px!important}" +
"@media(max-width:600px){#onebox-root .truststrip{padding-left:8px;padding-right:8px}#onebox-root .truststrip p{white-space:nowrap;font-size:min(3.95vw,16px)}}" +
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
   "Check My Area" in one screen without crowding. */
".ob-head{display:none}.ob-body{padding-top:26px}@media (max-width:520px){.ob-body{padding-top:24px}}" +
".hero .onlyfor{margin-bottom:16px}.hero .sub{margin-top:18px}.hero .sub small{margin-top:10px}.q-title{margin-bottom:8px}");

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

  var page = "" +
    /* PPS: no white logo band — the hero opens the page and the logo still
       lives in the footer; saves a full band of scrolling on phones. */
    (PPS ? "" : '<div class="topbar"><img src="' + IMG.logo + '" alt="PMU Bookings On Demand logo"><span class="wordmark">PMU Bookings On Demand</span></div>') +
    '<header class="hero">' + (PPS ? "" : '<div class="onlyfor"><i></i>Only for permanent makeup artists</div>') + '<h1>' + HEADLINE + '</h1>' +
    '<p class="sub">' + SUB + (T.heroSmall ? '<small>' + T.heroSmall + '</small>' : '') + '</p></header>' +
    '<div class="boxwrap" id="boxanchor"><div class="obox" id="obox">' +
    '<div class="ob-head"><div class="ob-progress"><div class="ob-track"><div class="ob-fill" id="obfill"></div></div><div class="ob-steplabel" id="obstep">Step 1</div></div></div>' +
    '<div class="ob-body"><div class="slide" id="obslide"></div></div>' +
    "</div></div>" +
    '<div class="truststrip"><img class="stars" src="' + IMG.stars + '" alt="5 star rating"><p>Rated 5.0 by over 300 PMU artists across the USA</p></div>' +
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
    '<div style="margin-top:10px"><b>Demo page.</b> Nothing you type here is sent or saved.</div>' +
    '<div class="flinks"><a href="#" onclick="return false">Terms &amp; Conditions</a><span>|</span><a href="#" onclick="return false">Privacy Policy</a></div></footer>' +
    '<div class="sticky-cta" id="ob-sticky"><button type="button" id="ob-stickybtn">' + T.sticky + '</button></div>' +
    '<div class="obtoast" id="ob-toast"></div>';

  root.innerHTML = page;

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



  var S = {
    step: 0, phase: "qa", answers: {}, area: "", name: "", phone: "", email: "",
    partialSent: false, dayIdx: 0, slot: null, holdEnds: null, holdTimer: null, allTimes: false,
    booked: null, booking: false,
  };

  /* ---------- survey definition (mirrors the original GHL survey) ---------- */
  /* PMU-only screen (owner, 2026-10-23): regular makeup artists were booking
     discovery calls the setter then disqualified. The experience question's
     last answer stops them before contact details — no extra step. Values
     match the GHL "PMU experience" field options exactly. */
  var NON_PMU = "I'm not a permanent makeup artist";
  var SERVICES = ["Permanent Makeup Eyebrows", "Lip Blush", "Eyeliner", "Scar Camouflage", "Scalp Micropigmentation", "Tattoo Removal"];
  var QS_STD = [
    { key: "area", type: "text", title: "What area do you serve?", ph: "e.g. Miami, Austin, Detroit…", btn: "Check My Area" },
    { key: "spots", type: "radio", title: "How many spots do you need?", opts: ["I'm a single PMU artist", "2 locations", "3 locations", "4 locations", "5+ locations"] },
    { key: "weekly", type: "radio", title: "How many bookings can you handle every week?", opts: ["10–20 bookings", "20–50 bookings", "50–100 bookings", "100–200 bookings", "200+ bookings"] },
    { key: "start", type: "radio", title: "If accepted, how soon are you ready to start receiving qualified booking opportunities?", opts: ["I'm ready right now", "I'm ready in a few weeks", "I'm ready in a few months"] },
    { key: "exp", type: "radio", title: "How long have you been a permanent makeup artist?", opts: ["Less than 1 year", "1-2 years", "3-5 years", "More than 5 years", NON_PMU] },
    /* NEW in this demo (not on the live first page): words taken from our own pay-per-appointment survey. */
    { key: "services", type: "multi", title: "Which services do you offer?", note: "We only serve permanent makeup artists.", opts: SERVICES },
    { key: "browprice", type: "price", when: function (a) { return hasBrows(a); }, title: "How much do you charge for permanent makeup eyebrows?", note: "Your price for a first-time (initial) eyebrow treatment — not the touch-up.", ph: "e.g. 350" },
    /* Owner 01/01/2027: the "current annual revenue" question is removed in this demo. */
    { key: "want", type: "radio", title: "What is your desired annual revenue?", opts: ["Over $60k annually", "$100–$200k annually", "$200–$500k annually", "$500k–$1m annually", "Over $1m annually"] },
    { key: "edge", type: "textarea", title: "What sets YOU apart from other PMU artists in your area?", frame: "We guarantee bookings or it’s free — if you don’t make money, we don’t either. That’s why we can only work with top artists and accept <b>about 20% of applications</b>.", ph: "Tell us in a sentence or two…" },
    { key: "contact", type: "contact", title: "Where should we send your availability report?" },
  ];
  /* Pay-per-appointment application. Qualification (owner rule 2026-09-23,
     widened from eyebrows-only): must offer permanent-makeup EYEBROWS or
     LIP BLUSH; each offered one's initial treatment must be under $400 —
     or they agree to price it there. */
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
  var QS = PPS ? QS_PPS : QS_STD;
  function visibleSteps() { return QS.filter(function (q) { return !q.when || q.when(S.answers); }); }
  function stepPos() { var v = visibleSteps(); return { i: v.indexOf(QS[S.step]), n: v.length }; }


  function firstName() {
    var n = (S.name || "").trim().split(/\s+/)[0] || "";
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : "";
  }

  function setProgress() {
    var pct, label;
    if (S.phase === "qa") { var sp = stepPos(); pct = 8 + Math.round((Math.max(0, sp.i) / (sp.n - 1)) * 80); label = "Step " + (sp.i + 1) + " of " + sp.n; }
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
  }

  /* ---------- QA phase ---------- */
  function showStep(back) {
    S.phase = "qa";
    var q = QS[S.step], h = "";
    h += '<h2 class="q-title">' + q.title + "</h2>";
    if (q.ask) h += '<p class="q-ask">' + q.ask + "</p>";
    if (q.note) h += '<p class="q-note">' + q.note + "</p>";
    if (q.frame) h += '<div class="q-frame">' + q.frame + "</div>";

    if (q.type === "text") {
      h += '<input class="tin" id="ob-qin" type="text" autocomplete="' + (q.key === "area" ? "address-level2" : "off") + '" placeholder="' + q.ph + '" value="' + esc(S.answers[q.key] || "") + '">';
      h += '<button type="button" class="cta" id="ob-qgo">' + q.btn + " →</button>";
      if (q.skip) h += '<div class="backrow" style="margin-top:6px"><button type="button" class="backlink" id="ob-qskip">' + q.skip + " →</button></div>";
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
      var area = S.answers.area ? " In " + esc(S.answers.area) : "";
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
        startChecking();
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
    setTimeout(function () {
      if (hasBrows(S.answers) && browPrice(S.answers) < PRICE_LINE) {
        /* First name and area only, kept in this browser tab, for page 2. */
        try { sessionStorage.setItem("walk_first", firstName()); sessionStorage.setItem("walk_area", S.answers.area || ""); } catch (e) {}
        location.href = "next.html";
      } else showPremium();
    }, 2650);
  }

  /* ---------- price line or more, or no eyebrows: today's path ---------- */
  function showPremium() {
    S.phase = "booking";
    var f = firstName(), why = hasBrows(S.answers) ? "Eyebrow price is $" + PRICE_LINE + " or more" : "Does not offer eyebrows";
    render('<div class="donewrap"><h2 class="goodnews">🎉 Good news' + (f ? ", " + esc(f) : "") + '!</h2>' +
      '<p class="goodsub">' + T.goodSub.replace("{area}", esc(S.area || "your area")) + '</p>' +
      '<div class="q-frame" style="margin-top:14px"><b>Demo stops here.</b><br>' + why + ', so this artist stays on today’s path: discovery call, then demo call. On the live page the real calendar opens here.</div>' +
      '<button type="button" class="cta" id="ob-again">Start over</button>' +
      '<div class="backrow"><button type="button" class="backlink" id="ob-qback">← Back to my answers</button></div></div>', false);
    $("ob-again").onclick = function () { location.reload(); };
    $("ob-qback").onclick = function () { S.step = QS.length - 1; showStep(true); };
  }

  /* Interview videos are still pictures in this demo (their player counts views). */
  root.addEventListener("click", function (e) {
    if (e.target && e.target.closest && e.target.closest(".vidcard")) toast("Videos are off in this demo");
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
    $("boxanchor").scrollIntoView({ behavior: smooth ? "smooth" : "auto" });
  }
  $("ob-stickybtn").onclick = toBox;
  $("ob-finalbtn").addEventListener("click", function (e) { e.preventDefault(); toBox(); });

  /* ---------- boot ---------- */
  if ("scrollRestoration" in history) { try { history.scrollRestoration = "manual"; } catch (e) {} }
  window.scrollTo(0, 0);
  showStep(false);
})();
