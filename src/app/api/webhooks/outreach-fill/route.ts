import { NextRequest, NextResponse } from "next/server";
import { agencyHeaders } from "@/lib/first-cycle";
import { FIELD_MONTH, FIELD_PLACE, FIELD_SENDER, outreachMonth, outreachPlace, outreachSender } from "@/lib/outreach-fill";

export const maxDuration = 30;

/* After-demo series (#179, owner 12/24/2026). The GHL workflow "#179 After-demo series"
   calls this with { contact_id } before each text or email. We write three contact
   fields the messages use: Outreach Sender, Outreach Place, Outreach Month (rules in
   lib/outreach-fill). Nothing is ever sent to the artist from here.
   No secret (same as the other GHL workflow routes): it only fills these three fields
   on a contact that exists, and the caller gets back only the three values. */

const GHL = "https://services.leadconnectorhq.com";
const AREA_FIELD = "uh5NgGMi7u4iFa6OQino"; // contact.what_area_do_you_serve

type Contact = { firstName?: string; lastName?: string; contactName?: string; assignedTo?: string; state?: string; customFields?: { id: string; value?: unknown }[] };

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const contactId = String(body.contact_id ?? "").trim();
  if (!/^[A-Za-z0-9]{8,40}$/.test(contactId)) return NextResponse.json({ error: "contact_id missing" }, { status: 400 });

  const a = await agencyHeaders();
  if ("error" in a) return NextResponse.json({ error: "GHL unavailable" }, { status: 502 });
  const get = (p: string) => fetch(GHL + p, { headers: a.H }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  const c = (await get(`/contacts/${contactId}`))?.contact as Contact | undefined;
  if (!c) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const user = c.assignedTo ? ((await get(`/users/${c.assignedTo}`)) as { firstName?: string; name?: string } | null) : null;
  // Test leads ("Test Ignore") always sign as "Test" (owner rule 12/16), never a real name.
  const isTest = /test ignore/i.test(c.contactName || [c.firstName, c.lastName].filter(Boolean).join(" "));
  const sender = isTest ? "Test" : outreachSender(user?.firstName || user?.name);
  const area = c.customFields?.find((f) => f.id === AREA_FIELD)?.value;
  const place = outreachPlace(typeof area === "string" ? area : "", c.state);
  const month = outreachMonth();

  const r = await fetch(`${GHL}/contacts/${contactId}`, {
    method: "PUT",
    headers: a.H,
    body: JSON.stringify({
      customFields: [
        { id: FIELD_SENDER, field_value: sender },
        { id: FIELD_PLACE, field_value: place },
        { id: FIELD_MONTH, field_value: month },
      ],
    }),
  }).catch(() => null);
  if (!r?.ok) return NextResponse.json({ ok: false, error: `GHL save HTTP ${r?.status ?? "failed"}` }, { status: 502 });
  return NextResponse.json({ ok: true, sender, place, month });
}
