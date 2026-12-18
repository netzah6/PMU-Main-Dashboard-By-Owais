"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, MapPin, MessageSquareText, Search, Send, Star, X } from "lucide-react";
import type { AskRow, AskScreen, Listing } from "@/lib/review-ask";

/* Client app · "Ask for a Google review" (owner, 12/16/2026, task #94).

   Not connected: the app shows the Google listing it found for her studio;
   she taps "Yes, I confirm this is my Google My Business account" — or
   "This is not my business" and searches for hers (or watches the how-to
   video when she has no listing yet). Nothing is ever picked for her.

   Connected: her finished visits, each with an "Ask for a Google review"
   button. Every client gets the same owner-approved texts (Google's rules:
   no reward, never only the happy ones). The stars can't be pre-filled —
   the client picks them herself on Google. */

const VIDEO = "https://www.youtube-nocookie.com/embed/QjDRtjK3G3A";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const short = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

async function post(url: string, body: Record<string, unknown>) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(String(j.error ?? "Something went wrong. Please try again."));
  return j;
}

const Stars = ({ rating, count }: { rating: number | null; count: number | null }) => (
  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#52627a]">
    <Star size={12} className="fill-[#f5b301] text-[#f5b301]" />
    {rating != null ? rating.toFixed(1) : "No rating"}{count != null ? ` · ${count} ${count === 1 ? "review" : "reviews"}` : ""}
  </span>
);

function ListingCard({ l, children }: { l: Listing; children?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#e4ebf2] bg-white p-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e8f3ff]"><MapPin size={18} className="text-[#2563eb]" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-extrabold leading-tight text-[#1c2b3a]">{l.name || "(no name on Google)"}</p>
          <p className="mt-0.5 text-sm leading-snug text-[#52627a]">{l.address}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Stars rating={l.rating} count={l.count} />
            <a href={l.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#0e8f88]">See it on Google Maps <ExternalLink size={11} /></a>
          </div>
        </div>
      </div>
      {children}
    </section>
  );
}

function Confirm({ token, l, canAct, onNo }: { token: string; l: Listing; canAct: boolean; onNo: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const yes = async () => {
    setBusy(true); setErr(null);
    try { await post("/api/client-app/review-listing", { token, action: "confirm", placeId: l.placeId }); router.refresh(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <ListingCard l={l}>
      <p className="mt-3 text-sm font-bold text-[#1c2b3a]">Is this your studio on Google?</p>
      <button type="button" onClick={yes} disabled={busy || !canAct}
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0e8f88] px-3 py-3 text-sm font-bold text-white shadow-[0_2px_0_#0a6b66] active:translate-y-[1px] disabled:opacity-50">
        <Check size={16} /> {busy ? "Saving…" : "Yes, I confirm this is my Google My Business account"}
      </button>
      <button type="button" onClick={onNo} disabled={busy}
        className="mt-2 w-full rounded-xl border border-[#e4ebf2] bg-white py-2.5 text-sm font-semibold text-[#52627a]">This is not my business</button>
      {err && <p className="mt-2 text-center text-xs font-semibold text-[#b42318]">{err}</p>}
    </ListingCard>
  );
}

function Video() {
  return (
    <section className="overflow-hidden rounded-2xl border border-[#e4ebf2] bg-white">
      <p className="px-4 pt-3 text-sm font-bold text-[#1c2b3a]">No Google listing yet? Watch how to make one</p>
      <div className="mt-2 aspect-video w-full bg-black">
        <iframe src={VIDEO} title="How to create your Google Business listing" className="h-full w-full" loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowFullScreen />
      </div>
    </section>
  );
}

function Finder({ token, studio, canAct }: { token: string; studio: string; canAct: boolean }) {
  const [q, setQ] = useState(studio);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<Listing[] | null>(null);
  const [picked, setPicked] = useState<Listing | null>(null);
  const run = async () => {
    setBusy(true); setErr(null); setPicked(null);
    try { setResults(((await post("/api/client-app/review-listing", { token, action: "search", q })).results as Listing[]) ?? []); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  if (picked) return <Confirm token={token} l={picked} canAct={canAct} onNo={() => setPicked(null)} />;
  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-[#e4ebf2] bg-white p-4">
        <p className="text-base font-extrabold text-[#1c2b3a]">Find your studio on Google</p>
        <p className="mt-0.5 text-xs text-[#7b8a9c]">Type your studio name and city, as it shows on Google.</p>
        <form onSubmit={(e) => { e.preventDefault(); void run(); }} className="mt-2 flex gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Studio name, city" aria-label="Studio name and city"
            className="min-w-0 flex-1 rounded-xl border border-[#d5dde6] px-3 py-2.5 text-sm text-[#1c2b3a] outline-none focus:border-[#0e8f88]" />
          <button type="submit" disabled={busy || !canAct || q.trim().length < 3} aria-label="Search"
            className="flex items-center gap-1 rounded-xl bg-[#0e8f88] px-3 text-sm font-bold text-white disabled:opacity-50"><Search size={15} /> {busy ? "…" : "Find"}</button>
        </form>
        {err && <p className="mt-2 text-xs font-semibold text-[#b42318]">{err}</p>}
        {results && (results.length ? (
          <ul className="mt-3">
            <li className="pb-1 text-xs font-semibold uppercase tracking-wide text-[#7b8a9c]">Pick yours</li>
            {results.map((r) => (
              <li key={r.placeId} className="flex items-center gap-2 border-t border-[#eef3f8] py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[#1c2b3a]">{r.name}</span>
                  <span className="block truncate text-[11px] text-[#7b8a9c]">{r.address}</span>
                  <Stars rating={r.rating} count={r.count} />
                </span>
                <button type="button" onClick={() => setPicked(r)} className="shrink-0 rounded-lg border border-[#0e8f88] px-2.5 py-1.5 text-xs font-bold text-[#0e8f88]">This one</button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-[#52627a]">Nothing found. Try another spelling, or watch the video below.</p>)}
      </section>
      <Video />
    </div>
  );
}

export function ReviewConnect({ token, s }: { token: string; s: AskScreen }) {
  const [notMine, setNotMine] = useState(false);
  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-[#e4ebf2] bg-white p-4 text-center">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#fff7e0]"><Star size={20} className="fill-[#f5b301] text-[#f5b301]" /></span>
        <p className="mt-2 text-lg font-extrabold text-[#1c2b3a]">Get more 5-star reviews</p>
        <p className="mt-1 text-sm text-[#52627a]">Connect your Google listing once. Then, after each session, ask your client for a review with one tap.</p>
      </section>
      {!s.canAct && <p className="rounded-xl bg-[#fff7e0] px-3 py-2 text-center text-xs font-semibold text-[#8a6a00]">Sign in to the app to connect your listing.</p>}
      {s.guess && !notMine
        ? <><p className="px-1 text-sm font-bold text-[#1c2b3a]">We found this listing:</p><Confirm token={token} l={s.guess} canAct={s.canAct} onNo={() => setNotMine(true)} /></>
        : <Finder token={token} studio={s.studio} canAct={s.canAct} />}
    </div>
  );
}

function Sheet({ token, v, studio, sending, onClose, onDone }: { token: string; v: AskRow; studio: string; sending: boolean; onClose: () => void; onDone: (state: string, at: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ state: string; text: string; at: string } | null>(null);
  const first = v.name.split(/\s+/)[0] ?? v.name;
  const send = async () => {
    setBusy(true); setErr(null);
    try {
      const j = await post("/api/client-app/review-ask", { token, ref: v.ref });
      const r = { state: String(j.state), text: String(j.text), at: String(j.at) };
      setResult(r);
      if (r.state !== "dry_run") onDone(r.state, r.at);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" role="dialog" aria-modal="true" aria-label={`Ask ${v.name} for a Google review`}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 24px)" }}>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-base font-extrabold text-[#1c2b3a]">Ask {v.name} for a review</p>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-[#7b8a9c]"><X size={18} /></button>
        </div>
        {result ? (
          <div className="mt-3 rounded-2xl bg-[#effaf3] p-4 text-center">
            <Check size={26} className="mx-auto text-[#15803d]" />
            <p className="mt-1 text-sm font-bold text-[#1c2b3a]">
              {result.state === "sent" ? `Sent to ${first}` : result.state === "scheduled" ? `It goes to ${first} at 9 AM` : "Test only — nothing was sent"}
            </p>
            {result.state === "dry_run" && <p className="mt-2 whitespace-pre-line rounded-xl bg-white p-3 text-left text-[12.5px] leading-snug text-[#1c2b3a]">{result.text}</p>}
            <button type="button" onClick={onClose} className="mt-3 w-full rounded-xl border border-[#e4ebf2] bg-white py-2.5 text-sm font-semibold text-[#52627a]">Close</button>
          </div>
        ) : (
          <>
            <p className="mt-1 text-xs text-[#7b8a9c]">Now, to her phone, from your studio number:</p>
            <div className="mt-1.5 flex gap-2 rounded-2xl bg-[#f1f5f9] p-3">
              <MessageSquareText size={16} className="mt-0.5 shrink-0 text-[#0e8f88]" />
              <p className="whitespace-pre-line text-[13px] leading-snug text-[#1c2b3a]">{`Hi ${first} Thank you so much for attending your appointment with our team at ${studio}!\n\nIf you wouldn't mind, we're currently trying to build our online reputation as a small business, and we'd really appreciate it if you could leave us a review using the link below.\n(your Google review link)\n\nNo pressure at all if you don't want to just yet, thank you anyway!`}</p>
            </div>
            <p className="mt-2.5 text-xs text-[#7b8a9c]">2 days later, only if she did not open the link, a short reminder.</p>
            <button type="button" onClick={send} disabled={busy}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0e8f88] py-3 text-sm font-bold text-white disabled:opacity-60">
              <Send size={15} /> {busy ? "Sending…" : sending ? "Send" : "Send (test)"}
            </button>
            {!sending && <p className="mt-2 text-center text-[11px] font-semibold text-[#b98900]">Test mode: you will see the text, nothing is sent.</p>}
            {err && <p className="mt-2 text-center text-xs font-semibold text-[#b42318]">{err}</p>}
          </>
        )}
      </div>
    </div>
  );
}

export function ReviewAsk({ token, s }: { token: string; s: AskScreen }) {
  const router = useRouter();
  const [rows, setRows] = useState<AskRow[]>(s.visits);
  const [open, setOpen] = useState<AskRow | null>(null);
  const [changing, setChanging] = useState(false);
  const l = s.listing!;
  const change = async () => {
    if (!confirm("Change your Google listing? You will pick it again.")) return;
    setChanging(true);
    try { await post("/api/client-app/review-listing", { token, action: "forget" }); router.refresh(); }
    catch (e) { alert(e instanceof Error ? e.message : String(e)); setChanging(false); }
  };
  const Box = ({ n, label, tone }: { n: string; label: string; tone: string }) => (
    <div className="rounded-xl bg-white/80 px-1.5 py-2 text-center">
      <p className={`text-xl font-extrabold ${tone}`}>{n}</p>
      <p className="text-[10.5px] font-semibold leading-tight text-[#52627a]">{label}</p>
    </div>
  );
  const asked = rows.filter((r) => r.asked).length;
  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-[#c7edd4] bg-gradient-to-br from-[#effaf3] to-[#fffbea] p-3">
        <div className="flex items-center gap-1.5">
          <Star size={15} className="fill-[#f5b301] text-[#f5b301]" />
          <p className="text-sm font-extrabold text-[#1c2b3a]">Your review wins</p>
          {s.counts.since && <span className="ml-auto text-[11px] font-semibold text-[#7b8a9c]">since {short(s.counts.since)}</span>}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          <Box n={String(s.counts.sessionsDone)} label="Sessions done" tone="text-[#1c2b3a]" />
          <Box n={String(Math.max(asked, s.counts.asked))} label="Asked" tone="text-[#0e8f88]" />
          <Box n={s.counts.gained != null ? `+${s.counts.gained}` : "—"} label="New Google reviews" tone="text-[#15803d]" />
        </div>
      </section>
      <div className="flex items-center gap-1.5 px-1 text-xs text-[#52627a]">
        <Check size={13} className="shrink-0 text-[#15803d]" />
        <span className="min-w-0 flex-1 truncate">Connected to <span className="font-semibold text-[#1c2b3a]">{l.name}</span></span>
        {s.canAct && <button type="button" onClick={change} disabled={changing} className="shrink-0 font-semibold text-[#0e8f88] underline">Wrong listing? Change it</button>}
      </div>
      {!s.canAct && <p className="rounded-xl bg-[#fff7e0] px-3 py-2 text-center text-xs font-semibold text-[#8a6a00]">Sign in to the app to ask for reviews.</p>}
      <section className="rounded-2xl border border-[#e4ebf2] bg-white px-4 py-1">
        <p className="pt-2 text-sm font-bold text-[#1c2b3a]">Session done</p>
        {rows.length === 0 && <p className="py-3 text-sm text-[#52627a]">No finished sessions in the last 60 days yet.</p>}
        <ul>
          {rows.map((v) => (
            <li key={v.ref} className="flex items-center gap-2 border-b border-[#eef3f8] py-2.5 last:border-0">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[#1c2b3a]">{v.name}</span>
                <span className="block text-[11px] text-[#7b8a9c]">{day(v.date)}</span>
              </span>
              {v.asked ? (
                <span className="shrink-0 rounded-full bg-[#e6f7ee] px-2.5 py-1 text-[11px] font-bold text-[#15803d]">Asked {short(v.asked)}</span>
              ) : (
                <button type="button" onClick={() => setOpen(v)} disabled={!s.canAct}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0e8f88] px-3 py-2 text-xs font-bold text-white shadow-[0_2px_0_#0a6b66,0_3px_8px_rgba(14,143,136,0.25)] active:translate-y-[1px] active:shadow-none disabled:opacity-50">
                  <Star size={13} className="fill-[#ffd54a] text-[#ffd54a]" /> Ask for a Google review
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <p className="px-1 text-[11px] leading-snug text-[#9aa8b8]">Every client gets the same texts. Google does not allow gifts for reviews or asking only some clients. Your client picks the stars herself.</p>
      {open && <Sheet token={token} v={open} studio={s.studio} sending={s.sending} onClose={() => setOpen(null)}
        onDone={(_, at) => setRows((rs) => rs.map((r) => (r.ref === open.ref ? { ...r, asked: at } : r)))} />}
    </div>
  );
}
