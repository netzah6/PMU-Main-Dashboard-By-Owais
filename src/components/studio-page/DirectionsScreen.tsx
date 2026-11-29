import { appleDirectionsUrl, googleDirectionsUrl, type StudioPlace } from "@/lib/directions";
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

/* The "directions to the studio" screen, shared by the 2-hour reminder text's
   link (/go/<loc>/<cid>) and the confirmation email's link (/go/a/<token>).
   Owner rules (11/28/2026): one screen, the funnel look, only the two map
   buttons can be tapped. */
export function DirectionsScreen({ p, logo, pin }: { p: StudioPlace | null; logo: string | null; pin: MapPin | null }) {
  return (
    <StudioScreen bar="Directions to the studio">
      {p ? (
        <>
          {logo ? <StudioLogo src={logo} alt={p.studio} /> : null}
          <StudioCard
            title={p.studio || "The studio"}
            pin={pin}
            lines={<p className="mt-[clamp(6px,1.4vh,10px)] break-words text-[15px] text-[#3d4348]">{p.address}</p>}
          />
          <MainButton href={appleDirectionsUrl(p)}>
            <AppleLogo />
            Open in Apple Maps
          </MainButton>
          <SecondButton href={googleDirectionsUrl(p)}>
            <GoogleLogo />
            Open in Google Maps
          </SecondButton>
          <HelpNote>Trouble finding the door? Just reply to our text and we&apos;ll help.</HelpNote>
        </>
      ) : (
        <ErrorCard title="We couldn't load the directions" text="Please use the address in our text, or just reply and we'll help." />
      )}
    </StudioScreen>
  );
}
