import { NextRequest, NextResponse } from "next/server";
import { openAsk } from "@/lib/review-ask";
import { CODE_RE, isPreviewBot } from "@/lib/review-ask-core";

/* The review text's link is book.pmu-care.com/<slug>/<code>/review. The
   middleware sends it here: we note the open (link-preview robots don't
   count, so text 2 is not wrongly skipped), then open Google's write-a-review
   window for her confirmed listing. Public by design: the code is the only
   key and nothing comes back but a redirect. */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const slug = String(req.headers.get("x-ob-slug") ?? "").trim().toLowerCase();
  const code = String(req.headers.get("x-ob-code") ?? req.nextUrl.searchParams.get("c") ?? "").trim().toLowerCase();
  const home = `https://book.pmu-care.com/${/^[a-z0-9-]{1,80}$/.test(slug) ? slug : ""}`;
  if (!CODE_RE.test(code)) return NextResponse.redirect(home, { status: 302, headers: NO_STORE });
  const countIt = req.method === "GET" && !isPreviewBot(req.headers.get("user-agent"));
  const to = await openAsk(code, countIt).catch(() => null);
  return NextResponse.redirect(to ?? home, { status: 302, headers: NO_STORE });
}
