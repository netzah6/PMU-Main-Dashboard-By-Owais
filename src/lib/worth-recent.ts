import { createServiceClient } from "@/lib/supabase/server";
import { buildMonth, isCurrentRules, listMonthTabs, type Category, type MonthPayload } from "@/lib/payment-check";
import { sortedKey } from "@/lib/ltv-keys";

/* Service fees per client per month, for the Performance "worth" number
   (owner, 11/28/2026: "She pays us $500/mo, don't you see those charges?").

   The LTV payment list only got about half the payments after 04/2026
   (Square's own monthly plans and pay links never reached it), so the last
   6 months now come from Payment Check instead: each month of the Financing
   sheet matched against the money that really moved — Square payments,
   dashboard monthly charges and per-appointment charges, minus refunds and
   chargebacks. Same numbers as the Payment Check tab.

   A finished month is read from payment_check_cache; a month that is missing,
   or was saved before the month ended, is built once and saved again. */

/* plan = months one big upfront payment covers ("5 + 2 Months plan" = 7,
   "3 Months Plan $2,091" = 3), read from the sheet note of the month she paid.
   pps = the sheet says PPS/PPA this month (pay per appointment). */
export type FeeMonth = { m: string; cents: number; cat: Category; plan?: number; pps?: boolean; nmb?: boolean };

/* Owner 12/06/2026: "paid 3 months upfront, you show 2". A payment of $1,500+
   whose note names a plan covers that many months. Split payments ("into
   half", "(4/7)") are left alone. */
export function planMonths(notes: string, paidCents: number): number | undefined {
  if (paidCents < 150000) return undefined;
  const n = notes.toLowerCase();
  if (/half|\(\d+\s*\/\s*\d+\)/.test(n)) return undefined;
  // The first plan named wins ("3 Months $2091 - may upgrade to the 5 + 2").
  const sum = /(\d{1,2})\s*\+\s*(\d{1,2})\s*mo/.exec(n);
  const one = /(\d{1,2})[\s-]*mo(?:n|t|nths|ths|nth)?/.exec(n);
  let v: number | undefined;
  if (sum && (!one || sum.index <= one.index)) v = Number(sum[1]) + Number(sum[2]);
  else if (one) v = Number(one[1]);
  else if (n.includes("yearly")) v = 12;
  return v && v > 1 && v <= 24 ? v : undefined;
}
export type RecentFees = {
  months: string[];                        // "2026-05" … oldest first
  byKey: Record<string, FeeMonth[]>;       // client name key (any word order) → months she has a row
  warnings: string[];
};

const monthEnd = (month: string) => { const [y, m] = month.split("-").map(Number); return Date.UTC(y, m, 1); };

export async function getRecentFees(count = 6): Promise<RecentFees> {
  const svc = createServiceClient();
  const now = new Date();
  const cur = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const tabs = (await listMonthTabs()).filter((t) => t.month < cur).sort((a, b) => b.month.localeCompare(a.month)).slice(0, count).reverse();
  const { data: cached } = await svc.from("payment_check_cache").select("month, payload, built_at").in("month", tabs.map((t) => t.month));
  const byMonth = new Map((cached ?? []).map((c) => [c.month as string, c as { payload: MonthPayload; built_at: string }]));

  const warnings: string[] = [];
  const byKey: Record<string, FeeMonth[]> = {};
  for (const t of tabs) {
    const c = byMonth.get(t.month);
    // Final once saved at least 2 days after the month ended (late payments land).
    const final = c && new Date(c.built_at).getTime() >= monthEnd(t.month) + 2 * 864e5 && c.payload?.rows?.[0]?.facts && isCurrentRules(c.payload);
    let payload = final ? c!.payload : null;
    if (!payload) {
      payload = await buildMonth(svc, t);
      // Only a full match (Square read) is worth saving for the Payment Check tab.
      if (payload.squareChecked) await svc.from("payment_check_cache").upsert({ month: t.month, payload, built_at: payload.builtAt });
    }
    if (!payload.squareChecked) warnings.push(`${t.label}: Square was not checked`);
    for (const r of payload.rows) {
      // "Erin X / Ayesha Y" rows: the whole name and each person point here.
      // "Ayesha Ali 70%" is also found as "Ayesha Ali" (partners' share on the sheet).
      const noShare = (t: string) => t.replace(/\b\d+(\.\d+)?\s*%/g, " ");
      const keys = new Set([sortedKey(r.name), sortedKey(noShare(r.name)), ...r.name.split("/").map((x) => sortedKey(noShare(x)))].filter(Boolean));
      const st = String(r.sheetStatus ?? "").toLowerCase();
      const row: FeeMonth = { m: t.month, cents: r.paidCents, cat: r.category };
      const plan = planMonths(String(r.notes ?? ""), r.paidCents);
      if (plan) row.plan = plan;
      if (st === "pps" || st === "ppa") row.pps = true;
      // Owner 12/06/2026: "Need More Bookings" = still live, fee waived → the month counts.
      if (st.includes("need more bookings")) row.nmb = true;
      for (const k of keys) {
        const list = (byKey[k] ??= []);
        if (!list.some((x) => x.m === t.month)) list.push(row);
      }
    }
  }
  /* Business partners on separate sheet rows are one business (owner
     12/05/2026: "Erin Heidecke 30%" + "Ayesha Ali 70%" = Bombshell Beauty &
     Lash Bar Grayslake). Clients Master lists them as "Erin Heidecke / Ayesha
     Ali": each month is the sum of both rows, under the joint name and under
     each partner's name. */
  const { data: master } = await svc.from("clients_master").select("data");
  for (const m of (master ?? []) as Array<{ data: Record<string, unknown> }>) {
    const owner = String(m.data?.["Owner Full Name"] ?? "");
    if (!owner.includes("/")) continue;
    const parts = owner.split("/").map(sortedKey).filter(Boolean);
    const lists = parts.map((k) => byKey[k]).filter(Boolean);
    if (lists.length < 2 || new Set(lists).size < 2) continue; // both partners need their own rows
    const merged = new Map<string, FeeMonth>();
    for (const list of lists) for (const f of list) {
      const prev = merged.get(f.m);
      merged.set(f.m, prev
        ? { m: f.m, cents: prev.cents + f.cents, cat: prev.cents || !f.cents ? prev.cat : f.cat }
        : { ...f });
    }
    const joint = [...merged.values()].sort((a, b) => a.m.localeCompare(b.m));
    for (const k of [sortedKey(owner), ...parts]) byKey[k] = joint;
  }
  return { months: tabs.map((t) => t.month), byKey, warnings };
}
