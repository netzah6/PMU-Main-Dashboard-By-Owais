/* The one "Failed" list on the Funnels timeline (owner 12/20/2026: "the data doesn't
   match ... merge them so I will have all the data in one place"). ONE counting, the
   Low deposits rule (src/lib/low-deposits.ts): Live V3 studios, paid per 100 leads,
   newest 3 days left out, only days her ads were on. V2.3 is NOT in the deposit groups:
   checked 12/20, most V2.3 deposits never reach the page's paid mark (Maria Blanco: 15
   on the deposits sheet in 90 days, 4 marked on the page), so they would show as false 0s. The page's own "deposit fell" test
   (28 vs 28 days, strict math) is NOT used for deposits any more, so the two screens
   can't disagree. Picking a time is not in the Low deposits rule, so the timeline's
   "booking fell" stays, for the same Live V3 + V2.3 studios only. */
import type { DropRow, LowDepList, LowDepRow } from "@/lib/low-deposits";
/* Same test as low-deposits.ts COUNTED_VERSION (kept here so the page doesn't load server code). */
const COUNTED = /\bv3\b|\bv2(\.\d)?\b/i;
import type { TimelineRow } from "@/lib/funnel-timeline-view";
import type { Check } from "@/lib/low-deposit-checks";

export type FailReason =
  | { kind: "low"; text: string; note: string | null; fix: string | null }
  | { kind: "drop"; text: string }
  | { kind: "pick"; text: string };

const per = (paid: number, leads: number) => `${paid} of ${leads} paid`;

export const isCounted = (r: Pick<TimelineRow, "version" | "clientStatus">) =>
  COUNTED.test(r.version) && (!r.clientStatus || /^live$/i.test(r.clientStatus.trim()));

export function failMap(rows: Pick<TimelineRow, "slug" | "version" | "clientStatus" | "fall">[], low: Pick<LowDepList, "low" | "drop"> | null): Map<string, FailReason[]> {
  const out = new Map<string, FailReason[]>();
  const add = (slug: string, r: FailReason) => out.set(slug, [...(out.get(slug) ?? []), r]);
  for (const r of (low?.low ?? []) as LowDepRow[]) add(r.slug, { kind: "low", text: r.zero14 ? `Low now: 0 of ${r.zero14.leads} in 14 days` : `Low now: ${per(r.now.paid, r.now.leads)}`, note: r.note?.short ?? null, fix: r.note && r.note.status !== "done" && r.note.fix ? r.note.fix : null });
  for (const r of (low?.drop ?? []) as DropRow[]) add(r.slug, { kind: "drop", text: `Big drop: ${per(r.before.paid, r.before.leads)} → ${per(r.now.paid, r.now.leads)}${r.zeroDays ? ` in ${r.zeroDays} days` : ""}` });
  for (const r of rows) {
    if ((r.fall?.what === "booking" || r.fall?.what === "both") && isCounted(r)) add(r.slug, { kind: "pick", text: "Fewer women pick a time" });
  }
  return out;
}

/* One short next step per studio (owner 12/20/2026), about deposits or the funnel ONLY —
   never charging, billing or auto-charge (owner rule 12/19). Built from the real cause:
   our own written fix first, then the worst check (red before orange, in this order).
   Nothing found → "check …" for what is not checked yet. */
const STEP: Record<string, { red: string; orange?: string }> = {
  open: { red: "Calendar has no open times: ask her to open times this week.", orange: "Calendar is full: ask her to add more times." },
  ads: { red: "Her ads show a problem on Facebook: fix the ads." },
  paylink: { red: "Her pay link is broken: fix the pay link." },
  texting: { red: "Her texts are refused: fix her texting." },
  silent: { red: "Some new leads got no text: check her first text." },
  killtext: { red: "She answers leads by hand: ask her to let the AI book with the deposit.", orange: "She answers some leads by hand: ask her to let the AI book with the deposit." },
  ppick: { red: "Few leads pick a time: check her open times fit her leads.", orange: "Fewer leads pick a time: check her open times." },
  pfill: { red: "Few visitors fill the form: check her page (photos, offer, price).", orange: "Fewer visitors fill the form: check her page." },
  pdq: { red: "Her form turns many away: check the form questions.", orange: "Her form turns some away: check the form questions." },
};
const ORDER = ["open", "ads", "paylink", "texting", "silent", "killtext", "ppick", "pfill", "pdq"];

/* Open times, as a line for the artist (owner 12/21/2026: "No open times soon" leaves
   the Alerts tab and shows here, on the Failed / Dropped studios, "so I can know what
   to recommend the permanent makeup artist"). Read live from her booking calendar
   (the same check as the dot). null = her calendar has open times, or is not known. */
export function artistTip(checks: Check[] | null | undefined): string | null {
  const c = checks?.find((x) => x.key === "open");
  if (!c || (c.color !== "red" && c.color !== "orange")) return null;
  const next = /next open time ([^;.]+)/.exec(c.how)?.[1];
  const when = next ? ` (next open time: ${next})` : /no open time in the next 21 days/.test(c.how) ? " (none in the next 3 weeks)" : "";
  return c.color === "red"
    ? `No open times in the next 4 days${when}: ask her to open more days.`
    : `Fully booked for the next 4 days${when}: ask her to add a few extra spots.`;
}

export function nextStep(reasons: FailReason[], checks: Check[] | null | undefined, opts: { skipOpen?: boolean } = {}): string {
  const fix = reasons.find((r): r is Extract<FailReason, { kind: "low" }> => r.kind === "low")?.fix;
  if (fix) return fix;
  if (checks?.length) {
    for (const color of ["red", "orange"] as const) {
      for (const key of ORDER) {
        if (opts.skipOpen && key === "open") continue;
        const c = checks.find((x) => x.key === key && x.color === color);
        const step = c && (STEP[key][color] ?? STEP[key].red);
        if (step) return step;
      }
    }
    const grey = ORDER.filter((k) => !(opts.skipOpen && k === "open")).map((k) => checks.find((x) => x.key === k && x.color === "grey")).find(Boolean);
    if (grey) return `Check ${grey.label.toLowerCase()} (not checked yet).`;
    return `${opts.skipOpen ? "Her other checks are green" : "All checks are green"}: check her price vs studios near her, and read 3 recent chats.`;
  }
  if (reasons.some((r) => r.kind === "pick")) return "Check her open times and her calendar.";
  return "Check her calendar, pay link and recent chats.";
}
