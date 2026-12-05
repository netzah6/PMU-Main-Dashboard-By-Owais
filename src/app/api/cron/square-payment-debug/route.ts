import { NextRequest, NextResponse } from "next/server";
import { getCustomers, getOrderCustomers, listAllCardOwners, listPaymentsBetween, squareConfigured, squareGetRaw } from "@/lib/square";

export const maxDuration = 120;

// Read-only diagnostic (CRON_SECRET-gated, 12/05/2026): for one Square payment,
// what the card-owner matcher in Payment Check can see — the payment's card id,
// fingerprint and source, and whether the account-wide saved-card list knows
// that card. No card numbers: Square only ever returns the last 4.
export async function GET(req: NextRequest) {
  if (process.env.CRON_SECRET && req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!squareConfigured()) return NextResponse.json({ error: "Square not configured" }, { status: 503 });
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9]+$/.test(id)) return NextResponse.json({ error: "id required" }, { status: 400 });
  const raw = await squareGetRaw(`/v2/payments/${id}`);
  const p = (raw.body as { payment?: Record<string, unknown> })?.payment ?? {};
  const cd = (p.card_details as Record<string, unknown> | undefined) ?? {};
  const card = (cd.card as Record<string, unknown> | undefined) ?? {};
  const owners = await listAllCardOwners();
  const cardId = (card.id as string) ?? null, fp = (card.fingerprint as string) ?? null;
  const orderId = (p.order_id as string) ?? null;
  const orderCustomer = orderId ? (await getOrderCustomers([orderId]).catch((e) => new Map([[orderId, `error ${String(e).slice(0, 80)}`]]))).get(orderId) ?? "none on order" : "no order";
  // Who holds this card, and what the month-list version of the payment carries.
  const holders = fp ? owners.customersByFingerprint.get(fp) ?? [] : [];
  const names = await getCustomers([...holders, ...(p.customer_id ? [String(p.customer_id)] : [])]).catch(() => new Map());
  const at = Date.parse(String(p.created_at ?? ""));
  const listed = at ? (await listPaymentsBetween(new Date(at - 60_000).toISOString(), new Date(at + 60_000).toISOString()).catch(() => [])).find((x) => x.id === id) ?? null : null;
  return NextResponse.json({
    holders: holders.map((h) => ({ id: h, name: names.get(h)?.name ?? null, email: names.get(h)?.email ?? null })),
    paymentCustomer: p.customer_id ? { found: names.has(String(p.customer_id)), name: names.get(String(p.customer_id))?.name ?? null } : null,
    listVersion: listed ? { customerId: listed.customerId, cardId: listed.cardId, fingerprint: listed.cardFingerprint, orderId: listed.orderId ?? null } : "not found in list",
    orderCustomer,
    status: raw.status,
    payment: {
      id: p.id, created_at: p.created_at, customer_id: p.customer_id ?? null, source_type: p.source_type,
      app: (p.application_details as Record<string, unknown> | undefined)?.square_product ?? null,
      order_id: p.order_id ?? null, buyer_email: p.buyer_email_address ?? null,
      card: { id: cardId, fingerprint: fp, last4: card.last_4 ?? null, brand: card.card_brand ?? null, entry: cd.entry_method ?? null },
    },
    cardOwners: {
      cards: owners.byCardId.size, fingerprints: owners.byFingerprint.size,
      byCardId: cardId ? owners.byCardId.get(cardId) ?? "not in list" : "no card id",
      byFingerprint: fp ? (owners.byFingerprint.has(fp) ? owners.byFingerprint.get(fp) ?? "two customers" : "not in list") : "no fingerprint",
    },
  });
}
