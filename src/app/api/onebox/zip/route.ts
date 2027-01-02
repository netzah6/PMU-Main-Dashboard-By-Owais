import { NextRequest, NextResponse } from "next/server";
import { lookupZip, parseZip } from "@/lib/zip-place";

export const dynamic = "force-dynamic";

/* Public: the artist page turns her zip code into a city name. Only the code
   goes to the lookup service, nothing about her.
   found = true + city / false = no such code / null = could not check. */
export async function GET(req: NextRequest) {
  const z = parseZip((req.nextUrl.searchParams.get("z") ?? "").slice(0, 12));
  if (!z) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    const p = await lookupZip(z);
    return NextResponse.json({ ok: true, code: z.code, found: !!p, city: p?.city ?? "", state: p?.state ?? "" }, { headers: { "Cache-Control": "public, s-maxage=2592000" } });
  } catch {
    return NextResponse.json({ ok: true, code: z.code, found: null, city: "", state: "" }, { headers: { "Cache-Control": "no-store" } });
  }
}
