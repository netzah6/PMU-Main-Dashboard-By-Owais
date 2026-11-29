import Link from "next/link";
import { loadFeedback } from "@/lib/client-app-feedback";

/* The door to "How did it go?" on Home and on Bookings: shown only when an
   appointment is waiting for her answer. It reads her calendar live, so it is
   rendered inside <Suspense> — the rest of the screen never waits for it. */
export async function FeedbackNudge({ token }: { token: string }) {
  const fb = await loadFeedback(token).catch(() => null);
  const n = fb?.todo.length ?? 0;
  if (!n) return null;
  return (
    <Link href={`/m/${token}/feedback`} className="flex items-center gap-3 rounded-2xl border border-[#15B7AE] bg-[#f3fbfa] p-4 active:opacity-80">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#15B7AE] text-base font-extrabold text-white">{n}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-[#1c2b3a]">How did it go?</span>
        <span className="block text-xs text-[#52627a]">{n === 1 ? "1 appointment to fill in" : `${n} appointments to fill in`} · takes 20 seconds</span>
      </span>
      <span className="text-lg text-[#9aa8b8]">›</span>
    </Link>
  );
}
