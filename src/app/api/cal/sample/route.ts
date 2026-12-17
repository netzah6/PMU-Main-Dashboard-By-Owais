import { NextResponse } from "next/server";
import { icsFor } from "@/lib/add-to-calendar";
import { sampleCalEntry } from "@/lib/cal-sample";

/* The .ics behind "Add to Apple Calendar" on the team's sample page
   (/cal/sample). Made-up appointment only. */

export const dynamic = "force-dynamic";

export async function GET() {
  return new NextResponse(icsFor(sampleCalEntry()), {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="sample-appointment.ics"',
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
