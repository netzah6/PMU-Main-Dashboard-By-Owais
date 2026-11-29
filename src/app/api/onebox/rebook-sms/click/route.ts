import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";

/* The "your time has passed" text's link is /<slug>/<contactId>/confirm?via=rebook
   (src/lib/rebook-sms.ts). The middleware sends that request here first: we
   note the first open on her rebook_sms_people row, then send her on to the
   normal confirm link — her time has passed, so the page opens on the
   calendar to pick a new one. Mirrors /api/onebox/pick-sms/click.
   Public by design — the contact id in the path is the same bearer the link
   already carries, and nothing comes back but a redirect. Phones that build
   a link preview count as an open too. */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const slug = String(req.headers.get("x-ob-slug") ?? req.nextUrl.searchParams.get("slug") ?? "").trim().toLowerCase();
  const contact = String(req.headers.get("x-ob-contact") ?? req.nextUrl.searchParams.get("t") ?? "").trim();
  const host = (req.headers.get("host") ?? "book.pmu-care.com").toLowerCase();
  const origin = `${req.nextUrl.protocol}//${host}`;
  if (!/^[a-z0-9-]{1,80}$/.test(slug) || !/^[A-Za-z0-9]{8,40}$/.test(contact)) {
    return NextResponse.redirect(`${origin}/`, { status: 302, headers: NO_STORE });
  }
  try {
    await createServiceClient().from("rebook_sms_people")
      .update({ clicked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("contact_id", contact).is("clicked_at", null);
  } catch {
    /* The stamp is bookkeeping — she still reaches her page. */
  }
  return NextResponse.redirect(`${origin}/${slug}/${contact}/confirm`, { status: 302, headers: NO_STORE });
}
