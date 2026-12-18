import Link from "next/link";
import { redirect } from "next/navigation";
import { loadAskScreen } from "@/lib/review-ask";
import { ReviewAsk, ReviewConnect } from "@/components/client-app/ReviewAsk";

/* "Ask for a Google review" (owner, 12/16/2026, task #94). Opens from the
   Google Reviews screen once the team turned Google Reviews on for her.
   All locks are on the server (src/lib/review-ask.ts). */
export const dynamic = "force-dynamic";

export default async function ClientAppReviewAsk({ params }: { params: { token: string } }) {
  const s = await loadAskScreen(params.token);
  if (!s) return null;
  if (!s.reviewsOn) redirect(`/m/${params.token}/reviews`);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Link href={`/m/${params.token}/reviews`} aria-label="Back to Google Reviews" className="shrink-0 rounded-full border border-[#e4ebf2] bg-white px-3 py-1 text-sm font-semibold text-[#0e8f88]">‹</Link>
        <p className="min-w-0 truncate text-lg font-extrabold text-[#1c2b3a]">Ask for Google reviews</p>
      </div>
      {s.listing ? <ReviewAsk token={params.token} s={s} /> : <ReviewConnect token={params.token} s={s} />}
    </div>
  );
}
