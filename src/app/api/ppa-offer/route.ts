import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { check, send, PPA_WORKFLOW_ID } from "@/lib/ppa-offer";
import { agencyHeaders } from "@/lib/first-cycle";
import { OFFER_PEOPLE } from "@/lib/ppa-offer-list";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const cronOk = (req: NextRequest) => !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;

// GET: the 96 people, each re-checked live in GHL (admins; the cron secret may
// read it too, for checks — reading sends nothing).
export async function GET(req: NextRequest) {
  if (!cronOk(req)) {
    const auth = await getAuth();
    if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (auth.role !== "admin") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  }
  try {
    return NextResponse.json(await check());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

// POST { ids }: the owner's "Send to the AI" click (admins only). The cron
// secret can NOT send to real people: it may only run the test send for a
// test contact (email @example.com, not one of the 96) — { test: true, ids: [one] }.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { ids?: unknown; test?: boolean; remove?: boolean };
  const ids = Array.isArray(body.ids) ? Array.from(new Set(body.ids.map(String).filter(Boolean))) : [];
  if (!ids.length) return NextResponse.json({ error: "ids are required" }, { status: 400 });
  let by: string;
  if (cronOk(req)) {
    if (!body.test || ids.length !== 1 || OFFER_PEOPLE.some((p) => p.id === ids[0])) return NextResponse.json({ error: "the secret may only send one test contact" }, { status: 403 });
    const h = await agencyHeaders();
    if ("error" in h) return NextResponse.json({ error: h.error }, { status: 500 });
    const c = (await fetch(`https://services.leadconnectorhq.com/contacts/${ids[0]}`, { headers: h.H }).then((r) => r.json())) as { contact?: { email?: string } };
    if (!/@example\.com$/i.test(c.contact?.email ?? "")) return NextResponse.json({ error: "not a test contact (email must end with @example.com)" }, { status: 403 });
    if (body.remove) {
      // Test cleanup: take the test contact back out of the automation.
      const r = await fetch(`https://services.leadconnectorhq.com/contacts/${ids[0]}/workflow/${PPA_WORKFLOW_ID}`, { method: "DELETE", headers: h.H, body: "{}" });
      return NextResponse.json({ removed: r.ok, status: r.status });
    }
    by = "test (Dana)";
  } else {
    const auth = await getAuth();
    if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (auth.role !== "admin") return NextResponse.json({ error: "Owner only" }, { status: 403 });
    if (body.test) return NextResponse.json({ error: "test sends only from the check script" }, { status: 400 });
    by = auth.email ?? auth.userId;
  }
  try {
    return NextResponse.json(await send(ids, by, { test: !!body.test }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
