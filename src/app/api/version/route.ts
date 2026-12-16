import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/* Which build the server runs now. An open dashboard tab compares it with
   the build it loaded; when they differ, the tab is old (owner 12/16/2026
   saw the Low deposits page without the new checks: his tab still ran the
   page from before the update). Holds no secret. */
export function GET() {
  return NextResponse.json({ id: process.env.VERCEL_GIT_COMMIT_SHA ?? "" }, { headers: { "Cache-Control": "no-store" } });
}
