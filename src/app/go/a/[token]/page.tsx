import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { googleDirectionsUrl, loadStudioPlaceForFunnel } from "@/lib/directions";
import { loadStudioLogo, loadStudioPin } from "@/lib/cal-page-extras";
import { readCalToken } from "@/lib/cal-token";
import { loadCalendarEntryByAppointment } from "@/lib/add-to-calendar";
import { DirectionsScreen } from "@/components/studio-page/DirectionsScreen";

/* "Get directions" from the booking confirmation email (owner, 11/29/2026):
   /go/a/<signed token>. The token names the studio and the funnel she booked
   on (src/lib/cal-token.ts), so the email never carries her contact id, and
   on an account with two studios the funnel picks the right address. Same
   screen as the reminder text's link. Read only. */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Directions",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  formatDetection: { telephone: false, address: false, email: false },
};

export default async function DirectionsFromEmail({ params }: { params: { token: string } }) {
  const t = readCalToken(params.token);
  /* Only while her appointment is still on that studio's calendar: an old
     email's link must never show a studio that left (its account can be
     wiped and handed to a new studio). */
  const e = t?.slug ? await loadCalendarEntryByAppointment(t.locationId, t.appointmentId, t.slug).catch(() => null) : null;
  const p = e && t?.slug ? await loadStudioPlaceForFunnel(t.locationId, t.slug).catch(() => null) : null;
  if (p && /Android/i.test(headers().get("user-agent") ?? "")) redirect(googleDirectionsUrl(p));
  const [logo, pin] = p && t ? await Promise.all([loadStudioLogo(t.locationId), loadStudioPin(p.address)]) : [null, null];
  return <DirectionsScreen p={p} logo={logo} pin={pin} />;
}
