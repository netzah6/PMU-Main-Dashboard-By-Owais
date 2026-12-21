import type { SupabaseClient } from "@supabase/supabase-js";
import { getPpaRoster } from "@/lib/ppa";
import { nameMatches } from "@/lib/closer-payments";
import { FINANCE_SHEET_ID, CASH_SHEET_ID } from "@/lib/ceo-finance";
import { getSheetsClient, getTabNames } from "@/lib/sheets";

/* Alerts tab box (owner order 12/21/2026): "Joined pay per appointment,
   agreement not signed."
   Owner rule (12/21 night): ONLY clients who joined pay per appointment FROM
   THE START need the pay-per-appointment agreement. Clients who switched from
   the standard program get NO box, with or without an old paper.

   One box per LIVE pay-per-appointment client (the billing tab's own list)
   who joined from the start and has NO signed pay-per-appointment agreement on
   our signing page (E-Sign, template "ppa", signed, not voided), matched by
   email, phone or name. It closes by itself the moment she signs.

   "Switched" (no box) needs real proof, any one of:
   - a standard-program month on the money sheet (Paid, Paid Upfront, Grace,
     Paused, Need More Bookings...) = any status that is not PPS / PPA / V3;
   - a payment of $250+ on the cash list (Helper tab) dated before her first
     pay-per-appointment month (per-visit fees are smaller and come later);
   - an older signed agreement on the Signed Agreements list.
   No proof = treated as "from the start" = box.
   Left out on purpose: Paused, Onboarding, Offboarded, test / demo rows.
   Team dashboard only. No texts, no emails, nothing charged. */

type Svc = SupabaseClient;

export type PpaClient = { ownerKey: string; ownerName: string; business: string; status: string; assigned: string; email: string; phone: string };
export type Esign = { template: string; status: string; voided: boolean; name: string; email: string; phone: string; signedAt: string | null };
export type OldPaper = { name: string; date: string };
export type MonthRow = { name: string; ym: string; status: string };
export type Payment = { name: string; email: string; date: string; usd: number }; // date = YYYY-MM-DD
export type AgreementBox = { key: string; severity: "high"; title: string; detail: string; meta: Record<string, unknown> };

const digits10 = (s: string) => String(s ?? "").replace(/\D/g, "").slice(-10);
const lower = (s: string) => String(s ?? "").trim().toLowerCase();
const isTest = (c: PpaClient) => /\b(test|demo)\b/i.test(`${c.ownerName} ${c.business}`);

/** Did this client sign the pay-per-appointment agreement on our signing page? */
export function signedPpa(c: PpaClient, esign: Esign[]): Esign | null {
  const em = lower(c.email), ph = digits10(c.phone);
  return esign.find((s) =>
    s.template === "ppa" && s.status === "signed" && !s.voided && (
      (em && lower(s.email) === em) ||
      (ph.length === 10 && digits10(s.phone) === ph) ||
      (s.name && nameMatches(s.name, c.ownerName))
    )) ?? null;
}

const PER_APPT = /pp[as]|v3/i;
const nameList = (n: string) => [n, ...[...n.matchAll(/\(([^)]+)\)/g)].map((m) => m[1])];
const sameName = (a: string, b: string) => nameList(a).some((x) => nameList(b).some((y) => nameMatches(x, y)));

/** Proof she switched from the standard program, or null = joined pay per appointment from the start. */
export function switchProof(c: PpaClient, months: MonthRow[], payments: Payment[], oldPapers: OldPaper[]): string | null {
  const mine = months.filter((m) => sameName(m.name, c.ownerName)).sort((a, b) => a.ym.localeCompare(b.ym));
  const std = mine.find((m) => m.status && !PER_APPT.test(m.status));
  if (std) return `money sheet ${std.ym}: "${std.status}" (standard program)`;
  const firstPer = mine.find((m) => PER_APPT.test(m.status))?.ym ?? "9999-12";
  const em = lower(c.email);
  const paid = payments
    .filter((p) => p.usd >= 250 && p.date && p.date.slice(0, 7) < firstPer && ((em && lower(p.email) === em) || sameName(p.name, c.ownerName)))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (paid) return `paid $${paid.usd} on ${paid.date} (cash list), before pay per appointment`;
  const old = oldPapers.find((p) => sameName(p.name, c.ownerName));
  if (old) return `older agreement signed ${old.date}`;
  return null;
}

export function boxesFor(clients: PpaClient[], esign: Esign[], months: MonthRow[], payments: Payment[], oldPapers: OldPaper[]): AgreementBox[] {
  const out: AgreementBox[] = [];
  for (const c of clients) {
    if (c.status !== "live" || isTest(c)) continue;
    if (signedPpa(c, esign)) continue;
    if (switchProof(c, months, payments, oldPapers)) continue; // switched from standard = no paper needed (owner 12/21)
    const who = `${c.ownerName}${c.business ? ` — ${c.business}` : ""}`;
    out.push({
      key: `ppa_agreement:${c.ownerKey}`,
      severity: "high",
      title: `${who}: joined pay per appointment, agreement not signed`,
      detail: [
        `${c.ownerName} joined on pay per appointment from the start and is Live, but there is no signed pay-per-appointment agreement on the ✍️ E-Sign page (checked by email, phone and name).`,
        "No sign she was on the standard program before (money sheet, payments list, older agreements).",
        "What to do: send her the Pay Per Appointment agreement from the ✍️ E-Sign page. This box closes by itself when she signs.",
      ].join("\n\n"),
      meta: { owner: c.ownerName, business: c.business, csm: c.assigned || null },
    });
  }
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Money sheet month tabs ("April V2" ... "Dec V2"): name in B, status in F. */
async function readMonths(): Promise<MonthRow[]> {
  const tabs = (await getTabNames(FINANCE_SHEET_ID))
    .map((t) => ({ t, m: t.match(/^([A-Za-z]+)\s+V2$/) }))
    .filter((x) => x.m && MONTHS.indexOf(x.m[1].slice(0, 3).toLowerCase()) >= 0)
    .map((x) => ({ tab: x.t, ym: `2026-${String(MONTHS.indexOf(x.m![1].slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}` }));
  if (!tabs.length) throw new Error("money sheet: no month tabs found");
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.batchGet({ spreadsheetId: FINANCE_SHEET_ID, ranges: tabs.map((t) => `'${t.tab}'!B7:F600`), valueRenderOption: "FORMATTED_VALUE" });
  const out: MonthRow[] = [];
  (res.data.valueRanges ?? []).forEach((vr, i) => {
    for (const row of (vr.values ?? []) as string[][]) {
      const name = String(row[0] ?? "").trim();
      if (name && !/deposits from clients|^total/i.test(name)) out.push({ name, ym: tabs[i].ym, status: String(row[4] ?? "").trim() });
    }
  });
  return out;
}

/** Cash list (Helper tab): date (DD/MM/YYYY), name on payment, name when signed up, email, amount. */
async function readPayments(): Promise<Payment[]> {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: CASH_SHEET_ID, range: "'Helper'!A2:E8000", valueRenderOption: "FORMATTED_VALUE" });
  const out: Payment[] = [];
  for (const r of (res.data.values ?? []) as string[][]) {
    const d = String(r[0] ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(20\d\d)/);
    if (!d) continue;
    const date = `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
    const usd = Number(String(r[4] ?? "").replace(/[^0-9.]/g, "")) || 0;
    for (const name of [r[1], r[2]]) if (String(name ?? "").trim()) out.push({ name: String(name).trim(), email: String(r[3] ?? ""), date, usd });
  }
  if (!out.length) throw new Error("cash list: no payments read");
  return out;
}

export async function syncPpaAgreementAlerts(svc: Svc, opts: { dry?: boolean } = {}): Promise<{ boxes: AgreementBox[]; opened: number; updated: number; closed: number }> {
  const [roster, { data: cm }, { data: sig, error: sigErr }, { data: sheet }] = await Promise.all([
    getPpaRoster(),
    svc.from("clients_master").select("data"),
    svc.from("agreement_signatures").select("template, status, voided_at, partner_name, signer_name, partner_email, signer_email, partner_phone, signed_at"),
    svc.from("signed_agreements").select("data"),
  ]);
  // Never infer "not signed" from a failed read (alerts rule 09/21).
  if (sigErr || !sig) throw new Error(`signed agreements read failed: ${sigErr?.message ?? "no data"}`);
  const contact = new Map<string, { email: string; phone: string }>();
  for (const r of (cm ?? []) as Array<{ data: Record<string, unknown> }>) {
    const k = lower(String(r.data?.["Owner Full Name"] ?? ""));
    if (k && !contact.has(k)) contact.set(k, { email: String(r.data?.["Email"] ?? ""), phone: String(r.data?.["Phone"] ?? "") });
  }
  const clients: PpaClient[] = roster.clients.map((c) => ({
    ownerKey: c.ownerKey, ownerName: c.ownerName, business: c.business, status: c.status, assigned: c.assigned,
    email: contact.get(c.ownerKey)?.email ?? "", phone: contact.get(c.ownerKey)?.phone ?? "",
  }));
  const esign: Esign[] = [];
  for (const s of sig as Array<Record<string, string | null>>) {
    for (const name of [s.partner_name, s.signer_name]) {
      esign.push({ template: String(s.template), status: String(s.status), voided: !!s.voided_at, name: String(name ?? ""),
        email: String(s.signer_email || s.partner_email || ""), phone: String(s.partner_phone ?? ""), signedAt: s.signed_at });
    }
    if (s.partner_email && s.signer_email && lower(s.partner_email) !== lower(s.signer_email)) {
      esign.push({ template: String(s.template), status: String(s.status), voided: !!s.voided_at, name: "", email: String(s.partner_email), phone: "", signedAt: s.signed_at });
    }
  }
  const oldPapers: OldPaper[] = ((sheet ?? []) as Array<{ data: Record<string, unknown> }>)
    .map((r) => ({ name: String(r.data?.["Full Name"] ?? ""), date: String(r.data?.["Signed Date"] ?? "") })).filter((p) => p.name);

  // Never infer "joined from the start" from a failed read: readMonths / readPayments throw.
  const [months, payments] = await Promise.all([readMonths(), readPayments()]);
  const boxes = boxesFor(clients, esign, months, payments, oldPapers);
  let opened = 0, updated = 0, closed = 0;
  if (opts.dry) return { boxes, opened, updated, closed };
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "ppa_agreement").eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: number; source_key: string }>).map((a) => [a.source_key, a.id]));
  const seen = new Set<string>();
  for (const b of boxes) {
    seen.add(b.key);
    const id = openByKey.get(b.key);
    if (id) { await svc.from("alerts").update({ title: b.title, detail: b.detail, meta: b.meta, severity: b.severity }).eq("id", id); updated++; continue; }
    const { data: last } = await svc.from("alerts").select("muted").eq("type", "ppa_agreement").eq("source_key", b.key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.muted) continue;
    const { error } = await svc.from("alerts").insert({ type: "ppa_agreement", severity: b.severity, title: b.title, detail: b.detail, source_key: b.key, meta: b.meta });
    if (!error) opened++;
  }
  for (const [key, id] of openByKey) {
    if (seen.has(key)) continue;
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (pay-per-appointment agreement signed, she is no longer Live, or she switched from the standard program)", resolved_at: new Date().toISOString() }).eq("id", id);
    closed++;
  }
  return { boxes, opened, updated, closed };
}
