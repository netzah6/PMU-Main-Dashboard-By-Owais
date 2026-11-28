import type { Metadata } from "next";
import { googleUrlFor, loadCalendarEntry, whenText } from "@/lib/add-to-calendar";
import { loadStudioLogo, loadStudioPin } from "@/lib/cal-page-extras";
import { AppleLogo, GoogleLogo, MapPicture } from "@/components/studio-page/parts";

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

export default async function AddToCalendarPage({ params }: { params: { loc: string; cid: string } }) {
  const e = await loadCalendarEntry(params.loc, params.cid).catch(() => null);
  const [logo, pin] = e
    ? await Promise.all([loadStudioLogo(params.loc), e.address ? loadStudioPin(e.address) : Promise.resolve(null)])
    : [null, null];

  return (
    /* One screen, no scrolling (owner 11/28/2026). The page is pinned to the
       visible screen and laid out as one column:
       - every piece keeps its natural size except the map, which gets the
         spare height (up to 170px) and gives it back first on a short screen;
       - the logo scales with the screen; the label, the map and the help note
         are left out on very short screens;
       - the two flexible spacers center the column. If a huge text zoom ever
         makes the column taller than the screen, it starts at the top and the
         page scrolls (last resort) instead of hiding text under the buttons. */
    <main className="fixed inset-0 overflow-y-auto bg-[#faf7f8] px-4 text-[#1d1b24]">
      {/* Stops the pull-down bounce / pull-to-refresh on this page only. */}
      <style>{"html,body{overscroll-behavior:none}"}</style>
      <div className="mx-auto flex h-full w-full max-w-sm flex-col py-[clamp(12px,4vh,40px)]">
        <div aria-hidden="true" className="min-h-0 flex-[1_1_0px]" />
        {e ? (
          <>
            {logo ? (
              /* Fixed-height box: a late logo can't push the buttons down. */
              <div className="pointer-events-none mb-[clamp(8px,2.2vh,20px)] flex h-[clamp(28px,9vh,64px)] shrink-0 select-none items-center justify-center [@media(max-height:360px)]:hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logo} alt={e.studio} draggable={false} className="max-h-full max-w-[min(220px,100%)] object-contain" />
              </div>
            ) : null}
            <div className="mb-[clamp(8px,2.2vh,20px)] shrink-0 text-center text-sm font-medium uppercase tracking-wider text-[#8a2f5c] [@media(max-height:540px)]:hidden">
              Your appointment
            </div>
            {/* The card is two stacked pieces: the text (never shrinks) and the
                bottom with the map (the only part that shrinks). */}
            <div className="shrink-0 rounded-t-2xl border-x border-t border-[#eadfe4] bg-white px-[clamp(14px,2.5vh,20px)] pt-[clamp(14px,2.5vh,20px)]">
              <h1 className="break-words text-[clamp(17px,2.6vh,20px)] font-semibold leading-snug">{e.title}</h1>
              <p className="mt-[clamp(6px,1.4vh,12px)] text-[15px]">{whenText(e)}</p>
              {e.address ? <p className="mt-1 break-words text-[15px] text-[#6b6876]">{e.address}</p> : null}
            </div>
            <div
              className={`mb-[clamp(8px,2.2vh,20px)] flex min-h-0 flex-col rounded-b-2xl border-x border-b border-[#eadfe4] bg-white px-[clamp(14px,2.5vh,20px)] pb-[clamp(14px,2.5vh,20px)] ${
                pin
                  ? "max-h-[calc(170px+clamp(10px,2vh,16px)+clamp(14px,2.5vh,20px))] flex-[1000_1_0px] pt-[clamp(10px,2vh,16px)] [@media(max-height:500px)]:flex-none [@media(max-height:500px)]:pt-0"
                  : "flex-none"
              }`}
            >
              {pin ? (
                <div className="flex min-h-0 flex-1 flex-col [@media(max-height:500px)]:hidden">
                  <MapPicture pin={pin} />
                </div>
              ) : null}
            </div>
            <a
              href={`/api/cal/${encodeURIComponent(params.loc)}/${encodeURIComponent(params.cid)}`}
              className="mb-[clamp(8px,2.2vh,20px)] flex shrink-0 items-center justify-center gap-2.5 rounded-xl bg-[#1d1b24] px-4 py-[clamp(10px,1.8vh,14px)] text-[15px] font-semibold text-white"
            >
              <AppleLogo />
              Add to Apple Calendar
            </a>
            <a
              href={googleUrlFor(e)}
              className="flex shrink-0 items-center justify-center gap-2.5 rounded-xl border border-[#1d1b24] bg-white px-4 py-[clamp(10px,1.8vh,14px)] text-[15px] font-semibold text-[#1d1b24]"
            >
              <GoogleLogo />
              Add to Google Calendar
            </a>
            <p className="mt-[clamp(8px,2.2vh,20px)] shrink-0 text-center text-[13px] leading-snug text-[#6b6876] [@media(max-height:470px)]:hidden">
              Need to change the time? Just reply to our text and we&apos;ll help.
            </p>
          </>
        ) : (
          <div className="shrink-0 rounded-2xl border border-[#eadfe4] bg-white p-5 text-center shadow-sm">
            <h1 className="text-lg font-semibold">We couldn&apos;t find your appointment</h1>
            <p className="mt-2 text-[15px] text-[#6b6876]">It may have been moved or cancelled. Just reply to our text and we&apos;ll help.</p>
          </div>
        )}
        <div aria-hidden="true" className="min-h-0 flex-[1_1_0px]" />
      </div>
    </main>
  );
}
