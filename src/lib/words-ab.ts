import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { BOOKED_RX, COMP_AB_LOCATIONS_KEY, CONFIRMED_RX, PAID_TAG } from "@/lib/compliment-ab";
import { SNAPSHOT_KEY, type CbSnapshot } from "@/lib/closebot-coverage";
import { botKindOf, DEMO_LOCATION } from "@/lib/knowledge-box";

type Svc = ReturnType<typeof createServiceClient>;

/* AI sales words A/B test (owner, 12/03/2026). Half of NEW slay leads get
   "special offer / complimentary / investment" (B), the other half keep
   today's words "promo / free / price" (A).

   The slay CloseBot flow splits a new chat on the lead's phone (last digit
   0-4 = B, else A; no phone = A) and tags her contact words-b / words-a.
   Only chats that start after the publish pass the switch, so leads who were
   mid-chat at the publish carry no tag and are not in the test.

   The group is the tag itself: every hour /api/cron/words-ab lists each slay
   studio's words-a / words-b contacts in GHL (read only) and keeps one row
   per lead in words_ab_results. The phone's last digit is kept next to it as
   a split check (a tag that doesn't match the digit means the switch broke).

   Start: the moment the slay version went live (T0) is kept in app_settings
   `words_ab_start` ({ at: ISO }), set by hand right after the CloseBot
   publish. Until it exists the cron does nothing and the card stays hidden.

   When she joined: the tag carries no date. The switch runs when her new
   chat starts, which is her text back, so the row's `entered_at` is her
   first text at or after the last full read of her studio (minus 2 hours for
   GHL's search delay), capped at the moment we first saw the tag (`seen_at`,
   the fallback). Using the first sighting alone would miss a lead who paid
   in the hour between the tag and the next read.

   Paid = a REAL payment, same rule as the photo-compliment test (owner,
   11/17/2026, PR #1301): the "has been confirmed" text inside 8 days of
   joining AND the "fanbasis buyer" tag on the lead. The text alone is not
   proof (an artist who confirms a booking by hand sends it too), and the tag
   alone carries no date. Those hand-confirmed leads count as Booked only.
   A payment from before she joined (paid on the page, texted later) is not
   counted: the words could not have moved it.

   The main number counts a lead only once she is 8 days old, so every lead
   has had the same time to pay. Leads with no phone are left out (they can
   only ever land in A). */

export const WORDS_AB_START_KEY = "words_ab_start"; // { at: ISO } — when the slay version with the split went live (T0)
const CURSOR_KEY = "words_ab_cursor"; // { at: { [locationId]: ISO } } — start of the last run that read the studio's whole tag list
export const WORDS_TAG_A = "words-a";
export const WORDS_TAG_B = "words-b";
const OFFER_TAG = "offer made"; // the AI sent the promo text (kept for a later side number)
const TEST_TAG = "claude-test";
export const WORDS_WINDOW_MS = 8 * 86400_000;
const LAG_MS = 2 * 3600_000; // GHL's contact search can trail a tag by a while
const GHL = "https://services.leadconnectorhq.com";

export type WordsArm = "a" | "b" | "both";
export type WordsMsg = { t: number; dir: string; body: string };
type Row = {
  contact_id: string; location_id: string; arm: WordsArm; phone_last: string | null; seen_at: string; entered_at: string;
  offer_made: boolean; booked: boolean; paid: boolean; confirmed_at: string | null; checked_at: string; final: boolean;
};

/** The side the CloseBot switch should pick for this phone digit (null = no phone, no check). */
export function wordsExpected(phoneLast: string | null | undefined): "a" | "b" | null {
  if (!phoneLast || !/^\d$/.test(phoneLast)) return null;
  return /[0-4]/.test(phoneLast) ? "b" : "a";
}

/** The side her tags put her on (both tags = the switch ran twice with different answers). */
export function wordsArm(tags: string[]): WordsArm | null {
  const a = tags.includes(WORDS_TAG_A), b = tags.includes(WORDS_TAG_B);
  return a && b ? "both" : b ? "b" : a ? "a" : null;
}

/** When she joined the test: her first text in [lowerMs, seenMs], else the first sighting. */
export function wordsEnteredAt(msgs: WordsMsg[], lowerMs: number, seenMs: number): number {
  let first = Infinity;
  for (const m of msgs) if (m.dir === "inbound" && m.t >= lowerMs && m.t <= seenMs && m.t < first) first = m.t;
  return Number.isFinite(first) ? first : seenMs;
}

/** Booked / paid inside the 8 days after she joined (paid = confirmation text AND the paid tag). */
export function wordsOutcome(msgs: WordsMsg[], enteredMs: number, tags: string[]): { booked: boolean; paid: boolean; confirmedAt: number | null } {
  const after = msgs.filter((m) => m.dir === "outbound" && m.t >= enteredMs && m.t < enteredMs + WORDS_WINDOW_MS).sort((x, y) => x.t - y.t);
  const confirmed = after.find((m) => CONFIRMED_RX.test(m.body));
  return {
    booked: !!confirmed || after.some((m) => BOOKED_RX.test(m.body)),
    paid: !!confirmed && tags.includes(PAID_TAG),
    confirmedAt: confirmed ? confirmed.t : null,
  };
}

/** When the test went live (null = not started: no key, or not a full time with a zone). Throws on a failed read. */
export async function wordsAbStart(svc: Svc): Promise<string | null> {
  const { data, error } = await svc.from("app_settings").select("value").eq("key", WORDS_AB_START_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const at = (data?.value as { at?: string } | null)?.at;
  return at && /(Z|[+-]\d{2}:?\d{2})$/.test(at) && Number.isFinite(Date.parse(at)) ? at : null;
}

/** Every studio on the slay flow: the daily CloseBot list, plus the compliment test's saved list (Demo left out). */
export async function wordsAbLocations(svc: Svc): Promise<string[]> {
  const { data, error } = await svc.from("app_settings").select("key, value").in("key", [SNAPSHOT_KEY, COMP_AB_LOCATIONS_KEY]);
  if (error) throw new Error(error.message);
  const out = new Set<string>();
  const snap = data?.find((r) => r.key === SNAPSHOT_KEY)?.value as CbSnapshot | undefined;
  for (const s of snap?.sources ?? []) if (s?.k && (s.f ?? []).some((f) => botKindOf(f.a) === "slay")) out.add(s.k);
  const saved = (data?.find((r) => r.key === COMP_AB_LOCATIONS_KEY)?.value as { locations?: string[] } | undefined)?.locations ?? [];
  for (const l of saved) if (l) out.add(l);
  out.delete(DEMO_LOCATION);
  return [...out];
}

async function allRows<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

type G = { ok: boolean; status: number; json: Record<string, unknown> | null };
/* Read only. The contact search is a POST but changes nothing, so it is retried like a GET. */
async function ghl(tok: string, path: string, opt: { body?: unknown; version?: string } = {}): Promise<G> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${GHL}${path}`, {
        method: opt.body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${tok}`, Version: opt.version ?? "2021-04-15", Accept: "application/json", ...(opt.body ? { "Content-Type": "application/json" } : {}) },
        body: opt.body ? JSON.stringify(opt.body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      if (r.status === 429 || r.status >= 500) {
        if (i === 2) return { ok: false, status: r.status, json: null };
        const after = Number(r.headers.get("retry-after"));
        await new Promise((z) => setTimeout(z, Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : 2000 * (i + 1)));
        continue;
      }
      if (!r.ok) return { ok: false, status: r.status, json: null };
      return { ok: true, status: r.status, json: (await r.json()) as Record<string, unknown> };
    } catch {
      if (i === 2) return { ok: false, status: 0, json: null };
      await new Promise((z) => setTimeout(z, 2000 * (i + 1)));
    }
  }
  return { ok: false, status: 0, json: null };
}

/** Every contact in the studio carrying this tag (null = could not read the whole list). */
async function taggedContacts(tok: string, loc: string, tag: string): Promise<string[] | null> {
  const ids: string[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await ghl(tok, "/contacts/search", {
      version: "2021-07-28",
      body: { locationId: loc, page, pageLimit: 100, filters: [{ field: "tags", operator: "eq", value: tag }] },
    });
    if (!r.ok) return null;
    const cs = ((r.json?.contacts ?? []) as { id?: string }[]);
    for (const c of cs) if (c.id) ids.push(String(c.id));
    if (cs.length < 100) return ids;
  }
  return null; // over 2,000: read as unreadable rather than cut short
}

/** Her messages on every conversation (newest 100 of each, up to 3), oldest first. Null = could not read. */
async function readThread(tok: string, loc: string, contactId: string): Promise<WordsMsg[] | null> {
  const s = await ghl(tok, `/conversations/search?locationId=${encodeURIComponent(loc)}&contactId=${encodeURIComponent(contactId)}`);
  if (!s.ok) return null;
  const out: WordsMsg[] = [];
  for (const cv of ((s.json?.conversations ?? []) as { id?: string }[]).slice(0, 3)) {
    if (!cv.id) continue;
    const m = await ghl(tok, `/conversations/${encodeURIComponent(cv.id)}/messages?limit=100`);
    if (!m.ok) return null;
    for (const x of ((m.json?.messages as { messages?: Record<string, unknown>[] } | undefined)?.messages ?? [])) {
      if (/ACTIVITY/i.test(String(x.messageType ?? ""))) continue;
      const t = Date.parse(String(x.dateAdded ?? ""));
      if (Number.isFinite(t)) out.push({ t, dir: String(x.direction ?? "").toLowerCase(), body: String(x.body ?? "") });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

export async function checkWords(svc: Svc, deadlineMs = 250_000) {
  const started = Date.now();
  const startAt = await wordsAbStart(svc);
  if (!startAt) return { skipped: `not started (no app_settings ${WORDS_AB_START_KEY})` };
  const startMs = Date.parse(startAt);
  if (started < startMs) return { skipped: "not started yet" };
  const locations = await wordsAbLocations(svc);
  const { data: cur, error: curErr } = await svc.from("app_settings").select("value").eq("key", CURSOR_KEY).maybeSingle();
  if (curErr) throw new Error(curErr.message);
  const cursor: Record<string, string> = { ...((cur?.value as { at?: Record<string, string> } | null)?.at ?? {}) };
  /* The earliest a tag we have not seen yet can be from: the last full read
     of that studio, less GHL's search delay (never before the start). */
  const lowerFor = (loc: string) => {
    const last = Date.parse(cursor[loc] ?? "");
    return Math.max(startMs, Number.isFinite(last) ? last - LAG_MS : startMs);
  };

  const known = new Map<string, Row>();
  for (const r of await allRows<Row>((f, t) => svc.from("words_ab_results")
    .select("contact_id, location_id, arm, phone_last, seen_at, entered_at, offer_made, booked, paid, confirmed_at, checked_at, final").order("contact_id").range(f, t))) known.set(r.contact_id, r);

  const toks = new Map<string, string | null>();
  const tokenFor = async (loc: string) => {
    if (!toks.has(loc)) toks.set(loc, (await getAppLocationToken(loc).catch(() => ({ token: undefined }))).token ?? null);
    return toks.get(loc) ?? null;
  };

  type Todo = { loc: string; contact: string; prev?: Row; seenMs: number; lowerMs: number };
  let partial = false;

  // 1) New leads: each studio's whole words-a / words-b list, minus the ones we have.
  const fresh: Todo[] = [];
  const freshIds = new Set<string>();
  const readOk = new Set<string>(); // studios whose two lists were read in full
  let scanFailed = 0;
  let li = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (li < locations.length) {
      if (Date.now() - started > deadlineMs * 0.4) { partial = true; return; }
      const loc = locations[li++];
      try {
        const tok = await tokenFor(loc);
        if (!tok) { scanFailed++; continue; }
        const lists = [await taggedContacts(tok, loc, WORDS_TAG_A), await taggedContacts(tok, loc, WORDS_TAG_B)];
        if (lists.some((l) => l === null)) { scanFailed++; continue; }
        readOk.add(loc);
        for (const id of lists.flat() as string[]) {
          if (known.has(id) || freshIds.has(id)) continue;
          freshIds.add(id);
          fresh.push({ loc, contact: id, seenMs: Date.now(), lowerMs: lowerFor(loc) });
        }
      } catch (e) {
        scanFailed++;
        console.error("[words-ab] list failed:", e instanceof Error ? e.message : e);
      }
    }
  }));

  // 2) Saved leads still inside their 8 days: re-read at 2 h, 8 h, then daily gaps, and once right after the 8 days.
  const now = Date.now();
  const recheck: Todo[] = [];
  for (const r of known.values()) {
    if (r.final) continue;
    const entered = Date.parse(r.entered_at), lastRead = Date.parse(r.checked_at);
    const age = now - entered;
    const gap = age < 86400_000 ? 2 * 3600_000 : age < 3 * 86400_000 ? 8 * 3600_000 : 24 * 3600_000;
    const windowJustEnded = now >= entered + WORDS_WINDOW_MS && lastRead < entered + WORDS_WINDOW_MS;
    if (now - lastRead >= gap || windowJustEnded) recheck.push({ loc: r.location_id, contact: r.contact_id, prev: r, seenMs: Date.parse(r.seen_at), lowerMs: startMs });
  }
  const items = [...fresh, ...recheck];
  const pendingLocs = new Set(fresh.map((x) => x.loc)); // a studio's read only counts once its new leads are saved
  const doneFresh = new Map<string, number>();
  const freshPerLoc = new Map<string, number>();
  for (const x of fresh) freshPerLoc.set(x.loc, (freshPerLoc.get(x.loc) ?? 0) + 1);
  const freshDone = (loc: string) => {
    doneFresh.set(loc, (doneFresh.get(loc) ?? 0) + 1);
    if (doneFresh.get(loc) === freshPerLoc.get(loc)) pendingLocs.delete(loc);
  };

  let checked = 0, saved = 0, failed = 0, skipped = 0;
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < items.length) {
      if (Date.now() - started > deadlineMs) { partial = true; return; }
      const it = items[i++];
      const prev = it.prev;
      /* A failed read is no verdict: the row stays open and is tried again,
         and is only closed unread two days past the 8 days (a deleted
         contact would otherwise loop forever). */
      const touch = async () => {
        if (!prev) return;
        const giveUp = now - Date.parse(prev.entered_at) > WORDS_WINDOW_MS + 2 * 86400_000;
        await svc.from("words_ab_results").update({ checked_at: new Date().toISOString(), ...(giveUp ? { final: true } : {}) }).eq("contact_id", it.contact);
      };
      try {
        const tok = await tokenFor(it.loc);
        if (!tok) { await touch(); continue; }
        const cr = await ghl(tok, `/contacts/${encodeURIComponent(it.contact)}`, { version: "2021-07-28" });
        if (!cr.ok) {
          // Gone (deleted or merged) right after the list: nothing to save, and it must not hold up the studio's read.
          if (!prev && [400, 404, 422].includes(cr.status)) { skipped++; freshDone(it.loc); continue; }
          await touch();
          continue;
        }
        const c = (cr.json?.contact ?? {}) as { phone?: string; tags?: string[] };
        const tags = (c.tags ?? []).map((t) => String(t).toLowerCase());
        if (!prev && (tags.includes(TEST_TAG) || !wordsArm(tags))) { skipped++; freshDone(it.loc); continue; }
        const msgs = await readThread(tok, it.loc, it.contact);
        if (!msgs) { await touch(); continue; }
        checked++;
        const digits = String(c.phone ?? "").replace(/\D/g, "");
        const phoneLast = prev?.phone_last ?? (digits ? digits.slice(-1) : null);
        const enteredMs = prev ? Date.parse(prev.entered_at) : wordsEnteredAt(msgs, it.lowerMs, it.seenMs);
        const out = wordsOutcome(msgs, enteredMs, tags);
        // Once seen, booked / paid stay: a thread past 100 messages may hide the confirmation later.
        const paid = (prev?.paid ?? false) || out.paid;
        const booked = (prev?.booked ?? false) || out.booked || paid;
        const row = {
          contact_id: it.contact, location_id: it.loc,
          arm: wordsArm(tags) ?? prev!.arm, // a tag removed later keeps the side she had
          phone_last: phoneLast,
          seen_at: prev?.seen_at ?? new Date(it.seenMs).toISOString(),
          entered_at: new Date(enteredMs).toISOString(),
          offer_made: (prev?.offer_made ?? false) || tags.includes(OFFER_TAG),
          booked, paid,
          confirmed_at: prev?.confirmed_at ?? (out.confirmedAt !== null ? new Date(out.confirmedAt).toISOString() : null),
          checked_at: new Date().toISOString(),
          final: paid || now - enteredMs > WORDS_WINDOW_MS,
        };
        const { error } = await svc.from("words_ab_results").upsert(row);
        if (error) { failed++; console.error("[words-ab] save failed:", error.message); continue; }
        saved++;
        if (!prev) freshDone(it.loc);
      } catch (e) {
        failed++;
        console.error("[words-ab] check failed:", e instanceof Error ? e.message : e);
      }
    }
  }));

  /* A studio's read counts only when both lists came back in full AND every
     new lead from it was saved: otherwise the next run must still look back
     far enough to find her first text. */
  let moved = 0;
  for (const loc of readOk) if (!pendingLocs.has(loc)) { cursor[loc] = new Date(started).toISOString(); moved++; }
  if (moved) await svc.from("app_settings").upsert({ key: CURSOR_KEY, value: { at: cursor } });
  return { since: startAt, locations: locations.length, listFailed: scanFailed, fresh: fresh.length, rechecks: recheck.length, checked, saved, skipped, failed, partial };
}

export type WordsSide = { leads: number; mature: number; booked: number; paid: number; paidSoFar: number };
export type WordsSummary = {
  since: string; a: WordsSide; b: WordsSide; studios: number;
  checked: number; wrong: number; noPhone: number;
  gap: { diff: number; lo: number; hi: number } | null;
};

/** The Funnels-tab card's numbers (null = the test has not started). */
export async function wordsAbSummary(svc: Svc): Promise<WordsSummary | null> {
  const since = await wordsAbStart(svc);
  if (!since) return null;
  const startMs = Date.parse(since);
  const rows = (await allRows<Pick<Row, "location_id" | "arm" | "phone_last" | "entered_at" | "booked" | "paid">>((f, t) => svc.from("words_ab_results")
    .select("location_id, arm, phone_last, entered_at, booked, paid").order("contact_id").range(f, t)))
    .filter((r) => Date.parse(r.entered_at) >= startMs);
  const now = Date.now();
  // Only leads with a phone digit count: a lead with no phone can only ever land in A.
  const withPhone = rows.filter((r) => wordsExpected(r.phone_last));
  const side = (arm: "a" | "b"): WordsSide => {
    const r = withPhone.filter((x) => x.arm === arm);
    const m = r.filter((x) => now - Date.parse(x.entered_at) >= WORDS_WINDOW_MS);
    return { leads: r.length, mature: m.length, booked: m.filter((x) => x.booked).length, paid: m.filter((x) => x.paid).length, paidSoFar: r.filter((x) => x.paid).length };
  };
  const a = side("a"), b = side("b");
  /* Gap in deposit % (B minus A) with a 95% range, once each side has 30
     leads that are 8+ days old (fewer reads as noise). */
  let gap: WordsSummary["gap"] = null;
  if (a.mature >= 30 && b.mature >= 30) {
    const pa = a.paid / a.mature, pb = b.paid / b.mature;
    const se = Math.sqrt((pa * (1 - pa)) / a.mature + (pb * (1 - pb)) / b.mature);
    const r1 = (v: number) => Math.round(v * 1000) / 10;
    gap = { diff: r1(pb - pa), lo: r1(pb - pa - 1.96 * se), hi: r1(pb - pa + 1.96 * se) };
  }
  return {
    since, a, b,
    studios: new Set(rows.map((r) => r.location_id)).size,
    checked: withPhone.length,
    wrong: withPhone.filter((x) => x.arm !== wordsExpected(x.phone_last)).length,
    noPhone: rows.length - withPhone.length,
    gap,
  };
}
