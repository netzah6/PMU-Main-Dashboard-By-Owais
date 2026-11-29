import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { googleDirectionsUrl, loadStudioPlace } from "@/lib/directions";
import { loadStudioLogo, loadStudioPin } from "@/lib/cal-page-extras";
import { DirectionsScreen } from "@/components/studio-page/DirectionsScreen";

/* Public "directions to the studio" page (no login, 11/28/2026). The client
   opens it from the 2-hour reminder text: /go/<studio location id>/<her
   contact id>. Read only; see src/lib/directions.ts.

   Android phones go straight to Google Maps (there is no Apple Maps there).
   Everyone else sees the studio and two buttons, Apple Maps and Google Maps,
   because many iPhone users live in Google's apps (owner, 11/28/2026). Same
   one-screen funnel look as the calendar page; only the two buttons can be
   tapped. */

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
  return <DirectionsScreen p={p} logo={logo} pin={pin} />;
}
