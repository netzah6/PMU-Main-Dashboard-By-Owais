import type { SupabaseClient } from "@supabase/supabase-js";
import { pacificDay, REPLAY_MARK } from "@/lib/ppa-retry";

/* Alerts tab box (owner #394 + his #382 rule "a fix must notice by itself if
   it breaks", 12/30/2026): "Card retry due today, not tried."
   On 12/30 the 10 AM retry run tried 5 clients and quietly left out 5 others
   whose retry day was that day (their time was set to the second, the run
   read its list a few seconds earlier). The fix compares by day; this box
   watches that the fix keeps working.

   The box: a client in an ACTIVE card-retry loop whose retry day is the last
   10 AM run's day (or earlier), and that run left NO line for her in the
   charge run log (no charge, no decline, no "skipped because…") and no hand
   try that day either (Charge button: last try time on the retry list). Skips on
   purpose (payment link just paid, card already tried today, Square could
   not answer) always leave a line, so they never open a box.
   Closes by itself when a run tries her, or her loop ends (paid, cancelled,
   retries used up).
   Team dashboard only. No texts, no emails, nothing charged. */

type Svc = SupabaseClient;
export type RetryRow = { owner_key: string; attempts: number; next_attempt_at: string | null; last_attempt_at?: string | null };
export type Missed = { key: string; title: string; detail: string; meta: Record<string, unknown> };

// The 10 AM Pacific run plus a margin: before this time today, the last run
// that should have happened is yesterday's.
const RUN_DONE_HOUR_PACIFIC = 11;

export function lastRunDay(now: Date): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hour12: false }).formatToParts(now).find((p) => p.type === "hour")?.value);
  return hour >= RUN_DONE_HOUR_PACIFIC ? pacificDay(now) : pacificDay(new Date(now.getTime() - 24 * 3600 * 1000));
}

/** Pure: which active retry clients the last run should have tried but left no line for. */
export function missedFrom(rows: RetryRow[], loggedOwnersOnRunDay: Set<string>, runDay: string): Missed[] {
  const out: Missed[] = [];
  for (const r of rows) {
    if (!r.next_attempt_at) continue;
    const dueDay = pacificDay(r.next_attempt_at);
    if (dueDay > runDay) continue;
    if (loggedOwnersOnRunDay.has(r.owner_key)) continue;
    // Her card was tried by hand (Charge button) that day: hand tries write
    // no run-log line, only the retry list's last try time (12/30/2026: all 5
    // were charged by hand at 10:37 PT, one still showed a box).
    if (r.last_attempt_at && pacificDay(r.last_attempt_at) === runDay) continue;
    const late = dueDay < runDay ? ` (due since ${dueDay})` : "";
    out.push({
      key: `pps_retry_missed:${r.owner_key}`,
      title: `${r.owner_key}: card retry #${r.attempts + 1} was due ${runDay}${late}, the 10 AM run did not try it`,
      detail: `Her card retry was due on ${dueDay}, but the ${runDay} 10 AM retry run left no line for her (no charge, no decline, no reason to skip). Her unpaid visits were not collected that day.\n\nWhat to check: the PPS Billing tab run log, and whether the retry run ran at all that day. Nothing was charged by this box. It closes by itself when a run tries her card, or her retries end (paid, cancelled or used up).`,
      meta: { owner_key: r.owner_key, due_day: dueDay, run_day: runDay, attempts: r.attempts },
    });
  }
  return out;
}

/** Pure: clients whose LAST card try was not a new try (Square replayed an
 *  old answer). Closes when a real try replaces it. Any loop status: a hand
 *  Charge with no retry loop counts too. */
export function replaysFrom(rows: Array<{ owner_key: string; last_error: string | null; last_attempt_at: string | null }>): Missed[] {
  return rows.filter((r) => (r.last_error ?? "").includes(REPLAY_MARK)).map((r) => ({
    key: `pps_retry_missed:replay:${r.owner_key}`,
    title: `${r.owner_key}: card try on ${r.last_attempt_at ? pacificDay(r.last_attempt_at) : "?"} did NOT reach the bank as a new try`,
    detail: `Square answered her last card try with an OLD answer (same payment key), so the card was not really tried — only written down as tried.\n\nSquare's words: ${(r.last_error ?? "").slice(0, 300)}\n\nWhat to check: the payment in Square, then try her card again from the PPS Billing tab (a new try gets a new key). Nothing was charged by this box. It closes by itself after a real new try.`,
    meta: { owner_key: r.owner_key, last_attempt_at: r.last_attempt_at },
  }));
}

export async function syncPpsRetryMissedAlerts(svc: Svc, opts: { dry?: boolean; now?: Date } = {}): Promise<{ missed: Missed[]; opened: number; updated: number; closed: number }> {
  const now = opts.now ?? new Date();
  const runDay = lastRunDay(now);
  const { data: rows, error } = await svc.from("ppa_charge_retries").select("owner_key, attempts, next_attempt_at, last_attempt_at").eq("status", "active").not("next_attempt_at", "is", null);
  if (error) throw new Error(`retry list: ${error.message}`);
  // Run log lines written on the run day (Pacific). A 2-day UTC window is
  // wide enough; the exact day is checked below.
  const since = new Date(now.getTime() - 2 * 24 * 3600 * 1000).toISOString();
  const { data: logs, error: logErr } = await svc.from("ppa_autocharge_log").select("owner_key, run_at").gte("run_at", since);
  if (logErr) throw new Error(`run log: ${logErr.message}`);
  const logged = new Set(((logs ?? []) as Array<{ owner_key: string; run_at: string }>).filter((l) => pacificDay(l.run_at) === runDay).map((l) => l.owner_key));
  const { data: lastTries, error: ltErr } = await svc.from("ppa_charge_retries").select("owner_key, last_error, last_attempt_at").ilike("last_error", `%${REPLAY_MARK}%`);
  if (ltErr) throw new Error(`last tries: ${ltErr.message}`);
  const missed = [
    ...missedFrom((rows ?? []) as RetryRow[], logged, runDay),
    ...replaysFrom((lastTries ?? []) as Array<{ owner_key: string; last_error: string | null; last_attempt_at: string | null }>),
  ];
  let opened = 0, updated = 0, closed = 0;
  if (opts.dry) return { missed, opened, updated, closed };

  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", "pps_retry_missed").eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: number; source_key: string }>).map((a) => [a.source_key, a.id]));
  const seen = new Set<string>();
  for (const m of missed) {
    seen.add(m.key);
    const id = openByKey.get(m.key);
    if (id) { await svc.from("alerts").update({ title: m.title, detail: m.detail, meta: m.meta }).eq("id", id); updated++; continue; }
    const { data: last } = await svc.from("alerts").select("muted").eq("type", "pps_retry_missed").eq("source_key", m.key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.muted) continue;
    const { error: insErr } = await svc.from("alerts").insert({ type: "pps_retry_missed", severity: "high", title: m.title, detail: m.detail, source_key: m.key, meta: m.meta });
    if (!insErr) opened++;
  }
  for (const [key, id] of openByKey) {
    if (seen.has(key)) continue;
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (the retry run tried her card, or her retries ended)", resolved_at: new Date().toISOString() }).eq("id", id);
    closed++;
  }
  return { missed, opened, updated, closed };
}
