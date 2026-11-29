import { NextResponse } from "next/server";
import { icsFor, loadCalendarEntryByAppointment } from "@/lib/add-to-calendar";
import { readCalToken } from "@/lib/cal-token";

/* The .ics file behind "Add to Apple Calendar" on /cal/a/<token> (the
   thank-you page button, 11/29/2026). Public, read only, signed link. */

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { token: string } }) {
  const t = readCalToken(params.token);
  const e = t ? await loadCalendarEntryByAppointment(t.locationId, t.appointmentId, t.slug).catch(() => null) : null;
  if (!e) return NextResponse.json({ error: "Appointment not found" }, { status: 404 });
  return new NextResponse(icsFor(e), {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="appointment.ics"',
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
