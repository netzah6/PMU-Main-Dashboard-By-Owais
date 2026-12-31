/* Client guard. Owner yes 12/17/2026 (Task 122): run it ONCE A WEEK.
   (Started as report only; runGuard below is the weekly job.)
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
import { NAME_BOX_NOTE, NAME_BOX_PREFIX, nameBoxTitle } from "@/lib/name-box";

const LOC = "SfpNMJ5YU9lBkxss47lK";
const BASE = "https://services.leadconnectorhq.com";
export const REPORT_KEY = "client_match_report";

export type ClientRow = { row: number; business: string; status: string; contactId: string; phones: string[]; emails: string[]; owner?: string };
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
  return { row, business: String(data["Business Name"] ?? ""), status: String(data["col_1"] ?? ""), contactId: String(data["Contact ID"] ?? ""), phones: [...phones], emails: [...emails], owner: String(data["Owner Full Name"] ?? "") };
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

/* ── Weekly guard (owner yes 12/17/2026, Task 122) ──────────────────────────
   Proven match (contact id / phone / email; never name) →
     • label "client match" (our 3 label automations and our agency senders skip it);
     • any AI / outreach label on it is taken off and listed on the Alerts tab,
       EXCEPT "ppa ai on" on a FORMER client (the approved former-client offer:
       left on, only listed) and "ai off" (that one stops the AI).
     • "noshow outreach start" is NOT taken off: it only marks who got the
       2 missed-call texts (taking it off stops nothing); listed for a person.
   Name-only match (same owner full name, no id/phone/email) → short list on
   the Alerts tab for a person; no label. Sends nothing. */
export const CLIENT_MATCH_LABEL = "client match";
export const GUARD_KEY = "client_guard_last";
const KEEP_FOR_FORMER = /^ppa ai on$/i;
const LIST_ONLY = /^noshow outreach start$/i;
export const isFormer = (status: string) => FORMER.test(status.trim());
const normName = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();

export type GuardPlan = {
  addLabel: { contactId: string; name: string; business: string }[];
  remove: { contactId: string; name: string; business: string; status: string; labels: string[] }[];
  keptFormerOffer: { contactId: string; name: string; business: string }[];
  listOnly: { contactId: string; name: string; business: string; status: string; labels: string[] }[];
  nameOnly: { contactId: string; name: string; business: string; status: string; row: number }[];
  currentIds: string[];
};

/** Pure: what the weekly run will do. */
export function planGuard(contacts: AgencyContact[], clients: ClientRow[]): GuardPlan {
  const matches = matchContacts(contacts, clients);
  const tagsOf = new Map(contacts.map((c) => [c.id, c.tags]));
  const plan: GuardPlan = { addLabel: [], remove: [], keptFormerOffer: [], listOnly: [], nameOnly: [], currentIds: [] };
  for (const m of matches) {
    const tags = tagsOf.get(m.contactId) ?? [];
    const former = isFormer(m.status);
    if (!former) plan.currentIds.push(m.contactId);
    if (!tags.some((t) => t.toLowerCase() === CLIENT_MATCH_LABEL)) plan.addLabel.push({ contactId: m.contactId, name: m.name, business: m.business });
    const off = m.aiLabels.filter((t) => !(former && KEEP_FOR_FORMER.test(t)) && !LIST_ONLY.test(t));
    if (off.length) plan.remove.push({ contactId: m.contactId, name: m.name, business: m.business, status: m.status, labels: off });
    if (former && m.aiLabels.some((t) => KEEP_FOR_FORMER.test(t))) plan.keptFormerOffer.push({ contactId: m.contactId, name: m.name, business: m.business });
    const lo = m.aiLabels.filter((t) => LIST_ONLY.test(t));
    if (lo.length) plan.listOnly.push({ contactId: m.contactId, name: m.name, business: m.business, status: m.status, labels: lo });
  }
  const matched = new Set(matches.map((m) => m.contactId));
  const owners = new Map<string, ClientRow>();
  for (const c of clients) { const n = normName(c.owner ?? ""); if (n.split(" ").length >= 2 && !owners.has(n)) owners.set(n, c); }
  for (const a of contacts) {
    if (matched.has(a.id)) continue;
    const c = owners.get(normName(a.name));
    if (c && !/\b(test|ignore)\b/i.test(a.name)) plan.nameOnly.push({ contactId: a.id, name: a.name, business: c.business, status: c.status, row: c.row });
  }
  return plan;
}

type Svc = SupabaseClient;
async function tagCall(tok: string, contactId: string, method: "POST" | "DELETE", tags: string[]): Promise<string | null> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${BASE}/contacts/${contactId}/tags`, { method, cache: "no-store",
      headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json" }, body: JSON.stringify({ tags }) });
    if (r.ok) return null;
    if (r.status !== 429 && r.status < 500) return `${r.status}`;
    await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
  }
  return "retries used up";
}
async function inPool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function openOrUpdateAlert(svc: Svc, sourceKey: string, title: string, detail: string, severity: "high" | "medium", meta: Record<string, unknown>) {
  const { data: open } = await svc.from("alerts").select("id").eq("type", "client_guard").eq("source_key", sourceKey).eq("status", "open").maybeSingle();
  if (open) { await svc.from("alerts").update({ title, detail, meta }).eq("id", open.id); return; }
  await svc.from("alerts").insert({ type: "client_guard", severity, title: title.slice(0, 300), detail, source_key: sourceKey, meta });
}

/** Pure: the Alerts box for the label check, or null when everything was fixed by itself. */
export function guardBoxLines(removeErrors: string[], listOnly: GuardPlan["listOnly"]): { title: string; detail: string } | null {
  if (!removeErrors.length && !listOnly.length) return null;
  const lines = [
    ...removeErrors.map((e) => `Could NOT take the label off: ${e} — please do it by hand`),
    ...listOnly.map((x) => `${x.name || "?"} (client: ${x.business}, ${x.status || "?"}) got the 2 missed-call texts — check by hand, nothing more goes out from us`),
  ];
  const title = removeErrors.length
    ? `Client check: ${removeErrors.length} client contact(s) still have an AI or text label`
    : `Client check: ${listOnly.length} client contact(s) got the missed-call texts`;
  return { title, detail: `${lines.join("\n")}\n\nThese contacts match a client by phone, email or contact id.` };
}

/** Read the contact back: which of these labels are still on? null = could not read (no box from a failed read). */
async function labelsStillOn(tok: string, contactId: string, labels: string[]): Promise<string[] | null> {
  const r = await fetch(`${BASE}/contacts/${contactId}`, { cache: "no-store", headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28" } });
  if (!r.ok) return null;
  const tags = (((await r.json()) as { contact?: { tags?: string[] } }).contact?.tags ?? []).map((t) => t.toLowerCase());
  return labels.filter((l) => tags.includes(l.toLowerCase()));
}

export type GuardResult = { dry: boolean; checkedAt: string; contacts: number; clientRows: number; matched: number;
  labelled: number; labelErrors: string[]; removed: GuardPlan["remove"]; removeErrors: string[];
  keptFormerOffer: number; listOnly: GuardPlan["listOnly"]; nameOnly: GuardPlan["nameOnly"]; plannedLabels?: number };

export async function runGuard(svc: Svc, opts: { dry?: boolean; now?: number } = {}): Promise<GuardResult> {
  const now = opts.now ?? Date.now();
  const dry = !!opts.dry;
  const { token, error } = await getAppLocationToken(LOC);
  if (!token) throw new Error(error || "no GHL token");
  const rows: { sheet_row: number; data: Record<string, unknown> }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error: e } = await svc.from("clients_master").select("sheet_row,data").range(from, from + 999);
    if (e) throw new Error(e.message);
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  if (rows.length < 100) throw new Error(`clients list looks empty (${rows.length} rows) — stopped, nothing changed`);
  const clients = rows.map((r) => clientRowOf(r.sheet_row, r.data ?? {}));
  const contacts = await allAgencyContacts(token);
  const plan = planGuard(contacts, clients);
  const matched = matchContacts(contacts, clients).length;
  const res: GuardResult = { dry, checkedAt: new Date(now).toISOString(), contacts: contacts.length, clientRows: clients.length, matched,
    labelled: 0, labelErrors: [], removed: [], removeErrors: [], keptFormerOffer: plan.keptFormerOffer.length, listOnly: plan.listOnly, nameOnly: plan.nameOnly };
  if (dry) return { ...res, removed: plan.remove, plannedLabels: plan.addLabel.length };

  // Safety: a sudden jump means something is off (bad list) → stop, change nothing.
  if (plan.addLabel.length > 1500) throw new Error(`${plan.addLabel.length} new labels planned — too many, stopped`);
  await inPool(plan.addLabel, 6, async (x) => { const e = await tagCall(token, x.contactId, "POST", [CLIENT_MATCH_LABEL]); if (e) res.labelErrors.push(`${x.name}: ${e}`); else res.labelled++; });
  await inPool(plan.remove, 4, async (x) => { const e = await tagCall(token, x.contactId, "DELETE", x.labels); if (e) res.removeErrors.push(`${x.name}: ${e}`); else res.removed.push(x); });

  const day = res.checkedAt.slice(0, 10);
  /* Owner 12/31/2026 (INBOX 419): "I don't need to get that kind of alert
     anymore" — a label the check took off by itself gets NO box. A box opens
     only when something still needs a person: a label that could not be taken
     off (or is still on when read back), or a contact who already got the
     missed-call texts. Alarm rule: a failed fix always opens a box. */
  await inPool(res.removed.slice(), 4, async (x) => {
    const still = await labelsStillOn(token, x.contactId, x.labels);
    if (still === null || !still.length) return;
    res.removed = res.removed.filter((r) => r !== x);
    res.removeErrors.push(`${x.name}: ${still.map((l) => `"${l}"`).join(", ")} still on after the check (client: ${x.business}, ${x.status || "?"})`);
  });
  const box = guardBoxLines(res.removeErrors, plan.listOnly);
  if (box) await openOrUpdateAlert(svc, `labels:${day}`, box.title, box.detail, "high", { removeErrors: res.removeErrors, listOnly: plan.listOnly });
  if (plan.nameOnly.length) {
    const lines = plan.nameOnly.slice(0, 25).map((x) => `${x.name} — same name as the owner of ${x.business} (${x.status || "?"})`);
    await openOrUpdateAlert(svc, `${NAME_BOX_PREFIX}${day}`, nameBoxTitle(plan.nameOnly.length), `${lines.join("\n")}${plan.nameOnly.length > 25 ? `\n…and ${plan.nameOnly.length - 25} more` : ""}\n\n${NAME_BOX_NOTE}`, "medium", { nameOnly: plan.nameOnly });
    /* One copy only (owner 12/21/2026): close last week's name box. */
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (newer weekly name check)", resolved_at: new Date().toISOString() })
      .eq("type", "client_guard").eq("status", "open").like("source_key", `${NAME_BOX_PREFIX}%`).neq("source_key", `${NAME_BOX_PREFIX}${day}`);
  }
  else await svc.from("alerts").update({ status: "resolved", resolved_by: "system (no name-only contacts this week)", resolved_at: new Date().toISOString() })
    .eq("type", "client_guard").eq("status", "open").like("source_key", `${NAME_BOX_PREFIX}%`);
  await svc.from("app_settings").upsert({ key: GUARD_KEY, value: { ...res, currentIds: plan.currentIds }, updated_at: new Date().toISOString() });
  return res;
}
