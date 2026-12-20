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

export type FailReason =
  | { kind: "low"; text: string; note: string | null }
  | { kind: "drop"; text: string }
  | { kind: "pick"; text: string };

const per = (paid: number, leads: number) => `${paid} of ${leads} paid`;

export const isCounted = (r: Pick<TimelineRow, "version" | "clientStatus">) =>
  COUNTED.test(r.version) && (!r.clientStatus || /^live$/i.test(r.clientStatus.trim()));

export function failMap(rows: Pick<TimelineRow, "slug" | "version" | "clientStatus" | "fall">[], low: Pick<LowDepList, "low" | "drop"> | null): Map<string, FailReason[]> {
  const out = new Map<string, FailReason[]>();
  const add = (slug: string, r: FailReason) => out.set(slug, [...(out.get(slug) ?? []), r]);
  for (const r of (low?.low ?? []) as LowDepRow[]) add(r.slug, { kind: "low", text: r.zero14 ? `Low now: 0 of ${r.zero14.leads} in 14 days` : `Low now: ${per(r.now.paid, r.now.leads)}`, note: r.note?.short ?? null });
  for (const r of (low?.drop ?? []) as DropRow[]) add(r.slug, { kind: "drop", text: `Big drop: ${per(r.before.paid, r.before.leads)} → ${per(r.now.paid, r.now.leads)}` });
  for (const r of rows) {
    if ((r.fall?.what === "booking" || r.fall?.what === "both") && isCounted(r)) add(r.slug, { kind: "pick", text: "Fewer women pick a time" });
  }
  return out;
}
