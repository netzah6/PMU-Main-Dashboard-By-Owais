import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { appleDirectionsUrl, googleDirectionsUrl, loadStudioPlace } from "@/lib/directions";
import { loadStudioLogo, loadStudioPin } from "@/lib/cal-page-extras";
import { AppleLogo, GoogleLogo, MapPicture } from "@/components/studio-page/parts";

/* Public "directions to the studio" page (no login, 11/28/2026). The client
   opens it from the 2-hour reminder text: /go/<studio location id>/<her
   contact id>. Read only; see src/lib/directions.ts.

   Android phones go straight to Google Maps (there is no Apple Maps there).
   Everyone else sees the studio and two buttons, Apple Maps and Google Maps,
   because many iPhone users live in Google's apps (owner, 11/28/2026). Same
   one-screen look as the calendar page; only the two buttons can be tapped. */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Directions",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  formatDetection: { telephone: false, address: false, email: false },
};

export default async function DirectionsPage({ params }: { params: { loc: string; cid: string } }) {
  const p = await loadStudioPlace(params.loc, params.cid).catch(() => null);
  if (p && /Android/i.test(headers().get("user-agent") ?? "")) redirect(googleDirectionsUrl(p));
  const [logo, pin] = p ? await Promise.all([loadStudioLogo(params.loc), loadStudioPin(p.address)]) : [null, null];

  return (
    /* One screen, no scrolling: the same layout as /cal (see that page). */
    <main className="fixed inset-0 overflow-y-auto bg-[#faf7f8] px-4 text-[#1d1b24]">
      <style>{"html,body{overscroll-behavior:none}"}</style>
      <div className="mx-auto flex h-full w-full max-w-sm flex-col py-[clamp(12px,4vh,40px)]">
        <div aria-hidden="true" className="min-h-0 flex-[1_1_0px]" />
        {p ? (
          <>
            {logo ? (
              <div className="pointer-events-none mb-[clamp(8px,2.2vh,20px)] flex h-[clamp(28px,9vh,64px)] shrink-0 select-none items-center justify-center [@media(max-height:360px)]:hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logo} alt={p.studio} draggable={false} className="max-h-full max-w-[min(220px,100%)] object-contain" />
              </div>
            ) : null}
            <div className="mb-[clamp(8px,2.2vh,20px)] shrink-0 text-center text-sm font-medium uppercase tracking-wider text-[#8a2f5c] [@media(max-height:540px)]:hidden">
              Directions
            </div>
            <div className="shrink-0 rounded-t-2xl border-x border-t border-[#eadfe4] bg-white px-[clamp(14px,2.5vh,20px)] pt-[clamp(14px,2.5vh,20px)]">
              <h1 className="break-words text-[clamp(17px,2.6vh,20px)] font-semibold leading-snug">{p.studio || "The studio"}</h1>
              <p className="mt-[clamp(6px,1.4vh,12px)] break-words text-[15px] text-[#6b6876]">{p.address}</p>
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
              href={appleDirectionsUrl(p)}
              className="mb-[clamp(8px,2.2vh,20px)] flex shrink-0 items-center justify-center gap-2.5 rounded-xl bg-[#1d1b24] px-4 py-[clamp(10px,1.8vh,14px)] text-[15px] font-semibold text-white"
            >
              <AppleLogo />
              Open in Apple Maps
            </a>
            <a
              href={googleDirectionsUrl(p)}
              className="flex shrink-0 items-center justify-center gap-2.5 rounded-xl border border-[#1d1b24] bg-white px-4 py-[clamp(10px,1.8vh,14px)] text-[15px] font-semibold text-[#1d1b24]"
            >
              <GoogleLogo />
              Open in Google Maps
            </a>
            <p className="mt-[clamp(8px,2.2vh,20px)] shrink-0 text-center text-[13px] leading-snug text-[#6b6876] [@media(max-height:470px)]:hidden">
              Trouble finding the door? Just reply to our text and we&apos;ll help.
            </p>
          </>
        ) : (
          <div className="shrink-0 rounded-2xl border border-[#eadfe4] bg-white p-5 text-center shadow-sm">
            <h1 className="text-lg font-semibold">We couldn&apos;t load the directions</h1>
            <p className="mt-2 text-[15px] text-[#6b6876]">Please use the address in our text, or just reply and we&apos;ll help.</p>
          </div>
        )}
        <div aria-hidden="true" className="min-h-0 flex-[1_1_0px]" />
      </div>
    </main>
  );
}
