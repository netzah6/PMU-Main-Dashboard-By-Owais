import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { agencyHeaders, MAIN_LOC } from "@/lib/first-cycle";
import { createCustomer, listAllCustomers, listCards, searchCustomersByEmail, searchCustomersByPhone, squareConfigured } from "@/lib/square";
import { cardFormSecret, checkCardFormClient, pickInput, slackText } from "@/lib/card-form-square";

export const maxDuration = 300;

/* Called by the agency workflow "Card on File Form Submitted -> Slack
   cc-clients" right after its card message (owner, 12/08/2026).
   Body: { contact_id, name, email, phone, company } and NOTHING else: card
   values stay in GHL. The body is never logged and the contact is never read
   back from GHL here (its custom fields hold the card).
   Result: a short text written to the agency contact field "Square Profile
   Check", which the workflow posts to Slack as its second message.
   ?dry=1 = look only: creates nothing and writes nothing to GHL. */

const GHL = "https://services.leadconnectorhq.com";
const FIELD_KEY = "contact.square_profile_check";

function authed(req: NextRequest): boolean {
  const expected = cardFormSecret();
  if (!expected) return false;
  const got = req.headers.get("x-webhook-secret") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "") || "";
  const a = Buffer.from(got), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function writeField(contactId: string, text: string): Promise<string | null> {
  const a = await agencyHeaders();
  if ("error" in a) return a.error;
  const list = (await fetch(`${GHL}/locations/${MAIN_LOC}/customFields?model=contact`, { headers: a.H }).then((r) => r.json()).catch(() => ({}))) as { customFields?: Array<{ id: string; fieldKey?: string }> };
  const id = (list.customFields ?? []).find((f) => (f.fieldKey ?? "").toLowerCase() === FIELD_KEY)?.id;
  if (!id) return `contact field ${FIELD_KEY} not found in the agency account`;
  const r = await fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}`, { method: "PUT", headers: a.H, body: JSON.stringify({ customFields: [{ id, field_value: text }] }) });
  return r.ok ? null : `GHL field write HTTP ${r.status}`;
}

export async function POST(req: NextRequest) {
  if (!authed(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const contactId = String(body.contact_id ?? "").trim();
  if (!dry && !/^[A-Za-z0-9]{8,40}$/.test(contactId)) return NextResponse.json({ error: "contact_id missing" }, { status: 400 });
  const input = pickInput(body);

  let text: string;
  let result: unknown = null;
  let failed: string | null = null;
  try {
    if (!squareConfigured()) throw new Error("Square is not connected on this server");
    const r = await checkCardFormClient(input, {
      searchByEmail: searchCustomersByEmail,
      searchByPhone: searchCustomersByPhone,
      listAll: listAllCustomers,
      listCards: (id) => listCards(id, true),
      create: createCustomer,
    }, { dryRun: dry });
    result = r;
    text = slackText(input, r);
  } catch (e) {
    failed = e instanceof Error ? e.message : "failed";
    console.error("[card-form-square]", failed); // the error only, never the body
    text = `⚠️ Square check failed for ${input.name || "this client"}. Nothing created. Look in Square by hand. (${failed.slice(0, 200)})`;
  }
  if (dry) return NextResponse.json({ ok: !failed, dry: true, text, result, error: failed });
  const fieldError = await writeField(contactId, text);
  if (fieldError) console.error("[card-form-square] field", fieldError);
  return NextResponse.json({ ok: !failed && !fieldError, text, result, error: failed, fieldError }, { status: fieldError ? 502 : 200 });
}
