import type { Metadata } from "next";
import { headers } from "next/headers";
import { loadCalendarEntry } from "@/lib/add-to-calendar";
import { loadStudioLogo, loadStudioPin } from "@/lib/cal-page-extras";
import { CalendarScreen, isInAppIphone } from "@/components/studio-page/CalendarScreen";

/* Public "add to my calendar" page (no login, 11/28/2026). The client opens it
   from the booking text: /cal/<studio location id>/<her contact id>. It shows
   her next confirmed appointment and two buttons: Apple/Outlook (.ics file)
   and Google Calendar. Read only; see src/lib/add-to-calendar.ts. The screen
   itself is shared with /cal/a/<token> (CalendarScreen). */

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
    <CalendarScreen
      e={e}
      logo={logo}
      pin={pin}
      icsHref={`/api/cal/${encodeURIComponent(params.loc)}/${encodeURIComponent(params.cid)}`}
      inAppIphone={isInAppIphone(headers().get("user-agent") ?? "")}
    />
  );
}
