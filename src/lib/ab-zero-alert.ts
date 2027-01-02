import type { SupabaseClient } from "@supabase/supabase-js";
import { wordsAbSummary } from "@/lib/words-ab";
import { stillSmsSummary } from "@/lib/still-sms";
import { timeReplySummary } from "@/lib/time-reply";
import { pickSmsSummary } from "@/lib/pick-sms";
import { pickEmailSummary } from "@/lib/pick-email";
import { rebookSmsSummary } from "@/lib/rebook-sms";
import { priceHeadSummary } from "@/lib/price-head";
import { getLfuSettings } from "@/lib/lfu-backfill";
import { DEP_ASK_START, depAskEndedAt } from "@/lib/dep-ask";
import { COMP_AB_START, compAbEndAt } from "@/lib/compliment-ab";

/* 🧪 A running test with an EMPTY side (owner, 12/13/2026, via Max).
   The booking-page price test counted 0 for ~18 hours (12/12) because the
   sign-up step dropped the lead's price group (fixed in PR #1614). Rule:
   a test that is switched on, started 6+ hours ago, and has 0 leads on any
   side → one red box on the Alerts tab naming the test. It closes by itself
   once every side has leads.

   Covers every running test the Funnels tab's B2C / B2B A/B cards read
   (same summaries as /api/onebox/abtests2 and /api/onebox/ab).

   What makes this normal (lib/alert-rules):
   - test switched off / ended → not checked; an open box closes
   - started under 6 hours ago → too early
   - a per-funnel split with NO visitors at all (the Demo page, #2 since
     08/2026) is not really running → skipped
   - a page-test side with visitors, but under 100, and no lead yet → too early
   - a side whose leads land outside our pages (external variant) → that
     side is not counted
   - the longer follow-up pilot has one side only → it needs texts sent
   - a read that fails → that test's box is left as it is (never closed or
     filed on a failed read) */

const TYPE = "ab_zero";
export const AB_ZERO_HOURS = 6;

/** 1 to 99 visitors and no lead = too early to say. 0 visitors = the split itself is broken, so it counts as empty. */
export const MIN_SIDE_VISITORS = 100;
export const tooFewVisitors = (seen: number) => seen > 0 && seen < MIN_SIDE_VISITORS;

export type TestRead = { key: string; name: string; since: string | null; sides: { label: string; n: number }[] };

/** Pure rule: which tests fire now. */
export function zeroSides(tests: TestRead[], now = Date.now()): Array<TestRead & { empty: string[] }> {
  const out: Array<TestRead & { empty: string[] }> = [];
  for (const t of tests) {
    if (!t.since || !t.sides.length) continue;
    const started = Date.parse(t.since);
    if (!Number.isFinite(started) || now - started < AB_ZERO_HOURS * 3600_000) continue;
    const empty = t.sides.filter((s) => !(s.n > 0)).map((s) => s.label);
    if (empty.length) out.push({ ...t, empty });
  }
  return out;
}

type Svc = SupabaseClient;

/** Every running test with its per-side lead counts. failed = tests whose read failed. */
export async function readRunningTests(svc: Svc): Promise<{ tests: TestRead[]; failed: string[] }> {
  const tests: TestRead[] = [];
  const failed: string[] = [];
  const read = async (key: string, fn: () => Promise<TestRead[] | TestRead | null>) => {
    try {
      const r = await fn();
      if (Array.isArray(r)) tests.push(...r); else if (r) tests.push(r);
    } catch { failed.push(key); }
  };

  await read("price", async () => {
    const s = await priceHeadSummary(svc);
    if (!s.on || !s.since || s.endedAt) return null;
    return s.groups.map((g) => ({ key: `price:${g.g}`, name: `Price on the booking page — ${g.label}`, since: s.since,
      sides: [{ label: "price shown", n: g.p.leads }, { label: "no price", n: g.a.leads }] }));
  });
  await read("words", async () => {
    const s = await wordsAbSummary(svc);
    if (!s) return null;
    return { key: "words", name: "AI sales words", since: s.since, sides: [{ label: "A", n: s.a.leads }, { label: "B", n: s.b.leads }] };
  });
  await read("still", async () => {
    const s = await stillSmsSummary(svc);
    if (!s.settings.enabled || s.tableMissing) return null;
    return { key: "still", name: "\"Still interested?\" text", since: s.settings.startAt, sides: [{ label: "text", n: s.sides.sms.enrolled }, { label: "no text", n: s.sides.hold.enrolled }] };
  });
  await read("reply", async () => {
    const s = await timeReplySummary(svc);
    if (!s.settings.enabled || !s.settings.studios.length || s.tableMissing) return null;
    return { key: "reply", name: "Reply after a picked time", since: s.settings.startAt, sides: [{ label: "new reply", n: s.sides.new.tagged }, { label: "same reply", n: s.sides.same.tagged }] };
  });
  await read("pick", async () => {
    const s = await pickSmsSummary(svc);
    if (!s.settings.enabled || s.tableMissing) return null;
    return { key: "pick", name: "\"Finish your booking\" text", since: s.settings.startAt, sides: [{ label: "text", n: s.sides.sms.enrolled }, { label: "no text", n: s.sides.hold.enrolled }] };
  });
  await read("email", async () => {
    const s = await pickEmailSummary(svc);
    if (!s.settings.enabled) return null;
    return { key: "email", name: "\"Finish your booking\" email", since: s.settings.startAt, sides: [{ label: "email", n: s.sides.email.people }, { label: "no email", n: s.sides.hold.people }] };
  });
  await read("rebook", async () => {
    const s = await rebookSmsSummary(svc);
    if (!s.settings.enabled || s.tableMissing) return null;
    return { key: "rebook", name: "Rebook text", since: s.settings.startAt, sides: [{ label: "text", n: s.sides.sms.enrolled }, { label: "no text", n: s.sides.hold.enrolled }] };
  });
  await read("lfu", async () => {
    const s = await getLfuSettings(svc);
    if (!s.enabled || !s.studios.length) return null;
    // One-sided pilot: fires if it is switched on (startAt) 6+ h and no text went out. No startAt = not checked.
    const { count, error } = await svc.from("lfu_backfill_rows").select("id", { count: "exact", head: true }).in("loc", s.studios).not("tagged_at", "is", null);
    if (error) throw new Error(error.message);
    const since = s.startAt ?? null;
    return { key: "lfu", name: "Longer follow-up for older leads (pilot)", since, sides: [{ label: "texts sent", n: count ?? 0 }] };
  });
  await read("dep", async () => {
    if (await depAskEndedAt(svc)) return null;
    const rows: { arm: string }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await svc.from("dep_ask_results").select("arm").range(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...((data ?? []) as typeof rows));
      if (!data || data.length < 1000) break;
    }
    return { key: "dep", name: "Deposit ask", since: DEP_ASK_START, sides: (["a", "b"] as const).map((a) => ({ label: a.toUpperCase(), n: rows.filter((r) => r.arm === a).length })) };
  });
  await read("comp", async () => {
    if (await compAbEndAt(svc)) return null;
    const n = async (line: string) => {
      const { count, error } = await svc.from("compliment_ab_results").select("conv_id", { count: "exact", head: true }).eq("line", line).gte("sent_at", COMP_AB_START);
      if (error) throw new Error(error.message);
      return count ?? 0;
    };
    return { key: "comp", name: "Photo compliment", since: COMP_AB_START, sides: [{ label: "old line", n: await n("old") }, { label: "new line", n: await n("new") }] };
  });
  /* Per-funnel splits (the B2B tests box and single-studio page tests). */
  await read("funnel", async () => {
    const { data: exps, error } = await svc.from("onebox_experiments").select("id, slug, name, created_at").eq("status", "running");
    if (error) throw new Error(error.message);
    const out: TestRead[] = [];
    for (const e of (exps ?? []) as Array<{ id: number; slug: string; name: string; created_at: string }>) {
      const { count: visitors } = await svc.from("onebox_assignments").select("id", { count: "exact", head: true }).eq("experiment_id", e.id);
      if (!visitors) continue; // no traffic at all = not really running (Demo page)
      const { data: vars, error: vErr } = await svc.from("onebox_variants").select("vkey, label, kind").eq("experiment_id", e.id);
      if (vErr) throw new Error(vErr.message);
      const sides: TestRead["sides"] = [];
      for (const v of (vars ?? []) as Array<{ vkey: string; label: string | null; kind: string }>) {
        if (v.kind !== "onebox") continue; // leads of an outside page are not in our table
        const { count, error: lErr } = await svc.from("onebox_leads").select("id", { count: "exact", head: true }).eq("experiment_id", e.id).eq("variant_key", v.vkey);
        if (lErr) throw new Error(lErr.message);
        if (!count) {
          // No lead yet: a side with visitors needs enough of them first (the artist page gets ~4 leads per 100).
          const { count: seen, error: sErr } = await svc.from("onebox_assignments").select("id", { count: "exact", head: true }).eq("experiment_id", e.id).eq("vkey", v.vkey);
          if (sErr) throw new Error(sErr.message);
          if (tooFewVisitors(seen ?? 0)) continue;
        }
        sides.push({ label: v.label || v.vkey.toUpperCase(), n: count ?? 0 });
      }
      out.push({ key: `funnel:${e.id}`, name: `${e.name} (${e.slug})`, since: e.created_at, sides });
    }
    return out;
  });
  return { tests, failed };
}

/** File / refresh / close the boxes. dry = report only. */
export async function scanAbZero(svc: Svc, opts: { dry?: boolean; now?: number } = {}): Promise<{ running: number; firing: string[]; filed: number; resolved: number; failed: string[] }> {
  const { tests, failed } = await readRunningTests(svc);
  const hits = zeroSides(tests, opts.now);
  const res = { running: tests.length, firing: hits.map((h) => `${h.name}: ${h.empty.join(", ")} = 0`), filed: 0, resolved: 0, failed };
  if (opts.dry) return res;

  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", TYPE).eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: string; source_key: string }>).map((o) => [o.source_key, o.id]));
  const flagged = new Set<string>();
  for (const h of hits) {
    const key = `ab-zero:${h.key}`;
    flagged.add(key);
    const hours = Math.floor(((opts.now ?? Date.now()) - Date.parse(h.since!)) / 3600_000);
    const title = `Test "${h.name}": no leads on ${h.empty.length === h.sides.length ? "any side" : `the "${h.empty.join('", "')}" side`} after ${hours} hours`;
    const detail = `The test is switched on since ${new Date(h.since!).toLocaleString("en-US", { timeZone: "America/New_York" })} ET, but ${h.sides.map((s) => `${s.label}: ${s.n}`).join(" · ")}. A side with 0 leads this long usually means the leads are not being counted (12/12: the price test lost its group for 18 hours). Check the test card on the Funnels tab. This box closes by itself once every side has leads.`;
    const id = openByKey.get(key);
    if (id) { await svc.from("alerts").update({ title: title.slice(0, 300), detail }).eq("id", id); continue; }
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if ((twin as { muted?: boolean } | null)?.muted) continue;
    const { error } = await svc.from("alerts").insert({ type: TYPE, severity: "high", title: title.slice(0, 300), detail, source_key: key, meta: { test: h.key, name: h.name, since: h.since, sides: h.sides } });
    if (!error) res.filed++;
  }
  const failedKeys = new Set(failed);
  for (const [key, id] of openByKey) {
    if (flagged.has(key)) continue;
    const group = key.replace(/^ab-zero:/, "").split(":")[0];
    if (failedKeys.has(group)) continue; // read failed: can't tell
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (every side has leads now, or the test ended)", resolved_at: new Date().toISOString() }).eq("id", id);
    if (!error) res.resolved++;
  }
  return res;
}
