import { WORTH_OVERRIDES_KEY, overrideFor, type WorthOverrides } from "@/lib/worth-overrides";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/onebox-insights";
import { getPpaRoster } from "@/lib/ppa";
import { bizKey as biz, sortedKey } from "@/lib/ltv-keys";
import { isNotInterested } from "@/lib/version-style";

/* LTV → deposits (owner, 11/25/2026): next to each client's lifetime value,
   the lead deposits we took for that client, minus refunds ("$10,000 + $500").

   Matching (same rules as the Client Health view):
     LTV name ── same name (any word order) ──► Clients Master owner → business
     LTV name ── its payment emails ─────────► Clients Master email → business
     business ── normalized name ────────────► deposits / refunded deposits
   Deposits are de-duplicated like client_health_base (same business + same
   person + same day = one), VOID rows skipped. One business's deposits go to
   ONE LTV row only (the highest LTV), so a client listed twice in the sheet
   (same person, names in a different order) or two partners don't double them.

   Worth (owner, 11/27/2026: "how much each client is worth to me per month,
   so I know if she's worth keeping"): service fees also count the charges the
   dashboard itself takes — monthly charges (subscription_charges) and
   pay-per-appointment fees (ppa_charges). Those are NOT in the LTV sheet
   (checked 11/27: 57 of 58 monthly charges before 11/15 and the recent
   per-appointment fees are missing there). A dashboard charge that the sheet
   already has (same client, same amount, ±3 days) is skipped. */

type Row = { data: Record<string, unknown> };
export type LtvDeposit = { deposits: number; refunds: number; count: number; businesses: string[] };

/* One client, all the money we got from them. Months are year*12+month. */
export type ClientMoney = {
  name: string;
  businesses: string[];   // readable business names
  bizKeys: string[];      // normalized, for matching Performance rows
  nameKeys: string[];     // owner name keys (any word order)
  sheetFees: number;      // LTV sheet "Lifetime Value"
  monthly: number;        // dashboard monthly charges not in the sheet
  perAppt: number;        // dashboard pay-per-appointment fees not in the sheet
  deposits: number;
  refunds: number;
  depCount: number;
  first: number | null;   // first month with any money
  last: number | null;    // last month with any money
  feeGap: number;         // longest run of months with no fee between two fees
  gapFrom: number | null; // first month of that run
  /* Last 6 full months (owner, 11/28/2026: "she pays 697 every month" — the
     whole-time average mixed in setup fees, upfront payments and old prices).
     Window = the 6 months before this month; a client who started inside it
     counts only her months. byMonth = money per month, for the hover. */
  recent: { from: number; months: number; fees: number; deposits: number; refunds: number; byMonth: { m: number; fees: number; dep: number }[] } | null;
  /** Program today, from Clients Master (V1 / V2.3 / V3); null = not set. */
  version?: Version | null;
  /** Owner left this client out of the averages (worth-overrides.ts). */
  off?: boolean;
  /** Months her upfront plan covers, when the owner set one. */
  planMonths?: number;
  /* Owner 12/06/2026: V3 split into standard and pay per appointment. Only the
     months since her first pay-per-appointment charge (whole time when none
     yet): fees + deposits − refunds in that stretch. */
  ppsSlice?: { from: number; fees: number; deposits: number; refunds: number } | null;
  /** On pay per appointment today (same list as PPS Billing). */
  pps?: boolean;
};
export type Version = "V1" | "V2.3" | "V3";
/* V2 and V2.2 get leads the same way as V2.3 (funnel deposits only).
   "Not Interested" = a V1 artist who won't move to V2.3 / V3 (owner, 12/06/2026). */
export const versionOf = (v: unknown): Version | null => {
  const t = String(v ?? "").toUpperCase();
  if (isNotInterested(t)) return "V1";
  return /V\s*3/.test(t) ? "V3" : /V\s*2/.test(t) ? "V2.3" : /V\s*1/.test(t) ? "V1" : null;
};

const money = (v: unknown) => { const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, "")); return isNaN(n) ? 0 : n; };
const s = (v: unknown) => String(v ?? "").trim();
// "dd/mm/yyyy" or "yyyy-mm-dd" → day number (UTC days) or null.
const dayNo = (v: unknown): number | null => {
  const t = s(v);
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1]) / 864e5;
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 : null;
};
const monthOfDay = (d: number) => { const x = new Date(d * 864e5); return x.getUTCFullYear() * 12 + x.getUTCMonth(); };

/* Lead deposits per business (normalized name): same de-duplication as the
   LTV purple number — VOID rows skipped, same business + same person + same
   day = one — and refunded deposits per business. Shared with the
   "Started as pay per appointment" group (owner 12/28/2026, INBOX #315). */
export async function depositsByBusiness(): Promise<Map<string, { deposits: number; refunds: number; count: number }>> {
  const svc = createServiceClient();
  const [deps, refunds] = await Promise.all([
    fetchAllRows<Row>((a, b) => svc.from("deposits").select("data").order("id").range(a, b)),
    fetchAllRows<{ business: string | null; amount: string | null }>((a, b) =>
      svc.from("deposit_refunds").select("business, amount").eq("status", "refunded").order("id").range(a, b)),
  ]);
  const out = new Map<string, { deposits: number; refunds: number; count: number }>();
  const get = (b: string) => out.get(b) ?? out.set(b, { deposits: 0, refunds: 0, count: 0 }).get(b)!;
  /* One lead + one day = one deposit. A row typed twice (same amount) counts
     once; a deposit paid in two parts ($1 + $49, Ilham Ayyash 09/19/2026 at
     The One Beauty) adds up to $50. What stays under $5 is a setup check
     ("Router Test", "Nicolas Test009", made-up names) and is left out. */
  const groups = new Map<string, { b: string; amts: Set<number> }>();
  for (const { data: d } of deps) {
    if (/void/i.test(s(d["Date"])) || /void/i.test(s(d["Business Name"]))) continue;
    const b = biz(d["Business Name"]), date = s(d["Date"]);
    if (!b || !date || /\btest|\btst\b/i.test(s(d["Full Name"]))) continue;
    const who = s(d["Email"]).toLowerCase() || s(d["Full Name"]).toLowerCase() || `row${groups.size}`;
    const g = groups.get(`${b}|${who}|${date}`) ?? groups.set(`${b}|${who}|${date}`, { b, amts: new Set() }).get(`${b}|${who}|${date}`)!;
    g.amts.add(money(d["Amount"]) || 50);
  }
  for (const g of groups.values()) {
    const amt = [...g.amts].reduce((t, x) => t + x, 0);
    if (amt < 5) continue;
    const x = get(g.b); x.deposits += amt; x.count++;
  }
  for (const r of refunds) { const b = biz(r.business); if (b) get(b).refunds += money(r.amount) || 50; }
  return out;
}

export async function getLtvDeposits(): Promise<Record<string, LtvDeposit>> {
  return (await getLtvData()).byName;
}

/* Average worth (Performance box): all the money ÷ all the months clients
   stayed. A client's months = first to last month we got money from them
   (a fee or a lead deposit), both ends counted. */
export type WorthTotals = { clients: number; fees: number; deposits: number; refunds: number; withDeposits: number; months: number };
export type LtvWorth = WorthTotals & {
  noDates: number;
  /** Owner's hand changes (left-out clients, plan rates), see worth-overrides.ts. */
  overrides: WorthOverrides;
  perClient: ClientMoney[];
  /* Owner 12/05/2026: V1 has no lead deposits, V2.3 gets them from the funnel,
     V3 from the funnel and the AI — so one deposit average over everyone means
     nothing. Same sums, one set per program (Clients Master "Version"). */
  byVersion: Record<Version | "none", WorthTotals>;
  /* Owner 12/06/2026: V3 in two — standard (monthly) and pay per appointment
     (on the PPS Billing list today; only her pay-per-appointment months). */
  v3Split?: { standard: WorthTotals; pps: WorthTotals };
};
/* A client the owner left out counts nowhere; a client on an upfront plan
   stays at least the plan's months (one $4,500 payment for a year is
   $375 a month, not $4,500 in one month). */
const span = (c: ClientMoney) => Math.max(c.first != null && c.last != null ? c.last - c.first + 1 : 1, c.planMonths ?? 0);
const totals = (every: ClientMoney[]): WorthTotals => {
  const all = every.filter((c) => !c.off);
  const paid = all.filter((c) => c.sheetFees + c.monthly + c.perAppt > 0);
  return {
    clients: paid.length,
    fees: paid.reduce((t, c) => t + c.sheetFees + c.monthly + c.perAppt, 0),
    deposits: all.reduce((t, c) => t + c.deposits, 0),
    refunds: all.reduce((t, c) => t + c.refunds, 0),
    withDeposits: all.filter((c) => c.deposits > c.refunds).length,
    months: paid.reduce((t, c) => t + span(c), 0),
  };
};
export async function getLtvWorth(): Promise<LtvWorth> {
  const [{ clients }, ovQ, roster] = await Promise.all([
    getLtvData(),
    createServiceClient().from("app_settings").select("value").eq("key", WORTH_OVERRIDES_KEY).maybeSingle(),
    getPpaRoster().catch(() => null),
  ]);
  const ppsBiz = new Set((roster?.clients ?? []).map((r) => r.bizNorm).filter(Boolean));
  const ppsName = new Set((roster?.clients ?? []).map((r) => sortedKey(r.ownerName)).filter(Boolean));
  for (const c of clients) c.pps = c.bizKeys.some((b) => ppsBiz.has(b)) || c.nameKeys.some((k) => ppsName.has(k));
  const overrides = ((ovQ.data?.value as WorthOverrides | null) ?? {});
  for (const c of clients) {
    const hit = overrideFor(overrides, c.nameKeys);
    c.off = !!hit?.o.off;
    c.planMonths = hit?.o.months && hit.o.paid ? hit.o.months : undefined;
  }
  const paid = clients.filter((c) => !c.off && c.sheetFees + c.monthly + c.perAppt > 0);
  const of = (v: Version | null) => totals(clients.filter((c) => (c.version ?? null) === v));
  return {
    ...totals(clients),
    noDates: paid.filter((c) => c.first == null).length,
    overrides,
    perClient: clients,
    byVersion: { V1: of("V1"), "V2.3": of("V2.3"), V3: of("V3"), none: of(null) },
    v3Split: roster ? {
      standard: totals(clients.filter((c) => c.version === "V3" && !c.pps)),
      // Her pay-per-appointment stretch only (old monthly months left out).
      pps: totals(clients.filter((c) => c.version === "V3" && c.pps && c.ppsSlice).map((c) => ({
        ...c, sheetFees: c.ppsSlice!.fees, monthly: 0, perAppt: 0,
        deposits: c.ppsSlice!.deposits, refunds: c.ppsSlice!.refunds,
        first: c.ppsSlice!.from, last: c.last != null ? Math.max(c.last, c.ppsSlice!.from) : c.ppsSlice!.from, planMonths: undefined,
      }))),
    } : undefined,
  };
}

async function getLtvData(): Promise<{ byName: Record<string, LtvDeposit>; clients: ClientMoney[] }> {
  const svc = createServiceClient();
  const all = (table: string) => fetchAllRows<Row>((a, b) => svc.from(table).select("data").order("id").range(a, b));
  const [cm, pays, ltv, deps, refunds, subs, ppa] = await Promise.all([
    all("clients_master"), all("ltv_sheet1"), all("ltv_sheet2"), all("deposits"),
    fetchAllRows<{ business: string | null; amount: string | null; decided_at: string | null; requested_at: string | null }>((a, b) =>
      svc.from("deposit_refunds").select("business, amount, decided_at, requested_at").eq("status", "refunded").order("id").range(a, b)),
    fetchAllRows<{ owner_key: string | null; amount_cents: number | null; charged_at: string | null }>((a, b) =>
      svc.from("subscription_charges").select("owner_key, amount_cents, charged_at").eq("status", "succeeded").order("id").range(a, b)),
    fetchAllRows<{ owner_key: string | null; amount: number | string | null; charged_at: string | null; square_payment_id: string | null }>((a, b) =>
      svc.from("ppa_charges").select("owner_key, amount, charged_at, square_payment_id").eq("charged", true).order("appt_id").range(a, b)),
  ]);

  // Clients Master: name key / email → businesses (+ a readable name per business)
  const bizByName = new Map<string, Set<string>>(), bizByEmail = new Map<string, Set<string>>(), bizLabel = new Map<string, string>(), bizOwner = new Map<string, string>();
  const bizVersion = new Map<string, Version>(), nameVersion = new Map<string, Version>();
  const add = <T,>(m: Map<string, Set<T>>, k: string, v: T) => { if (!k || v == null || v === "") return; (m.get(k) ?? m.set(k, new Set()).get(k)!).add(v); };
  for (const { data: d } of cm) {
    const b = biz(d["Business Name"]);
    if (!b) continue;
    bizLabel.set(b, s(d["Business Name"]));
    const v = versionOf(d["Version"]);
    if (v) { bizVersion.set(b, v); nameVersion.set(sortedKey(d["Owner Full Name"]), v); }
    if (!bizOwner.has(b)) bizOwner.set(b, sortedKey(d["Owner Full Name"]));
    add(bizByName, sortedKey(d["Owner Full Name"]), b);
    add(bizByEmail, s(d["Email"]).toLowerCase(), b);
  }
  // Payments ledger: name on payment → emails, and each payment (day + amount)
  const emailsByName = new Map<string, Set<string>>(), sheetPays = new Map<string, { day: number; amt: number }[]>();
  for (const { data: d } of pays) {
    const e = s(d["Email"]).toLowerCase();
    const k = sortedKey(d["Full Name (On Payment)"]) || sortedKey(d["Full Name (When Sign Up)"]);
    if (e) add(emailsByName, k, e);
    const day = dayNo(d["Date"]), amt = money(d["Amount"]);
    if (!k || day == null) continue;
    // The same payment typed twice (same name, day, amount) counts once.
    const list = sheetPays.get(k) ?? sheetPays.set(k, []).get(k)!;
    if (!list.some((p) => p.day === day && p.amt === amt)) list.push({ day, amt });
  }

  // Deposits per business (de-duplicated), refunds per business
  const depMonths = new Map<string, number[]>();
  const depList = new Map<string, { m: number; amt: number }[]>(), refList = new Map<string, { m: number; amt: number }[]>();
  const seen = new Set<string>(), depSum = new Map<string, { amt: number; n: number }>(), refSum = new Map<string, number>();
  for (const { data: d } of deps) {
    if (/void/i.test(s(d["Date"])) || /void/i.test(s(d["Business Name"]))) continue;
    const b = biz(d["Business Name"]), date = s(d["Date"]);
    if (!b || !date) continue;
    const who = s(d["Email"]).toLowerCase() || s(d["Full Name"]).toLowerCase();
    const key = `${b}|${who}|${date}`;
    if (who && seen.has(key)) continue;
    seen.add(key);
    const cur = depSum.get(b) ?? { amt: 0, n: 0 };
    depSum.set(b, { amt: cur.amt + (money(d["Amount"]) || 50), n: cur.n + 1 });
    const day = dayNo(date);
    if (day != null) {
      (depMonths.get(b) ?? depMonths.set(b, []).get(b)!).push(monthOfDay(day));
      (depList.get(b) ?? depList.set(b, []).get(b)!).push({ m: monthOfDay(day), amt: money(d["Amount"]) || 50 });
    }
  }
  for (const r of refunds) {
    const b = biz(r.business);
    if (!b) continue;
    const amt = money(r.amount) || 50;
    refSum.set(b, (refSum.get(b) ?? 0) + amt);
    const day = dayNo(r.decided_at ?? r.requested_at);
    if (day != null) (refList.get(b) ?? refList.set(b, []).get(b)!).push({ m: monthOfDay(day), amt });
  }

  // LTV rows → clients; each business goes to its highest-LTV row only
  type Work = ClientMoney & { feeDays: { day: number; amt: number }[]; depMo: number[]; depBiz: string[]; ppsDay?: number };
  const ltvKeys = new Set(ltv.map(({ data: d }) => sortedKey(d["(Name On Payment)"])).filter(Boolean));
  const rows = ltv
    .map(({ data: d }) => ({ name: s(d["(Name On Payment)"]), ltv: money(d["Lifetime Value"]) }))
    .filter((r) => r.name)
    .sort((a, b) => b.ltv - a.ltv);
  const taken = new Set<string>(), out: Record<string, LtvDeposit> = {};
  const clients: Work[] = [], byNameKey = new Map<string, Work>(), byBiz = new Map<string, Work>();
  const blank = (name: string): Work => ({
    name, businesses: [], bizKeys: [], nameKeys: [], sheetFees: 0, monthly: 0, perAppt: 0, deposits: 0, refunds: 0, depCount: 0,
    first: null, last: null, feeGap: 0, gapFrom: null, recent: null, feeDays: [], depMo: [], depBiz: [],
  });
  for (const r of rows) {
    const k = sortedKey(r.name);
    const bs = new Set<string>(bizByName.get(k) ?? []);
    // A business found only through a payment email belongs to this client
    // only when its owner has no LTV row of her own (11/28: one payment typed
    // with another client's email moved that client's deposits over).
    for (const e of emailsByName.get(k) ?? []) for (const b of bizByEmail.get(e) ?? []) {
      const o = bizOwner.get(b);
      if (!o || o === k || !ltvKeys.has(o)) bs.add(b);
    }
    const mine = [...bs].filter((b) => !taken.has(b) && (depSum.has(b) || refSum.has(b)));
    mine.forEach((b) => taken.add(b));
    // Same person listed twice (names in another order) → one client.
    let c = byNameKey.get(k);
    if (!c) { c = blank(r.name); c.nameKeys.push(k); c.feeDays.push(...(sheetPays.get(k) ?? [])); clients.push(c); byNameKey.set(k, c); }
    c.sheetFees += r.ltv;
    for (const b of bs) { if (!byBiz.has(b)) byBiz.set(b, c); if (!c.bizKeys.includes(b)) c.bizKeys.push(b); }
    for (const b of mine) {
      c.deposits += depSum.get(b)?.amt ?? 0;
      c.refunds += refSum.get(b) ?? 0;
      c.depCount += depSum.get(b)?.n ?? 0;
      c.depMo.push(...(depMonths.get(b) ?? []));
      c.depBiz.push(b);
      c.businesses.push(bizLabel.get(b) ?? b);
    }
    if (mine.length) {
      const prev = out[r.name];
      out[r.name] = {
        deposits: (prev?.deposits ?? 0) + mine.reduce((t, b) => t + (depSum.get(b)?.amt ?? 0), 0),
        refunds: (prev?.refunds ?? 0) + mine.reduce((t, b) => t + (refSum.get(b) ?? 0), 0),
        count: (prev?.count ?? 0) + mine.reduce((t, b) => t + (depSum.get(b)?.n ?? 0), 0),
        businesses: [...(prev?.businesses ?? []), ...mine.map((b) => bizLabel.get(b) ?? b)],
      };
    }
  }

  // Dashboard charges → the client they belong to (name, else their business).
  const ownerOf = (ownerKey: string | null): Work | null => {
    const k = sortedKey(ownerKey);
    if (!k) return null;
    let c = byNameKey.get(k);
    if (!c) for (const b of bizByName.get(k) ?? []) { c = byBiz.get(b); if (c) break; }
    if (!c) {
      // New client who only pays through the dashboard so far.
      const name = String(ownerKey).replace(/\(.*?\)/g, "").trim().replace(/\b\w/g, (x) => x.toUpperCase());
      c = blank(name); c.nameKeys.push(k);
      for (const b of bizByName.get(k) ?? []) {
        if (!taken.has(b) && (depSum.has(b) || refSum.has(b))) {
          taken.add(b);
          c.deposits += depSum.get(b)?.amt ?? 0; c.refunds += refSum.get(b) ?? 0; c.depCount += depSum.get(b)?.n ?? 0;
          c.depMo.push(...(depMonths.get(b) ?? [])); c.depBiz.push(b); c.businesses.push(bizLabel.get(b) ?? b);
        }
        if (!byBiz.has(b)) byBiz.set(b, c);
        c.bizKeys.push(b);
      }
      clients.push(c); byNameKey.set(k, c);
    } else if (!c.nameKeys.includes(k)) c.nameKeys.push(k);
    return c;
  };
  const inSheet = (c: Work, day: number, amt: number) => c.feeDays.some((p) => Math.abs(p.day - day) <= 3 && Math.abs(p.amt - amt) < 1);
  const addCharge = (ownerKey: string | null, amt: number, at: string | null, kind: "monthly" | "perAppt") => {
    const day = dayNo(at);
    if (!amt || day == null) return;
    const c = ownerOf(ownerKey);
    if (!c) return;
    if (kind === "perAppt" && (c.ppsDay == null || day < c.ppsDay)) c.ppsDay = day;
    if (inSheet(c, day, amt)) return;
    c[kind] += amt;
    c.feeDays.push({ day, amt });
  };
  for (const x of subs) addCharge(x.owner_key, (x.amount_cents ?? 0) / 100, x.charged_at, "monthly");
  // One card payment often covers several appointments → add them up first.
  const ppaPay = new Map<string, { owner: string | null; amt: number; at: string | null }>();
  for (const x of ppa) {
    const id = x.square_payment_id || `${x.owner_key}|${String(x.charged_at ?? "").slice(0, 10)}`;
    const cur = ppaPay.get(id) ?? { owner: x.owner_key, amt: 0, at: x.charged_at };
    cur.amt += money(x.amount);
    ppaPay.set(id, cur);
  }
  for (const x of ppaPay.values()) addCharge(x.owner, x.amt, x.at, "perAppt");
  /* Owner 12/06/2026 ("why didn't it count the deposits?"): a business whose
     owner name on the Clients sheet differs from the name on her payments
     ("Sonia Mendez Gonzalez" vs "Sonia Gonzalez"), or a new client not on the
     payments list yet, was never linked, so its deposits counted for no one.
     They go to the owner's own row (no guessing by similar names: two
     different "Maria Garcia"s exist). The Performance row finds it by business. */
  for (const [b, o] of bizOwner) {
    if (taken.has(b) || !depSum.has(b) || !o) continue;
    const c = ownerOf(o);
    if (!c || c.depBiz.includes(b)) continue;
    taken.add(b);
    c.deposits += depSum.get(b)?.amt ?? 0; c.refunds += refSum.get(b) ?? 0; c.depCount += depSum.get(b)?.n ?? 0;
    c.depMo.push(...(depMonths.get(b) ?? [])); c.depBiz.push(b); c.businesses.push(bizLabel.get(b) ?? b);
    if (!byBiz.has(b)) byBiz.set(b, c);
    if (!c.bizKeys.includes(b)) c.bizKeys.push(b);
  }

  // Months: first/last month with any money; longest stretch with no fee.
  for (const c of clients) {
    const feeMo = [...new Set(c.feeDays.filter((p) => p.amt > 0).map((p) => monthOfDay(p.day)))].sort((a, b) => a - b);
    const allMo = [...feeMo, ...c.depMo];
    c.first = allMo.length ? Math.min(...allMo) : null;
    c.last = allMo.length ? Math.max(...allMo) : null;
    for (let i = 1; i < feeMo.length; i++) {
      const gap = feeMo[i] - feeMo[i - 1] - 1;
      if (gap > c.feeGap) { c.feeGap = gap; c.gapFrom = feeMo[i - 1] + 1; }
    }
    // Last 6 full months.
    if (c.first != null) {
      const now = new Date(), cur = now.getUTCFullYear() * 12 + now.getUTCMonth();
      const end = cur - 1, from = Math.max(cur - 6, c.first);
      if (from <= end) {
        const byMonth: { m: number; fees: number; dep: number }[] = [];
        for (let m = from; m <= end; m++) byMonth.push({ m, fees: 0, dep: 0 });
        const at = (m: number) => (m >= from && m <= end ? byMonth[m - from] : null);
        for (const p of c.feeDays) { const x = at(monthOfDay(p.day)); if (x) x.fees += p.amt; }
        let refunds = 0;
        for (const b of c.depBiz) {
          for (const d of depList.get(b) ?? []) { const x = at(d.m); if (x) x.dep += d.amt; }
          for (const r of refList.get(b) ?? []) if (at(r.m)) refunds += r.amt;
        }
        c.recent = {
          from, months: end - from + 1, refunds,
          fees: byMonth.reduce((t, x) => t + x.fees, 0),
          deposits: byMonth.reduce((t, x) => t + x.dep, 0),
          byMonth,
        };
      }
    }
  }
  // Pay-per-appointment stretch: from the month of her first per-appointment charge.
  for (const c of clients) {
    if (c.first == null) { c.ppsSlice = null; continue; }
    const from = c.ppsDay != null ? monthOfDay(c.ppsDay) : c.first;
    let fees = 0, deposits = 0, refunds = 0;
    for (const p of c.feeDays) if (p.amt > 0 && monthOfDay(p.day) >= from) fees += p.amt;
    for (const b of c.depBiz) {
      for (const d of depList.get(b) ?? []) if (d.m >= from) deposits += d.amt;
      for (const r of refList.get(b) ?? []) if (r.m >= from) refunds += r.amt;
    }
    c.ppsSlice = { from, fees, deposits, refunds };
  }
  for (const c of clients)
    c.version = c.nameKeys.map((k) => nameVersion.get(k)).find(Boolean) ?? c.bizKeys.map((b) => bizVersion.get(b)).find(Boolean) ?? null;
  return {
    byName: out,
    clients: clients.map((w) => {
      const c: Partial<Work> = { ...w, sheetFees: Math.round(w.sheetFees * 100) / 100 };
      delete c.feeDays; delete c.depMo; delete c.depBiz; delete c.ppsDay;
      return c as ClientMoney;
    }),
  };
}
