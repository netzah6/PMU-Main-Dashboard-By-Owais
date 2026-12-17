import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { calGo } from "@/lib/cal-direct";
import { googleUrlFor, loadCalendarEntryByAppointment } from "@/lib/add-to-calendar";
import { loadStudioLogo, loadStudioPin } from "@/lib/cal-page-extras";
import { readCalToken } from "@/lib/cal-token";
import { CalendarScreen, isInAppIphone } from "@/components/studio-page/CalendarScreen";

/* "Add to my calendar" from the funnel's thank-you page (owner, 11/29/2026):
   /cal/a/<signed token>. Same screen as the booking-text link, but for the
   EXACT appointment she just paid for (src/lib/cal-token.ts). Read only. */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Add to my calendar",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  formatDetection: { telephone: false, address: false, email: false },
};

export default async function AddPaidBookingToCalendar({ params, searchParams }: { params: { token: string }; searchParams: { go?: string } }) {
  const t = readCalToken(params.token);
  const e = t ? await loadCalendarEntryByAppointment(t.locationId, t.appointmentId, t.slug).catch(() => null) : null;
  /* ?go=google / ?go=apple (lib/cal-direct, owner 12/17/2026): straight to
     the calendar app, no two-button page. Appointment not found → the page
     below with its "couldn't find" card, as before. */
  const go = calGo(searchParams?.go);
  if (e && go === "google") redirect(googleUrlFor(e));
  if (e && go === "apple") redirect(`/api/cal/a/${encodeURIComponent(params.token)}`);
  const [logo, pin] = e && t
    ? await Promise.all([loadStudioLogo(t.locationId), e.address ? loadStudioPin(e.address) : Promise.resolve(null)])
    : [null, null];
  return (
    <CalendarScreen
      e={e}
      logo={logo}
      pin={pin}
      icsHref={`/api/cal/a/${encodeURIComponent(params.token)}`}
      inAppIphone={isInAppIphone(headers().get("user-agent") ?? "")}
      notFoundText="It can take a minute to show up. Try again shortly, or use the link in our text."
    />
  );
}
