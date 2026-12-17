import type { Metadata } from "next";
import { headers } from "next/headers";
import { CAL_SAMPLE_NOTE, sampleCalEntry } from "@/lib/cal-sample";
import { CalendarScreen, isInAppIphone } from "@/components/studio-page/CalendarScreen";

/* What a client sees after tapping "Add to my calendar", shown to the TEAM
   from the thank-you preview (?preview=thankyou). Made-up data, nothing
   real; real clients get /cal/a/<token> for their own appointment. */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Add to my calendar (sample)",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  formatDetection: { telephone: false, address: false, email: false },
};

export default function SampleCalendar() {
  return (
    <CalendarScreen
      e={sampleCalEntry()}
      logo={null}
      pin={null}
      icsHref="/api/cal/sample"
      inAppIphone={isInAppIphone(headers().get("user-agent") ?? "")}
      sampleNote={CAL_SAMPLE_NOTE}
    />
  );
}
