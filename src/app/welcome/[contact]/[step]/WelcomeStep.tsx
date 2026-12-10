"use client";
import Script from "next/script";
import { Montserrat } from "next/font/google";
import { useCallback, useEffect, useRef, useState } from "react";
import { LAUNCH_CALENDAR_ID, ONBOARDING_SURVEY_ID, TOTAL_STEPS, VIDEOS, type VideoKey } from "@/lib/ppa-onboarding-config";

/* Same look and words as the GHL onboarding funnel (checked 12/10/2026):
   white page, Montserrat, logo on top, black headings, teal (#28c4bc) button
   "Take Me To The Next Step (n/10)". Every video reports how much of it she
   really played (see useWatch) to /api/welcome. */

const font = Montserrat({ subsets: ["latin"], weight: ["400", "500", "700", "800"] });
const LOGO = "https://images.leadconnectorhq.com/image/f_webp/q_80/r_320/u_https://assets.cdn.filesafe.space/SfpNMJ5YU9lBkxss47lK/media/628ebfd86cb30c71b1859964.png";
const TEAL = "#28c4bc";

type Props = { contactId: string; step: number; name: string; email: string; phone: string; launchCallAt: string | null; watched: Record<string, number> };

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
    <div className="w-full overflow-hidden bg-black shadow-[0_2px_8px_rgba(0,0,0,0.25)]">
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
    <div className="w-full overflow-hidden rounded-xl bg-black shadow-[0_2px_10px_rgba(0,0,0,0.25)]">
      <div className="relative w-full" style={{ paddingTop: "56.25%" }}>
        <div className={`wistia_embed wistia_async_${v.wistia} videoFoam=true playsinline=true`} style={{ position: "absolute", inset: 0, backgroundImage: `url(${v.poster})`, backgroundSize: "cover", backgroundPosition: "center" }} />
      </div>
    </div>
  );
}

function NextButton({ contactId, step, label }: { contactId: string; step: number; label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => { setBusy(true); post({ c: contactId, kind: "done", step }, true); window.location.href = `/welcome/${contactId}/${step + 1}`; }}
      className="mx-auto mt-6 block w-full max-w-[420px] rounded-[10px] px-5 pb-[11px] pt-[15px] text-base font-bold text-white shadow-[inset_0_0_0_2px_rgba(255,255,255,0.2)] disabled:opacity-70"
      style={{ background: TEAL }}
    >
      {label ?? `Take Me To The Next Step (${step}/${TOTAL_STEPS})`}
    </button>
  );
}

const LinkButton = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer"
    className="mx-auto mt-4 block w-full max-w-[420px] rounded-[10px] border-2 px-5 py-3 text-center text-base font-bold"
    style={{ borderColor: TEAL, color: "#0e8f88" }}>{children}</a>
);

const H1 = ({ children }: { children: React.ReactNode }) => <h1 className="text-center text-[21px] font-bold leading-[1.3] text-black">{children}</h1>;
const Sub = ({ children }: { children: React.ReactNode }) => <p className="text-center text-[21px] leading-[1.3] text-black">{children}</p>;

function fmtCall(iso: string | null) {
  if (!iso) return null;
  try { return new Date(iso).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch { return null; }
}

export function WelcomeStep({ contactId, step, name, email, phone, launchCallAt, watched }: Props) {
  const [callAt, setCallAt] = useState<string | null>(launchCallAt);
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
          post({ c: contactId, kind: "done", step: 9 }, true);
          window.location.href = `/welcome/${contactId}/10`;
        }
      } catch { /* try again */ }
    };
    const t = setInterval(check, 10_000);
    return () => { stop = true; clearInterval(t); };
  }, [step, contactId]);

  const pre = new URLSearchParams({ full_name: name, name, email, phone }).toString();
  const start = (k: VideoKey) => watched[k] ?? 0;

  return (
    <main className={`${font.className} min-h-screen bg-white text-black`}>
      <div className="mx-auto w-full max-w-[720px] px-4 pb-10 pt-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO} alt="PMU Bookings On Demand" width={90} className="mx-auto mb-4 block w-[90px]" />

        {step === 1 && (<>
          <H1>🎉 New Client Onboarding 🎉</H1>
          <Sub>Step 1: what to expect from this onboarding</Sub>
          <div className="mt-4"><Mp4 contactId={contactId} video="expect" start={start("expect")} /></div>
          <p className="mt-6 text-center text-[17px] leading-[1.35]"><b className="text-[19px] text-[#e93d3d]">Please note:</b> The onboarding process takes approximately 60–90 minutes, so please allocate adequate time for it. This is the most efficient marketing onboarding process you’ll ever experience.</p>
          <p className="mt-4 text-center text-[17px] leading-[1.35]">Once it’s done, it’s done—no back-and-forth emails or searching for information later on.</p>
          <NextButton contactId={contactId} step={1} />
        </>)}

        {step === 2 && (<>
          <H1>Step 2: Sign The Scope Of Service</H1>
          <div className="mt-4"><Mp4 contactId={contactId} video="scope" start={start("scope")} /></div>
          <h2 className="mt-6 text-center text-[19px] font-medium leading-[1.35]">Please take 5–10 minutes to read the scope of services and ensure everything is clear.</h2>
          <LinkButton href={`/sign/start/ppa?${new URLSearchParams({ email, name }).toString()}`}>Sign The Scope Of Service Here</LinkButton>
          <NextButton contactId={contactId} step={2} />
        </>)}

        {step === 3 && (<>
          <H1>Step 3: Let’s get you all set up!</H1>
          <h2 className="mt-2 text-center text-[19px] font-medium">Fill out the onboarding form below 👇</h2>
          <p className="mt-3 text-center text-[16px] leading-[1.35]">Once completed, we’ll create a personalized account for your company based on the information you provide.</p>
          <p className="mt-2 text-center text-[16px] leading-[1.35]">Login details will be sent to your email.</p>
          <iframe
            src={`https://api.leadconnectorhq.com/widget/survey/${ONBOARDING_SURVEY_ID}?${pre}`}
            id={ONBOARDING_SURVEY_ID} title="Onboarding form" scrolling="no"
            className="mt-4 block w-full border-0" style={{ minHeight: 760 }}
          />
          <Script src="https://link.msgsndr.com/js/form_embed.js" strategy="afterInteractive" />
          <p className="mt-4 text-center text-sm text-[#52627a]">Please send the form first, then go on.</p>
          <NextButton contactId={contactId} step={3} />
        </>)}

        {step === 4 && (<>
          <H1>Step 4: WARNING Watch That Video ASAP🛑🖐️</H1>
          <div className="mt-4"><Mp4 contactId={contactId} video="asap" start={start("asap")} /></div>
          <NextButton contactId={contactId} step={4} />
        </>)}

        {step === 5 && (<>
          <H1>Step 5: What Are You Getting?</H1>
          <div className="mt-4"><Mp4 contactId={contactId} video="getting" start={start("getting")} /></div>
          <LinkButton href="https://www.facebook.com/groups/210036038753730">Join Our Private Facebook Group</LinkButton>
          <NextButton contactId={contactId} step={5} />
        </>)}

        {step === 6 && (<>
          <H1>Step 6: Setting The Right Expectations</H1>
          <div className="mt-4"><Mp4 contactId={contactId} video="expectations" start={start("expectations")} /></div>
          <NextButton contactId={contactId} step={6} />
        </>)}

        {step === 7 && (<>
          <H1>Step 7: Overcome The Excuses And Get To Work!</H1>
          <div className="mt-4"><Mp4 contactId={contactId} video="excuses" start={start("excuses")} /></div>
          <NextButton contactId={contactId} step={7} />
        </>)}

        {step === 8 && (<>
          <H1>Step 8: How Pricing Multiplies Your Profits 💰</H1>
          <Sub>Watch this before you book your launch call.</Sub>
          <div className="mt-4"><Mp4 contactId={contactId} video="price" start={start("price")} /></div>
          <NextButton contactId={contactId} step={8} />
        </>)}

        {step === 9 && (<>
          <p className="text-center text-[19px] font-bold">🎉 The Launch Call 🎉</p>
          <H1>👇 Book Your Launch Call Below 👇</H1>
          <p className="mt-3 text-center text-[17px] font-bold leading-[1.35] text-[#e93d3d]">Important Note: Please make sure to be in front of a Desktop / IPad and have access to your Facebook and Instagram accounts during the launch call.</p>
          <iframe
            src={`https://api.leadconnectorhq.com/widget/booking/${LAUNCH_CALENDAR_ID}?${pre}`}
            id={`${LAUNCH_CALENDAR_ID}_welcome`} title="Book your launch call" scrolling="no"
            className="mt-4 block w-full border-0" style={{ minHeight: 900 }}
          />
          <Script src="https://link.msgsndr.com/js/form_embed.js" strategy="afterInteractive" />
          <p className="mt-4 text-center text-[17px] font-medium leading-[1.35]">If no suitable times are available soon, please text us, and we&apos;ll arrange a time for the launch call as soon as possible.</p>
          <NextButton contactId={contactId} step={9} label={`I Booked My Call — Next Step (9/${TOTAL_STEPS})`} />
        </>)}

        {step === 10 && (<>
          {callAt && (
            <p className="mx-auto mb-4 w-fit rounded-full bg-[#e6f8f6] px-4 py-1.5 text-center text-sm font-bold text-[#0e8f88]">✅ Your launch call is confirmed 🎉{fmtCall(callAt) ? <><br />{fmtCall(callAt)}</> : null}</p>
          )}
          <h1 className="text-center text-[24px] font-extrabold leading-[1.25]">How you can <span style={{ color: TEAL }}>3X your PMU profits</span></h1>
          <p className="mt-1 text-center text-[17px]">Watch these two interviews before your launch call.</p>
          <p className="mt-6 text-sm font-bold tracking-wide" style={{ color: "#0e8f88" }}>1 · TRACEY</p>
          <div className="mt-2"><Wistia contactId={contactId} video="tracey" start={start("tracey")} /></div>
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-[#bfe9e5] bg-[#f4fcfb] px-4 py-3">
            <span className="text-[28px] font-extrabold" style={{ color: "#0e8f88" }}>$1,475</span>
            <span className="text-[15px] leading-tight">from one brows client. Tracey shows you how.</span>
          </div>
          <p className="mt-8 text-sm font-bold tracking-wide" style={{ color: "#0e8f88" }}>2 · MARTHA</p>
          <div className="mt-2"><Wistia contactId={contactId} video="martha" start={start("martha")} /></div>
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-[#bfe9e5] bg-[#f4fcfb] px-4 py-3">
            <span className="text-[28px] font-extrabold" style={{ color: "#0e8f88" }}>$1,000</span>
            <span className="text-[15px] leading-tight">from a $350 client. Martha shows you how.</span>
          </div>
          <Script src="https://fast.wistia.com/assets/external/E-v1.js" strategy="afterInteractive" />
        </>)}

        <p className="mt-10 text-center text-xs text-[#6b7280]">© 2026 PMU Bookings On Demand. All Rights Reserved.</p>
      </div>
    </main>
  );
}
