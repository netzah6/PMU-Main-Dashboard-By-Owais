import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { at8, cancelPause, checkDates, dayIn, MAX_TRIES, runPauses, setPause, setStartOn, type Deps, type PauseRow } from "./campaign-pause";
import type { SwitchInput, SwitchResult } from "./fb-campaign-switch";

/* Tiny in-memory Supabase: select / eq / in / order / limit / single / maybeSingle / insert / update.
   Hooks: afterList (runs right after the timer lists open pauses), failUpdate / failInsert (DB write errors). */
type Row = Record<string, unknown>;
type Hooks = { afterList?: () => void; failUpdate?: (table: string, patch: Row) => boolean; failInsert?: (table: string) => boolean; failSelect?: (table: string) => boolean; cutShort?: (table: string) => boolean };
function fakeDb(seed: Record<string, Row[]> = {}, hooks: Hooks = {}) {
  const tables: Record<string, Row[]> = { campaign_pauses: [], alerts: [], fb_campaign_switch_log: [], ...structuredClone(seed) };
  let nextId = 1;
  const from = (t: string) => {
    tables[t] ??= [];
    const filters: ((r: Row) => boolean)[] = [];
    let mode: "select" | "update" | "insert" = "select";
    let cols = "*";
    let patch: Row = {};
    let inserted: Row | null = null;
    let fail = false;
    let lim = Infinity;
    let wantCount = false;
    const rows = () => tables[t].filter((r) => filters.every((f) => f(r))).slice(0, lim);
    const run = () => {
      if (fail) return null;
      if (mode === "update") { const hit = rows(); hit.forEach((r) => Object.assign(r, structuredClone(patch))); return hit.map((r) => structuredClone(r)); }
      if (mode === "insert") return [structuredClone(inserted!)];
      if (hooks.failSelect?.(t)) return null;
      const out = rows().map((r) => structuredClone(r));
      if (hooks.cutShort?.(t)) out.pop();
      if (t === "campaign_pauses" && cols === "id") hooks.afterList?.();
      return out;
    };
    const answer = () => {
      const d = run();
      const count = wantCount ? tables[t].filter((r) => filters.every((f) => f(r))).length : null;
      return d === null ? { data: null, error: { message: "db failed (test)" }, count: null } : { data: d, error: null, count };
    };
    const q: Record<string, unknown> = {
      select: (c?: string, o?: { count?: string }) => { if (mode === "select") { cols = c ?? "*"; wantCount = !!o?.count; } return q; },
      range: (_a: number, b: number) => { lim = b + 1; return q; },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return q; },
      order: () => q,
      limit: (n: number) => { lim = n; return q; },
      update: (p: Row) => { mode = "update"; patch = p; fail = !!hooks.failUpdate?.(t, p); return q; },
      insert: (r: Row) => {
        mode = "insert";
        if (hooks.failInsert?.(t)) { fail = true; return q; }
        const defaults = t === "campaign_pauses"
          ? { status: "scheduled", was_off_already: false, tries: 0, last_error: null, off_at: null, on_at: null, history: [], lock_until: null, pending_step: null, alerted: null, headsup_sent: false }
          : t === "alerts" ? { status: "open" } : {};
        inserted = { id: nextId++, ...defaults, ...structuredClone(r) };
        tables[t].push(inserted);
        return q;
      },
      single: async () => { const a = answer(); return a.data?.[0] ? { data: a.data[0], error: null } : { data: null, error: a.error ?? { message: "none" } }; },
      maybeSingle: async () => { const a = answer(); return { data: a.data?.[0] ?? null, error: a.error }; },
      then: (res: (v: unknown) => void) => res(answer()),
    };
    return q;
  };
  return { svc: { from } as never, tables };
}

const SEED = {
  meta_ad_status: [{ campaign_id: "12345678", account_id: "99999", campaign_name: "Brows – Leads – Dec" }],
  performance_overview: [{ sheet_row: 7, business_name: "Archery Brow Bar", ad_account_name: "Archery Brow Bar", acct_key: "archery brow bar", client_status: "Live" }],
  meta_ad_accounts: [{ account_id: "99999", name: "Archery Brow Bar" }],
};
const TZ = "America/Chicago";

/* Fake Facebook: one campaign whose on/off we control; every change recorded. */
function fakeFb(start: "ACTIVE" | "PAUSED" = "ACTIVE", o: { refuse?: "ACTIVE" | "PAUSED" | "both"; slow?: number } = {}) {
  const state = { status: start as string, sends: [] as SwitchInput[], refuse: o.refuse };
  const switcher = async (_svc: unknown, inp: SwitchInput): Promise<SwitchResult> => {
    state.sends.push(inp);
    if (o.slow) await new Promise((r) => setTimeout(r, o.slow));
    if (state.refuse === "both" || state.refuse === inp.to) return { ok: false, error: "Facebook refused: test." };
    if (state.status === inp.to) return { ok: true, from: state.status, to: inp.to, now: state.status, effective: state.status, logId: null, same: true };
    const from = state.status; state.status = inp.to;
    return { ok: true, from, to: inp.to, now: inp.to, effective: inp.to, logId: 1 };
  };
  const readStatus = async () => ({ ok: true as const, status: state.status });
  return { state, switcher, readStatus };
}
function deps(fb: ReturnType<typeof fakeFb>, now: number, texts: string[]): Deps {
  return { now, switcher: fb.switcher as Deps["switcher"], readStatus: fb.readStatus, notify: async (_s, m) => { texts.push(m); return null; } };
}

const NOW = Date.parse("2026-12-16T15:00:00Z"); // 9 AM Chicago, 12/16
const OFF = at8("2026-12-18", TZ);
const ON = at8("2026-12-28", TZ);
const MIN = 60_000;
const set = (svc: never, d: Deps, offOn = "2026-12-18", backOn = "2026-12-28") =>
  setPause(svc, { campaignId: "12345678", accountId: "99999", sheetRow: 7, offOn, backOn, tz: TZ, who: "owner" }, d);
const pause = (tables: Record<string, Row[]>) => tables.campaign_pauses[0] as unknown as PauseRow;

describe("pause dates — time math", () => {
  it("8 AM Chicago in December is 14:00 UTC", () => {
    assert.equal(new Date(at8("2026-12-18", TZ)).toISOString(), "2026-12-18T14:00:00.000Z");
  });
  it("8 AM Pacific in July is 15:00 UTC (summer time)", () => {
    assert.equal(new Date(at8("2026-07-01", "America/Los_Angeles")).toISOString(), "2026-07-01T15:00:00.000Z");
  });
  it("clock-change days are right (spring forward 03/08, fall back 11/01)", () => {
    assert.equal(new Date(at8("2026-03-08", "America/Los_Angeles")).toISOString(), "2026-03-08T15:00:00.000Z");
    assert.equal(new Date(at8("2026-11-01", "America/Los_Angeles")).toISOString(), "2026-11-01T16:00:00.000Z");
    assert.equal(new Date(at8("2026-03-08", "America/New_York")).toISOString(), "2026-03-08T12:00:00.000Z");
    assert.equal(new Date(at8("2026-03-08", "America/Phoenix")).toISOString(), "2026-03-08T15:00:00.000Z");
  });
  it("today is read in her zone", () => {
    assert.equal(dayIn("Pacific/Honolulu", Date.parse("2026-12-17T05:00:00Z")), "2026-12-16");
  });
  it("refuses bad dates", () => {
    assert.match(checkDates({ offOn: "2026-12-20", backOn: "2026-12-19", tz: TZ }, NOW)!, /after/);
    assert.match(checkDates({ offOn: "2026-12-10", backOn: "2026-12-19", tz: TZ }, NOW)!, /past/);
    assert.match(checkDates({ offOn: "2026-12-18", backOn: "2027-06-19", tz: TZ }, NOW)!, /at most/);
    assert.match(checkDates({ offOn: "2026-12-18", backOn: "2026-12-28", tz: "Mars/Base" }, NOW)!, /time zone/);
    assert.equal(checkDates({ offOn: "2026-12-18", backOn: "2026-12-28", tz: TZ }, NOW), null);
  });
});

describe("pause dates — set, change", () => {
  it("saves one pause, and a second save changes the same one; nothing sent to Facebook", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    assert.ok((await set(svc, deps(fb, NOW, texts))).ok);
    const b = await set(svc, deps(fb, NOW + MIN, texts), "2026-12-19", "2026-12-30");
    assert.ok(b.ok && b.changed);
    assert.equal(tables.campaign_pauses.length, 1);
    assert.equal(pause(tables).off_on, "2026-12-19");
    assert.equal(pause(tables).history.length, 2);
    assert.equal(fb.state.sends.length, 0);
  });
  it("refuses a campaign from another client's ad account", async () => {
    const { svc } = fakeDb({ ...SEED, meta_ad_accounts: [{ account_id: "99999", name: "Someone Else Studio" }] });
    const r = await set(svc, deps(fakeFb(), NOW, []));
    assert.ok(!r.ok && /not this client's ad account/.test(r.error));
  });
  it("during the pause only the back-on day can change", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    await runPauses(svc, deps(fb, OFF, []));
    assert.ok(!(await set(svc, deps(fb, OFF + 10 * MIN, []), "2026-12-20", "2026-12-30")).ok);
    assert.ok((await set(svc, deps(fb, OFF + 10 * MIN, []), "2026-12-18", "2026-12-30")).ok);
  });
  it("remembers the campaign was already off when the pause was set", async () => {
    const { svc, tables } = fakeDb(SEED);
    await set(svc, deps(fakeFb("PAUSED"), NOW, []));
    assert.equal(pause(tables).off_at_set, true);
  });
});

describe("pause dates — who did it (same people as the switch)", () => {
  it("records who set, changed and cancelled, with their role; the off text says who set it", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await setPause(svc, { campaignId: "12345678", accountId: "99999", sheetRow: 7, offOn: "2026-12-18", backOn: "2026-12-28", tz: TZ, who: "stephanie@studio.test (coach)" }, deps(fb, NOW, texts));
    await setPause(svc, { campaignId: "12345678", accountId: "99999", sheetRow: 7, offOn: "2026-12-18", backOn: "2026-12-29", tz: TZ, who: "marie@studio.test (media buyer)" }, deps(fb, NOW + MIN, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    assert.match(texts[0], /Set by stephanie@studio\.test \(coach\)/);
    await cancelPause(svc, "12345678", "nicolas@studio.test (admin)", { turnOn: true }, deps(fb, OFF + 60 * MIN, texts));
    const p = pause(tables);
    assert.equal(p.set_by, "stephanie@studio.test (coach)");
    assert.deepEqual(p.history.map((h) => h.by ?? "timer"), ["stephanie@studio.test (coach)", "marie@studio.test (media buyer)", "timer", "nicolas@studio.test (admin)"]);
  });
});

describe("pause dates — cancel (MUST 1)", () => {
  it("before the off day: nothing sent to Facebook", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    const r = await cancelPause(svc, "12345678", "owner", { turnOn: false }, deps(fb, NOW + MIN, []));
    assert.ok(r.ok && !r.turnedOn);
    assert.equal(pause(tables).status, "cancelled");
    assert.equal(fb.state.sends.length, 0);
  });
  it("during the pause: 'Cancel and turn on now' turns it on", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    await runPauses(svc, deps(fb, OFF, []));
    const r = await cancelPause(svc, "12345678", "owner", { turnOn: true }, deps(fb, OFF + 60 * MIN, []));
    assert.ok(r.ok && r.turnedOn);
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(pause(tables).status, "cancelled");
  });
  it("during the pause: 'Cancel and leave it off' leaves it off", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    await runPauses(svc, deps(fb, OFF, []));
    const sends = fb.state.sends.length;
    const r = await cancelPause(svc, "12345678", "owner", { turnOn: false }, deps(fb, OFF + 60 * MIN, []));
    assert.ok(r.ok && !r.turnedOn);
    assert.equal(fb.state.status, "PAUSED");
    assert.equal(fb.state.sends.length, sends, "nothing sent to Facebook");
    assert.equal(pause(tables).status, "cancelled");
    await runPauses(svc, deps(fb, ON, []));
    assert.equal(fb.state.status, "PAUSED", "the timer does not turn it on later");
  });
  it("Facebook refuses the turn-on (archived campaign): the pause can still be closed", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    await runPauses(svc, deps(fb, OFF, []));
    fb.state.refuse = "ACTIVE";
    const r = await cancelPause(svc, "12345678", "owner", { turnOn: true }, deps(fb, OFF + 60 * MIN, []));
    assert.ok(!r.ok && r.canLeaveOff);
    assert.equal(pause(tables).status, "paused");
    const r2 = await cancelPause(svc, "12345678", "owner", { turnOn: false }, deps(fb, OFF + 61 * MIN, []));
    assert.ok(r2.ok);
    assert.equal(pause(tables).status, "cancelled");
  });
});

describe("pause dates — the 30-minute timer", () => {
  it("happy path: nothing before 8 AM, off at 8 AM, heads-up the day before, on at the back-on day", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF - MIN, texts));
    assert.equal(fb.state.status, "ACTIVE", "7:59 AM: not yet");
    await runPauses(svc, deps(fb, OFF, texts));
    assert.equal(fb.state.status, "PAUSED");
    await runPauses(svc, deps(fb, at8("2026-12-22", TZ), texts));
    assert.equal(fb.state.status, "PAUSED", "middle of the pause: stays off");
    await runPauses(svc, deps(fb, at8("2026-12-27", TZ), texts));
    await runPauses(svc, deps(fb, at8("2026-12-27", TZ) + 30 * MIN, texts));
    await runPauses(svc, deps(fb, ON + 30 * MIN, texts));
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(pause(tables).status, "done");
    assert.equal(texts.length, 3, texts.join("\n"));
    assert.match(texts[0], /turned off as planned \(12\/18/);
    assert.match(texts[1], /tomorrow \(12\/28\) 8:00 AM her time we turn .* back ON/);
    assert.match(texts[2], /is back on \(12\/28/);
    assert.ok(fb.state.sends.every((s) => s.sheetRow === undefined && /pause timer/.test(s.who)), "timer never uses the saved sheet row");
  });
  it("already OFF when the pause started: heads-up says it stays off, and it is NOT turned on at the end (Max 5)", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("PAUSED"); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    assert.match(texts[0], /was already off/);
    await runPauses(svc, deps(fb, at8("2026-12-27", TZ), texts));
    assert.match(texts[1], /ends tomorrow.*already OFF when the pause started, so we will leave it OFF/);
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(fb.state.status, "PAUSED");
    assert.equal(fb.state.sends.filter((x) => x.to === "ACTIVE").length, 0, "never turned on");
    assert.equal(pause(tables).status, "done");
    assert.match(texts[2], /already OFF before the pause, so we left it OFF/);
  });
  it("heads-up warns when she is not Live", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    tables.performance_overview[0].client_status = "Paused";
    await runPauses(svc, deps(fb, at8("2026-12-27", TZ), texts));
    assert.match(texts[1], /marked "Paused".*will NOT turn it on/);
  });
  it("1-day pause also gets the heads-up: right after it turns off (Max 6)", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await setPause(svc, { campaignId: "12345678", accountId: "99999", sheetRow: 7, offOn: "2026-12-18", backOn: "2026-12-19", tz: TZ, who: "owner" }, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    await runPauses(svc, deps(fb, OFF + 30 * MIN, texts));
    assert.match(texts[1], /tomorrow \(12\/19\) 8:00 AM her time we turn .* back ON/);
    await runPauses(svc, deps(fb, at8("2026-12-19", TZ), texts));
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(texts.filter((x) => x.startsWith("⏰")).length, 1, "one heads-up only");
  });
  it("someone turns it back on during the pause: not turned off again, and he is told who", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    fb.state.status = "ACTIVE";
    tables.fb_campaign_switch_log.push({ campaign_id: "12345678", to_status: "ACTIVE", result: "done", who: "boss@studio.test", created_at: new Date(OFF + 60 * MIN).toISOString() });
    await runPauses(svc, deps(fb, at8("2026-12-20", TZ), texts));
    assert.equal(pause(tables).status, "ended_by_hand");
    assert.match(texts.at(-1)!, /turned back ON by boss@studio\.test on the dashboard/);
    const sends = fb.state.sends.length;
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(fb.state.sends.length, sends, "nothing more is sent");
  });
  it("turned on outside the dashboard: says so (not 'someone else')", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    fb.state.status = "ACTIVE";
    await runPauses(svc, deps(fb, at8("2026-12-20", TZ), texts));
    assert.match(texts.at(-1)!, /outside the dashboard/);
  });
  it("someone turns it OFF during the pause: still turned on at the end", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(fb.state.status, "ACTIVE");
  });
  it("no client name saved: texts say 'This client', never 'null'", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    pause(tables).client = null;
    await runPauses(svc, deps(fb, OFF, texts));
    assert.match(texts[0], /^⏸ This client:/);
    assert.ok(!texts.some((t) => /null/.test(t)));
  });
});

describe("pause dates — safety (SHOULD 2–7)", () => {
  it("(2) a cancel seconds before the run wins: nothing sent", async () => {
    let cancelled = false;
    const hooks: Hooks = {};
    const { svc, tables } = fakeDb(SEED, hooks);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    hooks.afterList = () => { if (!cancelled) { cancelled = true; tables.campaign_pauses[0].status = "cancelled"; } };
    await runPauses(svc, deps(fb, OFF, texts));
    assert.equal(fb.state.sends.length, 0);
    assert.equal(texts.length, 0);
  });
  it("(2) a date change seconds before the run wins (new off day not reached → nothing sent)", async () => {
    let changed = false;
    const hooks: Hooks = {};
    const { svc, tables } = fakeDb(SEED, hooks);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    hooks.afterList = () => { if (!changed) { changed = true; Object.assign(tables.campaign_pauses[0], { off_on: "2026-12-20", updated_at: new Date(OFF - 1000).toISOString() }); } };
    await runPauses(svc, deps(fb, OFF, texts));
    assert.equal(fb.state.sends.length, 0);
  });
  it("(2) set / cancel wait while the timer holds the lock", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    tables.campaign_pauses[0].lock_until = new Date(OFF + 2 * MIN).toISOString();
    const r = await cancelPause(svc, "12345678", "owner", { turnOn: false }, deps(fb, OFF, []));
    assert.ok(!r.ok && /timer is switching/.test(r.error));
  });
  it("(3) two runs at once: one change, one text, no false alert", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("ACTIVE", { slow: 20 }); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    const [a, b] = await Promise.all([runPauses(svc, deps(fb, OFF, texts)), runPauses(svc, deps(fb, OFF, texts))]);
    assert.equal(fb.state.sends.length, 1);
    assert.equal(a.off + b.off, 1);
    assert.equal(a.busy + b.busy, 1);
    assert.equal(tables.alerts.length, 0);
    assert.equal(texts.length, 1);
    assert.match(texts[0], /turned off as planned/);
  });
  it("(4) back-on retries stop after MAX_TRIES: one final red box, clear end state, 2 texts in total", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    texts.length = 0;
    fb.state.refuse = "ACTIVE";
    for (let i = 0; i < MAX_TRIES + 5; i++) await runPauses(svc, deps(fb, ON + i * 30 * MIN, texts));
    assert.equal(fb.state.sends.filter((s) => s.to === "ACTIVE").length, MAX_TRIES);
    assert.equal(pause(tables).status, "failed");
    assert.deepEqual(tables.alerts.map((a) => `${a.source_key}:${a.status}`).sort(), [`pause:${pause(tables).id}:gaveup:open`, `pause:${pause(tables).id}:on:resolved`]);
    assert.equal(texts.length, 2, texts.join("\n"));
    assert.match(texts[1], /gave up/);
  });
  it("(4) closing the red box by hand does not make a new box or text", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("ACTIVE", { refuse: "PAUSED" }); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    tables.alerts[0].status = "resolved"; // he closes it
    await runPauses(svc, deps(fb, OFF + 30 * MIN, texts));
    await runPauses(svc, deps(fb, OFF + 60 * MIN, texts));
    assert.equal(tables.alerts.length, 1);
    assert.equal(texts.length, 1);
  });
  it("(4) back-on refused, then OK: one box, one failure text, box closed, 'after a retry'", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    fb.state.refuse = "ACTIVE";
    for (let i = 0; i < 3; i++) await runPauses(svc, deps(fb, ON + i * 30 * MIN, texts));
    assert.equal(tables.alerts.length, 1);
    fb.state.refuse = undefined;
    await runPauses(svc, deps(fb, ON + 90 * MIN, texts));
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(tables.alerts[0].status, "resolved");
    assert.equal(texts.filter((t) => t.startsWith("🔴")).length, 1);
    assert.match(texts.at(-1)!, /after a retry/);
  });
  it("(5) the saved sheet row now belongs to another client: back-on still works (client found by ad account)", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    tables.performance_overview[0].sheet_row = 99;
    tables.performance_overview.push({ sheet_row: 7, business_name: "Other Studio", ad_account_name: "Other Studio", acct_key: "other studio", client_status: "Live" });
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(fb.state.status, "ACTIVE");
  });
  it("(5)(7) client confirmed NOT Live on the back-on day: left OFF and he is told", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    tables.performance_overview[0].client_status = "Paused";
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(fb.state.status, "PAUSED");
    assert.equal(pause(tables).status, "skipped");
    assert.match(texts.at(-1)!, /marked "Paused".*left it OFF/);
  });
  it("Max 1: client read fails, comes back cut short, or finds no row on the back-on day → pause KEPT, retried, turned on once she reads Live", async () => {
    for (const kind of ["error", "cut", "gone"] as const) {
      let broken = false;
      const { svc, tables } = fakeDb(SEED, {
        failSelect: (t) => kind === "error" && broken && t === "performance_overview",
        cutShort: (t) => kind === "cut" && broken && t === "performance_overview",
      });
      const fb = fakeFb(); const texts: string[] = [];
      await set(svc, deps(fb, NOW, texts));
      await runPauses(svc, deps(fb, OFF, texts));
      const saved = structuredClone(tables.performance_overview);
      broken = true;
      if (kind === "gone") tables.performance_overview.length = 0;
      for (let i = 0; i < 3; i++) await runPauses(svc, deps(fb, ON + i * 30 * MIN, texts));
      assert.equal(pause(tables).status, "paused", kind);
      assert.equal(fb.state.status, "PAUSED", kind);
      assert.equal(tables.alerts.length, 0, `${kind}: no red box before the cap`);
      assert.equal(texts.length, 1, `${kind}: no text before the cap`); // only the "turned off" text
      broken = false;
      if (kind === "gone") tables.performance_overview.push(...saved);
      await runPauses(svc, deps(fb, ON + 90 * MIN, texts));
      assert.equal(fb.state.status, "ACTIVE", kind);
      assert.equal(pause(tables).status, "done", kind);
    }
  });
  it("Max 1: client can't be checked for a whole day → one red box + one text, still OFF", async () => {
    let broken = false;
    const { svc, tables } = fakeDb(SEED, { failSelect: (t) => broken && t === "performance_overview" });
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    broken = true;
    for (let i = 0; i < MAX_TRIES + 3; i++) await runPauses(svc, deps(fb, ON + i * 30 * MIN, texts));
    assert.equal(pause(tables).status, "failed");
    assert.equal(fb.state.status, "PAUSED");
    assert.equal(tables.alerts.length, 1);
    assert.match(String(tables.alerts[0].title), /Could not check if .* is Live/);
    assert.equal(texts.filter((x) => x.startsWith("🔴")).length, 1);
  });
  it("Max 2: two client rows share the ad account name and the saved row no longer matches → NOT guessed (kept, retried)", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    tables.performance_overview[0].sheet_row = 99;
    tables.performance_overview.push({ sheet_row: 50, business_name: "Archery Brow Bar", ad_account_name: "Archery Brow Bar", acct_key: "archery brow bar", client_status: "Paused" });
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(pause(tables).status, "paused");
    assert.equal(fb.state.status, "PAUSED");
    assert.match(String(pause(tables).last_error), /2 client rows match/);
  });
  it("Max 2: exact client (saved row, same ad account) wins over another row with the same name", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    tables.performance_overview.push({ sheet_row: 50, business_name: "Archery Brow Bar", ad_account_name: "Archery Brow Bar", acct_key: "archery brow bar", client_status: "Paused" });
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(fb.state.status, "ACTIVE");
  });
  it("Max 3: set and cancel refuse clearly when the database read fails (no duplicate, no false 'no pause')", async () => {
    let broken = false;
    const { svc, tables } = fakeDb(SEED, { failSelect: (t) => broken && t === "campaign_pauses" });
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    broken = true;
    const a = await set(svc, deps(fb, NOW + MIN, texts));
    assert.ok(!a.ok && /Could not read the pauses/.test(a.error));
    const b = await cancelPause(svc, "12345678", "owner", { turnOn: false }, deps(fb, NOW + MIN, texts));
    assert.ok(!b.ok && /Could not read the pauses/.test(b.error));
    assert.equal(tables.campaign_pauses.length, 1);
  });
  it("Max 3: a red box that can't be closed is reported (timer errors + cancel note)", async () => {
    let broken = false;
    const { svc, tables } = fakeDb(SEED, { failUpdate: (t) => broken && t === "alerts" });
    const fb = fakeFb("ACTIVE", { refuse: "PAUSED" }); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    assert.equal(tables.alerts.length, 1);
    broken = true;
    const r = await cancelPause(svc, "12345678", "owner", { turnOn: false }, deps(fb, OFF + MIN, texts));
    assert.ok(r.ok && /could not be closed/.test(r.note ?? ""));
  });
  it("Max 4: 'Cancel and leave it off' never calls Facebook", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    const sends = fb.state.sends.length;
    const noFb: Deps = { ...deps(fb, OFF + MIN, texts), switcher: async () => { throw new Error("no Facebook key"); }, readStatus: async () => { throw new Error("no Facebook key"); } };
    const r = await cancelPause(svc, "12345678", "owner", { turnOn: false }, noFb);
    assert.ok(r.ok);
    assert.equal(pause(tables).status, "cancelled");
    assert.equal(fb.state.sends.length, sends);
  });
  it("(6) save fails after a real turn-off: next run says 'turned off', not 'was already off'", async () => {
    let failOnce = true;
    const { svc, tables } = fakeDb(SEED, { failUpdate: (t, p) => { if (t === "campaign_pauses" && p.status === "paused" && failOnce) { failOnce = false; return true; } return false; } });
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    const r1 = await runPauses(svc, deps(fb, OFF, texts));
    assert.equal(fb.state.status, "PAUSED");
    assert.equal(texts.length, 0);
    assert.equal(r1.errors.length, 1);
    await runPauses(svc, deps(fb, OFF + 1 * MIN, texts)); // lock (3 min) still held → waits
    assert.equal(texts.length, 0);
    await runPauses(svc, deps(fb, OFF + 30 * MIN, texts));
    assert.equal(pause(tables).status, "paused");
    assert.equal(pause(tables).was_off_already, false);
    assert.match(texts[0], /turned off as planned/);
  });
  it("(6) the alert box can't be saved: still only ONE failure text", async () => {
    const { svc } = fakeDb(SEED, { failInsert: (t) => t === "alerts" });
    const fb = fakeFb("ACTIVE", { refuse: "PAUSED" }); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    for (let i = 0; i < 4; i++) await runPauses(svc, deps(fb, OFF + i * 30 * MIN, texts));
    assert.equal(texts.length, 1);
  });
  it("turn-off refused the whole time: closed at the back-on day, nothing changed", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("ACTIVE", { refuse: "PAUSED" }); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(pause(tables).status, "done");
    assert.equal(tables.alerts[0].status, "resolved");
    assert.equal(fb.state.status, "ACTIVE");
  });
  it("never touches client status, billing or other tables", async () => {
    const { svc, tables } = fakeDb(SEED);
    const before = JSON.stringify({ p: tables.performance_overview, a: tables.meta_ad_accounts, s: tables.meta_ad_status });
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, OFF, texts));
    await runPauses(svc, deps(fb, ON, texts));
    assert.equal(JSON.stringify({ p: tables.performance_overview, a: tables.meta_ad_accounts, s: tables.meta_ad_status }), before);
    assert.deepEqual(Object.keys(tables).sort(), ["alerts", "campaign_pauses", "fb_campaign_switch_log", "meta_ad_accounts", "meta_ad_status", "performance_overview"]);
  });
});

/* Task 141 (owner 12/18/2026): "Start on" — an OFF campaign turns ON on one date. */
describe("start on (one date, OFF campaign)", () => {
  const start = (svc: never, d: Deps, startOn = "2027-01-01") =>
    setStartOn(svc, { campaignId: "12345678", accountId: "99999", sheetRow: 7, startOn, tz: TZ, who: "owner (Owner)" }, d);
  it("OFF campaign: nothing before 8 AM on the day, turned ON at 8 AM, saved in the history, no texts", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("PAUSED"); const texts: string[] = [];
    const r = await start(svc, deps(fb, NOW, texts));
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(fb.state.sends.length, 0, "setting it changes nothing on Facebook");
    const JAN1 = at8("2027-01-01", TZ);
    await runPauses(svc, deps(fb, at8("2026-12-25", TZ), texts));
    await runPauses(svc, { ...deps(fb, JAN1 - MIN, texts), notify: undefined });
    assert.equal(fb.state.status, "PAUSED", "7:59 AM: not yet");
    await runPauses(svc, { ...deps(fb, JAN1, texts), notify: undefined });
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(fb.state.sends.length, 1);
    assert.equal(pause(tables).status, "done");
    assert.ok(pause(tables).history.some((h) => /turned on \(start date\)/.test(h.what)));
    assert.ok(pause(tables).history[0].by === "owner (Owner)");
  });
  it("no owner texts by default (Task 137)", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb("PAUSED");
    await start(svc, { now: NOW, switcher: fb.switcher as Deps["switcher"], readStatus: fb.readStatus });
    const res = await runPauses(svc, { now: at8("2027-01-01", TZ), switcher: fb.switcher as Deps["switcher"], readStatus: fb.readStatus });
    assert.equal(res.on, 1); assert.equal(res.texts, 0);
  });
  it("refuses an ON campaign, a past/today date, and when Facebook can't be read", async () => {
    const { svc } = fakeDb(SEED); const texts: string[] = [];
    assert.match(JSON.stringify(await start(svc, deps(fakeFb("ACTIVE"), NOW, texts))), /ON now. Use Pause/);
    assert.match(JSON.stringify(await start(svc, deps(fakeFb("PAUSED"), NOW, texts), "2026-12-16")), /tomorrow or later/);
    const bad = { now: NOW, readStatus: async () => ({ ok: false as const, error: "x" }) };
    assert.match(JSON.stringify(await start(svc, bad)), /Could not read the campaign/);
  });
  it("change the date; cancel leaves it OFF and never calls Facebook", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("PAUSED"); const texts: string[] = [];
    await start(svc, deps(fb, NOW, texts));
    const r2 = await start(svc, deps(fb, NOW, texts), "2027-01-05");
    assert.ok(r2.ok && r2.changed);
    assert.equal(pause(tables).back_on, "2027-01-05");
    const c = await cancelPause(svc, "12345678", "owner", { turnOn: true }, deps(fb, NOW, texts));
    assert.ok(c.ok && !c.turnedOn);
    assert.equal(fb.state.sends.length, 0);
    assert.equal(pause(tables).status, "cancelled");
  });
  it("someone turns it on by hand before the date: we stop", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("PAUSED"); const texts: string[] = [];
    await start(svc, deps(fb, NOW, texts));
    fb.state.status = "ACTIVE";
    await runPauses(svc, deps(fb, NOW + 30 * MIN, texts));
    assert.equal(pause(tables).status, "ended_by_hand");
  });
  it("not Live on the start date: left OFF", async () => {
    const seed = structuredClone(SEED); seed.performance_overview[0].client_status = "Paused";
    const { svc, tables } = fakeDb(seed);
    const fb = fakeFb("PAUSED"); const texts: string[] = [];
    await start(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2027-01-01", TZ), texts));
    assert.equal(fb.state.status, "PAUSED");
    assert.equal(pause(tables).status, "skipped");
  });
  it("a normal pause and a start date can't be mixed on one campaign", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb("PAUSED"); const texts: string[] = [];
    await start(svc, deps(fb, NOW, texts));
    assert.match(JSON.stringify(await set(svc, deps(fb, NOW, texts))), /start date set/);
  });
});

/* Task 142: Facebook refuses → ONE task to the person who set it (built OFF), and plain words. */
describe("refused: task to who set it + plain words", () => {
  it("off by default: no task, no error", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("ACTIVE", { refuse: "PAUSED" }); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    const res = await runPauses(svc, deps(fb, OFF, texts));
    assert.deepEqual(res.errors, []);
    assert.ok(!pause(tables).history.some((h) => /task/.test(h.what)));
  });
  it("on: ONE task on the first refusal (not every 30 minutes), written in the history", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("ACTIVE", { refuse: "PAUSED" }); const texts: string[] = [];
    const sent: string[] = [];
    const setterTask = async (_s: unknown, p: PauseRow, title: string, body: string) => { sent.push(`${p.set_by}|${title}|${body}`); return "task sent to owner"; };
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, { ...deps(fb, OFF, texts), setterTask });
    await runPauses(svc, { ...deps(fb, OFF + 30 * MIN, texts), setterTask });
    assert.equal(sent.length, 1, sent.join("\n"));
    assert.match(sent[0], /Not paused/);
    assert.match(sent[0], /still ON/);
    assert.ok(pause(tables).history.some((h) => h.what === "task sent to owner"));
  });
  it("plain words", async () => {
    const { failWords } = await import("./pause-words");
    assert.equal(failWords("Facebook refused: our switch key does not have the right to change this ad account's campaigns."), "Facebook refused, no rights on this ad account");
    assert.equal(failWords("client check: no client row matches"), "could not check if she is Live");
    assert.equal(failWords("weird"), "Facebook refused");
  });
});
