import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { optOutReason } from "@/lib/old-lead-offer";

/* Kill Rate: per sub-account, how often the AI dies after an artist's
   outgoing call. Root cause (2026-09-22, Venita Lewis / Tangilaya Thomas):
   the "CC - Outgoing Call -> Google Sheet Webhook" workflow's step
   "Remove - CC- Funnel Survey -> Phone Number Only" un-enrolls the lead
   from the AI flow, so CloseBot never speaks again — even when the lead
   texts back. Measured fleet-wide: 34% of called leads died; a control
   group (INKredible, Angone, Permanent Perfection) sits at 0%.

   Kill %% (owner's definition): dead / QUALIFIED — the share of ALL
   qualified leads the account received in the window that lost the AI to
   a call, not merely the share of called leads.

   Who was called (fixed 12/15/2026, owner yes, task #90): every outgoing
   call GHL logged in the window (its call log, read per sub-account), plus
   the outgoing-calls sheet. Before, only the sheet counted, and it misses
   calls (Annie Eyelash: 7 of 27 called leads were not in it).

   A lead counts as DEAD when, after the artist's last call, either
   (a) the lead texted after the AI's last text and sat unanswered by the
   AI for 2+ hours (excluding closures: STOP / not interested), or
   (b) for 24+ hours no text from the lead flow — no AI text and no
   automatic follow-up — went out since the call (the call workflow took
   her out of the flow). The artist's own texts don't count as the flow.
   "The AI" = texts GHL labels as sent by the CloseBot app (read from the
   message export, which keeps that label). Fixed 12/15/2026: before, ANY
   outgoing text counted, so in (a) an automatic follow-up ("Rosie?") or
   the artist's own reply made an unanswered lead look answered, and in
   (b) the artist's own text made a dropped lead look alive.
   Not counted (on purpose): a lead who never wrote back while the
   automatic follow-ups go on — the AI only answers replies, so its
   silence there is normal, call or not.
   Annie Eyelash, 14 days: 11 dead before, 15 after (7 unanswered + 8
   dropped from the flow).
   Population (unchanged): qualified (non-disqualified) one-box leads still
   in "created" status (unpaid) with an outgoing call in the window.
   A sub-account where the AI wrote no text at all in the window is left
   at 0 dead (no AI to kill there — AI off / not on CloseBot); it is listed
   in the run result as noAiSeen. A sub-account whose log can't be read
   keeps its previous row. */

type Svc = ReturnType<typeof createServiceClient>;
const WINDOW_DAYS = 14; // owner 10/27/2026: 14 days, same as Kill Text
/* She closed the chat (stop / not interested / wrong number / a bare "no"):
   the AI is meant to stay quiet. Same tested words as the old-leads offer
   (12/16/2026, Max review: the old word list skipped "Can I stop by
   tomorrow?"). A bare "no" is counted as closed too, so the kill count is
   never pushed up by an unclear answer. */
const isClosure = (body: string) => optOutReason(body) != null;
const GHL = "https://services.leadconnectorhq.com";
export const NO_AI_KEY = "call_kill_no_ai";
/* Saved per part of the split daily run: parts = AI off, notRead = never
   read (no unpaid lead with a contact), notFull = read but not to the end. */
export type NoAiValue = { at?: string; parts?: Record<string, string[]>; notRead?: Record<string, string[]>; notFull?: Record<string, string[]> };

async function allRows<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

type ExportMsg = { dateAdded?: string; direction?: string; messageType?: string; contactId?: string; body?: string; source?: string; meta?: { marketplace?: { appName?: string } } };
export const exportStats = { requests: 0, ms: 0, retries: 0, failed: 0 };
/* Every read stops at the run's deadline (checked before each page and
   each retry; one page waits at most 20 s), so a run ends in time to save. */
async function getPage(url: string, H: Record<string, string>, deadline: number): Promise<Response | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (Date.now() > deadline) break;
    const t0 = Date.now();
    const r = await fetch(url, { headers: H, cache: "no-store", signal: AbortSignal.timeout(Math.max(1000, Math.min(20_000, deadline - Date.now() + 15_000))) }).catch(() => null);
    exportStats.requests++; exportStats.ms += Date.now() - t0;
    if (r && r.ok) return r;
    // Busy (429) or a GHL hiccup (5xx / no answer): wait a little and try again.
    if (r && r.status !== 429 && r.status < 500) break;
    exportStats.retries++;
    await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
  }
  exportStats.failed++;
  return null;
}
/* null = not read to the end: a page failed, the answer was not readable,
   time ran out, or the page cap was hit with more pages left. A read that
   is not complete is never used for a number. */
async function exportPages(url: string, H: Record<string, string>, maxPages: number, deadline: number): Promise<ExportMsg[] | null> {
  const out: ExportMsg[] = [];
  let cursor = "";
  for (let p = 0; p < maxPages; p++) {
    if (Date.now() > deadline) return null;
    const r = await getPage(`${url}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, H, deadline);
    if (!r) return null;
    const j = (await r.json().catch(() => null)) as { messages?: ExportMsg[]; nextCursor?: string } | null;
    if (!j || !Array.isArray(j.messages)) return null;
    const ms = j.messages;
    out.push(...ms);
    if (!ms.length || !j.nextCursor) return out;
    cursor = j.nextCursor;
  }
  return null; // page cap hit with more pages left
}

/* Pure: how one called lead ends up. msgs = her texts and calls, oldest
   first. Exported for tests.
   - "closure": her last text closes the chat (stop / not interested / no).
   - "dead": (a) after a call she texted after the AI's last text and the
     AI left it unanswered 2+ hours — "after a call" = after her FIRST call
     in the window, so call → she texts → AI silent → call again → one
     automatic follow-up still counts dead (Max review 12/16); or (b) for
     24+ hours after her last call no AI text and no automatic follow-up.
   - "alive": anything else. ignored = nobody at all wrote after her text. */
export type KillMsg = { t: number; dir: string; isCall: boolean; body: string; ai: boolean; flow: boolean };
export function judgeLead(msgs: KillMsg[], now: number): { kind: "alive" | "dead" | "closure"; ignored: boolean } {
  const calls = msgs.filter((m) => m.isCall && m.dir === "outbound");
  if (!calls.length) return { kind: "alive", ignored: false };
  const firstCall = calls[0].t;
  const lastCall = calls[calls.length - 1].t;
  const texts = msgs.filter((m) => !m.isCall);
  const aiTexts = texts.filter((m) => m.dir === "outbound" && m.ai);
  const lastAi = aiTexts.length ? aiTexts[aiTexts.length - 1].t : 0;
  const inAfterAi = texts.filter((m) => m.dir === "inbound" && m.t > lastAi);
  const lastIn = inAfterAi[inAfterAi.length - 1];
  const herLast = texts.filter((m) => m.dir === "inbound").pop();
  if (herLast && isClosure(herLast.body)) return { kind: "closure", ignored: false };
  if (lastIn && lastIn.t > firstCall && now - lastIn.t > 2 * 3600_000) {
    return { kind: "dead", ignored: !texts.some((m) => m.dir === "outbound" && m.t > lastIn.t) };
  }
  if (!texts.some((m) => m.dir === "outbound" && m.flow && m.t > lastCall) && now - lastCall > 24 * 3600_000) return { kind: "dead", ignored: false };
  return { kind: "alive", ignored: false };
}

/* Pure: sub-accounts NOT read to the end — any of their reads (calls or
   one day of texts) did not finish. Such a studio gets no number this run.
   Exported for tests. */
export function notFullyRead(taskLocs: string[], finishedLocs: string[]): Set<string> {
  const left = new Map<string, number>();
  for (const l of taskLocs) left.set(l, (left.get(l) ?? 0) + 1);
  for (const l of finishedLocs) left.set(l, (left.get(l) ?? 0) - 1);
  return new Set([...left].filter(([, n]) => n > 0).map(([l]) => l));
}

/* Which part of the split daily run a sub-account belongs to. */
export function inPart(loc: string, part: number, of: number): boolean {
  if (of <= 1) return true;
  let h = 0;
  for (const ch of String(loc)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % of === part;
}

export type CallKillRow = { slug: string; owner_key: string; called: number; dead: number; ignored: number; closures: number; qualified: number; window_start: string; computed_at: string };

export async function computeCallKillStats(svc: Svc, deadlineMs = 240_000, opts: { dry?: boolean; onlySlugs?: string[]; part?: number; of?: number } = {}): Promise<{ accounts: number; leadsChecked: number; partial: boolean; fromCallLog: number; fromSheetOnly: number; noAiSeen: string[]; notReadSeen?: string[]; notFullSeen?: string[]; noToken: number; rows?: CallKillRow[] }> {
  const started = Date.now();
  const windowStart = new Date(Date.now() - WINDOW_DAYS * 86400_000);
  const sinceIso = windowStart.toISOString();

  // Called phone numbers from the outgoing-calls sheet (dates are D/M/YYYY).
  const callRows = await allRows<{ data: Record<string, unknown> }>((f, t) => svc.from("outgoing_calls").select("data").range(f, t));
  const calledP10 = new Set<string>();
  for (const r of callRows) {
    const d = r.data ?? {};
    const m = String(d["Date"] ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) continue;
    if (new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) < windowStart) continue;
    const p = String(d["Phone Number"] ?? "").replace(/\D/g, "").slice(-10);
    if (p.length === 10) calledP10.add(p);
  }

  type Lead = { slug: string; full_name: string; phone: string; ghl_contact_id: string | null; location_id: string; ghl_status: string; answers: Record<string, unknown> | null };
  const leads = (await allRows<Lead>((f, t) =>
    svc.from("onebox_leads")
      .select("slug, full_name, phone, ghl_contact_id, location_id, ghl_status, answers")
      .gte("created_at", sinceIso)
      .range(f, t)))
    .filter((l) => !opts.onlySlugs || opts.onlySlugs.includes(l.slug))
    // The daily run is split in parts (one sub-account always in the same part).
    .filter((l) => inPart(l.location_id, opts.part ?? 0, opts.of ?? 1));
  const qualified = leads
    .filter((l) => !(l.answers ?? {}).disqualified)
    .filter((l) => !/test/i.test(l.full_name ?? ""));
  const qualBySlug = new Map<string, { n: number; loc: string }>();
  for (const l of qualified) {
    const q = qualBySlug.get(l.slug) ?? { n: 0, loc: l.location_id };
    q.n++; qualBySlug.set(l.slug, q);
  }
  // Only still-active (unpaid) leads can be victims — a paid lead's AI going
  // quiet is expected, not a kill.
  const active = qualified.filter((l) => l.ghl_status === "created" && l.ghl_contact_id);

  // One token request per sub-account, shared by all its reads (they start together).
  const toks = new Map<string, Promise<string | null>>();
  const tokenFor = (loc: string) => {
    if (!toks.has(loc)) toks.set(loc, Promise.race([
      getAppLocationToken(loc).then((r) => r.token ?? null).catch(() => null),
      new Promise<null>((res) => setTimeout(() => res(null), 20_000)),
    ]));
    return toks.get(loc)!;
  };
  const headers = (t: string) => ({ Authorization: `Bearer ${t}`, Version: "2021-04-15", Accept: "application/json" });

  /* Per sub-account, two reads of GHL's message log for the window: its
     calls and its texts (the export keeps the CloseBot label on every
     text; the per-thread read drops it about half the time). Grouped by
     contact, so no read per lead. */
  const byContact = new Map<string, KillMsg[]>();
  const failedLocs = new Set<string>();
  const noTokenLocs = new Set<string>(); // our app can't read this sub-account: its old row stays
  const aiLocs = new Set<string>(); // sub-accounts where the AI wrote at least one text in the window
  let partial = false;
  const NOW_MS = Date.now();
  const SLICE_MS = 86400_000;
  /* One shared queue of small reads: per sub-account its calls, and its
     texts one day at a time. A busy studio has thousands of texts; read
     page by page in one go it alone would take minutes. */
  const locs = [...new Set(active.map((l) => l.location_id))];
  type Task = { loc: string; url: string; pages: number };
  const tasks: Task[] = [];
  for (const loc of locs) {
    const base = `${GHL}/conversations/messages/export?locationId=${encodeURIComponent(loc)}&limit=100`;
    tasks.push({ loc, url: `${base}&channel=Call&startDate=${encodeURIComponent(sinceIso)}`, pages: 40 });
    for (let from = windowStart.getTime(); from < NOW_MS; from += SLICE_MS) {
      tasks.push({ loc, url: `${base}&channel=SMS&startDate=${encodeURIComponent(new Date(from).toISOString())}&endDate=${encodeURIComponent(new Date(Math.min(from + SLICE_MS, NOW_MS)).toISOString())}`, pages: 30 });
    }
  }
  const readsByLoc = new Map<string, ExportMsg[]>();
  /* A sub-account counts only when EVERY one of its reads (calls + each
     day of texts) finished. Some days read and others not = no number for
     it this run (missing follow-up texts would look like "dead"). */
  const finished: string[] = [];
  const deadline = started + deadlineMs;
  let ti = 0;
  await Promise.all(Array.from({ length: 24 }, async () => {
    while (ti < tasks.length) {
      if (Date.now() > deadline) { partial = true; return; }
      const task = tasks[ti++];
      if (failedLocs.has(task.loc)) continue;
      const t = await tokenFor(task.loc);
      if (!t) { noTokenLocs.add(task.loc); failedLocs.add(task.loc); continue; }
      const got = await exportPages(task.url, headers(t), task.pages, deadline);
      if (!got) { failedLocs.add(task.loc); continue; }
      readsByLoc.set(task.loc, [...(readsByLoc.get(task.loc) ?? []), ...got]);
      finished.push(task.loc);
    }
  }));
  for (const loc of notFullyRead(tasks.map((t) => t.loc), finished)) failedLocs.add(loc);
  for (const [loc, msgsOfLoc] of readsByLoc) {
    if (failedLocs.has(loc)) continue;
    for (const m of msgsOfLoc) {
        if (!m.contactId) continue;
        const tm = Date.parse(String(m.dateAdded));
        if (!Number.isFinite(tm)) continue;
        if (m.meta?.marketplace?.appName === "CloseBot") aiLocs.add(loc);
        const list = byContact.get(m.contactId) ?? [];
        list.push({ t: tm, dir: String(m.direction ?? ""), isCall: String(m.messageType ?? "").includes("CALL"), body: String(m.body ?? ""), ai: m.meta?.marketplace?.appName === "CloseBot",
          // Still in the lead flow = a text from the AI or from the account's automations.
          flow: m.meta?.marketplace?.appName === "CloseBot" || m.source === "workflow" });
        byContact.set(m.contactId, list);
    }
  }

  const { data: sync } = await svc.from("ghl_sync_status").select("location_id, owner_key");
  const ownerByLoc = new Map((sync ?? []).map((s) => [s.location_id as string, String(s.owner_key ?? "")]));

  const acc = new Map<string, { owner_key: string; called: number; dead: number; ignored: number; closures: number }>();
  const bump = (slug: string, loc: string) => {
    const a = acc.get(slug) ?? { owner_key: ownerByLoc.get(loc) ?? "", called: 0, dead: 0, ignored: 0, closures: 0 };
    acc.set(slug, a);
    return a;
  };

  let checked = 0, fromSheetOnly = 0;
  const NOW = Date.now();
  for (const l of active) {
    const msgs = (byContact.get(l.ghl_contact_id as string) ?? []).sort((a, b) => a.t - b.t);
    const calls = msgs.filter((m) => m.isCall && m.dir === "outbound");
    if (!calls.length) {
      // In the old call sheet but no call in GHL's log: can't be judged (as before).
      if (calledP10.has(String(l.phone ?? "").replace(/\D/g, "").slice(-10))) fromSheetOnly++;
      continue;
    }
    checked++;
    const a = bump(l.slug, l.location_id);
    a.called++;
    const v = judgeLead(msgs, NOW);
    if (v.kind === "closure") a.closures++;
    else if (v.kind === "dead") { a.dead++; if (v.ignored) a.ignored++; }
  }
  const fromCallLog = checked;

  const noAiSeen: string[] = [];
  /* Never read: none of her qualified leads is still unpaid with a contact
     (all paid, or no contact id), so her log was not read at all. We know
     nothing about her AI then: "not enough data", never "AI off" (Max 12/16). */
  const readLocs = new Set(locs);
  const notReadSeen: string[] = [];
  /* Read but not to the end (page cap, a failed page, time ran out, no
     token): she keeps her last number, marked "not fully read" (Max 12/16). */
  const notFullSeen = [...qualBySlug.entries()].filter(([, q]) => failedLocs.has(q.loc)).map(([slug]) => slug);
  const rows: CallKillRow[] = [...qualBySlug.entries()]
    // A sub-account whose log could not be read keeps yesterday's row.
    .filter(([, q]) => !failedLocs.has(q.loc))
    .map(([slug, q]) => {
      const a = acc.get(slug) ?? { owner_key: ownerByLoc.get(q.loc) ?? "", called: 0, dead: 0, ignored: 0, closures: 0 };
      if (!readLocs.has(q.loc)) notReadSeen.push(slug);
      // No AI text at all in this sub-account: no AI to kill (AI off / not on CloseBot).
      // Listed even with 0 calls, so the cell says "AI off", not a green 0%.
      else if (!aiLocs.has(q.loc)) { noAiSeen.push(slug); a.dead = 0; a.ignored = 0; }
      return { slug, ...a, qualified: q.n, window_start: windowStart.toISOString().slice(0, 10), computed_at: new Date().toISOString() };
    });
  if ([...failedLocs].some((l) => !noTokenLocs.has(l))) partial = true;
  if (opts.dry) return { accounts: rows.length, leadsChecked: checked, partial, fromCallLog, fromSheetOnly, noAiSeen, notReadSeen, notFullSeen, noToken: noTokenLocs.size, rows };
  if (rows.length) await svc.from("call_kill_stats").upsert(rows, { onConflict: "slug" });
  // Which studios had no AI at all — the Performance cell shows "AI off" for them.
  const { data: prevNoAi } = await svc.from("app_settings").select("value").eq("key", NO_AI_KEY).maybeSingle();
  const prev = (prevNoAi?.value ?? {}) as NoAiValue;
  const parts = { ...(prev.parts ?? {}) };
  const notRead = { ...(prev.notRead ?? {}) };
  const notFull = { ...(prev.notFull ?? {}) };
  /* A studio not read this run keeps its old row — and its old "AI off"
     mark, so an AI-off studio never turns into a green 0% on a failed read. */
  const keptSlugs = new Set([...qualBySlug.entries()].filter(([, q]) => failedLocs.has(q.loc)).map(([slug]) => slug));
  const wasNoAi = new Set(Object.values(parts).flat());
  const carried = [...keptSlugs].filter((s) => wasNoAi.has(s));
  if ((opts.of ?? 1) <= 1) for (const m of [parts, notRead, notFull]) for (const k of Object.keys(m)) delete m[k];
  const P = String(opts.part ?? 0);
  parts[P] = [...new Set([...noAiSeen, ...carried])];
  notRead[P] = notReadSeen;
  notFull[P] = notFullSeen;
  await svc.from("app_settings").upsert({ key: NO_AI_KEY, value: { at: new Date().toISOString(), parts, notRead, notFull } satisfies NoAiValue, updated_at: new Date().toISOString() });
  /* An account that no longer has leads in the window must drop off: rows
     not refreshed by any part for 2 days are removed (split run safe).
     A studio that is still there but not fully read keeps her last number
     (marked) instead of vanishing (Max 12/16). */
  const keep = [...new Set(Object.values(notFull).flat())];
  if (!partial) {
    let del = svc.from("call_kill_stats").delete().lt("computed_at", new Date(Date.now() - 48 * 3600_000).toISOString());
    if (keep.length) del = del.not("slug", "in", `(${keep.map((k) => `"${k.replace(/"/g, "")}"`).join(",")})`);
    await del;
  }
  return { accounts: rows.length, leadsChecked: checked, partial, fromCallLog, fromSheetOnly, noAiSeen, notReadSeen, notFullSeen, noToken: noTokenLocs.size };
}
