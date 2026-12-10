"use client";
import Script from "next/script";
import { Montserrat } from "next/font/google";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Clock, ExternalLink, Lock } from "lucide-react";
import { LAUNCH_CALENDAR_ID, ONBOARDING_SURVEY_ID, TOTAL_STEPS, VIDEOS, type VideoKey } from "@/lib/ppa-onboarding-config";

/* Same words and videos as the GHL onboarding funnel (checked 12/10/2026),
   tightened at the owner's ask (12/10: "less scrolling space… one line
   instead of two… make the button look more professional"): small logo bar
   with "Step n of 10" + a thin progress line, one-line titles, calm teal
   button with an arrow. Every video reports how much of it she really
   played (see useWatch) to /api/welcome. */

const font = Montserrat({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"] });
const LOGO = "https://images.leadconnectorhq.com/image/f_webp/q_80/r_120/u_https://assets.cdn.filesafe.space/SfpNMJ5YU9lBkxss47lK/media/628ebfd86cb30c71b1859964.png";
const TEAL = "#28c4bc";
const TEAL_DARK = "#0e8f88";

type Props = { contactId: string; step: number; name: string; email: string; phone: string; launchCallAt: string | null; watched: Record<string, number>; formDone: boolean; call: Call | null };
type Call = { at: string; end: string | null; zoom: string | null };

function post(body: Record<string, unknown>, beacon = false) {
  if (body.c === "preview") return; // the look-only page saves nothing
  const data = JSON.stringify(body);
  try {
    if (beacon && navigator.sendBeacon) { navigator.sendBeacon("/api/welcome", new Blob([data], { type: "application/json" })); return; }
    void fetch("/api/welcome", { method: "POST", headers: { "Content-Type": "application/json" }, body: data, keepalive: true }).catch(() => undefined);
  } catch { /* tracking must never break the page */ }
}

/* How much of a video she REALLY played: every second she plays is marked
   once; jumping ahead marks nothing. Kept in this browser so a reload goes
   on counting. Sent at start, then every 5 points, and when she leaves. */
function useWatch(contactId: string, video: VideoKey, start: number) {
  const seen = useRef<Set<number>>(new Set());
  const last = useRef<number | null>(null);
  const dur = useRef(0);
  const sent = useRef(start);
  const store = `pmu-ob:${contactId}:${video}`;
  useEffect(() => {
    try { const raw = localStorage.getItem(store); if (raw) seen.current = new Set(JSON.parse(raw) as number[]); } catch { /* private mode */ }
  }, [store]);
  const pct = () => (dur.current > 0 ? Math.min(100, Math.round((seen.current.size / Math.max(1, Math.floor(dur.current))) * 100)) : 0);
  const flush = useCallback((beacon = false) => {
    const p = pct();
    if (p > sent.current || (p > 0 && sent.current === 0)) { sent.current = Math.max(sent.current, p); post({ c: contactId, kind: "video", video, pct: p }, beacon); }
  }, [contactId, video]); // eslint-disable-line react-hooks/exhaustive-deps
  const tick = useCallback((t: number, duration: number) => {
    if (duration > 0) dur.current = duration;
    const s = Math.floor(t);
    const prev = last.current;
    if (prev !== null && s >= prev && s - prev <= 2) for (let i = prev; i <= s; i++) seen.current.add(i);
    else seen.current.add(s);
    last.current = s;
    const p = pct();
    if (seen.current.size === 1 && sent.current === 0) { sent.current = 1; post({ c: contactId, kind: "video", video, pct: Math.max(1, p) }); }
    if (p >= sent.current + 5 || (p >= 90 && sent.current < 90) || (p >= 50 && sent.current < 50)) {
      sent.current = p;
      post({ c: contactId, kind: "video", video, pct: p });
      try { localStorage.setItem(store, JSON.stringify([...seen.current])); } catch { /* ignore */ }
    }
  }, [contactId, video, store]); // eslint-disable-line react-hooks/exhaustive-deps
  const jump = useCallback(() => { last.current = null; }, []);
  useEffect(() => {
    const leave = () => { try { localStorage.setItem(store, JSON.stringify([...seen.current])); } catch { /* ignore */ } flush(true); };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [flush, store]);
  return { tick, jump, flush };
}

function Mp4({ contactId, video, start }: { contactId: string; video: VideoKey; start: number }) {
  const v = VIDEOS[video];
  const w = useWatch(contactId, video, start);
  return (
    <div className="w-full overflow-hidden rounded-xl bg-black shadow-[0_4px_16px_rgba(15,23,42,0.14)]">
      <video
        src={v.poster ? v.src : `${v.src}#t=0.1`}
        poster={v.poster}
        controls playsInline preload="metadata"
        className="block aspect-video w-full bg-black"
        onTimeUpdate={(e) => { const el = e.currentTarget; if (!el.paused) w.tick(el.currentTime, el.duration); }}
        onSeeking={w.jump}
        onPause={() => w.flush()}
        onEnded={() => w.flush()}
      />
    </div>
  );
}

type WistiaVideo = { bind: (ev: string, fn: (...a: number[]) => void) => void; duration: () => number; time: () => number };
declare global { interface Window { _wq?: Array<Record<string, unknown>> } }

function Wistia({ contactId, video, start }: { contactId: string; video: VideoKey; start: number }) {
  const v = VIDEOS[video];
  const w = useWatch(contactId, video, start);
  useEffect(() => {
    window._wq = window._wq || [];
    window._wq.push({
      id: v.wistia,
      onReady: (wv: WistiaVideo) => {
        wv.bind("secondchange", (s: number) => w.tick(s, wv.duration()));
        wv.bind("seek", () => w.jump());
        wv.bind("pause", () => w.flush());
        wv.bind("end", () => w.flush());
      },
    });
  }, [v.wistia]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="w-full overflow-hidden rounded-xl bg-black shadow-[0_4px_16px_rgba(15,23,42,0.14)]">
      <div className="relative w-full" style={{ paddingTop: "56.25%" }}>
        <div className={`wistia_embed wistia_async_${v.wistia} videoFoam=true playsinline=true`} style={{ position: "absolute", inset: 0, backgroundImage: `url(${v.poster})`, backgroundSize: "cover", backgroundPosition: "center" }} />
      </div>
    </div>
  );
}

/* "Next step (3/10) →" — the step count lives on the button (owner 12/10).
   locked = grey, can't be pressed (step 3 until her form is really sent). */
function NextButton({ contactId, step, label, locked }: { contactId: string; step: number; label?: string; locked?: string }) {
  const [busy, setBusy] = useState(false);
  if (locked) {
    return (
      <div className="mx-auto mt-5 flex w-full max-w-[420px] cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-[#e5e7eb] px-5 py-3 text-[15px] font-semibold text-[#6b7280] shadow-[0_2px_6px_rgba(15,23,42,0.08)]" aria-disabled="true">
        <Lock size={16} /> {locked}
      </div>
    );
  }
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => { setBusy(true); post({ c: contactId, kind: "done", step }, true); window.location.href = `/welcome/${contactId}/${step + 1}`; }}
      className="mx-auto mt-5 flex w-full max-w-[420px] items-center justify-center gap-2 rounded-xl px-5 py-3 text-[16px] font-semibold tracking-[0.01em] text-white shadow-[0_3px_8px_rgba(15,23,42,0.16),0_8px_20px_rgba(14,143,136,0.22)] transition active:scale-[0.99] disabled:opacity-70"
      style={{ background: `linear-gradient(180deg, ${TEAL} 0%, #1fb3ab 100%)` }}
    >
      {label ?? `Next step (${step}/${TOTAL_STEPS})`} <ArrowRight size={18} strokeWidth={2.4} />
    </button>
  );
}

const LinkButton = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer"
    className="mx-auto mt-3 flex w-full max-w-[420px] items-center justify-center gap-2 rounded-xl border-[1.5px] bg-white px-5 py-3 text-[15px] font-semibold"
    style={{ borderColor: TEAL, color: TEAL_DARK }}>{children} <ExternalLink size={15} /></a>
);

/* Step 2's must-do (owner 12/10: "make it a different color with a finger
   emoji, so they know that's the next step"; 12/10: blue, not orange). */
const MustButton = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer"
    className="mx-auto mt-4 flex w-full max-w-[420px] items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-[16px] font-bold text-white shadow-[0_3px_8px_rgba(15,23,42,0.16),0_8px_20px_rgba(37,99,235,0.28)] transition active:scale-[0.99]"
    style={{ background: "linear-gradient(180deg,#3b82f6,#1d4ed8)" }}>{children}</a>
);

const H1 = ({ children }: { children: React.ReactNode }) => <h1 className="text-center text-[19px] font-bold leading-[1.25] tracking-[-0.01em] text-[#111827] sm:text-[23px]">{children}</h1>;
const Sub = ({ children }: { children: React.ReactNode }) => <p className="mt-1 text-center text-[15px] leading-snug text-[#4b5563]">{children}</p>;
const Body = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => <p className={`text-center text-[15px] leading-[1.45] text-[#1f2937] ${className}`}>{children}</p>;

function fmtCall(iso: string | null) {
  if (!iso) return null;
  try { return new Date(iso).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }); } catch { return null; }
}

/* Step 10 opens with her booking (owner 12/10: "say your appointment has
   been confirmed… a button to add it to their calendar"). Times show in her
   own time zone, so they render after the page loads in her browser. */
function calLinks(c: Call) {
  const end = c.end ?? new Date(Date.parse(c.at) + 45 * 60_000).toISOString();
  const z = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const title = "Launch Call · PMU Bookings On Demand";
  const details = `Join from a desktop or iPad, logged in to your Facebook and Instagram.${c.zoom ? `\nZoom: ${c.zoom}` : ""}`;
  const loc = c.zoom ?? "Zoom";
  return {
    google: `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${z(c.at)}/${z(end)}`, details, location: loc })}`,
    outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${new URLSearchParams({ path: "/calendar/action/compose", rru: "addevent", subject: title, startdt: c.at, enddt: end, body: details, location: loc })}`,
    ics: `data:text/calendar;charset=utf-8,${encodeURIComponent(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PMU Bookings On Demand//EN", "BEGIN:VEVENT", `UID:${z(c.at)}-launch@pmu-care.com`, `DTSTAMP:${z(new Date().toISOString())}`, `DTSTART:${z(c.at)}`, `DTEND:${z(end)}`, `SUMMARY:${title}`, `DESCRIPTION:${details.replace(/\n/g, "\\n")}`, `LOCATION:${loc}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n"))}`,
  };
}

function Booked({ call, fallbackAt }: { call: Call | null; fallbackAt: string | null }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const at = call?.at ?? fallbackAt;
  const when = ready ? fmtCall(at) : null;
  const links = call ? calLinks(call) : null;
  const btn = "flex items-center justify-center rounded-lg border border-[#d1d5db] bg-white px-2 py-2 text-[13px] font-semibold text-[#111827]";
  return (
    <section className="mx-auto max-w-[520px] rounded-2xl border border-[#bfece8] bg-[#f0fbfa] px-3 py-3 text-center">
      <p className="text-[18px] font-extrabold leading-tight text-[#111827]">✅ Your launch call is booked!</p>
      {when && <p className="mt-1 text-[14px] font-semibold" style={{ color: TEAL_DARK }}>{when}</p>}
      {links && (<>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <a className={btn} href={links.google} target="_blank" rel="noopener noreferrer">+ Google</a>
          <a className={btn} href={links.ics} download="launch-call.ics">+ Apple</a>
          <a className={btn} href={links.outlook} target="_blank" rel="noopener noreferrer">+ Outlook</a>
        </div>
      </>)}
    </section>
  );
}

/* Just the logo on top (owner 12/10: no step count up here). */
function TopBar() {
  return (
    <header className="border-b border-[#eef2f6] bg-white">
      <div className="mx-auto flex h-16 w-full max-w-[720px] items-center justify-center px-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO} alt="PMU Bookings On Demand" width={52} height={52} className="h-[52px] w-[52px] object-contain" />
      </div>
    </header>
  );
}

function Interview({ n, who, contactId, video, start, big, small }: { n: number; who: string; contactId: string; video: VideoKey; start: number; big: string; small: string }) {
  return (
    <section className="mt-4">
      <div className="mb-2.5 flex items-center gap-3 rounded-xl border border-[#bfe9e5] bg-[#f2fbfa] px-4 py-2.5">
        <span className="text-[34px] font-extrabold leading-none tracking-[-0.02em]" style={{ color: TEAL_DARK }}>{big}</span>
        <span className="text-[14px] leading-tight text-[#1f2937]"><b className="block text-[12px] tracking-[0.06em]" style={{ color: TEAL_DARK }}>{n} · {who}</b>{small}</span>
      </div>
      <Wistia contactId={contactId} video={video} start={start} />
    </section>
  );
}

export function WelcomeStep({ contactId, step, name, email, phone, launchCallAt, watched, formDone, call }: Props) {
  const [callAt, setCallAt] = useState<string | null>(launchCallAt);
  const formSent = formDone; // came back after sending → normal Next button

  /* Step 3: no button. When her form answers show on her GHL contact
     (our server checks), she moves to step 4 by itself. We check every 5 s,
     and right away when the form frame sends any signal (e.g. on submit). */
  useEffect(() => {
    if (step !== 3 || formSent || contactId === "preview") return;
    let stop = false;
    const check = async () => {
      try {
        const r = await fetch(`/api/welcome?c=${contactId}&check=form`, { cache: "no-store" });
        const j = (await r.json()) as { formDone?: boolean };
        if (!stop && j.formDone) { stop = true; window.location.href = `/welcome/${contactId}/4`; }
      } catch { /* try again */ }
    };
    const onMsg = (e: MessageEvent) => {
      if (!/leadconnectorhq\.com|msgsndr\.com/.test(e.origin)) return;
      [1_500, 4_000, 8_000].forEach((ms) => setTimeout(() => { if (!stop) void check(); }, ms));
    };
    window.addEventListener("message", onMsg);
    void check();
    const t = setInterval(check, 5_000);
    return () => { stop = true; clearInterval(t); window.removeEventListener("message", onMsg); };
  }, [step, contactId, formSent]);
  useEffect(() => { post({ c: contactId, kind: "open", step }); }, [contactId, step]);

  /* Step 9: the GHL calendar sits in a frame we can't read, so we ask GHL
     every 10 s whether her launch call is booked, then move her on. */
  useEffect(() => {
    if (step !== 9 || contactId === "preview") return;
    let stop = false;
    const check = async () => {
      try {
        const r = await fetch(`/api/welcome?c=${contactId}`, { cache: "no-store" });
        const j = (await r.json()) as { launchCallAt?: string | null };
        if (!stop && j.launchCallAt) {
          setCallAt(j.launchCallAt);
          window.location.href = `/welcome/${contactId}/10`;
        }
      } catch { /* try again */ }
    };
    const onMsg = (e: MessageEvent) => {
      if (!/leadconnectorhq\.com|msgsndr\.com/.test(e.origin)) return;
      [2_000, 5_000].forEach((ms) => setTimeout(() => { if (!stop) void check(); }, ms));
    };
    window.addEventListener("message", onMsg);
    void check();
    const t = setInterval(check, 8_000);
    return () => { stop = true; clearInterval(t); window.removeEventListener("message", onMsg); };
  }, [step, contactId]);

  const pre = new URLSearchParams({ full_name: name, name, email, phone }).toString();
  const start = (k: VideoKey) => watched[k] ?? 0;
  const video = (k: VideoKey) => <div className="mt-3"><Mp4 contactId={contactId} video={k} start={start(k)} /></div>;

  return (
    <main className={`${font.className} min-h-screen bg-white text-[#111827]`}>
      <TopBar />
      <div className="mx-auto w-full max-w-[720px] px-4 pb-6 pt-4">

        {step === 1 && (<>
          <H1>New Client Onboarding 🎉</H1>
          <Sub>What to expect from this onboarding</Sub>
          {video("expect")}
          <Body className="mt-4"><b className="text-[#e93d3d]">Please note:</b> The onboarding takes about 60–90 minutes, so please set aside enough time. This is the most efficient marketing onboarding you’ll ever experience.</Body>
          <Body className="mt-2">Once it’s done, it’s done — no back-and-forth emails or searching for information later on.</Body>
          <NextButton contactId={contactId} step={1} />
        </>)}

        {step === 2 && (<>
          <H1>Sign the Scope of Service</H1>
          <Sub>Take 5–10 minutes to read it carefully.</Sub>
          {video("scope")}
          <MustButton href={`/sign/start/ppa?${new URLSearchParams({ email, name }).toString()}`}>👉 Sign the Scope of Service</MustButton>
          <NextButton contactId={contactId} step={2} />
        </>)}

        {step === 3 && (<>
          <H1>Let’s get you all set up!</H1>
          <Sub>Fill out the onboarding form below 👇</Sub>
          <Body className="mt-2 text-[14px] text-[#4b5563]">We’ll build your account from your answers. Login details will be sent to your email.</Body>
          <iframe
            src={`https://api.leadconnectorhq.com/widget/survey/${ONBOARDING_SURVEY_ID}?${pre}`}
            id={ONBOARDING_SURVEY_ID} title="Onboarding form" scrolling="no"
            className="mt-2 block w-full border-0" style={{ minHeight: 400 }}
          />
          <Script src="https://link.msgsndr.com/js/form_embed.js" strategy="afterInteractive" />
          {formSent
            ? <NextButton contactId={contactId} step={3} />
            : null}
        </>)}

        {step === 4 && (<>
          <H1>⚠️ Watch This Video ASAP</H1>
          {video("asap")}
          <NextButton contactId={contactId} step={4} />
        </>)}

        {step === 5 && (<>
          <H1>What Are You Getting?</H1>
          {video("getting")}
          <LinkButton href="https://www.facebook.com/groups/210036038753730">Join our private Facebook group</LinkButton>
          <NextButton contactId={contactId} step={5} />
        </>)}

        {step === 6 && (<>
          <H1>Setting the Right Expectations</H1>
          {video("expectations")}
          <NextButton contactId={contactId} step={6} />
        </>)}

        {step === 7 && (<>
          <H1>Overcome the Excuses</H1>
          <Sub>…and get to work!</Sub>
          {video("excuses")}
          <NextButton contactId={contactId} step={7} />
        </>)}

        {step === 8 && (<>
          <H1>How Pricing Multiplies Profits 💰</H1>
          <Sub>Watch this before you book your launch call.</Sub>
          {video("price")}
          <NextButton contactId={contactId} step={8} />
        </>)}

        {step === 9 && (<>
          <H1>Book Your Launch Call 🚀</H1>
          <div className="mx-auto mt-2 max-w-[520px] rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-center text-[13.5px] font-semibold leading-snug text-[#dc2626]">
            <span className="mb-0.5 flex items-center justify-center gap-1.5 text-[14px] font-bold text-[#111827]"><Clock size={14} /> Launch call · 45 min</span>
            Important: join from a desktop or iPad, logged in to your Facebook and Instagram.
          </div>
          {/* The red box already says "Launch call · 45 min", so the calendar's own
              title + "45 min" box (top ~150px, same at phone and desktop widths) is cut off. */}
          <div className="mt-2 overflow-hidden border-t border-[#e5e7eb]">
            <iframe
              src={`https://api.leadconnectorhq.com/widget/booking/${LAUNCH_CALENDAR_ID}?${pre}`}
              id={`${LAUNCH_CALENDAR_ID}_welcome`} title="Book your launch call" scrolling="no"
              className="block w-full border-0" style={{ minHeight: 640, marginTop: -150 }}
            />
          </div>
          <Script src="https://link.msgsndr.com/js/form_embed.js" strategy="afterInteractive" />
          <p className="mt-2 text-center text-[13px] leading-snug text-[#6b7280]">No good time soon? Text us and we’ll set up your launch call as soon as possible.</p>
        </>)}

        {step === 10 && (<>
          <Booked call={call} fallbackAt={callAt} />
          <p className="mt-4 text-center text-[12px] font-bold uppercase tracking-[0.12em]" style={{ color: TEAL_DARK }}>👇 Next step: watch before your call</p>
          <h1 className="mt-1 whitespace-nowrap text-center text-[clamp(16px,4.8vw,30px)] font-extrabold leading-[1.15] tracking-[-0.02em]">How you can <span style={{ color: TEAL }}>3X your PMU profits</span></h1>
                    <Interview n={1} who="TRACEY" contactId={contactId} video="tracey" start={start("tracey")} big="$1,475" small="from one brows client" />
          <Interview n={2} who="MARTHA" contactId={contactId} video="martha" start={start("martha")} big="$1,000" small="from a $350 client" />
          <Script src="https://fast.wistia.com/assets/external/E-v1.js" strategy="afterInteractive" />
        </>)}

        <p className="mt-8 text-center text-[11px] text-[#9ca3af]">© 2026 PMU Bookings On Demand</p>
      </div>
    </main>
  );
}

/* Stand-alone share page (owner 12/10/2026): just the price video + Tracey and
   Martha as 2 upsell examples. book.pmu-care.com/welcome/profits — no
   personal link, nothing tracked (contactId "preview"). */
export function ProfitsPage() {
  return (
    <main className={`${font.className} min-h-screen bg-white text-[#111827]`}>
      <TopBar />
      <div className="mx-auto w-full max-w-[720px] px-4 pb-6 pt-4">
        <H1>How Pricing Multiplies Profits 💰</H1>
        <Sub>Watch this first. Then see 2 artists who did it.</Sub>
        <Mp4 contactId="preview" video="price" start={0} />
        <p className="mt-6 text-center text-[12px] font-bold uppercase tracking-[0.12em]" style={{ color: TEAL_DARK }}>👇 2 real examples</p>
        <h2 className="mt-1 whitespace-nowrap text-center text-[clamp(16px,4.8vw,30px)] font-extrabold leading-[1.15] tracking-[-0.02em]">How you can <span style={{ color: TEAL }}>3X your PMU profits</span></h2>
        <Interview n={1} who="TRACEY" contactId="preview" video="tracey" start={0} big="$1,475" small="from one brows client" />
        <Interview n={2} who="MARTHA" contactId="preview" video="martha" start={0} big="$1,000" small="from a $350 client" />
        <Script src="https://fast.wistia.com/assets/external/E-v1.js" strategy="afterInteractive" />
        <p className="mt-8 text-center text-[11px] text-[#9ca3af]">© 2026 PMU Bookings On Demand</p>
      </div>
    </main>
  );
}
