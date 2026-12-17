import { createServiceClient } from "@/lib/supabase/server";
import { agencyHeaders, MAIN_LOC } from "@/lib/first-cycle";
import { OFFER_LIST_DATE, OFFER_PEOPLE, type OfferPerson } from "@/lib/ppa-offer-list";

/* Pay-per-appointment offer page (owner, 12/10/2026): "give me a button where
   I can click on each one of the contacts … and then submit so the CloseBot AI
   follows up with them".

   - check(): re-reads each of Chloe's 96 people LIVE in the agency GHL account
     (contact, appointments, sales board cards, last messages) and says who is
     still OK to send, and why not for the others.
   - send(): the owner's click. Each ticked person is checked again, then added
     to the GHL automation "PPA AI: didn't close → pay per appointment". That
     automation waits 1 day, sends a fixed first text (written as Stephanie)
     and adds the label "ppa ai on", which lets the CloseBot AI "PPA Closer"
     answer her replies. Every send is logged in ppa_offer_sends; a person is
     never sent twice.
   Nothing here changes the automation, the AI, or any contact field/label. */

const GHL = "https://services.leadconnectorhq.com";
export const PPA_WORKFLOW_ID = "413aad69-920f-4411-aa8f-e615181ddb17";

/* The automation as read live in the GHL builder on 12/10/2026 (version 7,
   last saved 12/06/2026 13:28 UTC, published, no start trigger: people only
   enter when added). The page re-reads version + status on every load and
   blocks Send if the automation was changed since, because then these words
   may be old. */
export const WORKFLOW_READ = {
  readAt: "2026-12-10",
  version: 7,
  updatedAt: "2026-12-06T13:28:53.978Z",
  waitFirst: "1 day",
  // Branch "Price 500 or less" (label "brow price ok") gets textPriceKnown;
  // everyone else (no price on file) gets textAsksPrice.
  textPriceKnown:
    "Hi {{contact.first_name}}, it's Stephanie from PMU Bookings 🖤 Since the monthly plan wasn't the right fit, we opened a few pay-per-appointment spots: no monthly fee, you only pay when a new client actually shows up. Want the details?",
  textAsksPrice:
    "Hi {{contact.first_name}}, it's Stephanie from PMU Bookings 🖤 Since the monthly plan wasn't the right fit, we opened a few pay-per-appointment spots: no monthly fee, you only pay when a new client actually shows up. Quick question: how much do you charge for brows right now?",
  // The automation's own stop check holds 3 labels in ONE box. GHL reads that
  // as "has ALL three", so in practice it stops almost nobody (Chloe 12/07,
  // still the same on 12/10). The page leaves these people out itself.
  stopLabels: ["brow price high", "closed", "quick start booked"],
};

const STOP_RE = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|remove me|do not (text|contact)|don'?t (text|contact))\b/i;
const NO_RE = /\b(not interested|no thank|no thanks|leave me alone|leave me a lone|leave me be|wrong number)\b/i;

export type Verdict = "ok" | "warn" | "blocked" | "sent" | "error";
export type CheckRow = OfferPerson & {
  verdict: Verdict;
  reasons: string[];      // why blocked (shown on the row)
  warnings: string[];     // OK to send, but the owner should know
  ghlName: string | null;
  firstName: string | null;
  getsText: "priceKnown" | "asksPrice";
  sentAt: string | null;
  sentBy: string | null;
  seen?: { messages: number; appointments: number; lastAppointment: string | null; boardCards: number; lastText: string | null };
};

type Contact = {
  id: string; firstName?: string; lastName?: string; contactName?: string; name?: string;
  tags?: string[]; dnd?: boolean; dndSettings?: Record<string, { status?: string }>;
  country?: string; phone?: string;
};
type Msg = { direction?: string; body?: string; dateAdded?: string; messageType?: string; source?: string; status?: string };

async function get<T>(H: Record<string, string>, path: string, version = "2021-07-28"): Promise<T> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${GHL}${path}`, { headers: { ...H, Version: version }, cache: "no-store" });
    if (r.status === 429) { await new Promise((x) => setTimeout(x, 1200 * (i + 1))); continue; }
    if (!r.ok) throw new Error(`${path.split("?")[0]} HTTP ${r.status}`);
    return (await r.json()) as T;
  }
  throw new Error(`${path.split("?")[0]} rate limit`);
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const norm = (s: string | null | undefined) => (s ?? "").normalize("NFKD").replace(/[^\p{L}\p{N} ]/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Los_Angeles" });

type StageMap = Map<string, string>;
async function stageNames(H: Record<string, string>): Promise<StageMap> {
  const j = await get<{ pipelines?: Array<{ name: string; stages?: Array<{ id: string; name: string }> }> }>(H, `/opportunities/pipelines?locationId=${MAIN_LOC}`);
  const m: StageMap = new Map();
  for (const p of j.pipelines ?? []) for (const s of p.stages ?? []) m.set(s.id, `${p.name} › ${s.name}`);
  return m;
}

/* Live checks for one person. Any GHL error = "error" (no tick box): we never
   offer a send we could not check. */
async function checkOne(p: OfferPerson, H: Record<string, string>, stages: StageMap, sent: Map<string, { at: string; by: string }>): Promise<CheckRow> {
  const base = { ...p, ghlName: null, firstName: null, getsText: "asksPrice" as const, sentAt: null, sentBy: null };
  const s = sent.get(p.id);
  if (s) return { ...base, verdict: "sent", reasons: [`sent to the AI on ${day(s.at)}`], warnings: [], sentAt: s.at, sentBy: s.by };
  const reasons: string[] = [], warnings: string[] = [];
  const since = new Date(`${OFFER_LIST_DATE}T00:00:00Z`).getTime();
  try {
    const { contact: c } = await get<{ contact: Contact }>(H, `/contacts/${p.id}`);
    const tags = (c.tags ?? []).map((t) => t.toLowerCase());
    const ghlName = (c.contactName || `${c.firstName ?? ""} ${c.lastName ?? ""}`).trim() || null;
    const first = norm(p.name).split(" ")[0];
    if (first && ghlName && !norm(ghlName).includes(first)) warnings.push(`name in GHL is "${ghlName}"`);

    // Already in the pay-per-appointment AI / automation.
    if (tags.includes("ppa ai on")) reasons.push("already in the pay-per-appointment AI");
    // Said stop / do not text.
    const smsDnd = c.dnd === true || c.dndSettings?.SMS?.status === "active" || c.dndSettings?.SMS?.status === "permanent" || tags.includes("dnd") || tags.includes("do-not-contact") || tags.includes("do not contact") || tags.includes("ai off");
    if (smsDnd) reasons.push(tags.includes("ai off") && !c.dnd && c.dndSettings?.SMS?.status !== "active" ? "AI switched off for her (label \"ai off\")" : "do not text is on in GHL");
    // Outside the US.
    const country = (c.country ?? "").toUpperCase();
    if (country && country !== "US") reasons.push(`country is ${country}, not United States`);
    else if (c.phone && !c.phone.startsWith("+1")) reasons.push("phone is not a US number");
    if (!c.phone) reasons.push("no phone number");
    // The automation's own stop labels (its check is broken, so we skip them here).
    if (tags.includes("brow price high")) reasons.push("label \"brow price high\" (automation is meant to skip her)");
    if (tags.includes("quick start booked")) reasons.push("Quick Start call already booked");
    if (p.group !== "winback" && tags.includes("closed")) reasons.push("label \"closed\" (she became a client)");
    // Weekly client check (Task 122): matches a client by phone / email / id. Past clients (winback group) keep the approved offer.
    if (p.group !== "winback" && tags.includes("client match")) reasons.push("label \"client match\" (she is a client)");
    if (tags.includes("fanbasis buyer") && p.group !== "winback") reasons.push("paid (label \"fanbasis buyer\")");

    // Booked a call since the list was made.
    const ap = await get<{ events?: Array<{ startTime?: string; appointmentStatus?: string; status?: string; title?: string }> }>(H, `/contacts/${p.id}/appointments`);
    for (const e of ap.events ?? []) {
      const st = (e.appointmentStatus || e.status || "").toLowerCase();
      if (!e.startTime || st === "cancelled" || st === "invalid") continue;
      const t = new Date(e.startTime).getTime();
      if (t >= since) { reasons.push(`call booked ${day(e.startTime)}`); break; }
    }

    // Sales board: closed / paid since the list was made.
    const op = await get<{ opportunities?: Array<{ status?: string; pipelineStageId?: string; lastStatusChangeAt?: string; lastStageChangeAt?: string; updatedAt?: string }> }>(H, `/opportunities/search?location_id=${MAIN_LOC}&contact_id=${p.id}`);
    for (const o of op.opportunities ?? []) {
      const stage = stages.get(o.pipelineStageId ?? "") ?? "";
      const changed = Math.max(...[o.lastStatusChangeAt, o.lastStageChangeAt].filter(Boolean).map((x) => new Date(x as string).getTime()), 0);
      if (/pay per appointment closed|closed paying client|quick start/i.test(stage) && changed >= since) reasons.push(`board card moved to "${stage.split(" › ").pop()}" on ${day(new Date(changed).toISOString())}`);
      else if (o.status === "won" && changed >= since) reasons.push(`board card marked won on ${day(new Date(changed).toISOString())}`);
    }

    // Last messages: stop words, the Nicolas group text, an unanswered question.
    const cs = await get<{ conversations?: Array<{ id: string }> }>(H, `/conversations/search?locationId=${MAIN_LOC}&contactId=${p.id}&limit=5`);
    const msgs: Msg[] = [];
    for (const conv of (cs.conversations ?? []).slice(0, 2)) {
      const mj = await get<{ messages?: { messages?: Msg[] } }>(H, `/conversations/${conv.id}/messages?limit=40`);
      msgs.push(...(mj.messages?.messages ?? []));
    }
    msgs.sort((a, b) => new Date(b.dateAdded ?? 0).getTime() - new Date(a.dateAdded ?? 0).getTime());
    const texts = msgs.filter((m) => /SMS|EMAIL|FB|IG|WHATSAPP|LIVE_CHAT/i.test(m.messageType ?? ""));
    const stopMsg = texts.find((m) => m.direction === "inbound" && STOP_RE.test(m.body ?? ""));
    if (stopMsg) reasons.push(`wrote "${(stopMsg.body ?? "").trim().slice(0, 40)}" on ${day(stopMsg.dateAdded!)}`);
    const newIn = texts.filter((m) => m.direction === "inbound" && new Date(m.dateAdded ?? 0).getTime() >= since);
    const noMsg = newIn.find((m) => NO_RE.test(m.body ?? ""));
    if (noMsg) reasons.push(`wrote "${(noMsg.body ?? "").trim().slice(0, 40)}" on ${day(noMsg.dateAdded!)}`);
    const sms = texts.filter((m) => /SMS/i.test(m.messageType ?? ""));
    if (sms[0]?.direction === "inbound") {
      warnings.push(`her last text (${day(sms[0].dateAdded!)}) has no answer from us: "${(sms[0].body ?? "").trim().slice(0, 60)}" — the fixed first text will not answer it`);
    }
    if (newIn.length && !noMsg && !stopMsg) warnings.push(`wrote to us after 12/09 (${day(newIn[0].dateAdded!)}) — read her chat first`);
    if (tags.some((t) => t.startsWith("demo-pps-blast"))) warnings.push("already got the Nicolas group text — this first text is signed Stephanie");
    if (p.group === "winback") warnings.push("past client: the first text says \"the monthly plan wasn't the right fit\"");

    const seen = { messages: texts.length, appointments: (ap.events ?? []).length, lastAppointment: (ap.events ?? []).map((e) => e.startTime ?? "").sort().pop() || null, boardCards: (op.opportunities ?? []).length, lastText: sms[0]?.dateAdded ?? null };
    return {
      ...base, ghlName, seen, firstName: c.firstName ?? null,
      getsText: tags.includes("brow price ok") ? "priceKnown" : "asksPrice",
      verdict: reasons.length ? "blocked" : warnings.some((w) => w.includes("no answer from us") || w.includes("after 12/09")) ? "warn" : "ok",
      reasons, warnings,
    };
  } catch (e) {
    return { ...base, verdict: "error", reasons: [`could not check in GHL (${e instanceof Error ? e.message : String(e)})`], warnings: [] };
  }
}

export type WorkflowLive = { ok: boolean; status: string | null; version: number | null; changed: boolean; note: string };

/* Status + version of the automation, read live (public list of workflows). */
export async function workflowLive(H: Record<string, string>): Promise<WorkflowLive> {
  try {
    const j = await get<{ workflows?: Array<{ id: string; status?: string; version?: number; updatedAt?: string }> }>(H, `/workflows/?locationId=${MAIN_LOC}`);
    const w = (j.workflows ?? []).find((x) => x.id === PPA_WORKFLOW_ID);
    if (!w) return { ok: false, status: null, version: null, changed: true, note: "automation not found in GHL" };
    const changed = (w.version ?? 0) !== WORKFLOW_READ.version;
    const pub = w.status === "published";
    return {
      ok: pub && !changed, status: w.status ?? null, version: w.version ?? null, changed,
      note: !pub ? "the automation is not published (Draft): nobody added would get a text" : changed ? `the automation was changed in GHL after ${WORKFLOW_READ.readAt} (version ${w.version}, was ${WORKFLOW_READ.version}) — the words below may be old; ask Dana to read it again` : "published, same version as read on 12/10",
    };
  } catch (e) {
    return { ok: false, status: null, version: null, changed: false, note: `could not read the automation (${e instanceof Error ? e.message : String(e)})` };
  }
}

async function sentMap(): Promise<Map<string, { at: string; by: string }>> {
  const db = createServiceClient();
  const { data, error } = await db.from("ppa_offer_sends").select("contact_id, sent_at, sent_by, status").eq("is_test", false).in("status", ["sending", "ok"]);
  if (error) throw new Error(`send log: ${error.message}`);
  return new Map((data ?? []).map((r) => [r.contact_id as string, { at: r.sent_at as string, by: r.sent_by as string }]));
}

export async function check(): Promise<{ rows: CheckRow[]; workflow: WorkflowLive; checkedAt: string; read: typeof WORKFLOW_READ }> {
  const h = await agencyHeaders();
  if ("error" in h) throw new Error(h.error);
  const [stages, sent, workflow] = await Promise.all([stageNames(h.H), sentMap(), workflowLive(h.H)]);
  const rows = await pool(OFFER_PEOPLE, 4, (p) => checkOne(p, h.H, stages, sent));
  return { rows, workflow, checkedAt: new Date().toISOString(), read: WORKFLOW_READ };
}

export type SendResult = { id: string; name: string; ok: boolean; detail: string };

/* The owner's click. Re-checks each person right before the send; only "ok"
   and "warn" rows go. Writes the log row FIRST (the unique index stops a
   second send of the same person), then adds her to the automation. */
export async function send(ids: string[], by: string, opts: { test?: boolean } = {}): Promise<{ results: SendResult[]; workflow: WorkflowLive }> {
  const h = await agencyHeaders();
  if ("error" in h) throw new Error(h.error);
  const workflow = await workflowLive(h.H);
  if (!workflow.ok) throw new Error(`not sent: ${workflow.note}`);
  const db = createServiceClient();
  const results: SendResult[] = [];
  const stages = await stageNames(h.H);
  const sent = opts.test ? new Map() : await sentMap();
  for (const id of ids) {
    let person = OFFER_PEOPLE.find((p) => p.id === id);
    if (!person && !opts.test) { results.push({ id, name: id, ok: false, detail: "not on the 12/09 list" }); continue; }
    if (!person) person = { id, name: "test contact", group: "demo", words: "", price: "", last: "" };
    const row = opts.test ? null : await checkOne(person, h.H, stages, sent);
    if (row && (row.verdict === "blocked" || row.verdict === "sent" || row.verdict === "error")) {
      results.push({ id, name: person.name, ok: false, detail: `skipped: ${row.reasons.join("; ")}` });
      continue;
    }
    const ins = await db.from("ppa_offer_sends").insert({
      contact_id: id, contact_name: row?.ghlName ?? person.name, sent_by: by, workflow_id: PPA_WORKFLOW_ID,
      status: "sending", is_test: !!opts.test, checks: row ? { reasons: row.reasons, warnings: row.warnings, getsText: row.getsText } : { test: true },
    }).select("id").single();
    if (ins.error) { results.push({ id, name: person.name, ok: false, detail: ins.error.code === "23505" ? "already sent" : `log failed: ${ins.error.message}` }); continue; }
    let ok = false, detail = "";
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${GHL}/contacts/${id}/workflow/${PPA_WORKFLOW_ID}`, { method: "POST", headers: { ...h.H, "Content-Type": "application/json" }, body: "{}" });
      if (r.status === 429) { await new Promise((x) => setTimeout(x, 1500 * (i + 1))); continue; }
      ok = r.ok; detail = ok ? "added to the automation" : `GHL ${r.status} ${(await r.text()).slice(0, 120)}`;
      break;
    }
    if (!detail) detail = "GHL rate limit";
    await db.from("ppa_offer_sends").update({ status: ok ? "ok" : "failed", detail }).eq("id", ins.data.id);
    results.push({ id, name: person.name, ok, detail });
    await new Promise((x) => setTimeout(x, 150));
  }
  return { results, workflow };
}
