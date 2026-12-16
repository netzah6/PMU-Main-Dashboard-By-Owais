import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { lowDepositChecks } from "@/lib/low-deposit-checks";
import { LOWDEP_STATUSES, lowDepositList, readNotes, saveNote, seedNote, type LowDepNote, type LowDepStatus } from "@/lib/low-deposits";

export const fetchCache = "force-no-store";
export const maxDuration = 60;

/* 📉 Low deposit studios. Admins only. Reads and shows; saving only writes
   OUR note for a studio (app_settings "lowdep:<slug>"). Nothing here touches
   a studio's account or sends anything.
     GET                                       → the list
     GET ?checks=slug1,slug2                   → "why is she low" checks (read only)
     POST { slug, short, cause, fix, who, status, fixedAt? } → save our note */
async function admin() {
  const auth = await getAuth();
  return auth && auth.role === "admin" ? auth : null;
}

export async function GET(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  try {
    const want = req.nextUrl.searchParams.get("checks");
    if (want != null) {
      const svc = createServiceClient();
      const slugs = [...new Set(want.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 40);
      const { data } = await svc.from("onebox_clients").select("slug, client_name").in("slug", slugs);
      const studios = ((data ?? []) as Array<{ slug: string; client_name: string | null }>).map((c) => ({ slug: c.slug, name: c.client_name || c.slug }));
      return NextResponse.json({ checks: await lowDepositChecks(svc, studios), checkedAt: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json(await lowDepositList(createServiceClient()), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}

const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

export async function POST(req: NextRequest) {
  const auth = await admin();
  if (!auth) return NextResponse.json({ error: "Admins only" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const slug = clip(b.slug, 120);
  const status = String(b.status ?? "") as LowDepStatus;
  if (!slug || !LOWDEP_STATUSES.includes(status)) return NextResponse.json({ error: "slug and status required" }, { status: 400 });
  try {
    const svc = createServiceClient();
    const prev = (await readNotes(svc)).get(slug) ?? seedNote(slug);
    const note: LowDepNote = {
      short: clip(b.short, 120), cause: clip(b.cause, 1500), fix: clip(b.fix, 800), who: clip(b.who, 80), status,
      fixedAt: prev?.fixedAt ?? null, before: prev?.before ?? null,
    };
    if (status === "done") {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b.fixedAt ?? "")) ? String(b.fixedAt) : new Date().toISOString().slice(0, 10);
      if (prev?.status !== "done" || day !== prev?.fixedAt) {
        // "Before" = her number on the day the fix is marked done.
        const list = await lowDepositList(svc);
        const row = list.low.find((r) => r.slug === slug) ?? list.fixed.find((r) => r.slug === slug);
        note.before = prev?.status === "done" ? prev.before ?? row?.now.per100 ?? null : row?.now.per100 ?? null;
      }
      note.fixedAt = day;
    } else {
      note.fixedAt = null;
      note.before = null;
    }
    await saveNote(svc, slug, note, auth.email ?? "admin");
    return NextResponse.json({ ok: true, note });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
