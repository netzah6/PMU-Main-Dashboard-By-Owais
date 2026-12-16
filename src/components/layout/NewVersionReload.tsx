"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/* The build this tab loaded (set at build time in next.config). */
const BUILT = process.env.NEXT_PUBLIC_BUILD_SHA ?? "";

/* An open dashboard tab keeps running the old page after an update until
   a full reload — moving between tabs does not load the new code (owner
   12/16/2026: "Where is it? I don't see it."). This checks the live build
   when the tab comes back into view and every 5 minutes. When it changed:
   the next move to another page loads it fresh, and a small bar offers
   "Reload" right away. Never reloads by itself in the middle of a page,
   so nothing typed is lost. */
export function NewVersionReload() {
  const [stale, setStale] = useState(false);
  const pathname = usePathname();
  const first = useRef(pathname);

  useEffect(() => {
    if (!BUILT) return;
    let gone = false;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/version", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { id?: string } | null) => { if (!gone && j?.id && j.id !== BUILT) setStale(true); })
        .catch(() => {});
    };
    check();
    const t = setInterval(check, 5 * 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => { gone = true; clearInterval(t); document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); };
  }, []);

  /* Moved to another page while old → load that page fresh. */
  useEffect(() => {
    if (stale && pathname !== first.current) window.location.reload();
    first.current = pathname;
  }, [pathname, stale]);

  if (!stale) return null;
  return (
    <div className="flex items-center justify-center gap-3 bg-[#fff6e5] px-3 py-1.5 text-[13px] text-[#7a4b00]">
      <span>The dashboard was updated.</span>
      <button onClick={() => window.location.reload()} className="rounded-lg border border-[#e8c98a] bg-white px-3 py-1 font-medium">Reload</button>
    </div>
  );
}
