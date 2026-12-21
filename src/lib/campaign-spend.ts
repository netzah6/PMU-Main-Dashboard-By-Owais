import type { SupabaseClient } from "@supabase/supabase-js";
import { adsReadTokens } from "@/lib/ad-names";
import { GRAPH, defaultFetcher, readWithKeys, type Fetcher } from "@/lib/fb-campaign-switch";

/* Campaign spend per day (owner 12/21/2026): "check the amount that the
   campaign spent on the dashboard as well. So we can see on each day how
   much is spent and the total amount, like we can do on the filter at the
   right top on the ad account level."

   From our own nightly ad read only (meta_ad_daily: spend per ad per day,
   Facebook's own day in the ad account's time zone). Today's number is only
   what Facebook had counted at our last read; the screen says so. */

export type SpendPreset = "7d" | "14d" | "30d" | "this_month" | "last_month";
export const PRESETS: { id: SpendPreset; label: string }[] = [
  { id: "7d", label: "Last 7 days" }, { id: "14d", label: "Last 14 days" }, { id: "30d", label: "Last 30 days" },
  { id: "this_month", label: "This month" }, { id: "last_month", label: "Last month" },
];
export const MAX_DAYS = 400;

const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const at = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => ymd(new Date(at(s).getTime() + n * 86400_000));

/* today = "YYYY-MM-DD". Same as Facebook's presets, so numbers can be compared:
   "Last N days" = the N full days before today (today not included);
   "This month" = the 1st through today (today = so far). */
export function presetRange(p: SpendPreset, today: string): { from: string; to: string } {
  const t = at(today);
  if (p === "this_month") return { from: `${today.slice(0, 8)}01`, to: today };
  if (p === "last_month") {
    const first = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0));
    return { from: ymd(first), to: ymd(last) };
  }
  const n = p === "7d" ? 7 : p === "14d" ? 14 : 30;
  return { from: addDays(today, -n), to: addDays(today, -1) };
}

export function validRange(from: string, to: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(at(from).getTime()) || Number.isNaN(at(to).getTime())) return "Pick a start and an end date.";
  if (from > to) return "The start date is after the end date.";
  if ((at(to).getTime() - at(from).getTime()) / 86400_000 + 1 > MAX_DAYS) return `Pick at most ${MAX_DAYS} days.`;
  return null;
}

/* Every day in the range (days with no row = $0), oldest first, and the total in cents-exact sums. */
export function fillDays(rows: { day: string; spend: number }[], from: string, to: string): { days: { day: string; spend: number }[]; total: number } {
  const by = new Map<string, number>();
  for (const r of rows) if (r.day >= from && r.day <= to) by.set(r.day, (by.get(r.day) ?? 0) + Math.round(Number(r.spend) * 100));
  const days: { day: string; spend: number }[] = [];
  let cents = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) { const c = by.get(d) ?? 0; cents += c; days.push({ day: d, spend: c / 100 }); }
  return { days, total: cents / 100 };
}

export async function campaignSpend(svc: SupabaseClient, campaignId: string, from: string, to: string) {
  const rows: { day: string; spend: number; updated_at: string }[] = [];
  for (let off = 0; ; off += 1000) {
    const { data, error } = await svc.from("meta_ad_daily").select("day, spend, updated_at").eq("campaign_id", campaignId)
      .gte("day", from).lte("day", to).order("day").order("ad_id").range(off, off + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const readAt = rows.reduce<string | null>((m, r) => (!m || r.updated_at > m ? r.updated_at : m), null);
  return { ...fillDays(rows.map((r) => ({ day: String(r.day), spend: Number(r.spend) })), from, to), readAt };
}

/* Max 12/21: the owner compares with Facebook live, so when the box opens we read
   TODAY's spend for this one campaign straight from Facebook (read only, nothing
   saved). Facebook's "today" is the ad account's own day (date_start). Any
   problem → null, and the screen keeps the nightly number with its * note. */
export type LiveToday = { day: string; spend: number; at: string };
export async function liveTodaySpend(campaignId: string, opts: { keys?: string[]; fetcher?: Fetcher; now?: number } = {}): Promise<LiveToday | null> {
  const keys = opts.keys ?? adsReadTokens();
  if (!keys.length || !/^\d{5,25}$/.test(campaignId)) return null;
  const r = await readWithKeys(opts.fetcher ?? defaultFetcher, `${GRAPH}/${campaignId}/insights?fields=spend,date_start&date_preset=today`, keys);
  if (!r.ok) return null;
  const row = (Array.isArray(r.data.data) ? r.data.data[0] : null) as { spend?: unknown; date_start?: unknown } | null;
  const day = String(row?.date_start ?? "");
  const spend = Number(row?.spend);
  /* No row = Facebook shows nothing for today yet; we can't tell its day, keep the nightly number. */
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(spend)) return null;
  return { day, spend, at: new Date(opts.now ?? Date.now()).toISOString() };
}

/* Put the live number in place of that day's nightly number (only if the day is in the range). */
export function withLive(res: { days: { day: string; spend: number }[]; total: number }, live: LiveToday | null) {
  const i = live ? res.days.findIndex((d) => d.day === live.day) : -1;
  if (!live || i < 0) return { ...res, live: null };
  const days = res.days.map((d, j) => (j === i ? { ...d, spend: live.spend } : d));
  const total = days.reduce((c, d) => c + Math.round(d.spend * 100), 0) / 100;
  return { days, total, live };
}
