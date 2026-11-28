import type { Metadata } from "next";
import { googleUrlFor, loadCalendarEntry, whenText } from "@/lib/add-to-calendar";
import { loadStudioLogo, loadStudioPin, mapTilesFor, type MapPin } from "@/lib/cal-page-extras";

/* Public "add to my calendar" page (no login, 11/28/2026). The client opens it
   from the booking text: /cal/<studio location id>/<her contact id>. It shows
   her next confirmed appointment and two buttons: Apple/Outlook (.ics file)
   and Google Calendar. Read only; see src/lib/add-to-calendar.ts.
   Owner rule (11/28/2026): the two calendar buttons are the ONLY things she
   can tap. The studio logo and the map are plain pictures, no links out. */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Add to my calendar",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  // No auto-links on iPhone (phone numbers / addresses): only the 2 buttons can be tapped.
  formatDetection: { telephone: false, address: false, email: false },
};

/* Brand marks on the two buttons so each one reads as Apple / Google at a
   glance (owner request 11/28/2026). Inline SVG: no extra request, and the
   Apple mark follows the button's text color. */
function AppleLogo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" className="-mt-0.5 shrink-0">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

function GoogleLogo() {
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
function MapPicture({ pin }: { pin: MapPin }) {
  const m = mapTilesFor(pin);
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative mt-4 h-[150px] select-none overflow-hidden rounded-xl border border-[#eadfe4] bg-[#eef0ec]"
      style={{ WebkitTouchCallout: "none" }}
    >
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
        <path fill="#8a2f5c" stroke="#fff" strokeWidth="1.5" d="M12 1C6 1 1.5 5.4 1.5 11.2 1.5 19 12 31 12 31s10.5-12 10.5-19.8C22.5 5.4 18 1 12 1z" />
        <circle cx="12" cy="11.3" r="4" fill="#fff" />
      </svg>
      <span className="absolute bottom-0 right-0 rounded-tl bg-white/90 px-1.5 text-[10px] leading-4 text-[#333]">© OpenStreetMap contributors</span>
    </div>
  );
}

export default async function AddToCalendarPage({ params }: { params: { loc: string; cid: string } }) {
  const e = await loadCalendarEntry(params.loc, params.cid).catch(() => null);
  const [logo, pin] = e
    ? await Promise.all([loadStudioLogo(params.loc), e.address ? loadStudioPin(e.address) : Promise.resolve(null)])
    : [null, null];

  return (
    <main className="min-h-screen bg-[#faf7f8] px-4 py-10 text-[#1d1b24]">
      <div className="mx-auto flex max-w-sm flex-col gap-5">
        {e ? (
          <>
            {logo ? (
              /* Fixed-height box: a late logo can't push the buttons down. */
              <div className="pointer-events-none flex h-16 select-none items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logo} alt={e.studio} draggable={false} className="max-h-16 max-w-[220px] object-contain" />
              </div>
            ) : null}
            <div className="text-center text-sm font-medium uppercase tracking-wider text-[#8a2f5c]">Your appointment</div>
            <div className="rounded-2xl border border-[#eadfe4] bg-white p-5 shadow-sm">
              <h1 className="text-xl font-semibold leading-snug">{e.title}</h1>
              <p className="mt-3 text-[15px]">{whenText(e)}</p>
              {e.address ? <p className="mt-1 text-[15px] text-[#6b6876]">{e.address}</p> : null}
              {pin ? <MapPicture pin={pin} /> : null}
            </div>
            <a
              href={`/api/cal/${encodeURIComponent(params.loc)}/${encodeURIComponent(params.cid)}`}
              className="flex items-center justify-center gap-2.5 rounded-xl bg-[#1d1b24] px-4 py-3.5 text-[15px] font-semibold text-white"
            >
              <AppleLogo />
              Add to Apple Calendar
            </a>
            <a
              href={googleUrlFor(e)}
              className="flex items-center justify-center gap-2.5 rounded-xl border border-[#1d1b24] bg-white px-4 py-3.5 text-[15px] font-semibold text-[#1d1b24]"
            >
              <GoogleLogo />
              Add to Google Calendar
            </a>
            <p className="text-center text-sm text-[#6b6876]">Need to change the time? Just reply to our text and we&apos;ll help.</p>
          </>
        ) : (
          <div className="rounded-2xl border border-[#eadfe4] bg-white p-5 text-center shadow-sm">
            <h1 className="text-lg font-semibold">We couldn&apos;t find your appointment</h1>
            <p className="mt-2 text-[15px] text-[#6b6876]">It may have been moved or cancelled. Just reply to our text and we&apos;ll help.</p>
          </div>
        )}
      </div>
    </main>
  );
}
