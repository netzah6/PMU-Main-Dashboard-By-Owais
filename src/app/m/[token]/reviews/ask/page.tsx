import Link from "next/link";
import { loadApp, niceName } from "@/lib/client-app";
import { ReviewAskConnect, ReviewAskConnected, type AskCounts, type AskVisit } from "@/components/client-app/ReviewAsk";

/* "Ask for a Google review" (owner, 12/16/2026) — PREVIEW ONLY, for the
   owner to look at. Not linked from anywhere in the app yet; sending is OFF;
   the visits and numbers below are SAMPLES, not her real clients.
   ?look=connected shows the connected screen (&text=1 opens the text it
   would send); anything else shows the
   "Connect Google" step with the owner's how-to video. */

const VIDEO = "https://www.youtube-nocookie.com/embed/QjDRtjK3G3A";
const SAMPLE_VISITS: AskVisit[] = [
  { id: "s1", name: "Maria Lopez", when: "Mon, Dec 14 · Eyebrows", asked: null },
  { id: "s2", name: "Ashley Carter", when: "Sat, Dec 12 · Lip blush", asked: null },
  { id: "s3", name: "Jenny Thum", when: "Thu, Dec 10 · Eyebrows", asked: "Dec 11" },
  { id: "s4", name: "Dana Brooks", when: "Tue, Dec 8 · Touch-up", asked: "Dec 9" },
];
const SAMPLE_COUNTS: AskCounts = { sessionsDone: 12, sent: 9, opened: 6, gained: 4, since: "Dec 1" };

export default async function ClientAppReviewAsk({ params, searchParams }: { params: { token: string }; searchParams?: { look?: string; text?: string } }) {
  const app = await loadApp(params.token);
  if (!app) return null;
  const connected = searchParams?.look === "connected";
  const studio = app.view.business || "my studio";
  const artist = niceName(app.view.ownerName).split(/\s+/)[0] || "";
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Link href={`/m/${params.token}/reviews`} aria-label="Back to Google Reviews" className="shrink-0 rounded-full border border-[#e4ebf2] bg-white px-3 py-1 text-sm font-semibold text-[#0e8f88]">‹</Link>
        <p className="min-w-0 truncate text-lg font-extrabold text-[#1c2b3a]">Google reviews</p>
        <span className="ml-auto shrink-0 rounded-full bg-[#fff7e0] px-2 py-0.5 text-[10px] font-bold uppercase text-[#b98900]">Preview · sample</span>
      </div>
      {connected
        ? <ReviewAskConnected visits={SAMPLE_VISITS} counts={SAMPLE_COUNTS} studio={studio} artist={artist} listing={studio} showText={searchParams?.text === "1"} />
        : <ReviewAskConnect video={VIDEO} />}
    </div>
  );
}
