import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { NO_AI_KEY } from "@/lib/call-kill";

export const fetchCache = "force-no-store";

/* Kill Call "AI off" list for the Performance tab (Max review 12/16/2026).
   It is saved in app_settings, which only admins can read from the browser,
   so other roles saw those studios as a green 0%. Any signed-in user gets
   ONLY this one list (studio slugs) here; nothing else from app_settings. */
export async function GET() {
  if (!(await getAuth())) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const { data, error } = await createServiceClient().from("app_settings").select("value").eq("key", NO_AI_KEY).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const parts = ((data?.value ?? {}) as { parts?: Record<string, string[]> }).parts ?? {};
  return NextResponse.json({ slugs: [...new Set(Object.values(parts).flat())] }, { headers: { "Cache-Control": "no-store" } });
}
