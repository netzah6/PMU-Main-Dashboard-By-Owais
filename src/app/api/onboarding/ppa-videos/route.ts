import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/ppa";
import { createServiceClient } from "@/lib/supabase/server";
import { welcomeLink, type Row } from "@/lib/ppa-onboarding";

/* Onboarding › 🎬 PPA videos: who opened her personal onboarding link, how
   far she got, how much of every video she watched. Any signed-in team
   member (the coach reads it before the launch call). ?test=1 adds test
   contacts. Read-only. */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const withTest = req.nextUrl.searchParams.get("test") === "1";
  const svc = createServiceClient();
  let q = svc.from("ppa_onboarding").select("*").order("last_seen_at", { ascending: false }).limit(300);
  if (!withTest) q = q.eq("is_test", false);
  const [{ data, error }, { data: sw }] = await Promise.all([
    q,
    svc.from("app_settings").select("value").eq("key", "ppa_interview_followup").maybeSingle(),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = ((data ?? []) as Row[]).map((r) => ({ ...r, link: welcomeLink(r.contact_id) }));
  return NextResponse.json({ rows, followupOn: Boolean((sw?.value as { on?: boolean } | null)?.on) });
}
