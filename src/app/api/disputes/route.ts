import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { DISPUTE_HOOK_KEY, OPEN_DISPUTE_STATUSES } from "@/lib/disputes";

// Open bank disputes for the Deposits tab (signed-in team). `connected` says
// whether new disputes arrive by themselves (the Commas alert is set up).
export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const svc = createServiceClient();
  const [{ data, error }, { data: cfg }] = await Promise.all([
    svc.from("deposit_disputes")
      .select("id,status,reason,amount,dispute_fee,buyer_name,buyer_email,item_title,due_by,disputed_at")
      .in("status", [...OPEN_DISPUTE_STATUSES]).order("due_by", { ascending: true }),
    svc.from("app_settings").select("value").eq("key", DISPUTE_HOOK_KEY).maybeSingle(),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const connected = Boolean((cfg?.value as Record<string, unknown> | null)?.secret);
  return NextResponse.json({ disputes: data ?? [], connected });
}
