import { NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { createServiceClient } from "@/lib/supabase/server";
import { WORTH_OVERRIDES_KEY, type WorthOverride, type WorthOverrides } from "@/lib/worth-overrides";

export const fetchCache = "force-no-store";

/* Performance tab (admin only): the owner's checkbox to leave a client out of
   the worth averages, and plan rates for clients who paid upfront.
   Body: { key, off?: boolean, paid?: number, months?: number, note?: string, clear?: true }.
   Only changes what the dashboard shows — no money moves. */
export async function POST(req: Request) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { key?: string; clear?: boolean } & WorthOverride;
  const key = String(body.key ?? "").trim().toLowerCase();
  if (!key) return NextResponse.json({ error: "Missing client" }, { status: 400 });
  const svc = createServiceClient();
  const { data: cur } = await svc.from("app_settings").select("value").eq("key", WORTH_OVERRIDES_KEY).maybeSingle();
  const next: WorthOverrides = { ...((cur?.value as WorthOverrides | null) ?? {}) };
  if (body.clear) delete next[key];
  else {
    const o: WorthOverride = { ...next[key] };
    if (body.off !== undefined) { if (body.off) o.off = true; else delete o.off; }
    if (body.paid !== undefined || body.months !== undefined) {
      const paid = Number(body.paid), months = Number(body.months);
      if (!(paid > 0 && months > 0 && months <= 36)) return NextResponse.json({ error: "Enter the amount paid and 1–36 months" }, { status: 400 });
      o.paid = paid; o.months = months;
    }
    if (body.note !== undefined) o.note = String(body.note).slice(0, 120) || undefined;
    if (Object.values(o).some((v) => v !== undefined)) next[key] = o; else delete next[key];
  }
  const { error } = await svc.from("app_settings").upsert({
    key: WORTH_OVERRIDES_KEY, value: next, updated_by: auth.email ?? auth.userId, updated_at: new Date().toISOString(),
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, overrides: next });
}
