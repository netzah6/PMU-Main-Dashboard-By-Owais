import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { fileAlert } from "@/lib/alerts";
import { getPmuTasksAccount, GHL_BASE, GHL_VERSION } from "@/lib/ghl-tasks";

/* ── A client's texts don't arrive (wrong / dead phone number) ─────────────
   Owner (12/01/2026): Brittany Wagner (Ink by Britt) typed a different phone
   in the Launch Call booking form on 11/19. GHL put that number on her
   contact, and from then on EVERY text to her failed with "Error 30003 -
   Number unreachable" — launch-call reminders, the coach's texts, even her
   login details — for 12 days, and nobody noticed. Texts to her old number
   had worked until 11/17.

   Owner: "alert the user that is assigned to the contact — the Client
   Success Coach, or me, depending on who is assigned".

   What this does, every 30 min, in the agency account (our own clients):
   - finds signed clients whose newest texts failed with a "bad number"
     carrier error (2 in a row, or 1 that says the number does not exist);
   - creates a GHL task for the contact's assigned user (no one assigned →
     the owner, Nicolas). The task shows in GHL and in the dashboard pop-up;
   - files a 📵 box on the Alerts tab (and the coach's pop-up via meta.csm);
   - closes both by itself when a text to the client goes through again or
     the phone number is changed. */

type Svc = ReturnType<typeof createServiceClient>;

const G = "https://services.leadconnectorhq.com";
const OWNER_USER_ID = "WWVw7ndHkIllwyR64VTC"; // Nicolas Mizrahi — when nobody is assigned
const CLIENT_TAG = "signed"; // only our own signed clients, never leads
const CONVS = 60;
const MSGS = 15;
const CONCURRENCY = 3;

/* Carrier errors that mean "this phone number can't get texts". Not 30004
   (she blocked us), 30007 (carrier spam filter) or 30008 (unknown): the number
   is right there, so a new number would not help. */
const SURE_BAD = new Set(["30005", "21211", "21614"]); // number does not exist / not a mobile — one is enough
const MAYBE_BAD = new Set(["30003", "30006"]); // unreachable / landline — phone may just be off, so need 2 in a row
const CODE_RE = /\b(30003|30005|30006|21211|21614)\b/;

const OK = new Set(["delivered", "read"]);

type Msg = {
  id: string; direction?: string; status?: string; messageType?: string; dateAdded?: string;
  error?: unknown; meta?: unknown; contactId?: string; to?: string; from?: string;
};
type Conv = { id: string; contactId?: string; lastMessageDate?: number | string };

export const contactUrl = (loc: string, contactId: string) =>
  `https://app.gohighlevel.com/v2/location/${loc}/contacts/detail/${contactId}`;

const digits = (p: unknown) => String(p ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

/* The carrier error code of a failed text, if it is a "bad number" one. */
export function badCode(m: Pick<Msg, "error" | "meta">): string | null {
  const s = `${typeof m.error === "string" ? m.error : JSON.stringify(m.error ?? "")} ${JSON.stringify(m.meta ?? "")}`;
  return s.match(CODE_RE)?.[1] ?? null;
}

export type Verdict = {
  bad: boolean; code: string; failures: number; firstFailAt: number; lastFailAt: number;
  lastGoodAt: number | null; // newest proof the CURRENT number works (delivered out / text in)
  seen: boolean; // any text to/from the current number was read
};

/* Texts of one contact → is the CURRENT phone number bad right now?
   Only texts to/from the contact's current number count (a fixed number must
   not inherit the old number's failures). Bad = the newest texts to it failed
   with a bad-number code — 2 in a row, or 1 that says the number does not
   exist — and nothing reached her or came from her after them. A text still
   at "sent" (no receipt) proves nothing either way and is skipped. */
export function judge(texts: Msg[], phone: string): Verdict {
  const cur = digits(phone);
  const sms = texts
    .filter((m) => m.messageType === "TYPE_SMS" && !!cur && digits(m.direction === "inbound" ? m.from : m.to) === cur)
    .sort((a, b) => Date.parse(String(b.dateAdded ?? "")) - Date.parse(String(a.dateAdded ?? "")));
  const v: Verdict = { bad: false, code: "", failures: 0, firstFailAt: 0, lastFailAt: 0, lastGoodAt: null, seen: sms.length > 0 };
  let streakOpen = true;
  for (const m of sms) {
    const at = Date.parse(String(m.dateAdded ?? ""));
    if (!Number.isFinite(at)) continue;
    const good = m.direction === "inbound" || OK.has(String(m.status ?? ""));
    if (good) { if (v.lastGoodAt == null) v.lastGoodAt = at; break; }
    if (!streakOpen || m.direction !== "outbound") continue;
    const st = String(m.status ?? "");
    if (st !== "undelivered" && st !== "failed") continue; // "sent"/pending: no proof either way
    const c = badCode(m);
    if (!c) { streakOpen = false; continue; } // failed for another reason (limit, spam filter)
    v.failures++;
    if (!v.code || (SURE_BAD.has(c) && !SURE_BAD.has(v.code))) v.code = c;
    if (!v.lastFailAt) v.lastFailAt = at;
    v.firstFailAt = at;
  }
  v.bad = v.failures > 0 && (SURE_BAD.has(v.code) || (MAYBE_BAD.has(v.code) && v.failures >= 2));
  return v;
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  let last = "no answer";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, attempt === 1 ? 2000 : 6000));
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000), cache: "no-store" });
      if (r.ok) return (await r.json()) as T;
      last = `GHL ${r.status}`;
      if (r.status !== 429 && r.status < 500) break;
    } catch (e) { last = String((e as Error).message ?? e).slice(0, 80); }
  }
  throw new Error(last);
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric" });
const fmtPhone = (p: string) => { const d = digits(p); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p; };
const WHY: Record<string, string> = {
  "30003": "the number is unreachable or out of service",
  "30005": "the number does not exist",
  "30006": "the number is a landline or can't get texts",
  "21211": "the number is not valid",
  "21614": "the number is not a mobile number",
};

type Contact = { id: string; firstName?: string; lastName?: string; contactName?: string; phone?: string; tags?: string[]; assignedTo?: string | null };
type OpenRow = { id: string; meta: Record<string, unknown> | null };

async function completeTask(TH: Record<string, string> | null, cid: string, taskId: unknown): Promise<boolean> {
  if (!TH || !cid || typeof taskId !== "string" || !taskId) return false;
  try {
    const r = await fetch(`${GHL_BASE}/contacts/${cid}/tasks/${taskId}/completed`, { method: "PUT", headers: TH, body: JSON.stringify({ completed: true }), signal: AbortSignal.timeout(20_000) });
    return r.ok || r.status === 404; // 404 = task deleted by hand — nothing left to finish
  } catch { return false; }
}

export async function scanBadNumbers(svc: Svc, opts: { dryRun?: boolean; hours?: number } = {}): Promise<{
  conversations: number; bad: string[]; filed: number; tasks: number; resolved: number; error?: string;
}> {
  const loc = process.env.GHL_LOCATION_ID;
  if (!loc) return { conversations: 0, bad: [], filed: 0, tasks: 0, resolved: 0, error: "GHL_LOCATION_ID missing" };
  const lookback = (opts.hours ?? 6) * 3600_000; // runs every 30 min; a new failure brings the chat back to the top
  const now = Date.now();
  const tok = await getAppLocationToken(loc);
  if (!tok.token) return { conversations: 0, bad: [], filed: 0, tasks: 0, resolved: 0, error: `no GHL access (${String(tok.error ?? "token").slice(0, 60)})` };
  const H = { Authorization: `Bearer ${tok.token}`, Version: "2021-04-15", Accept: "application/json" };
  const HC = { ...H, Version: "2021-07-28" };

  const { data: open0, error: openErr } = await svc.from("alerts").select("id, meta").eq("type", "bad_number").eq("status", "open");
  if (openErr) return { conversations: 0, bad: [], filed: 0, tasks: 0, resolved: 0, error: openErr.message };
  const open = (open0 ?? []) as OpenRow[];

  let convs: Conv[] = [];
  try {
    const s = await getJson<{ conversations?: Conv[] }>(`${G}/conversations/search?locationId=${loc}&limit=${CONVS}&sort=desc&sortBy=last_message_date`, H);
    convs = (s.conversations ?? []).filter((c) => c.contactId && now - Number(c.lastMessageDate ?? 0) < lookback);
  } catch (e) { return { conversations: 0, bad: [], filed: 0, tasks: 0, resolved: 0, error: String((e as Error).message ?? e).slice(0, 80) }; }
  // Open boxes are always re-checked, even when their chat went quiet (so they can close).
  const contactIds = [...new Set([...convs.map((c) => String(c.contactId)), ...open.map((o) => String(o.meta?.contact_id ?? "")).filter(Boolean)])];

  const verdicts = new Map<string, Verdict>();
  const boxVerdicts = new Map<string, Verdict>();
  const contacts = new Map<string, Contact>();
  let i = 0;
  const worker = async () => {
    while (i < contactIds.length) {
      const cid = contactIds[i++];
      try {
        const c = await getJson<{ contact?: Contact }>(`${G}/contacts/${cid}`, HC);
        if (!c.contact) continue;
        contacts.set(cid, c.contact);
        const isOpen = open.some((o) => o.meta?.contact_id === cid);
        // Only our signed clients matter (and any open box, so it can close).
        if (!isOpen && !(c.contact.tags ?? []).map((t) => t.toLowerCase()).includes(CLIENT_TAG)) continue;
        const cs = await getJson<{ conversations?: Conv[] }>(`${G}/conversations/search?locationId=${loc}&contactId=${cid}`, H);
        const texts: Msg[] = [];
        for (const cv of (cs.conversations ?? []).slice(0, 3)) {
          const m = await getJson<{ messages?: { messages?: Msg[] } }>(`${G}/conversations/${cv.id}/messages?limit=${MSGS}`, H);
          texts.push(...(m.messages?.messages ?? []));
        }
        verdicts.set(cid, judge(texts, String(c.contact.phone ?? "")));
        // Open box: also judge the number it was filed for (to see if THAT one recovered).
        const boxPhone = String(open.find((o) => o.meta?.contact_id === cid)?.meta?.phone ?? "");
        if (isOpen && boxPhone) boxVerdicts.set(cid, judge(texts, boxPhone));
      } catch { /* unknown this run — leave as is */ }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  // Tasks + names of the team (private key of the agency account).
  const acct = await getPmuTasksAccount().catch(() => null);
  const TH = acct ? { Authorization: `Bearer ${acct.token}`, Version: GHL_VERSION, Accept: "application/json", "Content-Type": "application/json" } : null;
  const userName = new Map<string, string>();
  if (acct && TH) {
    try {
      const u = await getJson<{ users?: Array<{ id?: string; name?: string; firstName?: string; lastName?: string }> }>(`${GHL_BASE}/users/?locationId=${acct.locationId}`, TH);
      for (const x of u.users ?? []) userName.set(String(x.id), String(x.name ?? `${x.firstName ?? ""} ${x.lastName ?? ""}`).trim());
    } catch { /* names are best-effort */ }
  }

  let filed = 0, tasks = 0, resolved = 0;
  const bad: string[] = [];
  for (const [cid, v] of verdicts) {
    if (!v.bad) continue;
    const c = contacts.get(cid);
    if (!c || !(c.tags ?? []).map((t) => t.toLowerCase()).includes(CLIENT_TAG)) continue;
    const phone = String(c.phone ?? "");
    const name = (c.contactName || `${c.firstName ?? ""} ${c.lastName ?? ""}`).trim().replace(/\b\w/g, (x) => x.toUpperCase()) || "This client";
    const who = c.assignedTo || OWNER_USER_ID;
    const whoName = userName.get(who) ?? (who === OWNER_USER_ID ? "Nicolas Mizrahi" : "");
    bad.push(`${name} → ${whoName || who}${c.assignedTo ? "" : " (nobody assigned)"}`);
    if (opts.dryRun) continue;
    if (open.some((o) => o.meta?.contact_id === cid)) continue; // one box per client
    /* One key per failure streak on one number: a box closed by hand (or
       muted) for this streak never comes back, and never re-sends the task;
       a NEW streak (after a text got through) or a new number is a new box. */
    const source_key = `bad-number:${cid}:${digits(phone)}:${new Date(v.firstFailAt).toISOString().slice(0, 16)}`;
    const title = `${name}: texts are not arriving — wrong phone number?`;
    const detail =
      `${v.failures} text${v.failures === 1 ? "" : "s"} in a row to ${fmtPhone(phone)} failed since ${fmtDate(v.firstFailAt)}: ${WHY[v.code] ?? "the number can't get texts"}. ` +
      `Call or email ${name.split(" ")[0]}, get the right mobile number, put it on the contact, and resend anything important. Closes by itself when a text goes through or the number is changed.`;
    const meta: Record<string, unknown> = {
      contact_id: cid, contact_name: name, phone, code: v.code, failures: v.failures,
      first_fail_at: new Date(v.firstFailAt).toISOString(), last_fail_at: new Date(v.lastFailAt).toISOString(),
      assigned_user_id: who, csm: whoName ? whoName.split(" ")[0] : null, link: contactUrl(loc, cid),
    };
    // The box first: the task is only sent when a NEW box was really saved,
    // so a failed save or an old (closed/muted) box can never repeat the task.
    const ok = await fileAlert(svc, { type: "bad_number", severity: "high", title, detail, source_key, meta });
    if (!ok) continue;
    filed++;
    if (!TH) continue;
    try {
      const r = await fetch(`${GHL_BASE}/contacts/${cid}/tasks`, {
        method: "POST", headers: TH, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({ title: `📵 ${title}`, body: detail, dueDate: new Date(now + 3600_000).toISOString(), completed: false, assignedTo: who }),
      });
      if (r.ok) { const j = (await r.json()) as { task?: { id?: string; _id?: string } }; meta.task_id = j.task?.id ?? j.task?._id ?? null; tasks++; }
      else meta.task_error = `GHL ${r.status}`;
    } catch (e) { meta.task_error = String((e as Error).message ?? e).slice(0, 80); }
    await svc.from("alerts").update({ meta }).eq("type", "bad_number").eq("source_key", source_key).eq("status", "open");
  }

  // Close a box (and its GHL task) only on proof: the number on the contact
  // changed, or a text to the box's number went through after the failures.
  for (const o of open) {
    const cid = String(o.meta?.contact_id ?? "");
    const c = contacts.get(cid);
    const bv = boxVerdicts.get(cid);
    if (!c || opts.dryRun) continue; // not read this run — never close on a guess
    const lastFail = Date.parse(String(o.meta?.last_fail_at ?? ""));
    const numberChanged = digits(c.phone) !== digits(o.meta?.phone);
    const wentThrough = !!bv?.lastGoodAt && Number.isFinite(lastFail) && bv.lastGoodAt > lastFail;
    if (!numberChanged && !wentThrough) continue;
    const why = numberChanged ? "system (phone number changed)" : "system (texts going through again)";
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: why, resolved_at: new Date(now).toISOString(), meta: { ...(o.meta ?? {}), task_done: true } }).eq("id", o.id);
    if (error) continue;
    resolved++;
    await completeTask(TH, cid, o.meta?.task_id);
  }
  // Boxes closed by hand on the Alerts tab: finish their GHL task too.
  if (!opts.dryRun && TH) {
    const { data: done } = await svc.from("alerts").select("id, meta").eq("type", "bad_number").neq("status", "open")
      .gte("created_at", new Date(now - 30 * 86400_000).toISOString());
    for (const o of (done ?? []) as OpenRow[]) {
      if (!o.meta?.task_id || o.meta?.task_done) continue;
      if (await completeTask(TH, String(o.meta.contact_id ?? ""), o.meta.task_id)) {
        await svc.from("alerts").update({ meta: { ...o.meta, task_done: true } }).eq("id", o.id);
      }
    }
  }
  return { conversations: contactIds.length, bad, filed, tasks, resolved };
}
