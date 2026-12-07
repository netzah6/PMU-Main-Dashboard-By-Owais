"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, Loader2, MessageSquareText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { VRow } from "@/components/billing/PaymentSection";

/* "Ask her to check the fee" — a small button on each "Card refused" line of
   the auto-charge box (owner, 12/07/2026: "a little button here that will ask
   the client to verify the service fee with a little breakdown").

   It only PREPARES a message: a preview with the breakdown and one "Copy
   message" action. Nothing is sent from here — the wording is the owner's
   own (12/07/2026), and this tab has no text-sending path. The "Card on file"
   line is the card the charge would use today (brand + last 4 only).

   The breakdown is the payment check's row for this client (/api/ppa/verify,
   already loaded by the page): the same visits, fee and credit the Charge
   button and the automatic retry use. It is today's picture, so it can differ
   from the amount the card refused on Monday — the preview says so. */

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const usDate = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
};
const cents = (n: number) => Math.round(n * 100);

export function firstName(full: string | null | undefined): string {
  const w = (full ?? "").trim().split(/\s+/)[0] ?? "";
  return w ? w[0].toUpperCase() + w.slice(1) : "";
}

export type FeeCheckLine = { name: string; date: string };
export type FeeCheck = {
  lines: FeeCheckLine[]; fee: number; gross: number; credit: number; total: number;
  /** "N × $fee = $gross", or null when the visits do not multiply out. */
  math: string | null;
};

/** The breakdown, oldest visit first, from the payment check's row. */
export function feeCheckFrom(v: Pick<VRow, "shows" | "fee" | "amount" | "grossAmount" | "creditApplied">): FeeCheck {
  const lines = [...v.shows]
    .sort((a, b) => String(a.apptDate ?? "").localeCompare(String(b.apptDate ?? "")))
    .map((s) => ({ name: (s.contactName ?? "").trim() || "(no name)", date: usDate(s.apptDate) }));
  const n = lines.length;
  const math = cents(v.fee) * n === cents(v.grossAmount)
    ? `${n} visit${n === 1 ? "" : "s"} × ${usd(v.fee)} = ${usd(v.grossAmount)}`
    : null;
  return { lines, fee: v.fee, gross: v.grossAmount, credit: v.creditApplied, total: v.amount, math };
}

/** Closing line — the owner's own words (12/07/2026). One place to change it. */
export const FEE_CHECK_CLOSING = "You are welcome!";

const BRANDS: Record<string, string> = {
  VISA: "Visa", MASTERCARD: "Mastercard", AMERICAN_EXPRESS: "American Express", DISCOVER: "Discover",
  DISCOVER_DINERS: "Diners Club", JCB: "JCB", CHINA_UNIONPAY: "UnionPay",
};
/** "Visa ending in 1234" for the card the charge uses (the payment check's
 *  "will charge" card). Brand + last 4 only. Null when it cannot be read —
 *  the line is then left out, never guessed. */
export function cardOnFile(v: Pick<VRow, "cards"> | undefined): string | null {
  const c = v?.cards.find((k) => k.wouldCharge);
  const last4 = (c?.last4 ?? "").trim();
  if (!c || !/^\d{4}$/.test(last4)) return null;
  const raw = (c.brand ?? "").trim();
  const brand = BRANDS[raw.toUpperCase()] ?? (raw && !/^(OTHER_BRAND|UNKNOWN)$/i.test(raw) ? raw : "Card");
  return `${brand} ending in ${last4}`;
}

/** The owner's wording (12/07/2026), grammar tidied only. Short, for a phone.
 *  No emoji and no "we will try again" line — his rule. */
export function feeCheckText(name: string, f: FeeCheck, card: string | null): string {
  const out = [`Hey ${name || "there"}, can you approve the service fee? It didn't go through yet.`];
  if (card) out.push(`Card on file: ${card}`);
  out.push("", "These are for these clients:");
  f.lines.forEach((l, i) => out.push(`${i + 1}. ${l.name}${l.date ? ` — ${l.date}` : ""}`));
  out.push("");
  if (f.math) out.push(f.math);
  if (f.credit > 0) out.push(`Your credit: − ${usd(f.credit)}`);
  // The math line already ends with the total when there is no credit.
  if (!f.math || f.credit > 0) out.push(`Total: ${usd(f.total)}`);
  out.push("", FEE_CHECK_CLOSING);
  return out.join("\n");
}

export function FeeCheckButton({ v, loading, ownerName, refusedAmount }: {
  /** The payment check's row for this client; undefined = nothing owed now. */
  v: VRow | undefined; loading: boolean;
  ownerName: string | null; refusedAmount: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"idle" | "done" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const check = v && v.shows.length > 0 ? feeCheckFrom(v) : null;
  const card = cardOnFile(v);
  const text = check ? feeCheckText(firstName(v?.ownerName || ownerName), check, card) : "";
  const differs = check != null && refusedAmount != null && cents(check.total) !== cents(refusedAmount);

  const copy = async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; }
    catch {
      // Older browsers / a blocked clipboard: copy through a hidden text box.
      try {
        const ta = document.createElement("textarea");
        ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch { ok = false; }
    }
    setCopied(ok ? "done" : "error");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied("idle"), 2500);
  };

  return (
    <>
      <button onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} disabled={loading}
        title="Prepare a message asking her to check the service fee — nothing is sent"
        aria-label="Fee check message" aria-expanded={open}
        className={cn("ml-auto sm:order-last self-center inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap disabled:opacity-60",
          open ? "bg-[#fde8ee] border-[#f5c2cf] text-[#be123c]" : "bg-white border-[#f5c2cf] text-[#be123c] hover:bg-[#fff1f4]")}>
        {loading ? <Loader2 size={11} className="animate-spin" /> : <MessageSquareText size={11} />}
        {/* Phone: icon only, so it sits on the name line and the row stays short. */}
        <span className="hidden sm:inline">{loading ? "Loading…" : "Fee check"}</span>
      </button>
      {open && !loading && (
        <div className="order-last basis-full w-full mt-1 mb-1.5 rounded-lg border border-[#f5c2cf] bg-white px-2.5 py-2 text-[12px] text-[#1e2a3a]" title="">
          {!check ? (
            <div className="text-[#5b6b80]">Nothing is owed on her row right now — she may have paid already. No message needed.</div>
          ) : (
            <>
              {differs && (
                <div className="mb-1.5 rounded-md bg-[#fff7ec] border border-[#fcd9a8] px-2 py-1 text-[11px] text-[#b45309]">
                  The card was refused for {usd(refusedAmount!)}. She owes {usd(check.total)} today — the message uses today&apos;s number.
                </div>
              )}
              {!card && (
                <div className="mb-1.5 rounded-md bg-[#fff7ec] border border-[#fcd9a8] px-2 py-1 text-[11px] text-[#b45309]">
                  Could not read her card — the &quot;Card on file&quot; line is left out.
                </div>
              )}
              <pre className="whitespace-pre-wrap break-words font-sans leading-snug rounded-md bg-[#f8fafc] border border-[#e2e8f0] px-2 py-1.5">{text}</pre>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <button onClick={copy}
                  className={cn("inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap",
                    copied === "done" ? "bg-[#e6f7ee] border-[#c7edd4] text-[#15803d]"
                      : copied === "error" ? "bg-[#fde8ee] border-[#f5c2cf] text-[#e11d48]"
                      : "bg-[#0e8f88] border-[#0e8f88] text-white hover:bg-[#0c7d77]")}>
                  {copied === "done" ? <Check size={11} /> : <Copy size={11} />}
                  {copied === "done" ? "Copied" : copied === "error" ? "Copy failed — try again" : "Copy message"}
                </button>
                <span className="text-[10px] text-[#5b6b80]">Nothing is sent from here</span>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
