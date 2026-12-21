import type { SupabaseClient } from "@supabase/supabase-js";
import { getPpaRoster } from "@/lib/ppa";
import { nameMatches } from "@/lib/closer-payments";

/* Alerts tab box (owner order 12/21/2026): "Joined pay per appointment,
   agreement not signed."
   One box per LIVE pay-per-appointment client (the billing tab's own list)
   with NO signed pay-per-appointment agreement on our signing page (✍️ E-Sign,
   template "ppa", signed, not voided), matched by email, phone or name.
   It closes by itself the moment she signs there.
   Left out on purpose: Paused, Onboarding (not started yet) and Offboarded
   clients, test / demo rows.
   An older agreement on the Signed Agreements list (GHL documents, usually the
   standard Scope of Service signed before she switched) does NOT close the
   box; the box says so, so the team can see it at a glance.
   Team dashboard only. No texts, no emails, nothing charged. */

type Svc = SupabaseClient;

export type PpaClient = { ownerKey: string; ownerName: string; business: string; status: string; assigned: string; email: string; phone: string };
export type Esign = { template: string; status: string; voided: boolean; name: string; email: string; phone: string; signedAt: string | null };
export type OldPaper = { name: string; date: string };
export type AgreementBox = { key: string; severity: "high" | "medium"; title: string; detail: string; meta: Record<string, unknown> };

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

export function boxesFor(clients: PpaClient[], esign: Esign[], oldPapers: OldPaper[]): AgreementBox[] {
  const out: AgreementBox[] = [];
  for (const c of clients) {
    if (c.status !== "live" || isTest(c)) continue;
    if (signedPpa(c, esign)) continue;
    // Match the owner name and any name in brackets ("Kay Holtz (Kay Nguyen)").
    const names = [c.ownerName, ...[...c.ownerName.matchAll(/\(([^)]+)\)/g)].map((m) => m[1])];
    const old = [...new Set(oldPapers.filter((p) => names.some((n) => nameMatches(p.name, n))).map((p) => p.date).filter(Boolean))];
    const who = `${c.ownerName}${c.business ? ` — ${c.business}` : ""}`;
    out.push({
      key: `ppa_agreement:${c.ownerKey}`,
      severity: old.length ? "medium" : "high",
      title: `${who}: joined pay per appointment, agreement not signed`,
      detail: [
        `${c.ownerName} is Live on pay per appointment, but there is no signed pay-per-appointment agreement on the ✍️ E-Sign page (checked by email, phone and name).`,
        old.length
          ? `Older agreement on file: signed ${old.join(", ")} (Signed Agreements list) — that is not the pay-per-appointment one.`
          : "No older agreement for her on the Signed Agreements list either (that list starts 10/2025).",
        "What to do: send her the Pay Per Appointment agreement from the ✍️ E-Sign page. This box closes by itself when she signs.",
      ].join("\n\n"),
      meta: { owner: c.ownerName, business: c.business, csm: c.assigned || null, older_agreement: old },
    });
  }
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

  const boxes = boxesFor(clients, esign, oldPapers);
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
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (pay-per-appointment agreement signed, or she is no longer Live)", resolved_at: new Date().toISOString() }).eq("id", id);
    closed++;
  }
  return { boxes, opened, updated, closed };
}
