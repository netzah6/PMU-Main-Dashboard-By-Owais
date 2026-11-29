import Link from "next/link";
import { loadApp } from "@/lib/client-app";
import { loadFeedback } from "@/lib/client-app-feedback";
import { FeedbackList } from "@/components/client-app/FeedbackList";

/* "How did it go?" (owner, 11/29/2026): after each appointment she tells the
   team how it went. Reached from Home and from Bookings. */
export default async function ClientAppFeedback({ params }: { params: { token: string } }) {
  const app = await loadApp(params.token);
  if (!app) return null;
  const fb = await loadFeedback(params.token).catch((e) => { console.error("[client-app feedback]", e); return null; });
  return (
    <div className="space-y-3">
      <Link href={`/m/${params.token}/bookings`} className="inline-block rounded-full border border-[#e4ebf2] bg-white px-3 py-1 text-sm font-semibold text-[#0e8f88]">‹ Bookings</Link>
      <div className="px-1">
        <p className="text-lg font-extrabold text-[#1c2b3a]">How did it go?</p>
        <p className="text-sm text-[#7b8a9c]">Tell us after each appointment. It helps us bring you better clients.</p>
      </div>
      {!fb || !fb.ok ? (
        <p className="rounded-2xl border border-[#e4ebf2] bg-white px-4 py-3 text-sm text-[#7b8a9c]">We couldn&apos;t read your calendar just now. Please open this page again in a moment.</p>
      ) : null}
      {fb && <FeedbackList token={params.token} todo={fb.todo} done={fb.done} />}
    </div>
  );
}
