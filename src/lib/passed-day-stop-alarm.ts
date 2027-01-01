import type { SupabaseClient } from "@supabase/supabase-js";
import { fileAlert } from "@/lib/alerts";
import { pickedAhead, STOP_KEY, STOP_LOG_KEY, STOP_STATE_KEY, type PickRow, type State } from "@/lib/passed-day-stop";

/* ── 🔔 Same-day alarm for the passed-day stop (#337; rule #382: every fix notices by itself when it breaks) ──
   Reads what really went out, after the fact, so it also catches a gap in the checks before the text:
     1. a 3-times text to a lead who paid, or whose own picked time was still ahead
        ("just taken" texts are meant to replace a pick, so they do not count);
     2. a text after which the AI did not come back on;
     3. the stop itself stands still: no studio read for 3 h, or lists go out and none came back for 6 h.
   One box; it closes by itself when a later run finds none of these (texts: last 24 h).
   Not seen here: a time that is only in the contact's reserved-time field, and a dead 30-minute job (this rides on it). */

type Svc = SupabaseClient;
const TYPE = "passed_day_stop", KEY = "passed-day-stop";
const H = 3600_000;
const START = Date.parse("2026-12-31T23:00:00Z"); // the pick check went live 12/31 22:55 UTC
const BUILD_MS = 15 * 60_000; // the text is chosen some minutes before its result is saved

export type SentLog = { key: string; op: string; result: string; at: string; text?: string };
export type LeadRow = PickRow & { ghl_contact_id: string; location_id: string };
export type ListRow = { at: string; done: boolean; savedAt: string };

const textsSince = (log: SentLog[], now: number) => log.filter((e) => e.op === "send" && Date.parse(e.at) >= Math.max(START, now - 24 * H) && ["sent", "sent_ai_off", "unsure"].includes(e.result));

/** Texts that should not have gone (pure). Only what was known when the text was chosen: a pick she made after it is fine. */
export function wrongTexts(log: SentLog[], rows: LeadRow[], now: number): { key: string; why: string }[] {
  const out: { key: string; why: string }[] = [];
  for (const e of textsSince(log, now)) {
    if (e.result === "sent_ai_off") out.push({ key: e.key, why: "the AI did not come back on after the text" });
    const cut = Date.parse(e.at) - BUILD_MS;
    const mine = rows.filter((r) => `${r.location_id}:${r.ghl_contact_id}` === e.key);
    if (mine.some((r) => r.paid_at && Date.parse(r.paid_at) < cut)) out.push({ key: e.key, why: "had already paid" });
    else if (!/spot was just taken/.test(e.text ?? "") && pickedAhead("", mine.filter((r) => Date.parse(r.picked_time_at ?? r.created_at) < cut), Date.parse(e.at))) out.push({ key: e.key, why: "own picked time was still ahead" });
  }
  return out;
}

/** Does the stop stand still? (pure) */
export function standsStill(read: Record<string, string>, lists: ListRow[], now: number): string | null {
  const last = Math.max(0, ...Object.values(read).map((x) => Date.parse(x) || 0));
  if (now - last > 3 * H) return "no studio was read for 3 hours";
  const done = Math.max(0, ...lists.filter((l) => l.done).map((l) => Date.parse(l.savedAt)));
  const open = lists.filter((l) => !l.done && Date.parse(l.at) > done).map((l) => Date.parse(l.at));
  return open.length && now - Math.min(...open) > 6 * H ? "lists go out, but none came back from the Mac Mini for 6 hours" : null;
}

export async function checkPassedDayStop(svc: Svc, now = Date.now()): Promise<Record<string, unknown>> {
  const read = async <T,>(key: string): Promise<T | null> => {
    const { data, error } = await svc.from("app_settings").select("value").eq("key", key).maybeSingle();
    if (error) throw new Error(`${key}: ${error.message}`);
    return (data?.value ?? null) as T | null;
  };
  const on = (await read<{ on?: boolean }>(STOP_KEY))?.on === true;
  const log = (await read<{ entries?: SentLog[] }>(STOP_LOG_KEY))?.entries ?? [];
  const ids = [...new Set(textsSince(log, now).map((e) => e.key.split(":")[1]))];
  let rows: LeadRow[] = [];
  if (ids.length) {
    const { data, error } = await svc.from("onebox_leads").select("ghl_contact_id, location_id, slot_iso, picked_time_at, created_at, paid_at").in("ghl_contact_id", ids);
    if (error) throw new Error(`lead rows: ${error.message}`);
    rows = (data ?? []) as LeadRow[];
  }
  const wrong = wrongTexts(log, rows, now);
  let still: string | null = null;
  if (on) {
    const st = await read<State>(STOP_STATE_KEY);
    const { data, error } = await svc.from("app_settings").select("value, updated_at").like("key", "passed_day_stop_batch:%").order("updated_at", { ascending: false }).limit(12);
    if (error) throw new Error(`lists: ${error.message}`);
    const lists = (data ?? []).map((r) => { const v = r.value as { at: string; results?: unknown }; return { at: v.at, done: !!v.results, savedAt: String(r.updated_at) }; });
    still = standsStill(st?.read ?? {}, lists, now);
  }
  if (wrong.length || still) {
    const parts = [...(still ? [`The stop stands still: ${still}. Old days can go out in AI check-ins again.`] : []), ...wrong.slice(0, 10).map((w) => `${w.key}: ${w.why}`)];
    await fileAlert(svc as never, {
      type: TYPE, severity: "medium", source_key: KEY, resurfaceAfterDays: 1,
      title: still ? "AI passed-day stop is not working" : `AI passed-day stop: ${wrong.length} text${wrong.length > 1 ? "s" : ""} went wrong`,
      detail: parts.join(" · "), meta: { wrong: wrong.slice(0, 50), still },
    });
  } else {
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (the stop works again)", resolved_at: new Date().toISOString() })
      .eq("type", TYPE).eq("source_key", KEY).eq("status", "open");
    if (error) throw new Error(`close box: ${error.message}`);
  }
  return { texts: ids.length, wrong, still };
}
