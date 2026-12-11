import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { CLIENTS_KEY, normBiz, type CbClients } from "@/lib/closebot-coverage";
import { latestCbConnect } from "@/lib/closebot-connect";

export const fetchCache = "force-no-store";

// The "CloseBot" box on a client's profile (owner, 11/11/2026): is their
// sub-account connected to a CloseBot agent's job flow? Read from the last
// daily check, never live — CloseBot has no working API key.
export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const owner = (req.nextUrl.searchParams.get("owner") ?? "").trim().toLowerCase();
  const business = normBiz(req.nextUrl.searchParams.get("business") ?? "");
  const svc = createServiceClient();
  const { data } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
  const box = (data?.value ?? null) as CbClients | null;
  if (!box?.clients) return NextResponse.json({ at: null, client: null });
  // Business first: one owner can run two businesses (two sub-accounts).
  const hit = (business && box.clients.find((c) => c.b === business && (!owner || !c.o || c.o === owner)))
    || (business && box.clients.find((c) => c.b === business))
    || (owner && box.clients.find((c) => c.o === owner))
    || null;
  // The last "Connect to CloseBot" task the profile button sent, if any.
  const task = hit?.loc ? await latestCbConnect(svc, hit.loc).catch(() => null) : null;
  // A clean account handed to this client after the last check: the check
  // has not seen it yet, so "Checking..." instead of "Unknown" (owner 12/11/2026).
  const checking = !hit?.loc && !!business && await handedAfter(svc, business, box.at).catch(() => false);
  return NextResponse.json({ at: box.at, client: hit ? { state: hit.s, source: hit.src, agents: hit.a, tags: hit.t, located: !!hit.loc } : null, task, checking });
}

async function handedAfter(svc: ReturnType<typeof createServiceClient>, business: string, at: string): Promise<boolean> {
  const { data } = await svc.from("pool_accounts").select("used_as, used_at").eq("status", "used").gt("used_at", at);
  return ((data ?? []) as Array<{ used_as: string | null }>).some((p) => {
    const k = normBiz(p.used_as ?? "");
    return k.length >= 3 && (k === business || (k.length >= 8 && business.length >= 8 && (k.startsWith(business) || business.startsWith(k))));
  });
}
