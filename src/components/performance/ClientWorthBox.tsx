"use client";
import { formatCurrency } from "@/lib/utils";
import { bizKey, monthLabel, sortedKey } from "@/lib/ltv-keys";
import type { ClientMoney } from "@/lib/ltv-deposits";
import type { FeeMonth } from "@/lib/worth-recent";
import { planRate, type WorthOverride, type WorthOverrides } from "@/lib/worth-overrides";

/* 💎 What one client is worth to us on average (owner, 11/27/2026): lifetime
   service fees + the lead deposits we kept (minus refunds), divided by every
   paying client. Admin only — the page shows it only to admins and the data
   route refuses anyone else. Service fees = the LTV sheet + the monthly and
   per-appointment charges the dashboard takes itself. */
type Totals = { clients: number; fees: number; deposits: number; refunds: number; withDeposits: number; months: number };
export type Worth = Totals & {
  perClient: ClientMoney[];
  overrides?: WorthOverrides;
  byVersion?: Record<"V1" | "V2.3" | "V3" | "none", Totals>;
  v3Split?: { standard: Totals; pps: Totals };
};
const VERSIONS = [
  { key: "V1", label: "V1", note: "no lead deposits", bg: "#f1f5f9" },
  { key: "V2.3", label: "V2.3", note: "deposits from the funnel", bg: "#f5f3ff" },
  { key: "V3", label: "V3", note: "deposits from the funnel + AI", bg: "#e6f7f5" },
  // Owner 12/06/2026: the two V3 programs side by side.
  { key: "V3:standard", label: "↳ V3 standard", note: "V3 clients paying a monthly fee", bg: "#f3fbfa" },
  { key: "V3:pps", label: "↳ V3 pay per appt", note: "V3 clients on pay per appointment today (PPS Billing list) — only their pay-per-appointment months", bg: "#f3fbfa" },
] as const;

export function ClientWorthBox({ w }: { w: Worth | null }) {
  const n = w?.clients || 0;
  const perMonth = w?.months ? (w.fees + Math.max(0, w.deposits - w.refunds)) / w.months : 0;
  const stay = n && w ? w.months / n : 0;
  return (
    <div className="rounded-[14px] border border-[#e4ebf2] bg-white p-3" style={{ boxShadow: "var(--shadow-sm)" }}>
      <div className="flex items-baseline gap-2 flex-wrap mb-2">
        <span className="text-sm font-semibold text-[#1f3559]">💎 Average client worth</span>
        <span className="text-[11px] text-[#8595a8]">{w ? `${n} clients · only you see this · each client’s last 6 months is in the 💰 column` : "loading…"}</span>
      </div>
      <div className="flex items-baseline gap-2 flex-wrap mb-2"
        title="All service fees + deposits (minus refunds), divided by all the months clients stayed with us (first to last month we got money from them).">
        <span className="text-2xl font-bold text-[#0f1b2d]">{w ? formatCurrency(perMonth) : "…"}</span>
        <span className="text-sm text-[#34568a]">per client, per month</span>
        {w && <span className="text-xs text-[#8595a8]">· they stay about {stay.toFixed(1)} months</span>}
      </div>
      {/* Owner 12/05/2026: one deposit average over everyone mixes V1 (no
          deposits) with V2.3 and V3 — so fees, deposits and total per program. */}
      <div className="text-[10px] font-bold uppercase tracking-wide text-[#8595a8] mb-1">Whole time with us · per client, by program</div>
      <div className="overflow-x-auto">
        <table className="text-xs min-w-[460px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-[#8595a8]">
              <th className="text-left font-bold pr-4 pb-1">Program</th>
              <th className="text-right font-bold px-3 pb-1">Service fees</th>
              <th className="text-right font-bold px-3 pb-1">+ Deposits</th>
              <th className="text-right font-bold px-3 pb-1">= Total</th>
              <th className="text-right font-bold pl-3 pb-1">Per month</th>
            </tr>
          </thead>
          <tbody>
            {VERSIONS.map((v) => {
              const t = v.key === "V3:standard" ? w?.v3Split?.standard : v.key === "V3:pps" ? w?.v3Split?.pps : w?.byVersion?.[v.key];
              if (v.key.startsWith("V3:") && w && !w.v3Split) return null;
              const k = t?.clients || 0;
              const f = k ? t!.fees / k : 0;
              const d = k ? Math.max(0, t!.deposits - t!.refunds) / k : 0;
              const pm = t?.months ? (t.fees + Math.max(0, t.deposits - t.refunds)) / t.months : 0;
              return (
                <tr key={v.key} style={{ background: v.bg }} className="border-t border-white">
                  <td className="pr-4 py-1.5 pl-2 rounded-l-md" title={v.note}>
                    <span className="font-bold text-[#0f1b2d]">{v.label}</span>
                    <span className="text-[10px] text-[#8595a8]"> · {w ? `${k} clients` : "…"}</span>
                  </td>
                  <td className="text-right px-3 font-semibold text-[#0e8f88]">{w ? formatCurrency(f) : "…"}</td>
                  <td className="text-right px-3 font-semibold text-[#6d28d9]" title={t ? `Deposits ${formatCurrency(t.deposits)} − refunds ${formatCurrency(t.refunds)} ÷ ${k} clients (${t.withDeposits} had deposits)` : undefined}>{w ? formatCurrency(d) : "…"}</td>
                  <td className="text-right px-3 font-bold text-[#0f1b2d]">{w ? formatCurrency(f + d) : "…"}</td>
                  <td className="text-right pl-3 pr-2 rounded-r-md text-[#34568a]" title="All money ÷ all the months these clients stayed">{w ? formatCurrency(pm) : "…"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {w?.overrides && Object.values(w.overrides).some((o) => o.off) ? (
        <p className="mt-1 text-[10px] text-[#8595a8]">{Object.values(w.overrides).filter((o) => o.off).length} clients left out by you (unticked in the 💰 column).</p>
      ) : null}
      {w?.byVersion?.none?.clients ? (
        <p className="mt-1 text-[10px] text-[#8595a8]">{w.byVersion.none.clients} older clients have no program on Clients Master, so they are only in the top number.</p>
      ) : null}
    </div>
  );
}

/* Performance row → its client: business name first, then owner name. */
export function matchWorth(list: ClientMoney[]) {
  const byBiz = new Map<string, ClientMoney>(), byName = new Map<string, ClientMoney>();
  for (const c of list) {
    for (const b of c.bizKeys) if (!byBiz.has(b)) byBiz.set(b, c);
    for (const k of c.nameKeys) if (!byName.has(k)) byName.set(k, c);
  }
  return (business: string | null, owner: string | null, adAccount: string | null): ClientMoney | undefined =>
    byBiz.get(bizKey(business)) ?? byBiz.get(bizKey(adAccount)) ?? byName.get(sortedKey(owner));
}

/* One client per month = the last 6 full months (owner, 11/28/2026).
   Service fees come from Payment Check (the money that really moved in
   Square + dashboard charges, minus refunds/chargebacks), one entry per
   month she was on the Financing sheet; deposits from the deposits list.
   (fees + deposits − refunds) ÷ her months on the sheet. */
const monthNum = (m: string) => { const [y, mo] = m.split("-").map(Number); return y * 12 + mo - 1; };
const CAT: Partial<Record<FeeMonth["cat"], string>> = {
  upfront: "paid upfront earlier", inactive: "paused", pps_none: "no appointments", late: "not paid", norecord: "not paid",
  declined: "card declined", later: "not paid", noamount: "no amount set",
};
export function clientPerMonth(c: ClientMoney | undefined, fees: FeeMonth[]) {
  const all = fees.map((f) => {
    const d = c?.recent?.byMonth.find((x) => x.m === monthNum(f.m));
    return { m: f.m, fee: f.cents / 100, dep: d?.dep ?? 0, cat: f.cat, plan: f.plan, pps: !!f.pps, nmb: !!f.nmb, skip: "" as "" | "paused" | "before" };
  });
  /* Owner 12/06/2026: switched to pay per appointment = count only from the
     first pay-per-appointment month; the old monthly months are left out. */
  const ppsAt = all.findIndex((x) => x.pps);
  /* Money she paid before these 6 months is not here, so the "paid upfront
     earlier" months it covered are left out too. */
  const firstPaid = all.findIndex((x) => x.fee > 0);
  all.forEach((x, i) => {
    if (ppsAt >= 0 && i < ppsAt) x.skip = "before";
    else if (x.cat === "upfront" && !x.fee && (firstPaid < 0 || i < firstPaid)) x.skip = "before";
    /* A month she was paused (not live) is left out of the average, with its
       deposits (owner 12/05/2026: paid $597 twice, then paused 4 months =
       worth $597, not $199). */
    /* Owner 12/06/2026: "Need More Bookings" months still count (she is live,
       we waived the fee, her deposits are ours). */
    else if (x.cat === "inactive" && !x.fee && !x.nmb) x.skip = "paused";
  });
  const rows = all;
  const counted = rows.filter((x) => !x.skip);
  /* A plan paid upfront covers its months even past the last month shown
     (owner 12/06/2026: 5 + 2 plan paid in November = 7 months, not 1). */
  let lastCovered = rows.length - 1;
  rows.forEach((x, i) => { if (!x.skip && x.plan) lastCovered = Math.max(lastCovered, i + x.plan - 1); });
  const ahead = lastCovered - (rows.length - 1);
  const months = counted.length + ahead;
  const paused = rows.filter((x) => x.skip === "paused").length;
  const before = rows.filter((x) => x.skip === "before").length;
  const fee = counted.reduce((t, x) => t + x.fee, 0);
  const dep = counted.reduce((t, x) => t + x.dep, 0);
  const refunds = c?.recent?.refunds ?? 0;
  return { rows, months, paused, before, ahead, fee, dep, refunds, perMonth: months ? (fee + dep - refunds) / months : 0 };
}

/* The number a 💰 cell shows, for sorting (owner 12/05/2026: "see the
   clients that are worth the most"). Same rules as WorthCell: left out or
   no money / paused the whole time = null (sorts last). */
export function worthValue(c: ClientMoney | undefined, fees: FeeMonth[] | undefined, ov?: WorthOverride, clientPaused?: boolean): number | null {
  if (ov?.off || clientPaused) return null;
  const plan = planRate(ov);
  if (plan != null) return plan;
  if (!fees?.length) return null;
  const r = clientPerMonth(c, fees);
  return r.months ? r.perMonth : null;
}

/* Owner 12/05/2026: a checkbox next to each number — unticked = this client
   is left out of the averages in the 💎 box. */
function Tick({ ov, onToggle }: { ov?: WorthOverride; onToggle?: () => void }) {
  if (!onToggle) return null;
  return (
    <input type="checkbox" checked={!ov?.off} onChange={onToggle} onClick={(e) => e.stopPropagation()}
      className="mr-1.5 h-3 w-3 cursor-pointer accent-[#0e8f88] align-middle"
      title={ov?.off ? "Left out of the averages. Tick to count this client again." : "Counted in the averages. Untick to leave this client out."} />
  );
}

export function WorthCell({ c, fees, ov, onToggle, loading, failed, clientPaused }: { c?: ClientMoney; fees?: FeeMonth[]; ov?: WorthOverride; onToggle?: () => void; loading: boolean; failed?: boolean; clientPaused?: boolean }) {
  if (loading) return <span className="text-[#c3cdd9]" title="Reading the last 6 months of payments…">…</span>;
  /* Owner 12/06/2026: paused clients are not relevant — no number, sorts last. */
  if (clientPaused) return <span className="text-[11px] text-[#c3cdd9]" title="Paused on the Clients sheet, so not counted. Her number comes back when she is Live again.">⏸ paused</span>;
  if (ov?.off) return <span className="inline-flex items-center text-[11px] text-[#c3cdd9]"><Tick ov={ov} onToggle={onToggle} />left out</span>;
  const plan = planRate(ov);
  if (plan != null) {
    return (
      <span className="inline-flex items-center"><Tick ov={ov} onToggle={onToggle} />
        <span className="inline-flex flex-col items-start leading-tight cursor-default"
          title={`${c?.name ?? "This client"}: ${formatCurrency(plan)} per month — paid ${formatCurrency(ov!.paid!)} for ${ov!.months} months${ov!.note ? ` (${ov!.note})` : ""}. Set by hand, so the months she paid upfront count at her real rate.`}>
          <span className={`text-xs font-bold ${plan >= 400 ? "text-[#0e8f88]" : plan >= 200 ? "text-[#d97706]" : "text-[#e11d48]"}`}>{formatCurrency(plan)}</span>
          <span className="text-[10px] text-[#8595a8]">{ov!.months === 1 ? "monthly" : `${ov!.months}-mo plan`}</span>
        </span>
      </span>
    );
  }
  if (failed) return <span className="text-[#c3cdd9]" title="Couldn't read the payments. Reload the page to try again.">?</span>;
  if (!fees?.length) return <span className="inline-flex items-center text-[#c3cdd9]" title="Not on the payment sheet in the last 6 months"><Tick ov={ov} onToggle={onToggle} />—</span>;
  const { rows, months, paused, before, ahead, fee, dep, refunds, perMonth } = clientPerMonth(c, fees);
  if (!months) return <span className="inline-flex items-center text-[#c3cdd9]" title="Paused the whole time in the last 6 months"><Tick ov={ov} onToggle={onToggle} />paused</span>;
  const isNew = rows.length < 6;
  const tone = perMonth >= 400 ? "text-[#0e8f88]" : perMonth >= 200 ? "text-[#d97706]" : "text-[#e11d48]";
  const zero = rows.filter((x) => !x.skip && !x.fee);
  const label = (m: string) => monthLabel(monthNum(m));
  const tip = [
    `${c?.name ?? "This client"}: ${formatCurrency(perMonth)} per month (divided by ${months} month${months === 1 ? "" : "s"}${paused ? `, ${paused} paused not counted` : ""})`,
    ...rows.map((x) => `${label(x.m)}: ${formatCurrency(x.fee)}${x.dep ? ` + ${formatCurrency(x.dep)} deposits` : ""}${x.plan ? ` (${x.plan}-month plan)` : ""}${!x.fee && x.nmb ? " (need more bookings, no fee)" : !x.fee && CAT[x.cat] ? ` (${CAT[x.cat]})` : ""}${x.skip === "before" ? " — not counted" : x.skip === "paused" ? " — paused, not counted" : ""}`),
    ahead ? `+ ${ahead} month${ahead === 1 ? "" : "s"} still ahead that her plan already paid for.` : "",
    before ? `${before} month${before === 1 ? "" : "s"} before ${rows.some((x) => x.pps) ? "she moved to pay per appointment" : "her first payment here"} not counted.` : "",
    `Total: fees ${formatCurrency(fee)} + deposits ${formatCurrency(dep)}${refunds ? ` − refunds ${formatCurrency(refunds)}` : ""} = ${formatCurrency(fee + dep - refunds)}`,
    "Fees = money that really came in (Square + dashboard charges), same as Payment Check.",
    isNew ? `On the payment sheet only ${rows.length} of the last 6 months.` : "",
  ].filter(Boolean).join("\n");
  return (
    <span className="inline-flex items-center"><Tick ov={ov} onToggle={onToggle} />
      <span className="inline-flex flex-col items-start leading-tight cursor-default" title={tip}>
        <span className={`text-xs font-bold ${tone}`}>{formatCurrency(perMonth)}{zero.length ? " ⚠" : ""}</span>
        <span className="text-[10px] text-[#8595a8]">{ahead ? `${months}-mo plan` : paused || before || isNew ? `${months} mo` : "last 6 mo"}</span>
      </span>
    </span>
  );
}
