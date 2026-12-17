import { googleUrlFor, whenText, type CalEntry } from "@/lib/add-to-calendar";
import type { MapPin } from "@/lib/cal-page-extras";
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

/* The "add to my calendar" screen, shared by the link in the booking text
   (/cal/<loc>/<cid>) and the button on the funnel's thank-you page
   (/cal/a/<token>). Owner rules (11/28/2026): the two calendar buttons are
   the ONLY things she can tap; one screen, no scrolling; the funnel look.

   Inside the Instagram / Facebook app on an iPhone, the Apple Calendar file
   may not open (their built-in browser). There a short line says how to open
   the page in Safari; Google Calendar works either way. */
export function CalendarScreen({ e, logo, pin, icsHref, inAppIphone, notFoundText, sampleNote }: {
  e: CalEntry | null;
  logo: string | null;
  pin: MapPin | null;
  icsHref: string;
  inAppIphone: boolean;
  notFoundText?: string;
  /** Team preview only (/cal/sample): a small line on top saying this is a sample. */
  sampleNote?: string;
}) {
  return (
    <StudioScreen>
      {e ? (
        <>
          {sampleNote ? (
            <p className="mb-3 rounded-full bg-[#fff4d6] px-3 py-1.5 text-center text-[12.5px] font-semibold text-[#7a5a00]">{sampleNote}</p>
          ) : null}
          {logo ? <StudioLogo src={logo} alt={e.studio} /> : null}
          <StudioCard
            title={e.title}
            pin={pin}
            lines={
              <>
                <p className="mt-[clamp(6px,1.4vh,10px)] text-[17px] font-bold leading-snug text-black">{whenText(e)}</p>
                {e.address ? <p className="mt-1 break-words text-[14px] text-[#6f777d]">{e.address}</p> : null}
              </>
            }
          />
          <MainButton href={icsHref}>
            <AppleLogo />
            Add to Apple Calendar
          </MainButton>
          <SecondButton href={googleUrlFor(e)}>
            <GoogleLogo />
            Add to Google Calendar
          </SecondButton>
          {inAppIphone ? (
            <HelpNote>If Apple Calendar doesn&apos;t open, tap ••• at the top and choose &quot;Open in Safari&quot;.</HelpNote>
          ) : (
            <HelpNote>Need to change the time? Just reply to our text and we&apos;ll help.</HelpNote>
          )}
        </>
      ) : (
        <ErrorCard
          title="We couldn't find your appointment"
          text={notFoundText ?? "It may have been moved or cancelled. Just reply to our text and we'll help."}
        />
      )}
    </StudioScreen>
  );
}

/** Instagram / Facebook built-in browser on an iPhone (Meta's own markers). */
export function isInAppIphone(ua: string): boolean {
  return /iPhone|iPad|iPod/i.test(ua) && /FBAN|FBAV|FBIOS|FB_IAB|Instagram/i.test(ua);
}
