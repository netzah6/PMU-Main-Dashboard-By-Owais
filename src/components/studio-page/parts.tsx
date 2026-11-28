import type { ReactNode } from "react";
import { mapTilesFor, type MapPin } from "@/lib/cal-page-extras";
import { form, headline } from "@/components/studio-page/look";

/* Pieces shared by the client-facing one-screen pages: "add to my calendar"
   (/cal) and "directions to the studio" (/go). Owner rule (11/28/2026): on
   these pages only the buttons can be tapped; the logo and the map are
   plain pictures. */

/* Brand marks on the two buttons so each one reads as Apple / Google at a
   glance (owner request 11/28/2026). Inline SVG: no extra request, and the
   Apple mark follows the button's text color. */
export function AppleLogo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" className="-mt-0.5 shrink-0">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

export function GoogleLogo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" width="18" height="18" className="shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/* A still map of the studio's street: OpenStreetMap tiles with a pin in the
   middle. Not a link and not draggable (owner: nothing to tap but the two
   buttons). The tiles get the site's origin as referrer (OpenStreetMap asks
   for one) while the page itself keeps no-referrer for everything else. */
export function MapPicture({ pin }: { pin: MapPin }) {
  const m = mapTilesFor(pin);
  return (
    /* Fills the card's bottom part, which gets the screen's spare height (up
       to 170px of map). The picture hides itself when that is under 60px, so
       a short screen shows a little space instead of a thin strip of map. */
    <div
      aria-hidden="true"
      className="pointer-events-none relative min-h-0 flex-1 select-none [container-type:size]"
      style={{ WebkitTouchCallout: "none" }}
    >
      <div className="absolute inset-0 overflow-hidden rounded-xl border border-[#e4e7e9] bg-[#eef0ec] [@container(max-height:60px)]:hidden">
        <div className="absolute" style={{ left: `calc(50% - ${m.offsetX}px)`, top: `calc(50% - ${m.offsetY}px)` }}>
          {m.tiles.map((t) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={t.src}
              src={t.src}
              alt=""
              width={256}
              height={256}
              draggable={false}
              referrerPolicy="origin"
              className="absolute h-[256px] w-[256px] max-w-none"
              style={{ left: t.left, top: t.top }}
            />
          ))}
        </div>
        <svg viewBox="0 0 24 32" width="26" height="35" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full drop-shadow">
          <path fill="#0e9c9c" stroke="#fff" strokeWidth="1.5" d="M12 1C6 1 1.5 5.4 1.5 11.2 1.5 19 12 31 12 31s10.5-12 10.5-19.8C22.5 5.4 18 1 12 1z" />
          <circle cx="12" cy="11.3" r="4" fill="#fff" />
        </svg>
        <span className="absolute bottom-0 right-0 rounded-tl bg-white/90 px-1.5 text-[10px] leading-4 text-[#333]">© OpenStreetMap contributors</span>
      </div>
    </div>
  );
}

/* The page frame, in the funnel look (see look.ts): the funnel's teal top bar
   with a short label, then one centered column that fits the screen without
   scrolling (owner 11/28/2026). Every piece in the column keeps its natural
   size except the map, which takes the spare height and gives it back first
   on a short screen. The two flexible spacers center the column. If a huge
   text zoom ever makes the column taller than the screen, it starts at the
   top and the page scrolls (last resort) instead of hiding text. */
export function StudioScreen({ bar, icon, children }: { bar: string; icon: "calendar" | "pin"; children: ReactNode }) {
  return (
    <main className={`fixed inset-0 flex flex-col overflow-y-auto bg-white text-[#111315] ${form.className}`}>
      {/* Stops the pull-down bounce / pull-to-refresh on this page only. */}
      <style>{"html,body{overscroll-behavior:none;background:#fff}"}</style>
      <div className="flex min-h-[30px] shrink-0 items-center justify-center gap-1.5 bg-[#17c3c3] px-3.5 py-1.5 text-center [@media(max-height:400px)]:hidden">
        {icon === "calendar" ? <CalendarIcon /> : <PinIcon />}
        <span className={`${headline.className} text-[13.5px] leading-[1.3] text-[#111]`}>{bar}</span>
      </div>
      <div className="mx-auto flex min-h-0 w-full max-w-sm flex-1 flex-col px-4 py-[clamp(12px,4vh,40px)]">
        <div aria-hidden="true" className="min-h-0 flex-[1_1_0px]" />
        {children}
        <div aria-hidden="true" className="min-h-0 flex-[1_1_0px]" />
      </div>
    </main>
  );
}

/* The studio's logo in a fixed-height box, so a late logo can't push the
   buttons down. A plain picture (not a link). */
export function StudioLogo({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="pointer-events-none mb-[clamp(8px,2.2vh,20px)] flex h-[clamp(28px,9vh,64px)] shrink-0 select-none items-center justify-center [@media(max-height:360px)]:hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} draggable={false} className="max-h-full max-w-[min(220px,100%)] object-contain" />
    </div>
  );
}

/* The card, like the funnel's "Your appointment is confirmed" box: mint with
   a teal border. Two stacked pieces: the text (never shrinks) and the bottom
   with the map (the only part that shrinks). The bottom piece overlaps the
   top one by 1px so no thin white seam shows between them on the mint. */
export function StudioCard({ title, lines, pin }: { title: string; lines: ReactNode; pin: MapPin | null }) {
  return (
    <>
      <div className="shrink-0 rounded-t-xl border-x border-t border-[#17c3c3] bg-[#f0fbfa] px-[clamp(14px,2.5vh,18px)] pt-[clamp(14px,2.5vh,18px)]">
        <h1 className={`${headline.className} break-words text-[clamp(17px,2.6vh,19px)] font-bold leading-snug text-[#0e9c9c]`}>{title}</h1>
        {lines}
      </div>
      <div
        className={`-mt-px mb-[clamp(8px,2.2vh,20px)] flex min-h-0 flex-col rounded-b-xl border-x border-b border-[#17c3c3] bg-[#f0fbfa] px-[clamp(14px,2.5vh,18px)] pb-[clamp(14px,2.5vh,18px)] shadow-[0_24px_48px_-20px_rgba(17,19,21,.28),0_4px_14px_-8px_rgba(17,19,21,.14)] ${
          pin
            ? "max-h-[calc(170px+clamp(10px,2vh,16px)+clamp(14px,2.5vh,18px))] flex-[1000_1_0px] pt-[clamp(10px,2vh,16px)] [@media(max-height:500px)]:flex-none [@media(max-height:500px)]:pt-0"
            : "flex-none"
        }`}
      >
        {pin ? (
          <div className="flex min-h-0 flex-1 flex-col [@media(max-height:500px)]:hidden">
            <MapPicture pin={pin} />
          </div>
        ) : null}
      </div>
    </>
  );
}

/* The funnel's main button (teal gradient, dark text) and a matching outline
   button for the second choice. */
const BTN = "flex shrink-0 items-center justify-center gap-2.5 rounded-xl px-4 py-[clamp(10px,1.8vh,14px)] text-[15px] font-bold";

export function MainButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className={`${BTN} mb-[clamp(8px,2.2vh,16px)] bg-[linear-gradient(100deg,#5adbd4,#17c3c3_60%,#0e9c9c)] text-[#0d2b33] shadow-[0_10px_22px_-10px_rgba(23,195,195,.55)] active:brightness-95`}
    >
      {children}
    </a>
  );
}

export function SecondButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={`${BTN} border-[1.5px] border-[#0e9c9c] bg-white text-[#0d2b33] active:bg-[#f0fbfa]`}>
      {children}
    </a>
  );
}

export function HelpNote({ children }: { children: ReactNode }) {
  return (
    <p className="mt-[clamp(8px,2.2vh,20px)] shrink-0 text-center text-[13px] leading-snug text-[#6f777d] [@media(max-height:470px)]:hidden">{children}</p>
  );
}

export function ErrorCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="shrink-0 rounded-xl border border-[#e4e7e9] bg-white p-5 text-center shadow-[0_24px_48px_-20px_rgba(17,19,21,.28),0_4px_14px_-8px_rgba(17,19,21,.14)]">
      <h1 className={`${headline.className} text-lg font-bold`}>{title}</h1>
      <p className="mt-2 text-[15px] text-[#6f777d]">{text}</p>
    </div>
  );
}

/* Small dark icons for the top bar, like the funnel's map-pin icon. */
function PinIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="#111" className="shrink-0">
      <path d="M12 2C8.1 2 5 5.1 5 9c0 5.2 7 13 7 13s7-7.8 7-13c0-3.9-3.1-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="#111" className="shrink-0">
      <path d="M7 2h2v2h6V2h2v2h3a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3V2zm12 8H5v9h14v-9zm-9.3 6.6-2.6-2.6 1.4-1.4 1.2 1.2 3.8-3.8 1.4 1.4-5.2 5.2z" />
    </svg>
  );
}

