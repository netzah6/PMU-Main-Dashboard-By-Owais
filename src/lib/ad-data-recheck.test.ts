import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inUsBusinessHours, nextRecheckAt, recheckAdData } from "./ad-data-recheck";
import { adDataState } from "./ad-data-status";

describe("inUsBusinessHours (Mon–Fri, 9 AM Eastern – 6 PM Pacific)", () => {
  const at = (iso: string) => inUsBusinessHours(new Date(iso));
  it("winter (EST/PST)", () => {
    assert.equal(at("2026-12-21T13:59:00Z"), false); // Mon 8:59 AM ET
    assert.equal(at("2026-12-21T14:05:00Z"), true); // Mon 9:05 AM ET
    assert.equal(at("2026-12-22T01:05:00Z"), true); // Mon 5:05 PM PT
    assert.equal(at("2026-12-22T02:05:00Z"), false); // Mon 6:05 PM PT
    assert.equal(at("2026-12-26T01:05:00Z"), true); // Fri 5:05 PM PT
    assert.equal(at("2026-12-26T15:05:00Z"), false); // Sat 10 AM ET
    assert.equal(at("2026-12-27T19:05:00Z"), false); // Sun
    assert.equal(at("2026-12-22T07:05:00Z"), false); // night
  });
  it("summer (EDT/PDT)", () => {
    assert.equal(at("2026-07-06T13:05:00Z"), true); // Mon 9:05 AM EDT
    assert.equal(at("2026-07-06T12:55:00Z"), false); // Mon 8:55 AM EDT
    assert.equal(at("2026-07-07T00:55:00Z"), true); // Mon 5:55 PM PDT
    assert.equal(at("2026-07-07T01:05:00Z"), false); // Mon 6:05 PM PDT
  });
});

describe("adDataState", () => {
  const now = Date.parse("2026-12-21T15:00:00Z");
  const fresh = now - 3 * 86400_000;
  const acct = new Map([["111", { name: "Old Acct", fresh: true }], ["222", { name: "New Acct", fresh: false }]]);
  it("green from the nightly read", () => assert.equal(adDataState("x", ["1"], { "1": { n: "Ad", a: "111", at: "2026-12-01T00:00:00Z" } }, acct, fresh).state, "ok"));
  it("green when an ad was just read, before the nightly read reaches her account", () => {
    const r = adDataState("x", ["1"], { "1": { n: "Ad", a: "222", at: "2026-12-21T14:05:00Z" } }, acct, fresh);
    assert.equal(r.state, "ok"); assert.equal(r.account, "New Acct");
  });
  it("an old read of a stale account is not green", () => assert.equal(adDataState("x", ["1"], { "1": { n: "Ad", a: "222", at: "2026-12-01T00:00:00Z" } }, acct, fresh).state, "waiting"));
  it("red when every ad was refused", () => assert.equal(adDataState("x", ["1", "2"], { "1": { miss: "a" }, "2": { miss: "b" } }, acct, fresh).state, "no_access"));
  it("orange when some ads were never tried", () => assert.equal(adDataState("x", ["1", "2"], { "1": { miss: "a" } }, acct, fresh).state, "waiting"));
  it("offboarded client is grey, whatever her ads", () => assert.equal(adDataState("x", ["1"], { "1": { miss: "a" } }, acct, fresh, true).state, "offboarded"));
  it("by choice stays grey-white", () => assert.equal(adDataState("nu-u-beauty-studio", ["1"], {}, acct, fresh).state, "by_choice"));
});

/* Tiny stand-in for the tables the re-check reads and writes. */
function fakeDb(names: Record<string, unknown>, leads: { slug: string; ad: string }[], offboarded: string[] = []) {
  const settings = new Map<string, unknown>([["meta_ad_names", names]]);
  const saved: Record<string, unknown>[] = [];
  const chain = (rows: unknown[]) => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "gte", "order", "neq", "eq"]) q[k] = () => q;
    q.range = async () => ({ data: rows, error: null });
    q.then = (res: (v: unknown) => void) => res({ data: rows, error: null });
    return q;
  };
  return {
    saved, settings,
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }) }) },
    from(table: string) {
      if (table === "onebox_leads") return chain(leads.map((l) => ({ slug: l.slug, click: { utm_content: l.ad } })));
      if (table === "meta_ad_accounts") return chain([]);
      if (table === "onebox_clients") return chain([...new Set(leads.map((l) => l.slug))].map((slug) => ({ slug, status: offboarded.includes(slug) ? "offboarded" : "live" })));
      if (table === "app_settings") {
        let key = "";
        const q: Record<string, unknown> = {
          select: () => q,
          eq: (_c: string, v: string) => { key = v; return q; },
          maybeSingle: async () => ({ data: settings.has(key) ? { value: settings.get(key) } : null }),
          upsert: async (row: { key: string; value: unknown }) => { settings.set(row.key, row.value); saved.push(row); return { error: null }; },
        };
        return q;
      }
      throw new Error(table);
    },
  };
}

const json = (body: unknown, ok = true) => ({ ok, json: async () => body, headers: new Headers() }) as unknown as Response;

describe("recheckAdData", () => {
  const pause = async () => {};
  it("a red client who approved turns green at once; green clients are not touched", async () => {
    const db = fakeDb(
      { "1000000": { miss: "2026-12-20T09:00:00Z", tries: 3 }, "2000000": { n: "Green ad", a: "999", at: new Date().toISOString() } },
      [{ slug: "red-studio", ad: "1000000" }, { slug: "green-studio", ad: "2000000" }],
    );
    const urls: string[] = [];
    const fetcher = (async (u: string) => { urls.push(u); return json({ name: "Brows ad", account_id: "555" }); }) as unknown as typeof fetch;
    const r = await recheckAdData(db as never, { tokens: ["t"], fetcher, pause });
    assert.deepEqual(r.results, [{ slug: "red-studio", before: "no_access", after: "ok", read: 1, refused: 0 }]);
    assert.equal(urls.filter((u) => u.includes("/2000000?")).length, 0);
    const saved = db.settings.get("meta_ad_names") as Record<string, { n?: string; a?: string }>;
    assert.equal(saved["1000000"].n, "Brows ad"); assert.equal(saved["1000000"].a, "555");
    assert.equal(saved["2000000"].a, "999"); // the rest is kept
  });
  it("still refused: at most 3 tries per client, stays red", async () => {
    const leads = ["1111111", "2222222", "3333333", "4444444", "5555555"].map((ad) => ({ slug: "red", ad }));
    const db = fakeDb(Object.fromEntries(leads.map((l) => [l.ad, { miss: "2026-12-20T09:00:00Z", tries: 1 }])), leads);
    let calls = 0;
    const fetcher = (async () => { calls++; return json({ error: { code: 100 } }, false); }) as unknown as typeof fetch;
    const r = await recheckAdData(db as never, { tokens: ["t"], fetcher, pause });
    assert.equal(calls, 3);
    assert.deepEqual(r.results, [{ slug: "red", before: "no_access", after: "no_access", read: 0, refused: 3 }]);
  });
  it("stops at once when Facebook says slow down", async () => {
    const db = fakeDb({}, [{ slug: "a", ad: "1111111" }, { slug: "b", ad: "2222222" }]);
    const fetcher = (async () => json({ error: { code: 17 } }, false)) as unknown as typeof fetch;
    const r = await recheckAdData(db as never, { tokens: ["t"], fetcher, pause });
    assert.match(String(r.stopped), /code 17/);
    assert.equal(db.saved.length, 0);
  });
  it("offboarded clients are skipped by the hourly check", async () => {
    const db = fakeDb({ "1111111": { miss: "x", tries: 1 } }, [{ slug: "gone", ad: "1111111" }, { slug: "red", ad: "2222222" }], ["gone"]);
    const urls: string[] = [];
    const fetcher = (async (u: string) => { urls.push(u); return json({ error: { code: 100 } }, false); }) as unknown as typeof fetch;
    const r = await recheckAdData(db as never, { tokens: ["t"], fetcher, pause });
    assert.deepEqual(r.results.map((x) => x.slug), ["red"]);
    assert.ok(urls.every((u) => !u.includes("/1111111?")));
  });
  it("button: only the named client", async () => {
    const db = fakeDb({}, [{ slug: "a", ad: "1111111" }, { slug: "b", ad: "2222222" }]);
    const urls: string[] = [];
    const fetcher = (async (u: string) => { urls.push(u); return json({ name: "Ad", account_id: "1111111" }); }) as unknown as typeof fetch;
    const r = await recheckAdData(db as never, { slugs: ["b"], tokens: ["t"], fetcher, pause });
    assert.deepEqual(r.results.map((x) => x.slug), ["b"]);
    assert.ok(urls.every((u) => u.includes("/2222222?")));
  });
});

describe("nextRecheckAt", () => {
  it("next :05 inside hours", () => assert.equal(nextRecheckAt(new Date("2026-12-21T22:20:00Z")).toISOString(), "2026-12-21T23:05:00.000Z"));
  it("after 6 PM Pacific → 9:05 AM Eastern next weekday", () => assert.equal(nextRecheckAt(new Date("2026-12-22T01:30:00Z")).toISOString(), "2026-12-22T14:05:00.000Z"));
  it("Friday evening → Monday morning", () => assert.equal(nextRecheckAt(new Date("2026-12-26T02:30:00Z")).toISOString(), "2026-12-28T14:05:00.000Z"));
});
