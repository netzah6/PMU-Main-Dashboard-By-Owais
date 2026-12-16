"use client";
import { useState } from "react";
import { Check, MessageSquareText, Send, Star, X } from "lucide-react";

/* Client app · "Ask for a Google review" (owner, 12/16/2026). LOOK ONLY:
   sending is OFF. Nothing here sends a text, writes a row or calls Google.

   - Connected (her OWN Google listing is on file): her finished visits with
     an "Ask for a Google review" button, and a count card she sees as a win.
   - Not connected: a "Connect Google" step with the owner's how-to video.

   Google's rules: every client is asked the same way, no reward, and we
   never ask only the happy ones. So the button is on every finished visit
   and the text is the same for all. */

export type AskVisit = { id: string; name: string; when: string; asked: string | null };
export type AskCounts = { sessionsDone: number; sent: number; opened: number; gained: number; since: string };

export const reviewText = (client: string, studio: string, artist: string) =>
  `Hi ${client}, thank you for coming to ${studio}! Would you take a minute to share an honest review of your visit on Google? It helps other clients find me. [your review link] - ${artist}`;

function Counts({ c }: { c: AskCounts }) {
  const Box = ({ n, label, tone }: { n: string; label: string; tone: string }) => (
    <div className="rounded-xl bg-white/80 px-1.5 py-2 text-center">
      <p className={`text-xl font-extrabold ${tone}`}>{n}</p>
      <p className="text-[10.5px] font-semibold leading-tight text-[#52627a]">{label}</p>
    </div>
  );
  return (
    <section className="rounded-2xl border border-[#c7edd4] bg-gradient-to-br from-[#effaf3] to-[#fffbea] p-3">
      <div className="flex items-center gap-1.5">
        <Star size={15} className="fill-[#f5b301] text-[#f5b301]" />
        <p className="text-sm font-extrabold text-[#1c2b3a]">Your review wins</p>
        <span className="ml-auto text-[11px] font-semibold text-[#7b8a9c]">since {c.since}</span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1.5">
        <Box n={String(c.sessionsDone)} label="Sessions done" tone="text-[#1c2b3a]" />
        <Box n={String(c.sent)} label="Asked" tone="text-[#0e8f88]" />
        <Box n={String(c.opened)} label="Opened the link" tone="text-[#0e8f88]" />
        <Box n={`+${c.gained}`} label="New Google reviews" tone="text-[#15803d]" />
      </div>
    </section>
  );
}

function Sheet({ v, studio, artist, onClose }: { v: AskVisit; studio: string; artist: string; onClose: () => void }) {
  const first = v.name.split(/\s+/)[0] ?? v.name;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" role="dialog" aria-modal="true" aria-label={`Ask ${v.name} for a Google review`}>
      <div className="w-full max-w-md rounded-t-3xl bg-white p-4 pb-6">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-base font-extrabold text-[#1c2b3a]">Ask {v.name} for a review</p>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-[#7b8a9c]"><X size={18} /></button>
        </div>
        <p className="mt-1 text-xs text-[#7b8a9c]">This text goes to her phone, from your number:</p>
        <div className="mt-2 flex gap-2 rounded-2xl bg-[#f1f5f9] p-3">
          <MessageSquareText size={16} className="mt-0.5 shrink-0 text-[#0e8f88]" />
          <p className="text-sm leading-snug text-[#1c2b3a]">{reviewText(first, studio, artist)}</p>
        </div>
        <button type="button" disabled className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0e8f88] py-3 text-sm font-bold text-white opacity-50">
          <Send size={15} /> Send
        </button>
        <p className="mt-2 text-center text-[11px] font-semibold text-[#b98900]">Preview: sending is off for now.</p>
      </div>
    </div>
  );
}

export function ReviewAskConnected({ visits, counts, studio, artist, listing, showText }: { visits: AskVisit[]; counts: AskCounts; studio: string; artist: string; listing: string; showText?: boolean }) {
  const [open, setOpen] = useState<AskVisit | null>(showText ? visits.find((v) => !v.asked) ?? null : null);
  return (
    <div className="space-y-3">
      <Counts c={counts} />
      <p className="flex items-center gap-1.5 px-1 text-xs text-[#52627a]">
        <Check size={13} className="text-[#15803d]" /> Connected to <span className="font-semibold text-[#1c2b3a]">{listing}</span>
      </p>
      <section className="rounded-2xl border border-[#e4ebf2] bg-white px-4 py-1">
        <p className="pt-2 text-sm font-bold text-[#1c2b3a]">Session done</p>
        <ul>
          {visits.map((v) => (
            <li key={v.id} className="flex items-center gap-2 border-b border-[#eef3f8] py-2.5 last:border-0">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[#1c2b3a]">{v.name}</span>
                <span className="block text-[11px] text-[#7b8a9c]">{v.when}</span>
              </span>
              {v.asked ? (
                <span className="shrink-0 rounded-full bg-[#e6f7ee] px-2.5 py-1 text-[11px] font-bold text-[#15803d]">Asked {v.asked}</span>
              ) : (
                <button type="button" onClick={() => setOpen(v)}
                  className="flex shrink-0 items-center gap-1 rounded-full bg-[#fff7e0] px-3 py-1.5 text-xs font-bold text-[#8a6100] active:opacity-80">
                  <Star size={12} className="fill-[#f5b301] text-[#f5b301]" /> Ask for a Google review
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <p className="px-1 text-[11px] leading-snug text-[#9aa8b8]">Every client gets the same short text. Google does not allow gifts for reviews or asking only some clients.</p>
      {open && <Sheet v={open} studio={studio} artist={artist} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function ReviewAskConnect({ video }: { video: string }) {
  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-[#e4ebf2] bg-white p-4 text-center">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#fff7e0]"><Star size={20} className="fill-[#f5b301] text-[#f5b301]" /></span>
        <p className="mt-2 text-lg font-extrabold text-[#1c2b3a]">Get more 5-star reviews</p>
        <p className="mt-1 text-sm text-[#52627a]">Connect your Google listing. Then, after each session, ask your client for a review with one tap.</p>
      </section>
      <section className="overflow-hidden rounded-2xl border border-[#e4ebf2] bg-white">
        <p className="px-4 pt-3 text-sm font-bold text-[#1c2b3a]">No Google listing yet? Watch this first</p>
        <div className="mt-2 aspect-video w-full bg-black">
          <iframe src={video} title="How to create your Google Business listing" className="h-full w-full" loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowFullScreen />
        </div>
      </section>
      <button type="button" disabled className="w-full rounded-xl bg-[#0e8f88] py-3 text-sm font-bold text-white opacity-60">Connect Google</button>
      <p className="text-center text-[11px] font-semibold text-[#b98900]">Preview: connecting is not built yet.</p>
    </div>
  );
}
