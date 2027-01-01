import type { SupabaseClient } from "@supabase/supabase-js";
import { getTimeReplySettings, TIME_REPLY_END } from "@/lib/time-reply";

/* ── ⏹️ "Time reply test is over, but a lead could still get the new text" ──
   Owner 01/01/2027 (INBOX 460): "end the time reply test and keep the old
   reply". The test switch went off at TIME_REPLY_END. With the switch off,
   no new lead gets the coin label, so every studio survey sends the old
   reply ("What made you reach out?" + photo ask). Each survey only sends the
   new text to a contact with "time-reply-new" and WITHOUT "time-reply-done";
   the closing job adds "time-reply-done" 60 minutes after her pick.

   One box (DB only, every alerts run) when ANY of these shows up:
     1. a coin given after the end (a row picked after TIME_REPLY_END),
     2. a window still open 20+ minutes after it should have closed (her
        "time-reply-done" label never went on → the survey could still send
        her the new text),
     3. a new text read in a thread after the last window closed.
   It closes by itself when none of them is there. If someone turns the test
   back on on purpose, there is no box. */
const TYPE = "time_reply_end";
const KEY = "time_reply_end";
const LATE_MS = 20 * 60_000;
const LAST_WINDOW_MS = 61 * 60_000;
type Svc = SupabaseClient;

export type TreRead = { on: boolean; coinsAfter: number; openLate: number; textAfter: number };

/** Pure rule. */
export function treFires(r: TreRead): boolean {
  return !r.on && r.coinsAfter + r.openLate + r.textAfter > 0;
}

export async function readTimeReplyEnd(svc: Svc, now = Date.now()): Promise<TreRead> {
  const s = await getTimeReplySettings(svc);
  const count = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
    const { count: n, error } = await q;
    if (error) throw new Error(error.message);
    return n ?? 0;
  };
  const head = () => svc.from("time_reply_people").select("contact_id", { count: "exact", head: true });
  const [coinsAfter, openLate, textAfter] = await Promise.all([
    count(head().gt("picked_at", TIME_REPLY_END)),
    count(head().is("closed_at", null).lt("close_at", new Date(now - LATE_MS).toISOString())),
    count(head().eq("got_new_text", true).gt("new_text_at", new Date(Date.parse(TIME_REPLY_END) + LAST_WINDOW_MS).toISOString())),
  ]);
  return { on: s.enabled, coinsAfter, openLate, textAfter };
}

function card(r: TreRead) {
  const parts = [
    r.coinsAfter ? `${r.coinsAfter} new lead${r.coinsAfter === 1 ? "" : "s"} still got a test side after the end` : "",
    r.openLate ? `${r.openLate} lead${r.openLate === 1 ? "" : "s"} never got the "done" label, so the survey could still send the new text` : "",
    r.textAfter ? `${r.textAfter} lead${r.textAfter === 1 ? "" : "s"} got the new text after the test ended` : "",
  ].filter(Boolean);
  return {
    title: "Time reply test ended, but a lead can still get the new text",
    detail: `The owner ended the "first reply shows her time" test on 01/01/2027 (old reply for everyone). ${parts.join("; ")}. Check the time reply switch (must be off) and the closing job. This box closes by itself when none is left.`,
    meta: { ...r },
  };
}

export async function scanTimeReplyEnd(svc: Svc, opts: { dry?: boolean } = {}): Promise<TreRead & { filed: number; updated: number; resolved: number }> {
  const r = await readTimeReplyEnd(svc);
  const fire = treFires(r);
  if (opts.dry) return { ...r, filed: 0, updated: 0, resolved: 0 };
  const { data: open, error } = await svc.from("alerts").select("id, detail").eq("type", TYPE).eq("source_key", KEY).eq("status", "open");
  if (error) throw new Error(error.message);
  const cur = (open ?? [])[0] as { id: string; detail: string | null } | undefined;
  if (fire) {
    const c = card(r);
    if (cur) {
      if (cur.detail !== c.detail) { await svc.from("alerts").update({ title: c.title, detail: c.detail, meta: c.meta }).eq("id", cur.id); return { ...r, filed: 0, updated: 1, resolved: 0 }; }
      return { ...r, filed: 0, updated: 0, resolved: 0 };
    }
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", KEY).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (twin?.muted) return { ...r, filed: 0, updated: 0, resolved: 0 };
    const { error: e } = await svc.from("alerts").insert({ type: TYPE, severity: "high", title: c.title, detail: c.detail, source_key: KEY, meta: c.meta });
    return { ...r, filed: e ? 0 : 1, updated: 0, resolved: 0 };
  }
  const ids = ((open ?? []) as { id: string }[]).map((o) => o.id);
  if (ids.length) await svc.from("alerts").update({ status: "resolved", resolved_by: "system (no lead gets the new reply any more)", resolved_at: new Date().toISOString() }).in("id", ids);
  return { ...r, filed: 0, updated: 0, resolved: ids.length };
}
