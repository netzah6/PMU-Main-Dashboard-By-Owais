import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { paidByPick, readContact } from "@/lib/pick-email";
import { CLIENTS_KEY, type CbClients } from "@/lib/closebot-coverage";

type Svc = ReturnType<typeof createServiceClient>;

/* "Time reply" test (owner, 12/06/2026). A new lead who picked a time and
   then answers the survey's first text ("Is this Jessica?" → "Yes") gets,
   on HALF of the leads, one fixed text that names the time she picked and
   carries her own pay link — in place of "what made you reach out?". The
   other half keeps today's reply. The text itself is sent by the studio's
   GHL survey (a check in front of the reply step), never by this code.

   This code only does the bookkeeping around it:
   - at her FIRST pick it flips a coin on her phone and puts one tag on her
     contact: "time-reply-new" (gets the new text) or "time-reply-same";
   - 60 minutes after that pick it puts "time-reply-done" on her, which
     closes the window in the survey's check (the pick-time text to quiet
     pickers goes out from 60 minutes on — the two never overlap);
   - later it reads her thread once (did she answer inside the window, did
     the new text go out) so both sides can be compared.

   Tag names must NOT end in -a / -b: the main AI's prompt reads tags and
   looks for "words-b". Ships OFF (app_settings "time_reply"). Switching it
   off stops new coin tags; open windows are still closed. The survey check
   can stay: without "time-reply-new" everyone gets today's reply. */

export const TIME_REPLY_KEY = "time_reply";
export const TAG_NEW = "time-reply-new", TAG_SAME = "time-reply-same", TAG_DONE = "time-reply-done";
const TABLE = "time_reply_people";
const GHL = "https://services.leadconnectorhq.com";
export const WINDOW_MS = 60 * 60_000;      // only answers in the first hour after the pick get the new text
const CB_FRESH_MS = 3 * 86400_000;         // the daily CloseBot check must be this fresh (same as the pick-time text)
const READ_AFTER_MS = 10 * 60_000;         // read her thread this long after the window closed
const MATURE_MS = 7 * 86400_000;
const MAX_CLOSE_TRIES = 30;
/* Never part of any fleet change: Yeni (owner, 11/22/2026, kept 12/06/2026).
   Alluring PMU was on this list too until the owner lifted it on 12/06/2026. */
/* Owner 01/01/2027 (INBOX 460): "end the time reply test and keep the old
   reply". The switch went off at this moment (app_settings time_reply,
   enabled false); the Funnels card moves to the Ended box and the alarm in
   lib/time-reply-end-alert watches that no lead still gets the new text. */
export const TIME_REPLY_END = "2027-01-01T20:11:29Z";

export const NEVER_LOCATIONS = new Set(["bfrgIDvy4mFHwaQ2TOOq"]);

export type TimeReplyArm = "new" | "same";
export type TimeReplySettings = { enabled: boolean; startAt: string | null; studios: string[]; testStudios?: string[]; updatedBy?: string | null };
const DEFAULTS: TimeReplySettings = { enabled: false, startAt: null, studios: [] };

const isMissingTable = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist/i.test(String(e.message ?? "")));
const stamp = () => new Date().toISOString();

function cleanSettings(v: unknown): TimeReplySettings {
  const x = (v ?? {}) as Partial<TimeReplySettings>;
  const list = (a: unknown) => (Array.isArray(a) ? a.map(String).filter((s) => /^[A-Za-z0-9]{8,40}$/.test(s)) : []);
  return { ...DEFAULTS, ...x, enabled: x.enabled === true, startAt: x.startAt ?? null, studios: list(x.studios), testStudios: list(x.testStudios) };
}
export async function getTimeReplySettings(svc: Svc): Promise<TimeReplySettings> {
  const { data } = await svc.from("app_settings").select("value").eq("key", TIME_REPLY_KEY).maybeSingle();
  return cleanSettings(data?.value);
}

/** On → only FIRST picks from this moment get a coin tag. Refuses while the table is missing or no studio is listed. */
export async function setTimeReplyEnabled(svc: Svc, enabled: boolean, by: string): Promise<TimeReplySettings> {
  const prev = await getTimeReplySettings(svc);
  const next: TimeReplySettings = { ...prev, enabled, updatedBy: by };
  if (enabled && !prev.enabled) {
    const probe = await svc.from(TABLE).select("contact_id").limit(1);
    if (isMissingTable(probe.error)) throw new Error("The time_reply_people table isn't created yet (supabase/time-reply.sql) — nothing can be recorded, so it stays off.");
    if (probe.error) throw new Error(probe.error.message);
    if (!prev.studios.length && !(prev.testStudios ?? []).length) throw new Error("No studio is on the list yet — add the studios whose survey has the check first.");
    next.startAt = stamp();
  }
  const { error } = await svc.from("app_settings").upsert({ key: TIME_REPLY_KEY, value: next, updated_by: by, updated_at: stamp() });
  if (error) throw new Error(error.message);
  return next;
}

/** The studios whose survey carries the check. Yeni can never be listed. */
export async function setTimeReplyStudios(svc: Svc, studios: string[], by: string): Promise<TimeReplySettings> {
  const prev = await getTimeReplySettings(svc);
  const next = cleanSettings({ ...prev, studios: [...new Set(studios)].filter((s) => !NEVER_LOCATIONS.has(s)), updatedBy: by });
  const { error } = await svc.from("app_settings").upsert({ key: TIME_REPLY_KEY, value: next, updated_by: by, updated_at: stamp() });
  if (error) throw new Error(error.message);
  return next;
}

/** Same side for every pick of one person; its own salt, unrelated to the other tests' coins. */
export function timeReplyArm(phone: string): TimeReplyArm {
  const last10 = String(phone ?? "").replace(/\D/g, "").slice(-10);
  return createHash("sha256").update(`time-reply-v1:${last10}`).digest()[0] & 1 ? "new" : "same";
}
export const armTag = (arm: TimeReplyArm) => (arm === "new" ? TAG_NEW : TAG_SAME);

/* Her contact already shows an earlier pick or an earlier coin: the page
   re-sends "picked a time" on every open of her pay link, so only a contact
   with neither is a FIRST pick. Pure — the tests cover it. */
export function firstPickBlock(tags: string[]): string | null {
  const t = tags.map((x) => String(x).toLowerCase());
  if (t.includes(TAG_NEW) || t.includes(TAG_SAME) || t.includes(TAG_DONE)) return "already_in";
  if (t.includes("onebox-picked-time")) return "picked_before";
  return null;
}

/* Is this studio in the test right now? Pure. `cb` = the daily CloseBot
   check; test studios (the Demo account) skip the AI rule — they are not on
   the clients list. */
export function studioBlock(s: TimeReplySettings, locationId: string, extras: Record<string, unknown> | null | undefined, cb: CbClients | null, nowMs: number): string | null {
  if (!s.enabled || !s.startAt) return "off";
  if (NEVER_LOCATIONS.has(locationId)) return "never_studio";
  const x = extras ?? {};
  if (x.template === "b2b") return "b2b";
  if (x.freeBooking) return "free_booking";
  if (x.formOnly) return "form_only";
  if ((s.testStudios ?? []).includes(locationId)) return null;
  if (!s.studios.includes(locationId)) return "not_on_list";
  const fresh = !!cb?.at && nowMs - Date.parse(cb.at) < CB_FRESH_MS;
  if (!fresh) return "ai_check_old";
  if (!(cb?.clients ?? []).some((r) => r.loc === locationId && r.s === "on")) return "ai_not_on";
  return null;
}

/* Called by the funnel the moment she picks a time, BEFORE "onebox-picked-time"
   goes on her contact. Answers the coin tag to add with it, or null (not in
   the test). Never throws; any doubt = null, so she keeps today's reply. */
export async function timeReplyAtPick(svc: Svc, o: {
  slug: string; locationId: string; contactId: string; phone: string; leadId?: number | null;
  extras: Record<string, unknown> | null | undefined; token: string; disqualified?: boolean;
}): Promise<string | null> {
  try {
    if (o.disqualified || !o.contactId || !o.phone) return null;
    const { data: rows } = await svc.from("app_settings").select("key, value").in("key", [TIME_REPLY_KEY, CLIENTS_KEY]);
    const get = (k: string) => (rows ?? []).find((r) => r.key === k)?.value ?? null;
    const settings = cleanSettings(get(TIME_REPLY_KEY));
    const now = Date.now();
    if (studioBlock(settings, o.locationId, o.extras, get(CLIENTS_KEY) as CbClients | null, now)) return null;
    const cr = await readContact(o.token, o.contactId);
    if (cr.kind !== "ok") return null;
    if (firstPickBlock(((cr.c.tags as string[] | undefined) ?? []))) return null;
    const arm = timeReplyArm(o.phone);
    const at = new Date(now);
    // The row is the claim: a second request for the same contact (double tap, re-pick) finds it and adds nothing.
    const { error } = await svc.from(TABLE).insert({
      contact_id: o.contactId, location_id: o.locationId, slug: o.slug, lead_id: o.leadId ?? null, phone: o.phone, arm,
      picked_at: at.toISOString(), close_at: new Date(now + WINDOW_MS).toISOString(),
    });
    if (error) return null;
    return armTag(arm);
  } catch {
    return null;
  }
}

async function addDone(tok: string, contactId: string): Promise<{ ok: boolean; gone?: boolean; why?: string }> {
  try {
    const r = await fetch(`${GHL}/contacts/${encodeURIComponent(contactId)}/tags`, {
      method: "POST", headers: { Authorization: `Bearer ${tok}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tags: [TAG_DONE] }), signal: AbortSignal.timeout(15_000),
    });
    if (r.status === 404 || r.status === 400) return { ok: false, gone: true };
    return r.ok ? { ok: true } : { ok: false, why: `tag HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) };
  }
}

/* Her window is over early — she paid, or the pick-time text is about to be
   decided for her. Puts "time-reply-done" on, only for people this test
   tagged and whose window is still open. Never throws. A miss here is
   caught by the closing run below. */
export async function closeTimeReply(svc: Svc, contactId: string, by: "paid" | "heal" | "pick_sms", tok?: string | null): Promise<void> {
  try {
    if (!contactId) return;
    const { data, error } = await svc.from(TABLE).select("contact_id, location_id, closed_at").eq("contact_id", contactId).maybeSingle();
    if (error || !data || data.closed_at) return;
    const token = tok ?? (await getAppLocationToken(data.location_id as string)).token;
    if (!token) return;
    const r = await addDone(token, contactId);
    if (!r.ok) return;
    await svc.from(TABLE).update({ closed_at: stamp(), closed_by: by, updated_at: stamp() }).eq("contact_id", contactId).is("closed_at", null);
  } catch {
    /* bookkeeping only */
  }
}

// ─── The closing run (every few minutes; runs whether the switch is on or off) ──
type Person = {
  contact_id: string; location_id: string; slug: string; phone: string | null; arm: TimeReplyArm; picked_at: string; close_at: string;
  closed_at: string | null; closed_by: string | null; close_tries: number; read_at: string | null; first_reply_at: string | null;
  in_window: boolean | null; got_new_text: boolean | null; clicked_at: string | null; error: string | null; updated_at: string;
};
const COLS = "contact_id, location_id, slug, phone, arm, picked_at, close_at, closed_at, closed_by, close_tries, read_at, first_reply_at, in_window, got_new_text, clicked_at, error, updated_at";

export type TimeReplyRun = { tableMissing?: boolean; closed: number; closeFailed: number; read: number; readFailed: number; errors: string[]; partial: boolean };

type Msg = { direction: string; body: string; at: number; type: string };
/** Her messages on every conversation since `sinceMs` (GHL's own lines left out). Null = can't read. */
async function threadSince(tok: string, locationId: string, contactId: string, sinceMs: number): Promise<Msg[] | null> {
  const H = { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" };
  try {
    const sr = await fetch(`${GHL}/conversations/search?locationId=${encodeURIComponent(locationId)}&contactId=${encodeURIComponent(contactId)}`, { headers: H, signal: AbortSignal.timeout(15_000) });
    if (!sr.ok) return null;
    const convs = ((await sr.json()) as { conversations?: { id?: string }[] }).conversations ?? [];
    const out: Msg[] = [];
    for (const cv of convs.slice(0, 5)) {
      if (!cv.id) continue;
      let last = "";
      for (let page = 0; page < 5; page++) {
        const mr = await fetch(`${GHL}/conversations/${encodeURIComponent(cv.id)}/messages?limit=100${last ? `&lastMessageId=${encodeURIComponent(last)}` : ""}`, { headers: H, signal: AbortSignal.timeout(15_000) });
        if (!mr.ok) return null;
        const box = ((await mr.json()) as { messages?: { messages?: Record<string, unknown>[]; nextPage?: boolean; lastMessageId?: string } }).messages;
        const msgs = box?.messages ?? [];
        let oldest = Infinity;
        for (const m of msgs) {
          const at = Date.parse(String(m.dateAdded ?? ""));
          if (Number.isFinite(at)) oldest = Math.min(oldest, at);
          const type = String(m.messageType ?? "");
          if (/ACTIVITY/i.test(type) || !(at >= sinceMs)) continue;
          out.push({ direction: String(m.direction ?? "").toLowerCase(), body: String(m.body ?? ""), at, type });
        }
        if (!msgs.length || !box?.nextPage || !box.lastMessageId || oldest < sinceMs) break;
        last = box.lastMessageId;
      }
    }
    return out.sort((a, b) => a.at - b.at);
  } catch {
    return null;
  }
}

/* What her thread says about the window. Pure — the tests cover it.
   firstReplyAt = her first incoming message after the pick (texts and chat
   apps; calls and emails don't answer the survey's text). GHL's clock and
   ours differ by up to a minute, so the pick gets a minute of slack. */
export const NEW_TEXT_MARK = "/confirm?via=reply";
export function readWindow(msgs: Msg[], pickedMs: number, closeMs: number): { firstReplyAt: number | null; inWindow: boolean; gotNewText: boolean; newTextAt: number | null } {
  const mine = msgs.filter((m) => m.at >= pickedMs - 60_000).sort((a, b) => a.at - b.at);
  const first = mine.find((m) => m.direction === "inbound" && !/CALL|EMAIL/i.test(m.type));
  const sent = mine.find((m) => m.direction === "outbound" && m.body.includes(NEW_TEXT_MARK));
  return {
    firstReplyAt: first?.at ?? null, inWindow: !!first && first.at < closeMs,
    gotNewText: !!sent, newTextAt: sent?.at ?? null,
  };
}

export async function runTimeReply(svc: Svc, opts: { now?: Date; budgetMs?: number; closeLimit?: number; readLimit?: number } = {}): Promise<TimeReplyRun> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 45_000;
  const now = opts.now ?? new Date();
  const res: TimeReplyRun = { closed: 0, closeFailed: 0, read: 0, readFailed: 0, errors: [], partial: false };
  const toks = new Map<string, string | null>();
  const tokenFor = async (loc: string) => {
    if (!toks.has(loc)) toks.set(loc, (await getAppLocationToken(loc)).token ?? null);
    return toks.get(loc) ?? null;
  };

  // 1. Close every window that is over: "time-reply-done" on, read back, retried until it sticks.
  const due = await svc.from(TABLE).select(COLS).is("closed_at", null).lte("close_at", now.toISOString()).lt("close_tries", MAX_CLOSE_TRIES).order("close_at").limit(opts.closeLimit ?? 60);
  if (isMissingTable(due.error)) return { ...res, tableMissing: true };
  if (due.error) throw new Error(due.error.message);
  for (const p of (due.data ?? []) as Person[]) {
    if (Date.now() - started > budget) { res.partial = true; break; }
    const fail = async (why: string) => {
      res.closeFailed++; res.errors.push(`${p.slug}: ${why}`);
      await svc.from(TABLE).update({ close_tries: p.close_tries + 1, error: why.slice(0, 300), updated_at: stamp() }).eq("contact_id", p.contact_id);
    };
    try {
      const tok = await tokenFor(p.location_id);
      if (!tok) { await fail("no GHL token for the sub-account"); continue; }
      const r = await addDone(tok, p.contact_id);
      if (r.gone) {
        await svc.from(TABLE).update({ closed_at: stamp(), closed_by: "gone", updated_at: stamp() }).eq("contact_id", p.contact_id);
        res.closed++; continue;
      }
      if (!r.ok) { await fail(r.why ?? "tag not added"); continue; }
      const back = await readContact(tok, p.contact_id);
      const has = back.kind === "ok" && ((back.c.tags as string[] | undefined) ?? []).map((t) => String(t).toLowerCase()).includes(TAG_DONE);
      if (!has) { await fail(back.kind === "ok" ? "the done tag did not show on the read-back" : "couldn't read her contact back"); continue; }
      await svc.from(TABLE).update({ closed_at: stamp(), closed_by: "window", error: null, updated_at: stamp() }).eq("contact_id", p.contact_id).is("closed_at", null);
      res.closed++;
    } catch (e) {
      await fail(e instanceof Error ? e.message : String(e)).catch(() => {});
    }
  }

  // 2. Read each closed window once: did she answer inside it, did the new text go out.
  const toRead = await svc.from(TABLE).select(COLS).is("read_at", null).lte("close_at", new Date(now.getTime() - READ_AFTER_MS).toISOString()).order("close_at").limit(opts.readLimit ?? 30);
  if (toRead.error) throw new Error(toRead.error.message);
  for (const p of (toRead.data ?? []) as Person[]) {
    if (Date.now() - started > budget) { res.partial = true; break; }
    try {
      const tok = await tokenFor(p.location_id);
      const pickedMs = Date.parse(p.picked_at);
      const msgs = tok ? await threadSince(tok, p.location_id, p.contact_id, pickedMs - 60_000) : null;
      if (!msgs) {
        res.readFailed++;
        // A thread that can't be read for 3 days is given up (marked read, nothing known).
        if (now.getTime() - Date.parse(p.close_at) > 3 * 86400_000) await svc.from(TABLE).update({ read_at: stamp(), error: "couldn't read her messages", updated_at: stamp() }).eq("contact_id", p.contact_id);
        continue;
      }
      const w = readWindow(msgs, pickedMs, Date.parse(p.close_at));
      await svc.from(TABLE).update({
        read_at: stamp(), first_reply_at: w.firstReplyAt ? new Date(w.firstReplyAt).toISOString() : null, in_window: w.inWindow,
        got_new_text: w.gotNewText, new_text_at: w.newTextAt ? new Date(w.newTextAt).toISOString() : null, updated_at: stamp(),
      }).eq("contact_id", p.contact_id);
      res.read++;
    } catch (e) {
      res.readFailed++; res.errors.push(`${p.slug}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return res;
}

// ─── Readout ────────────────────────────────────────────────────────────────
/* Fair on both sides: the side comes from the coin alone. Counted = she
   answered inside the window and had not paid before that answer. Paid = a
   deposit within 7 days of that answer. "New text went out" is shown per
   side so a broken check shows up at once (the same side must be near 0). */
export type TimeReplySide = {
  tagged: number; open: number; read: number; answered: number; counted: number; paid: number;
  matured: { counted: number; paid: number }; gotNewText: number; clicked: number; paidPct: number | null;
};
export type TimeReplySummary = {
  settings: TimeReplySettings; tableMissing: boolean; sides: { new: TimeReplySide; same: TimeReplySide };
  closeStuck: number; lastError: string | null;
};
export function summarize(people: Person[], paidAt: Map<string, number | null>, paidBefore: Set<string>, nowMs: number): { new: TimeReplySide; same: TimeReplySide } {
  const side = (arm: TimeReplyArm): TimeReplySide => {
    const ps = people.filter((p) => p.arm === arm);
    let counted = 0, paid = 0, mCounted = 0, mPaid = 0;
    for (const p of ps) {
      if (!p.in_window || !p.first_reply_at) continue;
      const reply = Date.parse(p.first_reply_at);
      const at = paidAt.get(p.contact_id); // undefined = not paid for this pick; null = paid, time unknown
      if (at === undefined && paidBefore.has(p.contact_id)) continue; // only an earlier visit's deposit
      if (at != null && at <= reply) continue;                        // paid before she answered: nothing left to win
      counted++;
      const won = at === null || (at !== undefined && at <= reply + MATURE_MS);
      if (won) paid++;
      if (nowMs - reply >= MATURE_MS) { mCounted++; if (won) mPaid++; }
    }
    return {
      tagged: ps.length, open: ps.filter((p) => !p.closed_at).length, read: ps.filter((p) => p.read_at).length,
      answered: ps.filter((p) => p.in_window).length, counted, paid, matured: { counted: mCounted, paid: mPaid },
      gotNewText: ps.filter((p) => p.got_new_text).length, clicked: ps.filter((p) => p.clicked_at).length,
      paidPct: mCounted >= 100 ? Math.round((mPaid / mCounted) * 1000) / 10 : null, // no % on a handful of people
    };
  };
  return { new: side("new"), same: side("same") };
}

export async function timeReplySummary(svc: Svc): Promise<TimeReplySummary> {
  const settings = await getTimeReplySettings(svc);
  const people: Person[] = [];
  let tableMissing = false;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from(TABLE).select(COLS).order("contact_id").range(from, from + 999);
    if (isMissingTable(error)) { tableMissing = true; break; }
    if (error) throw new Error(error.message);
    people.push(...((data ?? []) as Person[]));
    if (!data || data.length < 1000) break;
  }
  const { paidAt, paidBefore } = await paidByPick(svc, people.filter((p) => p.in_window).map((p) => ({ contact_id: p.contact_id, picked_at: p.picked_at })));
  const errs = people.filter((p) => p.error).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return {
    settings, tableMissing, sides: summarize(people, paidAt, paidBefore, Date.now()),
    closeStuck: people.filter((p) => !p.closed_at && Date.parse(p.close_at) < Date.now() - 15 * 60_000).length,
    lastError: errs[0]?.error ?? null,
  };
}
