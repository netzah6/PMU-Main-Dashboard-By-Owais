import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { buildVerifyReport, executeChargeForRow, ChargeRefused } from "@/lib/ppa-verify";
import { advanceRetry, resolveRetry, isDeclineError, isRetryDue, pacificDay } from "@/lib/ppa-retry";
import { squareConfigured } from "@/lib/square";
import { settleOpenLinks } from "@/lib/ppa-links";

export const maxDuration = 300;

// Daily decline-retry processor (10:00 Pacific, same dual-UTC-slot gate as the
// Monday auto-charge). Only clients with an ACTIVE retry row whose
// next_attempt_at has arrived are touched — this exists because a human
// pressed Charge, the card declined, and the user wants the card retried
// (+1d, +3d, +3d) before anyone bothers the artist.
//
// Retries hold the MANUAL bar (block flags stop them, warnings don't): the
// human already saw the warnings when they armed the original charge.
function is10Pacific(): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", hour: "numeric", hour12: false,
  }).formatToParts(new Date());
  return Number(parts.find((p) => p.type === "hour")?.value) === 10;
}

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!squareConfigured()) return NextResponse.json({ error: "Square is not configured." }, { status: 503 });
  const force = req.nextUrl.searchParams.get("force") === "1";
  if (!force && !is10Pacific()) {
    return NextResponse.json({ skipped: "Not 10:00 Pacific — this firing is the other DST slot." });
  }

  const svc = createServiceClient();
  // Due = her retry day is today (Pacific) or earlier — compared by DAY, not
  // by second (owner #394: 5 clients slipped a day each time, see ppa-retry).
  const { data } = await svc
    .from("ppa_charge_retries")
    .select("owner_key, attempts, next_attempt_at, last_attempt_at")
    .eq("status", "active")
    .not("next_attempt_at", "is", null);
  const now = new Date();
  const due = ((data ?? []) as Array<{ owner_key: string; attempts: number; next_attempt_at: string | null; last_attempt_at: string | null }>)
    .filter((r) => isRetryDue(r.next_attempt_at, now));
  if (!due.length) return NextResponse.json({ due: 0 });

  const runAt = now.toISOString();
  const today = pacificDay(now);
  const log: Array<Record<string, unknown>> = [];
  const results: Array<Record<string, unknown>> = [];
  // Every due client leaves ONE line in the run log (charged, failed or
  // skipped + why), so the "due today, not tried" Alerts box can tell a
  // forgotten client from one skipped on purpose.
  const skip = (r: { owner_key: string; attempts: number }, outcome: string, detail: string) => {
    results.push({ run_at: runAt, owner_key: r.owner_key, outcome });
    log.push({ run_at: runAt, owner_key: r.owner_key, owner_name: r.owner_key, status: "skipped", amount: null, shows: null, square_payment_id: null, detail: `retry #${r.attempts + 1} not tried today: ${detail}` });
  };

  for (const r of due) {
    const base = { run_at: runAt, owner_key: r.owner_key };
    // Her card was already tried today (the Monday run tries retry clients
    // too, at the same 10 AM): a second try the same day only adds a decline.
    if (r.last_attempt_at && pacificDay(r.last_attempt_at) === today) {
      skip(r, "already_tried_today", "her card was already tried today (Monday run) — next try tomorrow");
      continue;
    }
    try {
      // If Square can't answer about her payment links, skip today — don't
      // advance the schedule or charge.
      let settled;
      try { settled = await settleOpenLinks(r.owner_key); } catch (e) {
        skip(r, "link_check_failed", `Square could not answer about her payment links (${e instanceof Error ? e.message : String(e)}) — tried again tomorrow`);
        continue;
      }
      // A link was just recorded or is paid-but-unrecorded: leave the card
      // alone today. Tomorrow's run sees the new bill (or resolves the loop
      // below when nothing is left to collect).
      if (settled.length) { skip(r, "link_activity_skip_today", "a payment link of hers was just paid or is processing — card left alone today"); continue; }
      const report = await buildVerifyReport(r.owner_key);
      const row = report.clients[0];
      // Nothing left to collect (voided, or paid another way) — loop is over.
      if (!row || row.readyToCharge === 0) {
        await resolveRetry(r.owner_key, "cancelled");
        results.push({ ...base, outcome: "nothing_to_collect" });
        continue;
      }
      const outcome = await executeChargeForRow(row, `auto-retry #${r.attempts + 1}`);
      await resolveRetry(r.owner_key, "succeeded");
      log.push({ ...base, owner_name: row.ownerName, status: "charged", amount: outcome.amount, shows: outcome.shows, square_payment_id: outcome.paymentId, detail: `retry #${r.attempts + 1} · ${outcome.card}` });
      results.push({ ...base, outcome: "charged", amount: outcome.amount });
    } catch (e) {
      const message = e instanceof ChargeRefused ? `Refused: ${e.message}` : e instanceof Error ? e.message : "Charge failed";
      // A block flag (card removed, ambiguous match) isn't a decline — pause
      // by advancing anyway so the schedule doesn't spin on it daily.
      const adv = await advanceRetry(r.owner_key, r.attempts, message);
      log.push({ ...base, owner_name: r.owner_key, status: "failed", amount: null, shows: null, square_payment_id: null,
        detail: `retry #${r.attempts + 1} ${isDeclineError(message) ? "declined" : "failed"}: ${message}${adv.status === "exhausted" ? " — RETRIES EXHAUSTED, send a payment link or get a new card" : ` — next attempt ${adv.nextAt?.toISOString().slice(0, 10)}`}` });
      results.push({ ...base, outcome: adv.status, error: message });
    }
  }

  if (log.length) {
    const { error } = await svc.from("ppa_autocharge_log").insert(log);
    if (error) console.error("[pps-retry] log insert failed:", error.message);
  }
  console.log(`[pps-retry] due=${due.length} charged=${results.filter((x) => x.outcome === "charged").length}`);
  return NextResponse.json({ due: due.length, results });
}
