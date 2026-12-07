import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";

type Svc = ReturnType<typeof createServiceClient>;

/* Photo-compliment A/B test (owner, 11/11/2026). Artists disliked the AI's
   reply to a lead's photo ("Omg you are so beautiful, I can't wait to slay
   your Eyebrows! 😍"), so the slay CloseBot flow (v0.0.245a) now splits on the
   lead's phone: last digit 0-3 gets the NEW line ("Omg I love this!! I can
   already picture your new Eyebrows, you're going to be obsessed 😍"), every
   other lead keeps the OLD one. 0-3 holds two odd and two even digits, so both
   sides carry the same share of the deposit-ask test (odd last digit = B).

   CloseBot has no API, so the AI's actual text in each GHL thread decides the
   side, and the phone's last digit is kept next to it as a split check (a
   wrong side means the CloseBot switch broke). One row per conversation in
   compliment_ab_results, filled hourly by /api/cron/compliment-ab: the first
   compliment after the launch, the lead's first reply within a day (sorted
   happy / put-down by keywords), and whether she was booked or paid within 8
   days. compliment_ab_seen remembers threads already read, so a thread is
   fetched again only once it moves.

   Paid = a REAL payment (owner, 11/17/2026): the "has been confirmed" text
   after the compliment, inside 8 days, AND the "fanbasis buyer" tag on the
   lead — the tag only the payment itself adds (checked live: every tagged
   lead had a succeeded payment on her contact). The text alone is NOT proof,
   and neither is the "deposit collected" tag: an artist who confirms a
   booking by hand (Venmo, Zelle, pay on the day) triggers both with no
   payment. Those leads count as Booked, not Paid; that is the artist's own
   call and fine with the owner. The tag alone is not enough either — it
   carries no date, so a lead who paid on an earlier visit would count; the
   text gives the payment its place in time.

   Round 2 (owner, 11/13/2026): CloseBot's AI can't see the photo (demo test:
   a banana photo got "you're so beautiful"), and round 1's B line drew far
   fewer thank-yous (1 of 19 vs 11 of 37). The owner kept the "slay" line as
   A and B became "Omg you're going to look so beautiful with your new
   Eyebrows, I can't wait! 😍" (slay v0.0.246a, published ~15:46 UTC) — future
   tense, so it never reads as a lie on a half-eyebrow photo. Same split.
   The card counts only compliments sent from COMP_AB_START; round-1 rows stay
   in the table and show as one history line. A lead's FIRST compliment in the
   thread decides her row, so a round-1 (or older) lead who gets a second
   compliment later is never counted in round 2.

   50/50 (owner, 11/16/2026): the split was 40% new / 60% old; the owner asked
   for half and half, so the CloseBot switch also sends phones ending 4 to the
   NEW line. The moment that version went live is kept in app_settings
   `compliment_ab_5050_start` ({ at: ISO }) — set by hand right after the
   CloseBot publish, so the split check never needs a deploy. Until the key
   exists the rule stays 0-3. (0-4 holds three even digits and two odd ones, so
   the two sides no longer carry exactly the same share of the deposit-ask
   test; that test was a tie on 11/16 and ends 11/25.)

   70/30 (owner, 11/18/2026): the new line was ahead on deposits (9 of 67 vs
   6 of 108, not proof yet), so most leads should get it while the test
   finishes: phones ending 5 and 6 join the NEW line too (0-6 new, 7-9 old).
   Same idea: the moment that CloseBot version went live is kept in
   app_settings `compliment_ab_7030_start` ({ at: ISO }); until it exists the
   rule stays 0-4. A firm answer takes a few days longer at 70/30 (the old
   side fills more slowly).

   50/50 again (owner, 11/22/2026: "let's get it to 50/50, I want the answer
   faster"): the deposit-ask test ended the same day, so the phone digit no
   longer collides with another test for new leads. Phones ending 5 and 6 go
   back to the OLD line (0-4 new, 5-9 old) from the moment slay 0.0.252a went
   live, kept in app_settings `compliment_ab_5050b_start` ({ at: ISO }); until
   it exists the rule stays 0-6.

   Ended (owner, 12/03/2026): the owner chose to keep the new line for
   everyone, so the CloseBot switch now sends EVERY lead to the new line and
   the test stops. The moment that went live is kept in app_settings
   `compliment_ab_end` ({ at: ISO }), set by hand like the start keys; until
   it exists nothing changes. After it, a lead whose FIRST compliment came at
   or after the end gets no row (she is no longer in a test, and phones
   ending 5-9 would otherwise show as "wrong side"). Rows from before the end
   stay as they are and keep being re-read until final, so a late booking or
   deposit still counts. The hourly scan keeps running as before, so a lead
   complimented before the end whose thread moves late still gets her row. */

export const COMP_AB_ROUND1_START = "2026-11-11T21:25:00Z";
export const COMP_AB_START = "2026-11-13T15:46:00Z";
export const COMP_AB_LOCATIONS_KEY = "compliment_ab_locations"; // { locations: string[] } read off the slay agent's Sources
export const COMP_AB_5050_KEY = "compliment_ab_5050_start"; // { at: ISO } — when phones ending 4 moved to the NEW line
export const COMP_AB_7030_KEY = "compliment_ab_7030_start"; // { at: ISO } — when phones ending 5 and 6 moved to the NEW line
export const COMP_AB_5050B_KEY = "compliment_ab_5050b_start"; // { at: ISO } — when phones ending 5 and 6 went back to the OLD line
export const COMP_AB_END_KEY = "compliment_ab_end"; // { at: ISO } — when every lead moved to the NEW line (test over)
const CURSOR_KEY = "compliment_ab_cursor";
const DEMO_LOCATION = "asaIf2fxizaCNJ71iywk";
const REPLY_MS = 86400_000;
const WINDOW_MS = 8 * 86400_000;
// Match the photo compliment itself, not any text with "beautiful" (win-back / check-in texts use it too).
const NEW_RX = /look so beautiful with your new/i; // round 2 B
const NEW1_RX = /already picture your new|going to be obsessed/i; // round 1 B
const OLD_RX = /you are so beautiful,? i can.?t wait to slay|can.?t wait to slay your/i;
const PUTDOWN_RX = /too old|i'?m old|i am old|old lol|old haha|\bnot me\b|that'?s not me|eye ?bags|wrinkle|ugly|not (that |so )?(beautiful|pretty|cute)|no make ?up|excuse (my|the) (face|eyes?|bags|skin|look|mess|messy|pic|picture|photo|hair)|don'?t look (good|great|my best|like)|bad (pic|picture|photo|angle|lighting)|i look (tired|old|bad|terrible|awful|rough)/i;
const HAPPY_RX = /thank|thx|\bty\b|\baww+|so sweet|(you'?re|your|ur) (so )?(sweet|kind)|so kind|appreciate|\byay\b|you too|❤|♥|💕|💖|🥰|😍|😊|☺|🙏|🤗|😘|😁|🤭/i;
const LAUGH_RX = /\blol\b|\bhaha|\bomg\b|😂/i; // happy only when she isn't asking something
export const BOOKED_RX = /i have you (down|booked|scheduled)|you'?re (all set|booked)|booked you|got you (down|booked|scheduled)|see you (on|then)/i;
/* The confirmation text was reworded on 12/05/2026 ("…appointment has been
   confirmed at…" → "…appointment is confirmed for… This time is reserved…").
   The old rule missed every deposit after that (5 of 7 in the sales words
   test, read live 12/07/2026), so both wordings count. */
export const CONFIRMED_RX = /has been confirmed|appointment is confirmed/i; // appointment confirmed (by a payment OR by hand) = booked, not proof of a deposit
export const PAID_TAG = "fanbasis buyer"; // added only by a real payment

type Msg = { t: number; dir: string; type: string; body: string };
type Row = { conv_id: string; location_id: string; contact_id: string; line: string; phone_last: string | null; expected: string | null; sent_at: string; checked_at: string; final: boolean };

export function replyKind(body: string): "happy" | "putdown" | "other" {
  if (PUTDOWN_RX.test(body)) return "putdown";
  if (HAPPY_RX.test(body)) return "happy";
  if (LAUGH_RX.test(body) && !body.includes("?")) return "happy";
  return "other";
}

async function splitStart(svc: Svc, key: string): Promise<string | null> {
  const { data, error } = await svc.from("app_settings").select("value").eq("key", key).maybeSingle();
  // A failed read must not look like "not switched yet": that would flag every lead the switch moved as on the wrong side.
  if (error) throw new Error(error.message);
  const at = (data?.value as { at?: string } | null)?.at;
  // Only a full time with a zone (Z or +hh:mm) counts, so a hand-typed date can't shift the start by hours.
  return at && /(Z|[+-]\d{2}:?\d{2})$/.test(at) && Number.isFinite(Date.parse(at)) ? at : null;
}

/** When the 50/50 split went live in CloseBot (null = still 0-3 only). */
export async function compAbFiftyFrom(svc: Svc): Promise<string | null> {
  return splitStart(svc, COMP_AB_5050_KEY);
}

/** When the 70/30 split went live in CloseBot (null = not yet). */
export async function compAbSeventyFrom(svc: Svc): Promise<string | null> {
  return splitStart(svc, COMP_AB_7030_KEY);
}

/** When the split went back to 50/50 (0-4 new) in CloseBot (null = still 70/30). */
export async function compAbFiftyAgainFrom(svc: Svc): Promise<string | null> {
  return splitStart(svc, COMP_AB_5050B_KEY);
}

/** When the test ended and every lead got the new line in CloseBot (null = test still running). */
export async function compAbEndAt(svc: Svc): Promise<string | null> {
  return splitStart(svc, COMP_AB_END_KEY);
}

/** The side the CloseBot switch should pick for this phone at this moment (null = no phone digit, so no check). */
export function compExpected(phoneLast: string | null, sentAt: string | number, fiftyFrom: string | null, seventyFrom: string | null = null, fiftyAgainFrom: string | null = null): "old" | "new" | null {
  if (phoneLast == null || phoneLast === "") return null;
  const t = new Date(sentAt).getTime();
  const since = (at: string | null) => !!at && t >= Date.parse(at);
  if (/[0-3]/.test(phoneLast)) return "new";
  if (phoneLast === "4" && (since(fiftyFrom) || since(seventyFrom))) return "new";
  if (/[56]/.test(phoneLast) && since(seventyFrom) && !since(fiftyAgainFrom)) return "new";
  return "old";
}

export async function compAbLocations(svc: Svc): Promise<string[]> {
  const { data } = await svc.from("app_settings").select("value").eq("key", COMP_AB_LOCATIONS_KEY).maybeSingle();
  return ((data?.value as { locations?: string[] } | null)?.locations ?? []).filter((l) => l !== DEMO_LOCATION);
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

export async function checkCompliments(svc: Svc, deadlineMs = 250_000) {
  const started = Date.now();
  const startMs = Date.parse(COMP_AB_START);
  const round1Ms = Date.parse(COMP_AB_ROUND1_START);
  if (started < startMs) return { skipped: "not started" };
  const locations = await compAbLocations(svc);
  const fiftyFrom = await compAbFiftyFrom(svc);
  const seventyFrom = await compAbSeventyFrom(svc);
  const fiftyAgainFrom = await compAbFiftyAgainFrom(svc);
  const endAt = await compAbEndAt(svc);
  const endMs = endAt ? Date.parse(endAt) : null;
  const { data: cur } = await svc.from("app_settings").select("value").eq("key", CURSOR_KEY).maybeSingle();
  const scannedTo = Date.parse(((cur?.value as { scannedTo?: string } | null)?.scannedTo) ?? COMP_AB_START);
  const scanFrom = Math.max(startMs, scannedTo - 2 * 3600_000); // overlap so a slow hour is never skipped

  const known = new Map<string, Row>();
  for (const r of await allRows<Row>((f, t) => svc.from("compliment_ab_results")
    .select("conv_id, location_id, contact_id, line, phone_last, expected, sent_at, checked_at, final").order("conv_id").range(f, t))) known.set(r.conv_id, r);
  const seen = new Map<string, number>();
  for (const r of await allRows<{ conv_id: string; last_message_at: string }>((f, t) => svc.from("compliment_ab_seen")
    .select("conv_id, last_message_at").gte("last_message_at", new Date(scanFrom).toISOString()).order("conv_id").range(f, t))) seen.set(r.conv_id, Date.parse(r.last_message_at));

  const toks = new Map<string, string | null>();
  const tokenFor = async (loc: string) => {
    if (!toks.has(loc)) toks.set(loc, (await getAppLocationToken(loc).catch(() => ({ token: undefined }))).token ?? null);
    return toks.get(loc) ?? null;
  };
  const ghl = async (tok: string, path: string): Promise<Record<string, unknown> | null> => {
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(`https://services.leadconnectorhq.com${path}`, {
          headers: { Authorization: `Bearer ${tok}`, Version: "2021-04-15", Accept: "application/json" }, signal: AbortSignal.timeout(20_000),
        });
        if (r.status === 429) {
          if (i === 2) return null;
          const after = Number(r.headers.get("retry-after"));
          await new Promise((z) => setTimeout(z, Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : 2000 * (i + 1)));
          continue;
        }
        if (!r.ok) return null;
        return (await r.json()) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  };

  type Todo = { conv: string; loc: string; contact: string; lastMs: number | null };
  let partial = false;

  // 1) Rows still open come first: re-read at 2 h, 8 h, then daily gaps.
  const now = Date.now();
  const recheck: Todo[] = [];
  for (const r of known.values()) {
    if (r.final) continue;
    const age = now - Date.parse(r.sent_at);
    const gap = age < 86400_000 ? 2 * 3600_000 : age < 3 * 86400_000 ? 8 * 3600_000 : 24 * 3600_000;
    if (now - Date.parse(r.checked_at) >= gap) recheck.push({ conv: r.conv_id, loc: r.location_id, contact: r.contact_id, lastMs: null });
  }
  const queued = new Set(recheck.map((x) => x.conv));

  // 2) Threads that moved since the last scan and weren't read at that point yet, per slay account.
  const byLoc = new Map<string, Todo[]>();
  let li = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (li < locations.length) {
      if (Date.now() - started > deadlineMs * 0.4) { partial = true; return; }
      const loc = locations[li++];
      try {
        const tok = await tokenFor(loc);
        if (!tok) continue;
        const s = await ghl(tok, `/conversations/search?locationId=${loc}&limit=100&sortBy=last_message_date&sort=desc`);
        const list: Todo[] = [];
        for (const c of ((s?.conversations ?? []) as { id: string; contactId: string; lastMessageDate?: number }[])) {
          const last = c.lastMessageDate ?? 0;
          const k = known.get(c.id);
          if (last < scanFrom || queued.has(c.id) || k?.final) continue;
          if ((seen.get(c.id) ?? -1) >= last) continue; // read already, hasn't moved
          if (k && Date.parse(k.checked_at) >= last) continue;
          list.push({ conv: c.id, loc, contact: c.contactId, lastMs: last });
        }
        if (list.length) byLoc.set(loc, list);
      } catch (e) {
        console.error("[compliment-ab] scan failed:", e instanceof Error ? e.message : e);
      }
    }
  }));
  // Interleave accounts so the 6 workers never hammer one location at once.
  const scan: Todo[] = [];
  const lists = [...byLoc.values()];
  for (let k = 0; lists.some((l) => k < l.length); k++) for (const l of lists) if (k < l.length) scan.push(l[k]);
  const items = [...recheck, ...scan];

  let checked = 0, saved = 0, failed = 0;
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < items.length) {
      if (Date.now() - started > deadlineMs) { partial = true; return; }
      const it = items[i++];
      const prev = known.get(it.conv);
      const touch = async (final = false) => {
        if (!prev) return;
        await svc.from("compliment_ab_results").update({ checked_at: new Date().toISOString(), ...(final ? { final: true } : {}) }).eq("conv_id", it.conv);
      };
      const tooOld = prev ? now - Date.parse(prev.sent_at) > WINDOW_MS : false;
      /* A read that failed (token, thread or contact) is no verdict: the row
         stays open and is tried again, and is only closed unread two days past
         the window (a deleted contact would otherwise loop forever). */
      const giveUp = prev ? now - Date.parse(prev.sent_at) > WINDOW_MS + 2 * 86400_000 : false;
      try {
        const tok = await tokenFor(it.loc);
        if (!tok) { await touch(giveUp); continue; }
        type Page = { messages?: Record<string, unknown>[]; nextPage?: boolean; lastMessageId?: string };
        const toMsgs = (pg: Page | undefined): Msg[] => (pg?.messages ?? [])
          .map((m) => ({ t: Date.parse(String(m.dateAdded)), dir: String(m.direction ?? ""), type: String(m.messageType ?? ""), body: String(m.body ?? "") }))
          .filter((m) => Number.isFinite(m.t));
        const mr = await ghl(tok, `/conversations/${it.conv}/messages?limit=100`);
        if (!mr) { await touch(giveUp); continue; }
        checked++;
        let page = mr.messages as Page | undefined;
        const msgs: Msg[] = toMsgs(page).sort((x, y) => x.t - y.t);
        const isComp = (m: Msg) => m.dir === "outbound" && (NEW_RX.test(m.body) || NEW1_RX.test(m.body) || OLD_RX.test(m.body));
        let first = msgs.find(isComp);
        let compT: number;
        let line: string;
        const readContact = async (): Promise<{ phone?: string; tags: string[] } | null> => {
          const ct = await ghl(tok, `/contacts/${it.contact}`);
          if (!ct) return null;
          const c = (ct.contact ?? {}) as { phone?: string; tags?: string[] };
          return { phone: c.phone, tags: (c.tags ?? []).map((t) => String(t).toLowerCase()) };
        };
        let contact: { phone?: string; tags: string[] } | null = null;
        if (prev) {
          /* A saved row's compliment never moves: its sent_at / line stay, only
             the outcome is re-read. One exception: a round-2 row the pre-round-2
             code saved for a lead whose first compliment is older than the test. */
          compT = Date.parse(prev.sent_at);
          line = prev.line;
          if (first && first.t < round1Ms && compT >= startMs) {
            await svc.from("compliment_ab_results").delete().eq("conv_id", it.conv);
            continue;
          }
          // The paid tag lives on the contact, so every re-check reads it.
          contact = await readContact();
          if (!contact) { await touch(giveUp); continue; }
          if (page?.nextPage && !msgs.some((m) => m.t <= compT)) {
            /* The compliment scrolled out of the newest 100 messages: her reply
               may be out of view too, so only add a late booking / deposit. */
            const later = msgs.filter((m) => m.dir === "outbound" && m.t > compT && m.t < compT + WINDOW_MS);
            const confirmedNow = later.some((m) => CONFIRMED_RX.test(m.body));
            const paidNow = confirmedNow && contact.tags.includes(PAID_TAG);
            const bookedNow = confirmedNow || later.some((m) => BOOKED_RX.test(m.body));
            await svc.from("compliment_ab_results").update({
              checked_at: new Date().toISOString(), ...(bookedNow ? { booked: true } : {}), ...(paidNow ? { paid: true } : {}), ...(paidNow || tooOld ? { final: true } : {}),
            }).eq("conv_id", it.conv);
            continue;
          }
        } else {
          /* Her FIRST compliment decides the row (see round 2 above). Long
             thread: look up to 2 pages further back for an earlier one. */
          for (let pg = 0; first && page?.nextPage && page.lastMessageId && pg < 2; pg++) {
            const older = await ghl(tok, `/conversations/${it.conv}/messages?limit=100&lastMessageId=${page.lastMessageId}`);
            page = older?.messages as Page | undefined;
            msgs.unshift(...toMsgs(page));
            msgs.sort((x, y) => x.t - y.t);
            first = msgs.find(isComp) ?? first;
          }
          // Not counted: sent before the test began, or a B text from the other round (a run that began just before the publish).
          const stray = first && !OLD_RX.test(first.body) && (NEW_RX.test(first.body) ? first.t < startMs : first.t >= startMs);
          // Not counted either: first compliment at or after the end (test over, every lead gets the new line).
          const afterEnd = !!first && endMs !== null && first.t >= endMs;
          if (!first || first.t < round1Ms || stray || afterEnd) {
            if (it.lastMs) await svc.from("compliment_ab_seen").upsert({ conv_id: it.conv, last_message_at: new Date(it.lastMs).toISOString(), checked_at: new Date().toISOString() });
            continue;
          }
          compT = first.t;
          line = OLD_RX.test(first.body) ? "old" : "new";
        }
        let phoneLast = prev?.phone_last ?? null;
        if (!prev) {
          contact = await readContact();
          if (!contact) continue; // try again next hour rather than store a row with no phone check
          if (contact.tags.includes("claude-test")) continue;
          const digits = String(contact.phone ?? "").replace(/\D/g, "");
          phoneLast = digits ? digits.slice(-1) : null;
        }
        const expected = compExpected(phoneLast, compT, fiftyFrom, seventyFrom, fiftyAgainFrom);
        /* Replied = any message back within a day (a photo counts); the kind
           comes from her first message WITH text, so a second photo landing
           after the compliment never hides her "thank you" / "excuse my bags". */
        const inbound = msgs.filter((m) => m.dir === "inbound" && !/REACTION/i.test(m.type) && m.t > compT && m.t < compT + REPLY_MS);
        const reply = inbound[0];
        const replyText = inbound.find((m) => m.body.trim());
        const after = msgs.filter((m) => m.dir === "outbound" && m.t > compT && m.t < compT + WINDOW_MS);
        const confirmed = after.some((m) => CONFIRMED_RX.test(m.body));
        const paid = confirmed && (contact?.tags.includes(PAID_TAG) ?? false);
        const booked = confirmed || after.some((m) => BOOKED_RX.test(m.body));
        const final = paid || now - compT > WINDOW_MS;
        const { error } = await svc.from("compliment_ab_results").upsert({
          conv_id: it.conv, location_id: it.loc, contact_id: it.contact, line, phone_last: phoneLast, expected,
          sent_at: new Date(compT).toISOString(), reply_at: reply ? new Date(reply.t).toISOString() : null,
          reply_kind: reply ? (replyText ? replyKind(replyText.body) : "other") : null, booked, paid, checked_at: new Date().toISOString(), final,
        });
        if (error) { failed++; console.error("[compliment-ab] save failed:", error.message); } else saved++;
      } catch (e) {
        failed++;
        console.error("[compliment-ab] check failed:", e instanceof Error ? e.message : e);
      }
    }
  }));
  /* A partial run keeps the cursor: threads it did read are in
     compliment_ab_seen / compliment_ab_results, so the next run only does
     the rest instead of growing every hour. */
  if (!partial) await svc.from("app_settings").upsert({ key: CURSOR_KEY, value: { scannedTo: new Date(started).toISOString() } });
  return { locations: locations.length, rechecks: recheck.length, scanned: scan.length, checked, saved, failed, partial, ended: endAt ?? undefined };
}
