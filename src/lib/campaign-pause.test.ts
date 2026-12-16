import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { at8, cancelPause, checkDates, dayIn, runPauses, setPause, type Deps, type PauseRow } from "./campaign-pause";
import type { SwitchInput, SwitchResult } from "./fb-campaign-switch";

/* Tiny in-memory Supabase: select / eq / in / order / limit / single / maybeSingle / insert / update. */
type Row = Record<string, unknown>;
function fakeDb(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = { campaign_pauses: [], alerts: [], ...structuredClone(seed) };
  let nextId = 1;
  const from = (t: string) => {
    tables[t] ??= [];
    const filters: ((r: Row) => boolean)[] = [];
    let mode: "select" | "update" | "insert" = "select";
    let patch: Row = {};
    let inserted: Row | null = null;
    let lim = Infinity;
    const rows = () => tables[t].filter((r) => filters.every((f) => f(r))).slice(0, lim);
    const run = () => {
      if (mode === "update") { const hit = rows(); hit.forEach((r) => Object.assign(r, patch)); return hit; }
      if (mode === "insert") return [inserted!];
      return rows();
    };
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return q; },
      order: () => q,
      limit: (n: number) => { lim = n; return q; },
      update: (p: Row) => { mode = "update"; patch = p; return q; },
      insert: (r: Row) => {
        mode = "insert";
        const defaults = t === "campaign_pauses"
          ? { status: "scheduled", was_off_already: false, tries: 0, last_error: null, off_at: null, on_at: null, history: [] }
          : t === "alerts" ? { status: "open" } : {};
        inserted = { id: nextId++, ...defaults, ...structuredClone(r) };
        tables[t].push(inserted);
        return q;
      },
      single: async () => { const r = run(); return r[0] ? { data: r[0], error: null } : { data: null, error: { message: "none" } }; },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (res: (v: unknown) => void) => res({ data: run(), error: null }),
    };
    return q;
  };
  return { svc: { from } as never, tables };
}

const SEED = {
  meta_ad_status: [{ campaign_id: "12345678", account_id: "99999", campaign_name: "Brows – Leads – Dec" }],
  performance_overview: [{ sheet_row: 7, business_name: "Archery Brow Bar", ad_account_name: "Archery Brow Bar", acct_key: "archery brow bar" }],
  meta_ad_accounts: [{ account_id: "99999", name: "Archery Brow Bar" }],
};
const TZ = "America/Chicago";

/* Fake Facebook: one campaign whose on/off we control; every change recorded. */
function fakeFb(start: "ACTIVE" | "PAUSED" = "ACTIVE", o: { refuse?: "ACTIVE" | "PAUSED" | "both" } = {}) {
  const state = { status: start as string, sends: [] as SwitchInput[] };
  const switcher = async (_svc: unknown, inp: SwitchInput): Promise<SwitchResult> => {
    state.sends.push(inp);
    if (o.refuse === "both" || o.refuse === inp.to) return { ok: false, error: "Facebook refused: test." };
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
const set = (svc: never, d: Deps, offOn = "2026-12-18", backOn = "2026-12-28") =>
  setPause(svc, { campaignId: "12345678", accountId: "99999", sheetRow: 7, offOn, backOn, tz: TZ, who: "owner" }, d);

describe("pause dates — time math", () => {
  it("8 AM Chicago in December is 14:00 UTC", () => {
    assert.equal(new Date(at8("2026-12-18", TZ)).toISOString(), "2026-12-18T14:00:00.000Z");
  });
  it("8 AM Pacific in July is 15:00 UTC (summer time)", () => {
    assert.equal(new Date(at8("2026-07-01", "America/Los_Angeles")).toISOString(), "2026-07-01T15:00:00.000Z");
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

describe("pause dates — set, change, cancel", () => {
  it("saves one pause, and a second save changes the same one", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    const a = await set(svc, deps(fb, NOW, texts));
    assert.ok(a.ok);
    const b = await set(svc, deps(fb, NOW, texts), "2026-12-19", "2026-12-30");
    assert.ok(b.ok && b.changed);
    assert.equal(tables.campaign_pauses.length, 1);
    const p = tables.campaign_pauses[0] as unknown as PauseRow;
    assert.equal(p.off_on, "2026-12-19");
    assert.equal(p.history.length, 2);
    assert.equal(fb.state.sends.length, 0, "setting a pause changes nothing on Facebook");
  });
  it("refuses a campaign from another client's ad account", async () => {
    const { svc } = fakeDb({ ...SEED, meta_ad_accounts: [{ account_id: "99999", name: "Someone Else Studio" }] });
    const r = await set(svc, deps(fakeFb(), NOW, []));
    assert.ok(!r.ok && /not this client's ad account/.test(r.error));
  });
  it("cancel before the off day: nothing sent to Facebook", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    const r = await cancelPause(svc, "12345678", "owner", deps(fb, NOW, []));
    assert.ok(r.ok && !r.turnedOn);
    assert.equal(tables.campaign_pauses[0].status, "cancelled");
    assert.equal(fb.state.sends.length, 0);
  });
  it("cancel during the pause turns it back on now", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ) + 60_000, texts));
    assert.equal(fb.state.status, "PAUSED");
    const r = await cancelPause(svc, "12345678", "owner", deps(fb, at8("2026-12-20", TZ), texts));
    assert.ok(r.ok && r.turnedOn);
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(tables.campaign_pauses[0].status, "cancelled");
  });
  it("during the pause only the back-on day can change", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb();
    await set(svc, deps(fb, NOW, []));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), []));
    const bad = await set(svc, deps(fb, at8("2026-12-19", TZ), []), "2026-12-20", "2026-12-30");
    assert.ok(!bad.ok);
    const ok = await set(svc, deps(fb, at8("2026-12-19", TZ), []), "2026-12-18", "2026-12-30");
    assert.ok(ok.ok);
  });
});

describe("pause dates — the 30-minute timer", () => {
  it("full happy path: nothing before 8 AM, off at 8 AM, on at 8 AM on the back-on day, 2 texts", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ) - 60_000, texts));
    assert.equal(fb.state.status, "ACTIVE", "7:59 AM: not yet");
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), texts));
    assert.equal(fb.state.status, "PAUSED");
    assert.equal(tables.campaign_pauses[0].status, "paused");
    await runPauses(svc, deps(fb, at8("2026-12-22", TZ), texts));
    assert.equal(fb.state.status, "PAUSED", "middle of the pause: stays off");
    await runPauses(svc, deps(fb, at8("2026-12-28", TZ) + 30 * 60_000, texts));
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(tables.campaign_pauses[0].status, "done");
    assert.equal(texts.length, 2);
    assert.match(texts[0], /turned off as planned \(12\/18/);
    assert.match(texts[1], /is back on \(12\/28/);
    assert.ok(fb.state.sends.every((s) => s.sheetRow === 7 && /pause timer/.test(s.who)), "every change goes through the switch with the client's row");
  });
  it("already off on the start day: left off, still turned on at the end", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("PAUSED"); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), texts));
    assert.equal(tables.campaign_pauses[0].was_off_already, true);
    assert.match(texts[0], /was already off/);
    await runPauses(svc, deps(fb, at8("2026-12-28", TZ), texts));
    assert.equal(fb.state.status, "ACTIVE");
  });
  it("someone turns it back on during the pause: we do NOT turn it off again, and tell him", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), texts));
    fb.state.status = "ACTIVE"; // the client turns it on herself
    await runPauses(svc, deps(fb, at8("2026-12-20", TZ), texts));
    assert.equal(tables.campaign_pauses[0].status, "ended_by_hand");
    assert.match(texts.at(-1)!, /turned back ON by someone else/);
    const sendsBefore = fb.state.sends.length;
    await runPauses(svc, deps(fb, at8("2026-12-28", TZ), texts));
    assert.equal(fb.state.sends.length, sendsBefore, "nothing more is sent after she took over");
  });
  it("someone turns it OFF during the pause: still turned on at the end", async () => {
    const { svc } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), texts));
    await runPauses(svc, deps(fb, at8("2026-12-28", TZ), texts));
    assert.equal(fb.state.status, "ACTIVE");
  });
  it("Facebook refuses the back-on: one red alert + one text, retry every run, then box closes and he is told", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), texts));
    const refusing = fakeFb("PAUSED", { refuse: "ACTIVE" });
    const t0 = at8("2026-12-28", TZ);
    await runPauses(svc, deps(refusing, t0, texts));
    await runPauses(svc, deps(refusing, t0 + 30 * 60_000, texts));
    await runPauses(svc, deps(refusing, t0 + 60 * 60_000, texts));
    assert.equal(refusing.state.sends.length, 3, "tried every run");
    assert.equal(tables.alerts.length, 1, "one red box, not three");
    assert.equal(tables.alerts[0].severity, "high");
    assert.equal(texts.filter((t) => t.startsWith("🔴")).length, 1, "one failure text, not three");
    assert.equal(tables.campaign_pauses[0].status, "paused");
    await runPauses(svc, deps(fb, t0 + 90 * 60_000, texts)); // Facebook says yes now
    assert.equal(fb.state.status, "ACTIVE");
    assert.equal(tables.campaign_pauses[0].status, "done");
    assert.equal(tables.alerts[0].status, "resolved");
    assert.match(texts.at(-1)!, /back on .*after a retry/);
  });
  it("Facebook refuses the turn-off the whole time: closed at the back-on day, nothing changed", async () => {
    const { svc, tables } = fakeDb(SEED);
    const fb = fakeFb("ACTIVE", { refuse: "PAUSED" }); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), texts));
    assert.equal(tables.alerts.length, 1);
    await runPauses(svc, deps(fb, at8("2026-12-28", TZ), texts));
    assert.equal(tables.campaign_pauses[0].status, "done");
    assert.equal(tables.alerts[0].status, "resolved");
    assert.equal(fb.state.status, "ACTIVE");
  });
  it("never touches anything but the campaign: no client status, billing or other tables written", async () => {
    const { svc, tables } = fakeDb(SEED);
    const before = JSON.stringify({ p: tables.performance_overview, a: tables.meta_ad_accounts, s: tables.meta_ad_status });
    const fb = fakeFb(); const texts: string[] = [];
    await set(svc, deps(fb, NOW, texts));
    await runPauses(svc, deps(fb, at8("2026-12-18", TZ), texts));
    await runPauses(svc, deps(fb, at8("2026-12-28", TZ), texts));
    assert.equal(JSON.stringify({ p: tables.performance_overview, a: tables.meta_ad_accounts, s: tables.meta_ad_status }), before);
    assert.deepEqual(Object.keys(tables).sort(), ["alerts", "campaign_pauses", "meta_ad_accounts", "meta_ad_status", "performance_overview"]);
  });
});
