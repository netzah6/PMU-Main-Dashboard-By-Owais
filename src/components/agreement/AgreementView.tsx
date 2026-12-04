import type { Agreement, Block } from "@/lib/agreement";

// The agreement on screen, laid out like a printed document split into pages
// (owner 12/04/2026: "look more professional and split into a few pages,
// just the view; logo a little smaller"). Page 1 carries the letterhead and
// the title; the next pages carry a slim running header. Every page ends with
// the dark footer strip from the PDF and "Page X of N". Only the look is
// paged — the wording and the signed PDF do not change.
// Used for the live preview in the Agreements tab and on the public signing
// page. `signatureSlot` replaces the empty signature lines; `meta` sits on
// the right of the letterhead.

/** Rough reading size of a block, in characters. */
function cost(b: Block): number {
  if (b.type === "heading") return 90;
  if (b.type === "paragraph") return b.text.length + 40;
  if (b.type === "bullets" || b.type === "numbered") return b.items.reduce((n, it) => n + it.length + 45, 20);
  return 700; // signature
}

const FIRST_PAGE = 1500; // letterhead + title take room on page 1
const PAGE = 2100;

/** Split the blocks into pages at block edges. A heading never sits alone at
 *  the bottom of a page — it moves on with the text it introduces. */
export function paginate(blocks: Block[]): Block[][] {
  const pages: Block[][] = [[]];
  let used = 0;
  for (const b of blocks) {
    const cur = pages[pages.length - 1];
    const room = pages.length === 1 ? FIRST_PAGE : PAGE;
    const c = cost(b);
    // The signature stays on the page with the last words before it.
    if (cur.length && b.type !== "signature" && used + c > room) {
      const carry: Block[] = [];
      while (cur.length && cur[cur.length - 1].type === "heading") carry.unshift(cur.pop()!);
      if (cur.length) {
        pages.push(carry);
        used = carry.reduce((n, x) => n + cost(x), 0);
      } else {
        cur.push(...carry);
      }
    }
    pages[pages.length - 1].push(b);
    used += c;
  }
  return pages.filter((p) => p.length);
}

function Logo({ className }: { className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand-logo.png" alt="PMU Bookings On Demand logo" width={350} height={280} className={`${className} w-auto object-contain shrink-0`} />;
}

export function AgreementView({ agreement, partnerName, signatureSlot, meta }: {
  agreement: Agreement; partnerName?: string; signatureSlot?: React.ReactNode; meta?: React.ReactNode;
}) {
  const pages = paginate(agreement.blocks);
  const total = pages.length;

  const renderBlock = (b: Block, i: number) => {
    if (b.type === "heading") {
      return (
        <h3 key={i} className="flex items-center gap-2 text-[13px] sm:text-[14px] font-bold uppercase tracking-[0.06em] text-[#0f172a] mt-6 first:mt-0 mb-2.5">
          <span className="h-[14px] w-[3px] rounded-full bg-[#2EC4C6] shrink-0" />{b.text}
        </h3>
      );
    }
    if (b.type === "paragraph") return <p key={i} className="text-[13.5px] sm:text-[14px] text-[#1e293b] leading-[1.75] mb-3 whitespace-pre-line sm:text-justify">{b.text}</p>;
    if (b.type === "bullets" || b.type === "numbered") {
      const L = b.type === "bullets" ? "ul" : "ol";
      return (
        <L key={i} className={`text-[13.5px] sm:text-[14px] text-[#1e293b] leading-[1.75] mb-3 pl-5 marker:text-[#0e9f99] marker:font-semibold ${b.type === "bullets" ? "list-disc" : "list-decimal"}`}>
          {b.items.map((it, n) => <li key={n} className="mb-1.5 pl-1 whitespace-pre-line">{it}</li>)}
        </L>
      );
    }
    if (signatureSlot) return <div key={i} className="mt-8">{signatureSlot}</div>;
    return (
      <div key={i} className="mt-8 grid sm:grid-cols-3 gap-6 text-[12px] text-[#1e293b]">
        {["Partner Full Name", "Partner Signature", "Date"].map((l) => (
          <div key={l}><div className="border-b border-[#94a3b8] mb-1 h-6 text-[13px] text-[#0f172a]">{l === "Partner Full Name" && partnerName ? partnerName : ""}</div>{l}</div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {pages.map((blocks, p) => (
        <section key={p} aria-label={`Page ${p + 1} of ${total}`}
          className="rounded-md border border-[#e2e8f0] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.06),0_10px_28px_rgba(15,23,42,0.08)] overflow-hidden flex flex-col sm:min-h-[900px]">
          <div className="h-[5px] bg-[#2EC4C6]" />
          {p === 0 ? (
            <>
              {/* Letterhead — normal flow (no absolute boxes), so the logo is never clipped. */}
              <div className="px-5 sm:px-12 pt-5 sm:pt-7 pb-4 flex items-center gap-3 sm:gap-4 flex-wrap">
                <Logo className="h-[42px] sm:h-[54px]" />
                <div className="min-w-0 flex-1">
                  <div className="text-[16px] sm:text-[19px] font-extrabold tracking-tight text-[#0f172a] leading-tight">PMU Bookings On Demand</div>
                  <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0e9f99] mt-0.5">Partner Scope of Service</div>
                </div>
                {meta && <div className="w-full sm:w-auto text-[11px] sm:text-right text-[#64748b] leading-relaxed">{meta}</div>}
              </div>
              <div className="mx-5 sm:mx-12 border-t-2 border-[#2EC4C6]" />
              <div className="px-5 sm:px-12 pt-6 sm:pt-8">
                <h2 className="text-[18px] sm:text-[22px] font-bold text-[#0f172a] leading-snug text-center">{agreement.title}</h2>
                <div className="mx-auto mt-3 mb-6 h-[2px] w-12 bg-[#2EC4C6]" />
              </div>
            </>
          ) : (
            <div className="mx-5 sm:mx-12 pt-4 pb-2.5 flex items-center gap-2 border-b border-[#e2e8f0]">
              <Logo className="h-[22px]" />
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#64748b] truncate"><span className="hidden sm:inline">PMU Bookings On Demand · </span>Partner Scope of Service</span>
            </div>
          )}

          <div className={`flex-1 px-5 sm:px-12 ${p === 0 ? "pt-0" : "pt-6"} pb-7 sm:pb-10 break-words`}>
            {blocks.map(renderBlock)}
          </div>

          <div className="relative min-h-[36px] bg-[#2b2b2b] flex items-center">
            <div className="absolute right-0 top-0 bottom-0 w-[24%] bg-[#2EC4C6] flex items-center justify-center">
              <span className="text-[10px] sm:text-[11px] font-bold text-[#0f172a] whitespace-nowrap">Page {p + 1} of {total}</span>
            </div>
            <p className="relative w-[76%] px-3 py-2.5 text-center text-white text-[10px] sm:text-[11px] font-bold leading-tight">{agreement.footer}</p>
          </div>
        </section>
      ))}
    </div>
  );
}
