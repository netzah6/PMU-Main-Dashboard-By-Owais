import { createServiceClient } from "@/lib/supabase/server";

/* Dashboard payment routing — the replacement for the per-client router in
   the Make "Fanbasis_Make.com_GHL" scenario (one filter+HTTP route per
   client, ~115 and growing; every new client needed a hand-built route,
   and late joiners kept being missed).

   What a Make route actually does with a matched payment: POST the payload
   to that client's "FanBasis to GHL workflow" inbound webhook (a snapshot
   workflow published on every account: Find Contact by email -> tag
   "fanbasis buyer" -> fanbasis_* custom fields -> a GHL Webhook step that
   feeds the Deposits sheet). So replaying the SAME payload to the SAME
   inbound webhook is behavior-identical — including the sheet row, which
   is written downstream of the GHL workflow, not by the route itself.

   Per-client state lives in onebox_clients.extras (extras survives the
   5-minute CV resync; config does NOT — buildConfig replaces it wholesale):
     extras.fanbasisHookUrl — the client's own inbound-webhook URL
     extras.paymentRouter   — "yes" enables routing for this client
   The product-id -> client mapping needs no new setup: it is the
   config.fanbasisProductId the team already enters at Start Setup.

   Once-only guard: that downstream sheet row comes BACK to /api/webhooks
   through Make, and Make also retries timed-out executions — so replaying
   on every deposits POST would double-run client automations and could
   even loop (replay -> workflow -> sheet row -> /api/webhooks -> replay).
   Each payment is claimed atomically (payment_router_claims) before any
   send, so it routes at most once no matter how many times its row is
   (re)delivered.

   The claim is given back ONLY when GHL answered with a refusal. A send
   that got no answer in time stays claimed: GHL may well have taken it,
   and sending again runs the client's workflow again. That is exactly what
   happened on 12/05/2026 (Noelle Tessitore, Valeria Vidal): GHL was slow,
   two sends "timed out" but had landed, each gave its claim back, and each
   echo of the payment was sent again: one $50 payment, three workflow
   runs, three Deposits sheet lines. A payment with no real id is held by
   email + product + amount for a few minutes instead. */

/* Same character set the Make-blueprint extractor matches for these URLs
   (make-routes.ts): no dots or "@" past the fixed host, so neither
   userinfo tricks nor /../ traversal can survive validation. */
const HOOK_URL_RE = /^https:\/\/(services|backend)\.leadconnectorhq\.com\/hooks\/[A-Za-z0-9/_-]+$/;

export function isValidHookUrl(url: string): boolean {
  return HOOK_URL_RE.test(url.trim());
}

/* The stored hook must belong to the client's OWN sub-account: the URL path
   is /hooks/<locationId>/webhook-trigger/<id>, so a URL pointing anywhere
   else (another account, a pasted mix-up) is rejected at save time. */
export function isValidHookUrlForLocation(url: string, locationId: string): boolean {
  const u = url.trim();
  return isValidHookUrl(u) && !!locationId && u.includes(`/hooks/${locationId}/`);
}

/* The client's hook URL can live in two places: extras.fanbasisHookUrl
   (set by admin, survives everything) or the "CC - Fanbasis Webhook URL"
   custom value pasted at Start Setup (config mirror; required for V2.3/V3
   onboarding). Extras wins when both exist. */
export function clientHookUrl(config: Record<string, unknown> | null, extras: Record<string, unknown> | null): string {
  return (
    String((extras ?? {}).fanbasisHookUrl ?? "").trim() ||
    String((config ?? {}).fanbasisHookUrl ?? "").trim()
  );
}

/* Is this client on dashboard routing? Explicit extras.paymentRouter wins
   ("yes"/"no"); with no explicit flag, a valid own-location hook URL turns
   routing ON — that is how a NEW V2.3/V3 client is live the moment the
   team pastes the webhook URL at Start Setup, with no extra switch.
   (Existing clients with Make routes have no URL stored anywhere, so
   nothing changes for them until the fleet cutover writes one.) */
export function isDashboardRouted(
  config: Record<string, unknown> | null,
  extras: Record<string, unknown> | null,
  locationId: string
): boolean {
  const flag = String((extras ?? {}).paymentRouter ?? "");
  if (flag === "no") return false;
  if (flag === "yes") return true;
  return isValidHookUrlForLocation(clientHookUrl(config, extras), locationId);
}

/* The payment payload Make sends today (captured from a real request in the
   trigger's Mapping Reference — lowercase snake_case keys). The replay keeps
   exactly this shape so the workflow's field mappings keep resolving. */
export type ReplayPayload = {
  email: string;
  name: string;
  tag: string;
  fanbasis_payment_id: string;
  fanbasis_payment_status: string;
  fanbasis_product: string;
  fanbasis_total_price: string;
  fanbasis_currency: string;
};

const pick = (src: Record<string, unknown>, keys: string[]): string => {
  for (const k of keys) {
    const v = src[k];
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
};

/* Accepts both key styles: the Commas/Make payment shape (email, name,
   fanbasis_*) and the sheet-style deposit shape ("Full Name", "Email",
   "Product ID", "Amount") that /api/webhooks already receives. */
export function buildReplayPayload(raw: Record<string, unknown>): ReplayPayload {
  const name =
    pick(raw, ["name", "Full Name", "full_name", "fullName", "contact_name", "customer_name"]) ||
    [pick(raw, ["first_name", "firstName"]), pick(raw, ["last_name", "lastName"])].filter(Boolean).join(" ");
  return {
    email: pick(raw, ["email", "Email", "contact_email", "customer_email"]),
    name,
    tag: "Fanbasis buyer",
    fanbasis_payment_id: pick(raw, ["fanbasis_payment_id", "payment_id", "transaction_id", "external_id"]),
    fanbasis_payment_status: pick(raw, ["fanbasis_payment_status", "payment_status"]) || "payment.succeeded",
    fanbasis_product: pick(raw, ["fanbasis_product", "Product ID", "product_id", "productId", "product"]),
    fanbasis_total_price: pick(raw, ["fanbasis_total_price", "total_price", "Amount", "amount"]).replace(/[^0-9.]/g, ""),
    fanbasis_currency: pick(raw, ["fanbasis_currency", "currency"]) || "USD",
  };
}

type ClientRow = {
  slug: string;
  client_name: string;
  location_id: string;
  status: string;
  config: Record<string, unknown> | null;
  extras: Record<string, unknown> | null;
};

export type RouteResult = {
  routed: boolean;
  /* skipped = expected non-action (no product id, no live client match, or
     the client's router flag is off); conflict/error/sent describe
     themselves. Every outcome for a payload that carried a product id is
     logged by the caller — silence only for rows that were never payments. */
  /* unconfirmed = sent, but GHL gave no answer in time. It may have landed,
     so the payment stays claimed and is never sent a second time. */
  outcome: "sent" | "skipped" | "conflict" | "error" | "unconfirmed";
  note: string;
  slug?: string;
};

/* Resolve the paying client by Fanbasis product id — server-side filter, so
   the query is index-friendly and immune to the PostgREST 1000-row cap. Only
   a LIVE client can receive a replay (paused rows include recycled/offboarded
   accounts — routing there would fire a stranger's automations). A product id
   matching more than one live client is a hard conflict: surface it and do
   nothing, never silently pick a side. */
export async function resolvePaymentClient(productId: string, db?: ReturnType<typeof createServiceClient>): Promise<
  { row: ClientRow } | { conflict: string } | { dbError: string } | { pausedOnly: string } | null
> {
  const pid = productId.trim();
  if (!pid) return null;
  const svc = db ?? createServiceClient();
  const { data, error } = await svc
    .from("onebox_clients")
    .select("slug, client_name, location_id, status, config, extras")
    .filter("config->>fanbasisProductId", "eq", pid);
  if (error) return { dbError: error.message };
  const rows = (data ?? []) as ClientRow[];
  if (!rows.length) return null;
  /* A second studio's funnel on the same account (extras.twinOf) shares the
     first funnel's checkout and its "FanBasis to GHL workflow": one payment
     route, not a conflict. */
  const live = rows.filter((r) => r.status === "live" && !(r.extras as { twinOf?: string } | null)?.twinOf);
  if (!live.length) return { pausedOnly: rows.map((r) => r.slug).join(", ") };
  if (live.length > 1) {
    return { conflict: `product ${pid} matches ${live.length} live clients: ${live.map((r) => r.slug).join(", ")}` };
  }
  return { row: live[0] };
}

/* How long we wait for GHL to answer. 15 s was too short on a slow GHL day
   (12/05/2026: two sends in a row passed it, yet both had landed). */
export const HOOK_TIMEOUT_MS = 30_000;

/* delivered: "yes" = GHL said OK; "no" = GHL answered with a refusal, so
   the workflow did not run; "unknown" = no answer (timeout, dropped
   connection), so the workflow MAY have run. */
export type ReplayOutcome = { ok: boolean; note: string; delivered: "yes" | "no" | "unknown" };

/* POST the payment to the client's own "FanBasis to GHL workflow" inbound
   webhook — the exact call the Make route makes today. Bounded: a hung GHL
   endpoint must not pin the serverless function until its own timeout. */
export async function replayToClientHook(hookUrl: string, payload: ReplayPayload): Promise<ReplayOutcome> {
  try {
    const r = await fetch(hookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
    if (!r.ok) return { ok: false, delivered: "no", note: `hook ${r.status}: ${(await r.text().catch(() => "")).slice(0, 120)}` };
    return { ok: true, delivered: "yes", note: "replayed to GHL inbound webhook" };
  } catch (e) {
    return { ok: false, delivered: "unknown", note: `no answer from GHL in time (it may still have landed): ${String(e).slice(0, 110)}` };
  }
}

type Db = ReturnType<typeof createServiceClient>;

/* Atomic once-only claim per payment, in its own table so it works for
   route-only payloads too (those never create a deposits row). INSERT with
   ON CONFLICT DO NOTHING semantics: the call that inserts the row wins; a
   re-delivered or loop-generated duplicate hits the primary key and loses. */
async function claimRouting(svc: Db, externalId: string): Promise<boolean> {
  const { error } = await svc
    .from("payment_router_claims")
    .insert({ external_id: externalId });
  if (!error) return true;
  if (error.code === "23505") return false; // duplicate key = someone already routed it
  throw new Error(`claim failed: ${error.message}`);
}

/* Given back only when GHL answered with a refusal (see the header). */
async function releaseRouting(svc: Db, externalId: string): Promise<void> {
  await svc.from("payment_router_claims").delete().eq("external_id", externalId);
}

/* A real payment id comes from the payment company (ORD-…, 01K…). A
   "derived:" id is only our own hash of the row's content. */
export function isRealPaymentId(externalId: string | undefined | null): boolean {
  const id = String(externalId ?? "").trim();
  return !!id && !id.startsWith("derived:");
}

/* Same person + same product + same amount: the only way to recognise a
   repeat of a payment that carries no real id. */
export const REPEAT_WINDOW_MS = 10 * 60_000;
export function paymentWindowKey(p: Pick<ReplayPayload, "email" | "fanbasis_product" | "fanbasis_total_price">): string {
  const amount = Number(String(p.fanbasis_total_price).replace(/[^0-9.]/g, ""));
  return `recent:${p.email.trim().toLowerCase()}|${p.fanbasis_product.trim()}|${Number.isFinite(amount) ? amount : ""}`;
}

/* Take the few-minutes hold. Wins when nobody holds the key, or the last
   hold is older than the window (then it is a new payment, e.g. the same
   lead paying again next month). The takeover is one conditional UPDATE,
   so two calls at the same moment can not both win. */
async function claimWindow(svc: Db, key: string, nowMs = Date.now()): Promise<boolean> {
  const stamp = new Date(nowMs).toISOString();
  const { error } = await svc.from("payment_router_claims").insert({ external_id: key, routed_at: stamp });
  if (!error) return true;
  if (error.code !== "23505") throw new Error(`claim failed: ${error.message}`);
  const cutoff = new Date(nowMs - REPEAT_WINDOW_MS).toISOString();
  const { data, error: upErr } = await svc
    .from("payment_router_claims")
    .update({ routed_at: stamp })
    .eq("external_id", key)
    .lt("routed_at", cutoff)
    .select("external_id");
  if (upErr) throw new Error(`claim failed: ${upErr.message}`);
  return (data ?? []).length > 0;
}

/* A payment WITH a real id marks the hold too (never blocked by it — two
   real ids are two real payments), so an id-less echo of it that arrives in
   the next minutes is recognised. Best effort. */
async function stampWindow(svc: Db, key: string): Promise<void> {
  await svc
    .from("payment_router_claims")
    .upsert({ external_id: key, routed_at: new Date().toISOString() }, { onConflict: "external_id" });
}

/* Fire-and-forget entry for the /api/webhooks intake: never throws, never
   blocks or fails the deposit ingest. Routes only when the client has
   opted in (extras.paymentRouter === "yes") AND has a stored hook URL —
   everyone else keeps flowing through their Make route untouched. */
export async function routeIncomingPayment(
  raw: Record<string, unknown>,
  opts: { externalId?: string; db?: Db } = {}
): Promise<RouteResult> {
  try {
    const payload = buildReplayPayload(raw);
    if (!payload.fanbasis_product) return { routed: false, outcome: "skipped", note: "no product id in payload" };
    if (!payload.email) return { routed: false, outcome: "skipped", note: `no email in payload (product ${payload.fanbasis_product})` };

    const svc = opts.db ?? createServiceClient();
    const resolved = await resolvePaymentClient(payload.fanbasis_product, svc);
    if (!resolved) return { routed: false, outcome: "skipped", note: `no client matches product ${payload.fanbasis_product}` };
    if ("dbError" in resolved) return { routed: false, outcome: "error", note: `client lookup failed: ${resolved.dbError}` };
    if ("conflict" in resolved) return { routed: false, outcome: "conflict", note: resolved.conflict };
    if ("pausedOnly" in resolved) {
      return { routed: false, outcome: "skipped", note: `product ${payload.fanbasis_product} matches only non-live clients (${resolved.pausedOnly})` };
    }

    const { row } = resolved;
    const extras = (row.extras ?? {}) as Record<string, unknown>;
    if (!isDashboardRouted(row.config, extras, row.location_id)) {
      return { routed: false, outcome: "skipped", note: "router not enabled for this client", slug: row.slug };
    }
    const hookUrl = clientHookUrl(row.config, extras);
    if (!isValidHookUrlForLocation(hookUrl, row.location_id)) {
      // only reachable with an explicit paymentRouter="yes" but a bad/missing URL
      return { routed: false, outcome: "error", note: "router enabled but the webhook URL is missing, invalid, or not this client's location", slug: row.slug };
    }

    /* Once only. Every id we were given (real or derived) is claimed for
       good. Without a REAL payment id the payment must also win the
       few-minutes hold on email + product + amount, so a repeat that
       carries no id (or only our own content hash) is not sent again. */
    const externalId = String(opts.externalId ?? "").trim();
    const realId = isRealPaymentId(externalId);
    const windowKey = paymentWindowKey(payload);
    const held: string[] = [];
    if (externalId) {
      if (!(await claimRouting(svc, externalId))) {
        return { routed: false, outcome: "skipped", note: "already routed (re-delivery or duplicate)", slug: row.slug };
      }
      held.push(externalId);
    }
    if (!realId) {
      if (!(await claimWindow(svc, windowKey))) {
        return { routed: false, outcome: "skipped", note: "already routed (same email, product and amount in the last minutes, no payment id)", slug: row.slug };
      }
      held.push(windowKey);
    } else {
      await stampWindow(svc, windowKey).catch(() => {});
    }

    const sent = await replayToClientHook(hookUrl, payload);
    if (sent.delivered === "no") {
      // GHL refused it: nothing ran, so a later delivery may try again.
      for (const k of realId ? [...held, windowKey] : held) await releaseRouting(svc, k).catch(() => {});
    }
    if (sent.delivered === "unknown") {
      return { routed: false, outcome: "unconfirmed", note: sent.note, slug: row.slug };
    }
    return { routed: sent.ok, outcome: sent.ok ? "sent" : "error", note: sent.note, slug: row.slug };
  } catch (e) {
    return { routed: false, outcome: "error", note: String(e).slice(0, 160) };
  }
}
