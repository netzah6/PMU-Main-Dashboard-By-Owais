/* Client guard, REPORT ONLY (Max 12/17/2026, owner yes needed before any label
   is written or any automation is changed).
   Why: a client can have a second agency contact with no client label (example:
   a live client's old lead contact got a demo no-show AI label). Our label
   automations and senders only see labels on THAT contact.
   This matches every agency contact to the clients list (Clients Master copy)
   by contact id, phone or email (proven matches only; names are not used) and
   reports how many match and how many of those carry an AI or outreach label
   today. It writes NO labels and sends nothing; it saves the report in
   app_settings "client_match_report". */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";

const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
export const REPORT_KEY = "client_match_report";

export type ClientRow = { row: number; business: string; status: string; contactId: string; phones: string[]; emails: string[] };
export type AgencyContact = { id: string; name: string; phone: string; email: string; tags: string[] };
export type Match = { contactId: string; name: string; row: number; business: string; status: string; by: ("contact id" | "phone" | "email")[]; clientLabel: boolean; aiLabels: string[] };

const FORMER = /^(offboarded|cancel+ed|churned|refunded)$/i;
const CLIENT_LABEL = /^(closed|closed by|signed|client|csm|paid|fanbasis buyer|ppa)$/i;
/** Labels that make an AI answer or a sender text: any "... ai" label, AI on, outreach. */
export const AI_LABEL = /(^|\s)ai(\s|$)|ai on\b|outreach/i;

export const last10 = (s: unknown) => { const d = String(s ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };

/** Phones and emails from one Clients Master row (any column whose name says phone / any email in the row). */
export function clientRowOf(row: number, data: Record<string, unknown>): ClientRow {
  const phones = new Set<string>();
  for (const [k, v] of Object.entries(data)) {
    if (!/phone/i.test(k)) continue;
    for (const m of String(v ?? "").match(/\+?1?[\s().-]*\d{3}[\s().-]*\d{3}[\s.-]*\d{4}/g) ?? []) { const p = last10(m); if (p) phones.add(p); }
  }
  const emails = new Set((Object.values(data).map((v) => String(v ?? "")).join(" ").match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []).map((e) => e.toLowerCase()));
  return { row, business: String(data["Business Name"] ?? ""), status: String(data["col_1"] ?? ""), contactId: String(data["Contact ID"] ?? ""), phones: [...phones], emails: [...emails] };
}

/** Pure: proven matches of agency contacts to client rows (contact id, phone, email). */
export function matchContacts(contacts: AgencyContact[], clients: ClientRow[]): Match[] {
  const byId = new Map<string, ClientRow>(), byPhone = new Map<string, ClientRow>(), byEmail = new Map<string, ClientRow>();
  for (const c of clients) {
    if (c.contactId) byId.set(c.contactId, c);
    for (const p of c.phones) if (!byPhone.has(p)) byPhone.set(p, c);
    for (const e of c.emails) if (!byEmail.has(e)) byEmail.set(e, c);
  }
  const out: Match[] = [];
  for (const a of contacts) {
    const hits: [Match["by"][number], ClientRow | undefined][] = [["contact id", byId.get(a.id)], ["phone", a.phone ? byPhone.get(a.phone) : undefined], ["email", a.email ? byEmail.get(a.email) : undefined]];
    const found = hits.filter((h) => h[1]);
    if (!found.length) continue;
    const c = found[0][1]!;
    out.push({ contactId: a.id, name: a.name, row: c.row, business: c.business, status: c.status, by: found.map((h) => h[0]),
      clientLabel: a.tags.some((t) => CLIENT_LABEL.test(t)), aiLabels: a.tags.filter((t) => AI_LABEL.test(t) && !/\bai off\b/i.test(t)) });
  }
  return out;
}

export type Report = {
  checkedAt: string; contacts: number; clientRows: number; matched: number;
  byContactId: number; byPhone: number; byEmail: number;
  current: number; former: number; withoutClientLabel: number;
  withAiLabel: number; withAiLabelList: { name: string; business: string; status: string; labels: string[]; by: string[] }[];
};

export function summarize(matches: Match[], contacts: number, clientRows: number, now: number): Report {
  const ai = matches.filter((m) => m.aiLabels.length);
  return {
    checkedAt: new Date(now).toISOString(), contacts, clientRows, matched: matches.length,
    byContactId: matches.filter((m) => m.by.includes("contact id")).length,
    byPhone: matches.filter((m) => m.by.includes("phone")).length,
    byEmail: matches.filter((m) => m.by.includes("email")).length,
    current: matches.filter((m) => !FORMER.test(m.status)).length,
    former: matches.filter((m) => FORMER.test(m.status)).length,
    withoutClientLabel: matches.filter((m) => !m.clientLabel).length,
    withAiLabel: ai.length,
    withAiLabelList: ai.map((m) => ({ name: m.name, business: m.business, status: m.status, labels: m.aiLabels, by: m.by })),
  };
}

async function allAgencyContacts(tok: string): Promise<AgencyContact[]> {
  const out: AgencyContact[] = [];
  for (let page = 1; page <= 200; page++) {
    let body: { contacts?: { id: string; firstName?: string; lastName?: string; phone?: string; email?: string; tags?: string[] }[] } = {};
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${BASE}/contacts/search`, { method: "POST", cache: "no-store",
        headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: LOC, page, pageLimit: 100 }) });
      if (r.ok) { body = await r.json(); break; }
      if (i === 3) throw new Error(`contacts search failed (${r.status}) on page ${page}`);
      await new Promise((res) => setTimeout(res, (r.status === 429 ? 3000 : 800) * (i + 1)));
    }
    const cs = body.contacts ?? [];
    for (const c of cs) out.push({ id: c.id, name: `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim(), phone: last10(c.phone), email: String(c.email ?? "").toLowerCase(), tags: c.tags ?? [] });
    if (cs.length < 100) break;
  }
  return out;
}

export async function runClientMatchReport(svc: SupabaseClient, opts: { dry?: boolean; now?: number } = {}): Promise<Report> {
  const now = opts.now ?? Date.now();
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error || "no GHL token");
  const rows: { sheet_row: number; data: Record<string, unknown> }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error: e } = await svc.from("clients_master").select("sheet_row,data").range(from, from + 999);
    if (e) throw new Error(e.message);
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const clients = rows.map((r) => clientRowOf(r.sheet_row, r.data ?? {}));
  const contacts = await allAgencyContacts(token);
  const report = summarize(matchContacts(contacts, clients), contacts.length, clients.length, now);
  if (!opts.dry) await svc.from("app_settings").upsert({ key: REPORT_KEY, value: report, updated_at: new Date().toISOString() });
  return report;
}
