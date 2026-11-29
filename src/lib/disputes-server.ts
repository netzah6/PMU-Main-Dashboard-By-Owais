// Server-only half of the dispute code: webhook signature + saving events.
import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Constant-time check of Commas' x-webhook-signature (hex HMAC-SHA256 of the RAW body). */
export function validSignature(rawBody: string, signature: string, secret: string): boolean {
  if (!secret || !signature) return false;
  const want = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(want, "utf8");
  const b = Buffer.from(signature.trim().toLowerCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Save a dispute.created / dispute.updated envelope's data. */
export async function saveDisputeEvent(svc: SupabaseClient, data: Record<string, unknown>) {
  const buyer = (data.buyer ?? {}) as Record<string, unknown>;
  const item = (data.item ?? {}) as Record<string, unknown>;
  const email = String(buyer.email ?? "").trim().toLowerCase() || null;
  const row = {
    id: String(data.id ?? ""),
    dispute_id: data.dispute_id ? String(data.dispute_id) : null,
    status: String(data.status ?? "needs_response"),
    reason: data.reason ? String(data.reason) : null,
    amount: data.amount != null ? Number(data.amount) : null,
    dispute_fee: data.dispute_fee != null ? Number(data.dispute_fee) : null,
    buyer_name: buyer.name ? String(buyer.name) : null,
    buyer_email: email,
    item_id: item.id ? String(item.id) : null,
    item_title: item.title ? String(item.title) : null,
    due_by: data.due_by ? String(data.due_by) : null,
    disputed_at: data.created_at ? String(data.created_at) : null,
    source: "webhook",
    raw: data,
    updated_at: new Date().toISOString(),
  };
  if (!row.id) throw new Error("dispute event without id");
  // Disputes opened before the webhook existed were imported by hand under an
  // "import:<email>" id — retire that copy so one dispute shows once.
  if (email) await svc.from("deposit_disputes").delete().eq("id", `import:${email}`);
  const { error } = await svc.from("deposit_disputes").upsert(row, { onConflict: "id" });
  if (error) throw new Error(error.message);
}

