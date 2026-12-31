/* "Started as pay per appointment" (owner 12/28/2026, INBOX #313): clients who
   were pay per appointment FROM THE BEGINNING — not standard clients who
   switched later.

   A client is in the group when all three hold:
   1. The Financing sheet marks her PPS / PPA in at least one month.
   2. No Financing month BEFORE her first PPS month says she was on the
      standard program (Paid, Paid Upfront, Grace, Paused, Need More Bookings,
      V2/V3, Pending…). Blank months are fine.
   3. No payment on the LTV tab dated before her first PPS month, except
      pay-per-visit fees. This also covers the years before the Financing
      history starts (04/2026).
   Month history = the Payment Check copies of each Financing month tab
   (payment_check_cache), read only. */
import { createServiceClient } from "@/lib/supabase/server";
import { makeFinancingMatcher } from "@/lib/financing-match";
import { parseSheetDate, type LtvRow } from "@/lib/ltv-live";
import { depositsByBusiness } from "@/lib/ltv-deposits";
import { bizKey } from "@/lib/ltv-keys";
import { fetchAllRows } from "@/lib/onebox-insights";

type Svc = ReturnType<typeof createServiceClient>;

const PPS = /\bpp[sa]\b/i;
// "Diana Sánchez" on Financing = "Diana Sanchez" on Square; "Linda De León" = "Linda Deleon".
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const compact = (s: string) => plain(s).toLowerCase().replace(/[^a-z]/g, "");

/* Owner 12/28/2026 (INBOX #315): "make sure that we include also the
   deposits". dep = lead deposits we collected for her business(es), minus
   refunded ones — the same money as the purple number on the LTV tab. Visit
   fees are separate charges to the artist, so nothing is counted twice. */
export type PpaStart = { name: string; since: string; dep?: { deposits: number; refunds: number; count: number; businesses: string[] } };

export async function ppaFromStart(svc: Svc, rows: LtvRow[]): Promise<{ byName: Map<string, PpaStart>; noPayment: PpaStart[] }> {
  const { data } = await svc.from("payment_check_cache").select("month, payload");
  type Hist = { client_name: string; names: Set<string>; months: Array<{ month: string; status: string }> };
  const hist = new Map<string, Hist>();
  for (const m of (data ?? []) as Array<{ month: string; payload: { rows?: Array<Record<string, unknown>> } }>) {
    for (const r of m.payload?.rows ?? []) {
      const key = String(r.ownerKey ?? "").trim();
      if (!key) continue;
      const sheet = (r.sheet as { sheetStatus?: string } | undefined) ?? {};
      const status = String(sheet.sheetStatus ?? r.sheetStatus ?? "").trim();
      const h = hist.get(key) ?? { client_name: "", names: new Set<string>(), months: [] };
      /* A one-word nickname in brackets ("Xuan Luong (Annie)") is not a name to
         match on: it tied her to another client, "Klug Annie" (12/28). A full
         name in brackets ("Jhon-Jhon (Edmond John Ventura)") stays. */
      const nm = plain(String(r.name ?? key)).replace(/\s*\(([^)]*)\)/g, (all, inner: string) => (inner.trim().split(/\s+/).length >= 2 ? all : ""));
      h.names.add(nm.trim() || plain(String(r.name ?? key)));
      h.months.push({ month: m.month, status });
      hist.set(key, h);
    }
  }

  // Who started as pay per appointment, by Financing history (rules 1 + 2).
  const starters: Array<Hist & { first: string }> = [];
  for (const h of hist.values()) {
    // Every name the sheet used for her, so "Jhon-Jhon (Edmond John …)" matches either.
    h.client_name = [...h.names].join(" / ");
    h.months.sort((a, b) => a.month.localeCompare(b.month));
    const firstPps = h.months.find((x) => PPS.test(x.status));
    if (!firstPps) continue;
    const standardBefore = h.months.some((x) => x.month < firstPps.month && x.status && !PPS.test(x.status));
    if (!standardBefore) starters.push({ ...h, first: firstPps.month });
  }

  // Tie LTV payment names to those clients; rule 3 drops anyone who paid
  // something other than a visit fee before her first PPS month.
  const matcher = makeFinancingMatcher(starters);
  const byCompact = new Map<string, (typeof starters)[number]>();
  for (const st of starters) for (const n of st.names) byCompact.set(compact(n.replace(/\([^)]*\)/g, "")), st);
  const findStarter = (name: string) => matcher(plain(name), "") ?? byCompact.get(compact(name)) ?? null;
  const byClient = new Map<(typeof starters)[number], string[]>();
  const paidBefore = new Set<(typeof starters)[number]>();
  for (const r of rows) {
    const name = r["Full Name (On Payment)"] || r["Full Name (When Sign Up)"];
    const s = name ? findStarter(name) : null;
    if (!s) continue;
    const list = byClient.get(s) ?? [];
    if (!list.includes(name)) list.push(name);
    byClient.set(s, list);
    const t = parseSheetDate(r.Date) ?? r.ts;
    if (r.Kind !== "Pay per visit" && t && new Date(t).toISOString().slice(0, 7) < s.first) paidBefore.add(s);
  }

  // The sheet lists some clients twice ("Dorin Yingdai Mason" and "Yingdai Mason").
  // A row with no payment whose words all sit in another client's name is that client.
  const words = (st: (typeof starters)[number]) => new Set([...st.names].flatMap((n) => n.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 2)));
  const twin = (st: (typeof starters)[number]) =>
    !byClient.has(st) && starters.some((o) => o !== st && [...words(st)].every((w) => words(o).has(w)));

  // Her business on Clients Master → its deposits.
  const [master, depByBiz] = await Promise.all([
    fetchAllRows<{ data: Record<string, unknown> }>((a, b) => svc.from("clients_master").select("data").order("id").range(a, b)),
    depositsByBusiness(),
  ]);
  const owners = master.map((m) => ({ client_name: plain(String(m.data?.["Owner Full Name"] ?? "")), business: String(m.data?.["Business Name"] ?? "") }))
    .filter((o) => o.client_name.trim());
  const ownerOf = makeFinancingMatcher(owners);
  const usedBiz = new Set<string>();
  const depFor = (st: (typeof starters)[number]): PpaStart["dep"] => {
    const bizs = new Set<string>();
    for (const n of st.names) {
      const o = ownerOf(n, "");
      if (o) for (const x of owners.filter((y) => y.client_name === o.client_name)) if (x.business) bizs.add(x.business);
    }
    const dep = { deposits: 0, refunds: 0, count: 0, businesses: [] as string[] };
    for (const label of bizs) {
      const k = bizKey(label), d = depByBiz.get(k);
      if (!d || usedBiz.has(k)) continue; // one business counts for one client only
      usedBiz.add(k);
      dep.deposits += d.deposits; dep.refunds += d.refunds; dep.count += d.count; dep.businesses.push(label);
    }
    return dep.count || dep.refunds ? dep : undefined;
  };

  const byName = new Map<string, PpaStart>(); // LTV payment name → group info
  const noPayment: PpaStart[] = [];
  for (const s of starters) {
    if (paidBefore.has(s) || twin(s)) continue;
    const names = byClient.get(s) ?? [];
    const shown = [...s.names][0] ?? s.client_name;
    const dep = depFor(s);
    if (!names.length) noPayment.push({ name: shown, since: s.first, dep });
    // Deposits ride on her first payment name only, so two spellings don't double them.
    names.forEach((n, i) => byName.set(n, { name: shown, since: s.first, ...(i === 0 && dep ? { dep } : {}) }));
  }
  return { byName, noPayment };
}
