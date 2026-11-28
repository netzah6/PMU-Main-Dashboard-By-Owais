import type { Metadata } from "next";
import { googleUrlFor, loadCalendarEntry, whenText } from "@/lib/add-to-calendar";
import { loadStudioLogo, loadStudioPin } from "@/lib/cal-page-extras";
import { headline } from "@/components/studio-page/look";
import {
  AppleLogo,
  ErrorCard,
  GoogleLogo,
  HelpNote,
  MainButton,
  SecondButton,
  StudioCard,
  StudioLogo,
  StudioScreen,
} from "@/components/studio-page/parts";

/* Public "add to my calendar" page (no login, 11/28/2026). The client opens it
   from the booking text: /cal/<studio location id>/<her contact id>. It shows
   her next confirmed appointment and two buttons: Apple/Outlook (.ics file)
   and Google Calendar. Read only; see src/lib/add-to-calendar.ts.
   Owner rules (11/28/2026): the two calendar buttons are the ONLY things she
   can tap (the studio logo and the map are plain pictures, no links out); one
   screen, no scrolling; the same look as the booking funnel (look.ts). */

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
    <StudioScreen bar="Your appointment is confirmed" icon="calendar">
      {e ? (
        <>
          {logo ? <StudioLogo src={logo} alt={e.studio} /> : null}
          <StudioCard
            title={e.title}
            pin={pin}
            lines={
              <>
                <p className={`${headline.className} mt-[clamp(6px,1.4vh,10px)] text-[15.5px] font-bold text-black`}>{whenText(e)}</p>
                {e.address ? <p className="mt-1 break-words text-[14px] text-[#6f777d]">{e.address}</p> : null}
              </>
            }
          />
          <MainButton href={`/api/cal/${encodeURIComponent(params.loc)}/${encodeURIComponent(params.cid)}`}>
            <AppleLogo />
            Add to Apple Calendar
          </MainButton>
          <SecondButton href={googleUrlFor(e)}>
            <GoogleLogo />
            Add to Google Calendar
          </SecondButton>
          <HelpNote>Need to change the time? Just reply to our text and we&apos;ll help.</HelpNote>
        </>
      ) : (
        <ErrorCard
          title="We couldn't find your appointment"
          text="It may have been moved or cancelled. Just reply to our text and we'll help."
        />
      )}
    </StudioScreen>
  );
}
