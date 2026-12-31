// Square API helpers (read-only: subscriptions, customers, plan catalog).
// Requires SQUARE_ACCESS_TOKEN in the environment. Set SQUARE_ENV=sandbox to
// hit the sandbox instead of production.

const BASE =
  process.env.SQUARE_ENV === "sandbox"
    ? "https://connect.squareupsandbox.com"
    : "https://connect.squareup.com";

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${process.env.SQUARE_ACCESS_TOKEN}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

export function squareConfigured(): boolean {
  return !!process.env.SQUARE_ACCESS_TOKEN;
}

export type SquareSubscription = {
  id: string;
  status: string;
  customerId: string | null;
  planVariationId: string | null;
  startDate: string | null;
  chargedThroughDate: string | null;
  canceledDate: string | null;
  monthlyBillingAnchor: number | null;
  priceOverrideCents: number | null;
  currency: string;
  latestInvoiceId: string | null;
  // Square keeps status ACTIVE when a pause is only scheduled, so the pending
  // action is the only way to know the subscription is on its way out.
  pauseScheduledOn: string | null;
  cancelScheduledOn: string | null;
  /** Id of the pending PAUSE action, needed to cancel it before it takes effect. */
  pauseActionId: string | null;
};

// All subscriptions in the account (every status), paginated.
// Set to false when Square couldn't serve the richer payload, so callers can
// say that scheduled pauses weren't detectable on this run.
export let actionsIncluded = true;

export async function listSubscriptions(): Promise<SquareSubscription[]> {
  actionsIncluded = true;
  const out: SquareSubscription[] = [];
  let cursor: string | undefined;
  // include:["actions"] surfaces scheduled pauses/cancels — without it a
  // "Pause Scheduled" subscription is indistinguishable from a plain active
  // one, because Square leaves status ACTIVE until the date arrives. It also
  // makes each page heavier, and Square answered a full 200-row page with a
  // 504, so pages are smaller when actions are included and the whole thing
  // degrades to a plain listing rather than failing the tab outright.
  let withActions = true;
  for (let page = 0; page < 40; page++) {
    const body: Record<string, unknown> = withActions
      ? { limit: 100, include: ["actions"] }
      : { limit: 200 };
    if (cursor) body.cursor = cursor;

    let r: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      r = await fetch(`${BASE}/v2/subscriptions/search`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(body),
      });
      if (r.ok || r.status < 500) break;           // 4xx is ours to fix, don't retry
      await new Promise((s) => setTimeout(s, 1500 * (attempt + 1)));
    }
    if (!r) throw new Error("Square subscriptions: no response");
    if (!r.ok) {
      const text = await r.text();
      // Square struggling with the heavier payload shouldn't take the page
      // down — drop actions and carry on. Scheduled pauses stop being
      // detected, which the route reports rather than hides.
      if (r.status >= 500 && withActions) {
        withActions = false;
        actionsIncluded = false;
        cursor = undefined;
        out.length = 0;
        continue;
      }
      throw new Error(`Square subscriptions ${r.status}: ${text.slice(0, 300)}`);
    }
    const j = (await r.json()) as { subscriptions?: Array<Record<string, unknown>>; cursor?: string };
    for (const s of j.subscriptions ?? []) {
      const priceOverride = s.price_override_money as { amount?: number; currency?: string } | undefined;
      // invoice_ids is newest-first; the latest invoice is the ground truth
      // for what this subscription actually charges.
      const invoiceIds = (s.invoice_ids as string[] | undefined) ?? [];
      const actions = (s.actions as Array<Record<string, unknown>> | undefined) ?? [];
      const actionOf = (type: string) => actions.find((a) => String(a.type ?? "").toUpperCase() === type);
      const actionOn = (type: string): string | null => {
        const hit = actionOf(type);
        return hit ? ((hit.effective_date as string) ?? null) : null;
      };
      out.push({
        id: String(s.id),
        status: String(s.status ?? ""),
        customerId: (s.customer_id as string) ?? null,
        planVariationId: (s.plan_variation_id as string) ?? (s.plan_id as string) ?? null,
        startDate: (s.start_date as string) ?? null,
        chargedThroughDate: (s.charged_through_date as string) ?? null,
        canceledDate: (s.canceled_date as string) ?? null,
        monthlyBillingAnchor: typeof s.monthly_billing_anchor_date === "number" ? (s.monthly_billing_anchor_date as number) : null,
        priceOverrideCents: priceOverride?.amount ?? null,
        currency: priceOverride?.currency ?? "USD",
        latestInvoiceId: invoiceIds[0] ?? null,
        pauseScheduledOn: actionOn("PAUSE"),
        cancelScheduledOn: actionOn("CANCEL"),
        pauseActionId: (actionOf("PAUSE")?.id as string) ?? null,
      });
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  return out;
}

export type SquareCustomer = {
  id: string;
  name: string;
  email: string | null;
  phone?: string | null;
  company?: string | null;
  createdAt?: string | null;
};

// In-process caches (warm serverless instance): customer names and plan
// details change rarely, so repeat loads skip most Square calls entirely.
const customerCache = new Map<string, { ts: number; c: SquareCustomer }>();
const CUSTOMER_TTL_MS = 60 * 60 * 1000; // 1h
const planCache = new Map<string, { ts: number; p: SquarePlan }>();
const PLAN_TTL_MS = 6 * 60 * 60 * 1000; // 6h
// Invoice amounts never change once issued — cache for the process lifetime.
const invoiceCache = new Map<string, number | null>();

function customerFromRaw(id: string, c: Record<string, unknown>): SquareCustomer {
  const name =
    `${c.given_name ?? ""} ${c.family_name ?? ""}`.trim() ||
    String(c.company_name ?? "").trim() ||
    String(c.email_address ?? "").trim() ||
    id;
  return {
    id,
    name,
    email: (c.email_address as string) ?? null,
    phone: (c.phone_number as string) ?? null,
    company: (c.company_name as string) ?? null,
    createdAt: (c.created_at as string) ?? null,
  };
}

// Bulk customer lookup (100 ids per call) so large accounts stay fast —
// individual GETs made the route time out on accounts with many customers.
export async function getCustomers(ids: string[]): Promise<Map<string, SquareCustomer>> {
  const map = new Map<string, SquareCustomer>();
  const now = Date.now();
  const missing: string[] = [];
  for (const id of ids) {
    const hit = customerCache.get(id);
    if (hit && now - hit.ts < CUSTOMER_TTL_MS) map.set(id, hit.c);
    else missing.push(id);
  }
  const chunk = 100;
  for (let i = 0; i < missing.length; i += chunk) {
    const slice = missing.slice(i, i + chunk);
    try {
      const r = await fetch(`${BASE}/v2/customers/bulk-retrieve`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ customer_ids: slice }),
      });
      if (r.ok) {
        const j = (await r.json()) as { responses?: Record<string, { customer?: Record<string, unknown> }> };
        for (const [id, resp] of Object.entries(j.responses ?? {})) {
          if (resp?.customer) {
            const c = customerFromRaw(id, resp.customer);
            map.set(id, c);
            customerCache.set(id, { ts: now, c });
          }
        }
        continue;
      }
    } catch {
      /* fall through to individual fetches */
    }
    // Fallback (bulk endpoint unavailable): individual fetches, concurrency 8.
    for (let k = 0; k < slice.length; k += 8) {
      await Promise.all(
        slice.slice(k, k + 8).map(async (id) => {
          try {
            const r = await fetch(`${BASE}/v2/customers/${id}`, { headers: headers() });
            if (!r.ok) return;
            const j = (await r.json()) as { customer?: Record<string, unknown> };
            if (j.customer) {
              const c = customerFromRaw(id, j.customer);
              map.set(id, c);
              customerCache.set(id, { ts: now, c });
            }
          } catch {
            /* best-effort; name falls back to id */
          }
        })
      );
    }
  }
  return map;
}

// ── Rate-limit-aware fetch ───────────────────────────────────────────────────
// Square throttles per-method: the first PPS payment-check run fired a search
// per client and everyone after the first few came back 429 ("this merchant
// has exceeded the number of requests for this method"), which the report
// rendered as a sea of red. Retry 429s (honoring Retry-After) and 5xx with
// backoff instead of failing the row.
async function squareFetch(url: string, init?: RequestInit): Promise<Response> {
  let r: Response | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    r = await fetch(url, { ...init, headers: headers() });
    if (r.ok || (r.status !== 429 && r.status < 500)) return r;
    const retryAfter = Number(r.headers.get("retry-after")) || 0;
    const backoff = Math.max(retryAfter * 1000, 1000 * 2 ** attempt); // 1s,2s,4s,8s
    await new Promise((s) => setTimeout(s, backoff));
  }
  return r!;
}

// ── Targeted customer search ─────────────────────────────────────────────────
// Fallback for artists the bulk list misses (accounts bigger than the page
// cap). Only called for MISSES — a handful of requests through the retrying
// squareFetch, not the per-client storm that originally tripped the
// per-method rate limit.

async function searchCustomers(filter: Record<string, unknown>): Promise<SquareCustomer[]> {
  const r = await squareFetch(`${BASE}/v2/customers/search`, {
    method: "POST",
    body: JSON.stringify({ limit: 20, query: { filter } }),
  });
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`Square customer search ${r.status}: ${text.slice(0, 300)}`);
  }
  const j = (await r.json()) as { customers?: Array<Record<string, unknown>> };
  return (j.customers ?? []).map((c) => customerFromRaw(String(c.id), c));
}

export function searchCustomersByEmail(email: string): Promise<SquareCustomer[]> {
  return searchCustomers({ email_address: { exact: email } });
}

export function searchCustomersByPhone(phone: string): Promise<SquareCustomer[]> {
  return searchCustomers({ phone_number: { fuzzy: phone } });
}

/** Creates ONE customer profile (no card, no charge). `idempotencyKey` makes
 *  a retry or a double-fired form return the same profile instead of a second
 *  one. Needs CUSTOMERS_WRITE on the token; Square's refusal is thrown as-is. */
export async function createCustomer(args: {
  givenName?: string; familyName?: string; email?: string; phone?: string; company?: string; note?: string;
  idempotencyKey: string;
}): Promise<SquareCustomer> {
  const body: Record<string, string> = { idempotency_key: args.idempotencyKey };
  if (args.givenName) body.given_name = args.givenName;
  if (args.familyName) body.family_name = args.familyName;
  if (args.email) body.email_address = args.email;
  if (args.phone) body.phone_number = args.phone;
  if (args.company) body.company_name = args.company;
  if (args.note) body.note = args.note;
  const r = await squareFetch(`${BASE}/v2/customers`, { method: "POST", body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as { customer?: Record<string, unknown>; errors?: Array<{ code?: string; detail?: string }> };
  if (!r.ok || !j.customer?.id) {
    const detail = (j.errors ?? []).map((e) => e.detail || e.code).filter(Boolean).join("; ");
    throw new Error(`Square refused to create the customer (${r.status}): ${detail || "unknown error"}`);
  }
  return customerFromRaw(String(j.customer.id), j.customer);
}

/** Customers created since `sinceIso`, newest first — always live, never
 *  from the cached bulk list, so a profile the admin created in Square a
 *  minute ago is findable right away (Tara Edge, 2026-09-21: the tab said
 *  "no Square customer" for half an hour after she was added). */
export async function searchCustomersCreatedSince(sinceIso: string): Promise<SquareCustomer[]> {
  const r = await squareFetch(`${BASE}/v2/customers/search`, {
    method: "POST",
    body: JSON.stringify({
      limit: 50,
      query: { filter: { created_at: { start_at: sinceIso } }, sort: { field: "CREATED_AT", order: "DESC" } },
    }),
  });
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`Square customer search ${r.status}: ${text.slice(0, 300)}`);
  }
  const j = (await r.json()) as { customers?: Array<Record<string, unknown>> };
  return (j.customers ?? []).map((c) => customerFromRaw(String(c.id), c));
}

// ── The full customer list ───────────────────────────────────────────────────
// Matching artists to Square customers reads the WHOLE list once and matches
// locally (email/phone/name) instead of calling SearchCustomers per client —
// per-client searches are what tripped the per-method rate limit.

let allCustomersCache: { ts: number; list: SquareCustomer[]; truncated: boolean } | null = null;
const ALL_CUSTOMERS_TTL_MS = 30 * 60 * 1000;
// Square auto-creates a customer profile for nearly every payment, so a
// mature account holds far more customers than it has real clients — the old
// 6,000 cap silently dropped artists past it (Abegail matched by email before
// the bulk-list rework, then read as "no Square customer" after it).
const ALL_CUSTOMERS_MAX_PAGES = 150; // 15,000 customers

// Every customer in the account, for name-based matching. Paginated and
// capped: `truncated` is true when the cap was hit, so a "no customer found"
// can be reported as "not found in the first N" rather than a flat no.
export async function listAllCustomers(): Promise<{ customers: SquareCustomer[]; truncated: boolean }> {
  const now = Date.now();
  if (allCustomersCache && now - allCustomersCache.ts < ALL_CUSTOMERS_TTL_MS)
    return { customers: allCustomersCache.list, truncated: allCustomersCache.truncated };

  const list: SquareCustomer[] = [];
  let cursor: string | undefined;
  let truncated = false;
  for (let page = 0; page < ALL_CUSTOMERS_MAX_PAGES; page++) {
    // Plain ListCustomers (GET) — a different rate bucket from the search
    // method, and no search features are needed for a full scan.
    const url = new URL(`${BASE}/v2/customers`);
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const r = await squareFetch(url.toString());
    if (!r.ok) {
      const text = await r.text();
      throw new Error(`Square customers ${r.status}: ${text.slice(0, 300)}`);
    }
    const j = (await r.json()) as { customers?: Array<Record<string, unknown>>; cursor?: string };
    for (const c of j.customers ?? []) list.push(customerFromRaw(String(c.id), c));
    cursor = j.cursor;
    if (!cursor) break;
    if (page === ALL_CUSTOMERS_MAX_PAGES - 1) truncated = true;
  }
  allCustomersCache = { ts: now, list, truncated };
  return { customers: list, truncated };
}

// ── Cards on file ────────────────────────────────────────────────────────────
export type SquareCard = {
  id: string;
  brand: string;          // VISA, MASTERCARD, …
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  cardholderName: string | null;
  enabled: boolean;       // a disabled card cannot be charged
  cardType: string | null;
  fingerprint: string | null;
};

// Cards a customer has on file, NEWEST FIRST. Square's Card object carries no
// created_at, so the sort order is the only signal for which card was added
// last — and Square has no "default card" flag at all, so whoever charges has
// to pick one deliberately.
export async function listCards(customerId: string, includeDisabled = true): Promise<SquareCard[]> {
  const out: SquareCard[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const url = new URL(`${BASE}/v2/cards`);
    url.searchParams.set("customer_id", customerId);
    url.searchParams.set("include_disabled", String(includeDisabled));
    url.searchParams.set("sort_order", "DESC");
    if (cursor) url.searchParams.set("cursor", cursor);
    const r = await squareFetch(url.toString());
    if (!r.ok) {
      const text = await r.text();
      throw new Error(`Square cards ${r.status}: ${text.slice(0, 300)}`);
    }
    const j = (await r.json()) as { cards?: Array<Record<string, unknown>>; cursor?: string };
    for (const c of j.cards ?? []) {
      out.push({
        id: String(c.id),
        brand: String(c.card_brand ?? "CARD"),
        last4: String(c.last_4 ?? "????"),
        expMonth: typeof c.exp_month === "number" ? c.exp_month : Number(c.exp_month) || null,
        expYear: typeof c.exp_year === "number" ? c.exp_year : Number(c.exp_year) || null,
        cardholderName: (c.cardholder_name as string) ?? null,
        enabled: c.enabled !== false,
        cardType: (c.card_type as string) ?? null,
        fingerprint: (c.fingerprint as string) ?? null,
      });
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  return out;
}

/* Every saved card in the Square account → its customer (owner 12/05/2026:
   Evalizzeth Gano's May–July $597 were charged to her saved Visa with no
   customer on the payment, so Payment Check called those months "not paid").
   One paginated list of the whole account, not one call per customer. */
export async function listAllCardOwners(): Promise<{ byCardId: Map<string, string>; byFingerprint: Map<string, string | null>; customersByFingerprint: Map<string, string[]> }> {
  const byCardId = new Map<string, string>();
  const byFingerprint = new Map<string, string | null>(); // null = the same card is on two customers
  const customersByFingerprint = new Map<string, string[]>(); // every customer holding that card
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const url = new URL(`${BASE}/v2/cards`);
    url.searchParams.set("include_disabled", "true");
    if (cursor) url.searchParams.set("cursor", cursor);
    const r = await squareFetch(url.toString());
    if (!r.ok) {
      const text = await r.text();
      throw new Error(`Square cards ${r.status}: ${text.slice(0, 300)}`);
    }
    const j = (await r.json()) as { cards?: Array<Record<string, unknown>>; cursor?: string };
    for (const c of j.cards ?? []) {
      const cust = (c.customer_id as string) ?? null;
      if (!cust) continue;
      byCardId.set(String(c.id), cust);
      const fp = (c.fingerprint as string) ?? null;
      if (fp) { const prev = byFingerprint.get(fp); byFingerprint.set(fp, prev === undefined || prev === cust ? cust : null); }
      if (fp) { const l = customersByFingerprint.get(fp) ?? []; if (!l.includes(cust)) l.push(cust); customersByFingerprint.set(fp, l); }
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  return { byCardId, byFingerprint, customersByFingerprint };
}

/** Raw GET for read-only diagnostics. */
export async function squareGetRaw(path: string): Promise<{ status: number; body: unknown }> {
  const r = await squareFetch(`${BASE}${path}`);
  let body: unknown = null;
  try { body = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, body };
}

/** Customer on each order (order id → customer id), for payments that carry no customer themselves. */
export async function getOrderCustomers(orderIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < orderIds.length; i += 100) {
    const r = await squareFetch(`${BASE}/v2/orders/batch-retrieve`, { method: "POST", body: JSON.stringify({ order_ids: orderIds.slice(i, i + 100) }) });
    const j = (await r.json().catch(() => ({}))) as { orders?: Array<{ id?: string; customer_id?: string }>; errors?: Array<{ detail?: string; code?: string }> };
    if (!r.ok) throw new Error(`Square orders ${r.status}: ${(j.errors ?? []).map((e) => e.detail || e.code).join("; ")}`);
    for (const o of j.orders ?? []) if (o.id && o.customer_id) out.set(o.id, o.customer_id);
  }
  return out;
}

// ── Recent payments (which card did they actually last pay with?) ────────────
export type RecentPayment = {
  id: string;
  customerId: string | null;
  cardId: string | null;
  cardFingerprint: string | null;
  /** The Square order behind it — a subscription/invoice order carries the customer even when the payment doesn't. */
  orderId?: string | null;
  createdAt: string;
  amountCents: number;
  /** Already refunded on this payment (partial or full). */
  refundedCents: number;
  note: string | null;
  receiptUrl: string | null;
};

let recentPaymentsCache: { ts: number; list: RecentPayment[] } | null = null;
const RECENT_PAYMENTS_TTL_MS = 30 * 60 * 1000;
const RECENT_PAYMENTS_MONTHS = 6;
const RECENT_PAYMENTS_MAX_PAGES = 30; // 3,000 payments

// COMPLETED card payments from the last 6 months, newest first, one paginated
// fetch for the whole account (per-customer payment queries don't exist in
// Square's API). Cached like the customer list.
export async function listRecentPayments(): Promise<RecentPayment[]> {
  const now = Date.now();
  if (recentPaymentsCache && now - recentPaymentsCache.ts < RECENT_PAYMENTS_TTL_MS)
    return recentPaymentsCache.list;
  const list = await fetchPayments(new Date(now - RECENT_PAYMENTS_MONTHS * 30 * 24 * 3600 * 1000).toISOString());
  recentPaymentsCache = { ts: now, list };
  return list;
}

/* The last `days` of COMPLETED payments, fetched fresh — "Mark paid" needs a
   payment the owner made minutes ago, which the 30-minute cache above would
   not have yet. */
export async function listPaymentsSince(days: number): Promise<RecentPayment[]> {
  return fetchPayments(new Date(Date.now() - days * 24 * 3600 * 1000).toISOString());
}

/* COMPLETED payments inside one window (Payment Check reads a whole month). */
export async function listPaymentsBetween(begin: string, end: string): Promise<RecentPayment[]> {
  return fetchPayments(begin, end);
}

async function fetchPayments(begin: string, end?: string): Promise<RecentPayment[]> {
  const list: RecentPayment[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < RECENT_PAYMENTS_MAX_PAGES; page++) {
    const url = new URL(`${BASE}/v2/payments`);
    url.searchParams.set("begin_time", begin);
    if (end) url.searchParams.set("end_time", end);
    url.searchParams.set("sort_order", "DESC");
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const r = await squareFetch(url.toString());
    if (!r.ok) {
      const text = await r.text();
      throw new Error(`Square payments ${r.status}: ${text.slice(0, 300)}`);
    }
    const j = (await r.json()) as { payments?: Array<Record<string, unknown>>; cursor?: string };
    for (const p of j.payments ?? []) {
      if (String(p.status ?? "") !== "COMPLETED") continue;
      const card = (p.card_details as { card?: { id?: string; fingerprint?: string } } | undefined)?.card;
      const amt = p.amount_money as { amount?: number } | undefined;
      list.push({
        id: String(p.id),
        customerId: (p.customer_id as string) ?? null,
        cardId: card?.id ?? null,
        cardFingerprint: card?.fingerprint ?? null,
        orderId: (p.order_id as string) ?? null,
        createdAt: String(p.created_at ?? ""),
        amountCents: amt?.amount ?? 0,
        refundedCents: (p.refunded_money as { amount?: number } | undefined)?.amount ?? 0,
        note: (p.note as string) ?? null,
        receiptUrl: (p.receipt_url as string) ?? null,
      });
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  return list;
}

// Every payment (any status) since `begin` — FAILED ones carry the bank's
// decline code in card_details.errors. Read-only; used by the card debug route
// to answer "why did the dashboard charge fail when Square's own screen worked".
export type AnyPayment = {
  id: string; status: string; customerId: string | null; createdAt: string; amountCents: number;
  cardId: string | null; cardFingerprint: string | null; last4: string | null; brand: string | null;
  cardStatus: string | null; errors: string[]; note: string | null; sourceType: string | null; appName: string | null;
};
export async function listPaymentsAnyStatus(begin: string): Promise<AnyPayment[]> {
  const out: AnyPayment[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${BASE}/v2/payments`);
    url.searchParams.set("begin_time", begin);
    url.searchParams.set("sort_order", "DESC");
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const r = await squareFetch(url.toString());
    if (!r.ok) throw new Error(`Square payments ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j = (await r.json()) as { payments?: Array<Record<string, unknown>>; cursor?: string };
    for (const p of j.payments ?? []) {
      const cd = p.card_details as { status?: string; errors?: Array<{ code?: string; detail?: string }>; card?: { id?: string; fingerprint?: string; last_4?: string; card_brand?: string } } | undefined;
      const amt = p.amount_money as { amount?: number } | undefined;
      const app = p.application_details as { square_product?: string } | undefined;
      out.push({
        id: String(p.id), status: String(p.status ?? ""), customerId: (p.customer_id as string) ?? null,
        createdAt: String(p.created_at ?? ""), amountCents: amt?.amount ?? 0,
        cardId: cd?.card?.id ?? null, cardFingerprint: cd?.card?.fingerprint ?? null,
        last4: cd?.card?.last_4 ?? null, brand: cd?.card?.card_brand ?? null,
        cardStatus: cd?.status ?? null,
        errors: (cd?.errors ?? []).map((e) => [e.code, e.detail].filter(Boolean).join(": ")),
        note: (p.note as string) ?? null, sourceType: (p.source_type as string) ?? null, appName: app?.square_product ?? null,
      });
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  return out;
}

// ── Charging a card on file ──────────────────────────────────────────────────
// The ONLY Square write in this codebase. Guarded by the idempotency key: the
// same key can never produce two payments, so a retry or double-click is safe.
export type ChargeResult = {
  id: string;
  status: string;
  receiptUrl: string | null;
  amountCents: number;
};

/** Square ANSWERED the payment request with an error (a decline, a bad card,
 *  a limit…). Distinct from a network failure, where we can't know whether the
 *  payment happened — only an answered failure is safe to retry on a NEW key. */
export class SquarePaymentError extends Error {
  constructor(message: string, readonly httpStatus: number, readonly codes: string[],
    /** The FAILED payment Square answered with, when it sent one: its id and
     *  creation time. An old time = Square replayed an earlier answer instead
     *  of trying the card again (same payment key, 11/15/2026). */
    readonly payment: { id: string; createdAt: string } | null = null) {
    super(message);
    this.name = "SquarePaymentError";
  }
}

export async function createCardPayment(args: {
  customerId: string;
  cardId: string;
  amountCents: number;
  idempotencyKey: string;
  note: string;
  referenceId?: string;
}): Promise<ChargeResult> {
  // No squareFetch here: POSTs that time out mid-flight must not be blindly
  // retried by a generic wrapper — the idempotency key protects an explicit
  // retry by the caller, and Square treats repeated keys as the same payment.
  const r = await fetch(`${BASE}/v2/payments`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      idempotency_key: args.idempotencyKey,
      source_id: args.cardId,
      customer_id: args.customerId,
      amount_money: { amount: args.amountCents, currency: "USD" },
      autocomplete: true,
      note: args.note.slice(0, 500),
      reference_id: args.referenceId?.slice(0, 40),
    }),
  });
  const j = (await r.json().catch(() => ({}))) as {
    payment?: Record<string, unknown>;
    errors?: Array<{ code?: string; detail?: string; category?: string }>;
  };
  if (!r.ok || !j.payment) {
    const detail = (j.errors ?? []).map((e) => e.detail || e.code).filter(Boolean).join("; ");
    const failed = j.payment && j.payment.id ? { id: String(j.payment.id), createdAt: String(j.payment.created_at ?? "") } : null;
    throw new SquarePaymentError(
      `Square payment failed (${r.status}): ${detail || "unknown error"}`,
      r.status,
      (j.errors ?? []).map((e) => e.code ?? "").filter(Boolean),
      failed,
    );
  }
  const p = j.payment;
  const amt = p.amount_money as { amount?: number } | undefined;
  return {
    id: String(p.id),
    status: String(p.status ?? ""),
    receiptUrl: (p.receipt_url as string) ?? null,
    amountCents: amt?.amount ?? args.amountCents,
  };
}

// ── Payment links (fallback when a card on file declines) ────────────────────
// A Square-hosted checkout page for a fixed amount: the artist pays with
// whatever card she wants, no card data ever touches our side. Used when
// charging the stored card fails (e.g. GENERIC_DECLINE).

let mainLocationId: string | null = null;

async function getMainLocationId(): Promise<string> {
  if (mainLocationId) return mainLocationId;
  const r = await squareFetch(`${BASE}/v2/locations`);
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`Square locations ${r.status}: ${text.slice(0, 300)}`);
  }
  const j = (await r.json()) as { locations?: Array<{ id?: string; status?: string }> };
  const loc = (j.locations ?? []).find((l) => l.status === "ACTIVE") ?? (j.locations ?? [])[0];
  if (!loc?.id) throw new Error("Square: no location found for payment links");
  mainLocationId = loc.id;
  return mainLocationId;
}

export async function createPaymentLink(args: {
  name: string;
  amountCents: number;
  referenceId?: string;
  note?: string;
  /** Same key → Square returns the same link instead of a second one (a
   *  retried or double-clicked Approve must not make duplicates). */
  idempotencyKey?: string;
  /** Pre-fills the payer's email on the checkout page. */
  buyerEmail?: string;
}): Promise<{ url: string; id: string; orderId: string | null }> {
  const locationId = await getMainLocationId();
  const email = args.buyerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.buyerEmail) ? args.buyerEmail : undefined;
  const r = await fetch(`${BASE}/v2/online-checkout/payment-links`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      idempotency_key: args.idempotencyKey ?? crypto.randomUUID(),
      quick_pay: {
        name: args.name.slice(0, 255),
        price_money: { amount: args.amountCents, currency: "USD" },
        location_id: locationId,
      },
      payment_note: args.note?.slice(0, 500),
      checkout_options: { ask_for_shipping_address: false },
      ...(email ? { pre_populated_data: { buyer_email: email } } : {}),
    }),
  });
  const j = (await r.json().catch(() => ({}))) as {
    payment_link?: { id?: string; url?: string; long_url?: string; order_id?: string };
    errors?: Array<{ code?: string; detail?: string }>;
  };
  if (!r.ok || !j.payment_link?.url) {
    const detail = (j.errors ?? []).map((e) => e.detail || e.code).filter(Boolean).join("; ");
    throw new Error(`Square payment link failed (${r.status}): ${detail || "unknown error"}`);
  }
  return { url: j.payment_link.url, id: String(j.payment_link.id), orderId: j.payment_link.order_id ?? null };
}

// ── Payment-link status (PPA links that mark themselves paid) ────────────────
// A Square payment link owns exactly one ORDER. We look up that order id and
// nothing else, so an unrelated payment can never be read as this link's.

export type LinkOrderPayment = { state: "completed" | "pending"; paymentId: string; amountCents: number; paidAt: string | null };

/** Payment per order id: "completed", or "pending" (paid but the bank is
 *  still processing — treat as paid, never as unpaid). Absent = not paid.
 *  Throws on an API error so a Square outage never reads as "nobody paid". */
export async function getPaidLinkOrders(orderIds: string[]): Promise<Map<string, LinkOrderPayment>> {
  const out = new Map<string, LinkOrderPayment>();
  for (let i = 0; i < orderIds.length; i += 100) {
    const batch = orderIds.slice(i, i + 100);
    const r = await squareFetch(`${BASE}/v2/orders/batch-retrieve`, {
      method: "POST",
      body: JSON.stringify({ order_ids: batch }),
    });
    const j = (await r.json().catch(() => ({}))) as {
      orders?: Array<{ id?: string; tenders?: Array<{ payment_id?: string }> }>;
      errors?: Array<{ code?: string; detail?: string }>;
    };
    if (!r.ok) throw new Error(`Square orders lookup failed (${r.status}): ${(j.errors ?? []).map((e) => e.detail || e.code).join("; ") || "unknown"}`);
    for (const o of j.orders ?? []) {
      const pid = (o.tenders ?? []).map((t) => t.payment_id).find(Boolean);
      if (!o.id || !pid) continue;
      const pr = await squareFetch(`${BASE}/v2/payments/${pid}`);
      const pj = (await pr.json().catch(() => ({}))) as { payment?: { status?: string; amount_money?: { amount?: number }; updated_at?: string; created_at?: string } };
      if (!pr.ok) throw new Error(`Square payment lookup failed (${pr.status}) for ${pid}`);
      const st = pj.payment?.status;
      if (st === "FAILED" || st === "CANCELED") continue; // no money moved
      out.set(o.id, {
        state: st === "COMPLETED" ? "completed" : "pending",
        paymentId: pid, amountCents: pj.payment?.amount_money?.amount ?? 0,
        paidAt: pj.payment?.updated_at ?? pj.payment?.created_at ?? null,
      });
    }
  }
  return out;
}

/** Delete a payment link so it can no longer be paid. True when gone. */
export async function deletePaymentLink(linkId: string): Promise<boolean> {
  const r = await fetch(`${BASE}/v2/online-checkout/payment-links/${encodeURIComponent(linkId)}`, { method: "DELETE", headers: headers() });
  return r.ok || r.status === 404;
}

export type SquareLinkListItem = { id: string; url: string; orderId: string | null; note: string | null; createdAt: string | null };

/** Every payment link on the account (for the one-off audit of old links). */
export async function listPaymentLinks(): Promise<SquareLinkListItem[]> {
  const out: SquareLinkListItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const url = new URL(`${BASE}/v2/online-checkout/payment-links`);
    url.searchParams.set("limit", "1000");
    if (cursor) url.searchParams.set("cursor", cursor);
    const r = await squareFetch(url.toString());
    const j = (await r.json().catch(() => ({}))) as {
      payment_links?: Array<{ id?: string; url?: string; order_id?: string; payment_note?: string; created_at?: string }>;
      cursor?: string; errors?: Array<{ detail?: string }>;
    };
    if (!r.ok) throw new Error(`Square payment links list failed (${r.status}): ${(j.errors ?? []).map((e) => e.detail).join("; ")}`);
    for (const l of j.payment_links ?? []) {
      if (l.id && l.url) out.push({ id: l.id, url: l.url, orderId: l.order_id ?? null, note: l.payment_note ?? null, createdAt: l.created_at ?? null });
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  return out;
}

// ── Disputes (chargebacks) ───────────────────────────────────────────────────
export type SquareDispute = {
  id: string;
  state: string;            // e.g. EVIDENCE_REQUIRED, PROCESSING, WON, LOST, ACCEPTED
  reason: string;           // e.g. NOT_AS_DESCRIBED, NO_KNOWLEDGE, PRODUCT_NOT_RECEIVED
  amountCents: number;
  currency: string;
  dueAt: string | null;     // evidence deadline
  reportedAt: string | null;
  cardBrand: string | null;
  paymentId: string | null;
};

export async function listDisputes(): Promise<SquareDispute[]> {
  const out: SquareDispute[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${BASE}/v2/disputes`);
    if (cursor) url.searchParams.set("cursor", cursor);
    const r = await fetch(url.toString(), { headers: headers() });
    if (!r.ok) {
      const text = await r.text();
      throw new Error(`Square disputes ${r.status}: ${text.slice(0, 300)}`);
    }
    const j = (await r.json()) as { disputes?: Array<Record<string, unknown>>; cursor?: string };
    for (const d of j.disputes ?? []) {
      const amt = d.amount_money as { amount?: number; currency?: string } | undefined;
      const pay = d.disputed_payment as { payment_id?: string } | undefined;
      out.push({
        id: String(d.id ?? d.dispute_id ?? ""),
        state: String(d.state ?? ""),
        reason: String(d.reason ?? ""),
        amountCents: amt?.amount ?? 0,
        currency: amt?.currency ?? "USD",
        dueAt: (d.due_at as string) ?? null,
        reportedAt: (d.reported_at as string) ?? (d.reported_date as string) ?? null,
        cardBrand: (d.card_brand as string) ?? null,
        paymentId: pay?.payment_id ?? null,
      });
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  return out;
}

export type SquarePayment = {
  id: string;
  createdAt: string | null;
  receiptNumber: string | null;
  amountCents: number;
  customerId: string | null;
  buyerEmail: string | null;
  cardLast4: string | null;
  note: string | null;
};

export async function getPayment(id: string): Promise<SquarePayment | null> {
  try {
    const r = await fetch(`${BASE}/v2/payments/${id}`, { headers: headers() });
    if (!r.ok) return null;
    const j = (await r.json()) as { payment?: Record<string, unknown> };
    const p = j.payment;
    if (!p) return null;
    const amt = p.amount_money as { amount?: number } | undefined;
    const card = (p.card_details as { card?: { last_4?: string } } | undefined)?.card;
    return {
      id: String(p.id),
      createdAt: (p.created_at as string) ?? null,
      receiptNumber: (p.receipt_number as string) ?? null,
      amountCents: amt?.amount ?? 0,
      customerId: (p.customer_id as string) ?? null,
      buyerEmail: (p.buyer_email_address as string) ?? null,
      cardLast4: card?.last_4 ?? null,
      note: (p.note as string) ?? null,
    };
  } catch {
    return null;
  }
}

export type SquarePlan = { id: string; name: string; cadence: string; priceCents: number | null };

// Amount actually billed on each invoice (in cents), keyed by invoice id.
// This is the reliable price source: plan-phase prices miss relative-priced
// plans entirely and can reflect an intro phase rather than the ongoing one.
export async function getInvoiceAmounts(ids: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const missing: string[] = [];
  for (const id of ids) {
    const hit = invoiceCache.get(id);
    if (hit !== undefined) {
      if (hit != null) map.set(id, hit);
    } else missing.push(id);
  }
  const chunk = 8;
  for (let i = 0; i < missing.length; i += chunk) {
    await Promise.all(
      missing.slice(i, i + chunk).map(async (id) => {
        try {
          const r = await fetch(`${BASE}/v2/invoices/${id}`, { headers: headers() });
          if (!r.ok) { invoiceCache.set(id, null); return; }
          const j = (await r.json()) as {
            invoice?: { payment_requests?: Array<{ computed_amount_money?: { amount?: number } }> };
          };
          const amount = (j.invoice?.payment_requests ?? [])
            .map((p) => p.computed_amount_money?.amount ?? 0)
            .reduce((s, a) => s + a, 0);
          invoiceCache.set(id, amount > 0 ? amount : null);
          if (amount > 0) map.set(id, amount);
        } catch {
          /* best-effort */
        }
      })
    );
  }
  return map;
}

export async function getPlans(ids: string[]): Promise<Map<string, SquarePlan>> {
  const map = new Map<string, SquarePlan>();
  const now = Date.now();
  const missing: string[] = [];
  for (const id of ids) {
    const hit = planCache.get(id);
    if (hit && now - hit.ts < PLAN_TTL_MS) map.set(id, hit.p);
    else missing.push(id);
  }
  const chunk = 8;
  for (let i = 0; i < missing.length; i += chunk) {
    await Promise.all(
      missing.slice(i, i + chunk).map(async (id) => {
        try {
          const r = await fetch(`${BASE}/v2/catalog/object/${id}`, { headers: headers() });
          if (!r.ok) return;
          const j = (await r.json()) as { object?: Record<string, unknown> };
          const obj = j.object;
          if (!obj) return;
          const data = (obj.subscription_plan_variation_data ?? obj.subscription_plan_data) as
            | { name?: string; phases?: Array<Record<string, unknown>> }
            | undefined;
          // Use the LAST phase — that's the ongoing price. Phase 0 can be an
          // intro/trial price, which made some amounts show wrong.
          const phases = data?.phases ?? [];
          const phase = phases[phases.length - 1] as
            | { cadence?: string; pricing?: { price_money?: { amount?: number } }; recurring_price_money?: { amount?: number } }
            | undefined;
          const p: SquarePlan = {
            id,
            name: data?.name ?? "Subscription",
            cadence: phase?.cadence ?? "",
            priceCents: phase?.pricing?.price_money?.amount ?? phase?.recurring_price_money?.amount ?? null,
          };
          map.set(id, p);
          planCache.set(id, { ts: now, p });
        } catch {
          /* best-effort */
        }
      })
    );
  }
  return map;
}

// ── Token permissions ────────────────────────────────────────────────────────
// What the configured access token is actually allowed to do. Square answers
// this about the token presented in the Authorization header, so nobody has to
// paste a secret anywhere to find out.
//
// Why it matters: pausing or resuming a subscription needs a specific set of
// permissions, and a token missing one fails at the moment you click the
// button — on a real client's billing — rather than at build time.

/** Permissions Square requires for POST /v2/subscriptions/{id}/pause|resume. */
export const SUBSCRIPTION_WRITE_SCOPES = [
  "PAYMENTS_WRITE",
  "SUBSCRIPTIONS_WRITE",
  "CUSTOMERS_READ",
  "INVOICES_WRITE",
  "ITEMS_READ",
  "ORDERS_WRITE",
] as const;

/** Permissions Square requires for POST /v2/online-checkout/payment-links. */
export const PAYMENT_LINK_SCOPES = ["ORDERS_WRITE", "ORDERS_READ", "PAYMENTS_WRITE"] as const;

export type TokenStatus = {
  scopes: string[];
  expiresAt: string | null;
  merchantId: string | null;
  /** Required scopes the token does NOT have. Empty = pause/resume is possible. */
  missingForSubscriptionWrites: string[];
  /** Same for creating payment links (the AI agent's one-time links). */
  missingForPaymentLinks: string[];
};

export async function getTokenStatus(): Promise<TokenStatus> {
  const r = await fetch(`${BASE}/oauth2/token/status`, { method: "POST", headers: headers() });
  const j = (await r.json().catch(() => ({}))) as {
    scopes?: string[]; expires_at?: string; merchant_id?: string;
    errors?: Array<{ code?: string; detail?: string }>;
  };
  if (!r.ok) {
    const detail = (j.errors ?? []).map((e) => e.detail || e.code).filter(Boolean).join("; ");
    throw new Error(`Square token status failed (${r.status}): ${detail || "unknown error"}`);
  }
  const scopes = (j.scopes ?? []).map((s) => String(s).toUpperCase());
  return {
    scopes,
    expiresAt: j.expires_at ?? null,
    merchantId: j.merchant_id ?? null,
    missingForSubscriptionWrites: SUBSCRIPTION_WRITE_SCOPES.filter((s) => !scopes.includes(s)),
    missingForPaymentLinks: PAYMENT_LINK_SCOPES.filter((s) => !scopes.includes(s)),
  };
}

// ── Pause / resume ───────────────────────────────────────────────────────────
// Square's model is action-based: a pause or resume is SCHEDULED (by default
// for the next billing cycle) and the subscription's status does not change
// until that date. So the honest result of "Pause" is "pauses on <date>", and
// undoing a pause that has not taken effect yet means deleting the pending
// action, not calling resume. ⚠ Square emails the client on both pause and
// resume — the dashboard-run subscriptions exist precisely to avoid that.

export type SubscriptionActionResult = {
  status: string;
  /** Effective date of the scheduled action Square created, if any. */
  effectiveDate: string | null;
};

function readActionResult(j: Record<string, unknown>, type: string): SubscriptionActionResult {
  const sub = (j.subscription as Record<string, unknown>) ?? {};
  const actions = (j.actions as Array<Record<string, unknown>>) ?? [];
  const hit = actions.find((a) => String(a.type ?? "").toUpperCase() === type);
  return { status: String(sub.status ?? ""), effectiveDate: (hit?.effective_date as string) ?? null };
}

async function subscriptionAction(path: string, method: "POST" | "DELETE", body?: Record<string, unknown>) {
  const r = await fetch(`${BASE}/v2/subscriptions/${path}`, {
    method, headers: headers(), body: body ? JSON.stringify(body) : undefined,
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown> & { errors?: Array<{ code?: string; detail?: string }> };
  if (!r.ok) {
    const detail = (j.errors ?? []).map((e) => e.detail || e.code).filter(Boolean).join("; ");
    throw new Error(`Square ${r.status}: ${detail || "unknown error"}`);
  }
  return j;
}

/** Schedule a pause — from the next billing cycle unless a date is given. */
export async function pauseSubscription(id: string, effectiveDate?: string): Promise<SubscriptionActionResult> {
  const j = await subscriptionAction(`${id}/pause`, "POST", effectiveDate ? { pause_effective_date: effectiveDate } : {});
  return readActionResult(j, "PAUSE");
}

/** Schedule a resume for a PAUSED subscription. */
export async function resumeSubscription(id: string): Promise<SubscriptionActionResult> {
  const j = await subscriptionAction(`${id}/resume`, "POST", {});
  return readActionResult(j, "RESUME");
}

/** Remove a pending action (e.g. a pause that has not taken effect yet). */
export async function deleteSubscriptionAction(id: string, actionId: string): Promise<SubscriptionActionResult> {
  const j = await subscriptionAction(`${id}/actions/${actionId}`, "DELETE");
  return readActionResult(j, "PAUSE");
}
