import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { CLIENTS_KEY, normBiz, type CbClients } from "@/lib/closebot-coverage";
import { accessAllowed, queueAccessOff, queueAccessOn, readAccess } from "@/lib/client-access";

export const fetchCache = "force-no-store";

/* "Login" box on the client profile (owner, 12/01/2026): switch a client's
   own GoHighLevel login off when they don't pay, and back on when they do.
   GET = live state from GHL; POST {action:"off"|"on"} = a Mac Mini task
   (lib/client-access). Admins and Client Success Coaches (role "editor").
   The account comes from the daily CloseBot check's client → sub-account
   map (the same one the CloseBot box uses), never guessed from a name here. */

async function locate(owner: string, business: string): Promise<{ loc: string | null; found: boolean }> {
  const svc = createServiceClient();
  const { data } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
  const box = (data?.value ?? null) as CbClients | null;
  const o = owner.trim().toLowerCase(), b = normBiz(business);
  const hit = box?.clients
    ? (b && box.clients.find((c) => c.b === b && (!o || !c.o || c.o === o)))
      || (b && box.clients.find((c) => c.b === b))
      || (o && box.clients.find((c) => c.o === o))
      || null
    : null;
  return { loc: hit?.loc ?? null, found: !!hit };
}

export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin" && auth.role !== "editor") return NextResponse.json({ error: "Only an admin or a coach can see this" }, { status: 403 });
  const { loc } = await locate(req.nextUrl.searchParams.get("owner") ?? "", req.nextUrl.searchParams.get("business") ?? "");
  if (!loc) return NextResponse.json({ located: false });
  if (!accessAllowed(loc)) return NextResponse.json({ located: true, protected: true });
  try {
    const st = await readAccess(createServiceClient(), loc);
    return NextResponse.json({ located: true, ...st });
  } catch (e) {
    return NextResponse.json({ located: true, error: e instanceof Error ? e.message : "Could not read GoHighLevel" }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin" && auth.role !== "editor") return NextResponse.json({ error: "Only an admin or a coach can do this" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { owner?: string; business?: string; businessName?: string; action?: string };
  if (body.action !== "off" && body.action !== "on") return NextResponse.json({ error: "action must be off or on" }, { status: 400 });
  const { loc, found } = await locate(String(body.owner ?? ""), String(body.business ?? ""));
  if (!found) return NextResponse.json({ error: "This client was not in the last daily account check" }, { status: 404 });
  if (!loc) return NextResponse.json({ error: "The dashboard can't tell which GoHighLevel account is theirs" }, { status: 409 });
  const business = String(body.businessName ?? body.business ?? "").trim();
  try {
    const svc = createServiceClient();
    const by = auth.email ?? "admin";
    const q = body.action === "off" ? await queueAccessOff(svc, { locationId: loc, business, by }) : await queueAccessOn(svc, { locationId: loc, business, by });
    return NextResponse.json({ ok: true, ...q });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not send" }, { status: 500 });
  }
}
