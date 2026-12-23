import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { switchCampaign, switchTokens, plainError, type Fetcher } from "./fb-campaign-switch";

/* Fake Supabase: just the calls switchCampaign makes. */
function fakeSvc(opts: { known?: boolean; busy?: boolean; logFails?: boolean; acctStatus?: number } = {}) {
  const log: Record<string, unknown>[] = [];
  const statusUpdates: Record<string, unknown>[] = [];
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    const self = new Proxy(q, {
      get(_t, k: string) {
        if (k === "then") {
          const rows = table === "meta_ad_status" ? (opts.known === false ? [] : [{ campaign_name: "Brows FU" }])
            : table === "meta_ad_accounts" ? (opts.acctStatus != null ? { account_status: opts.acctStatus } : null)
            : opts.busy ? [{ id: 1 }] : [];
          return (res: (v: unknown) => void) => res({ data: rows, error: null });
        }
        if (k === "insert") return (row: Record<string, unknown>) => {
          if (!opts.logFails) log.push({ ...row, id: log.length + 1 });
          return { select: () => ({ single: async () => (opts.logFails ? { data: null, error: { message: "no table" } } : { data: { id: log.length }, error: null }) }) };
        };
        if (k === "update") return (patch: Record<string, unknown>) => ({ eq: async () => { if (table === "meta_ad_status") statusUpdates.push(patch); else Object.assign(log[log.length - 1], patch); return { error: null }; } });
        return () => self;
      },
    });
    return self;
  };
  return { svc: { from: chain } as never, log, statusUpdates };
}

/* Fake Facebook: status per campaign; records every request. */
function fakeFb(o: { status?: string; acct?: string; postError?: { code: number; message: string }; ignorePost?: boolean } = {}) {
  let status = o.status ?? "ACTIVE";
  const calls: { method: string; url: string; body?: string }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ method: init?.method ?? "GET", url, body: init?.body?.toString() });
    if (init?.method === "POST") {
      if (o.postError) return { ok: false, status: 400, json: async () => ({ error: o.postError }) };
      if (!o.ignorePost) status = init.body!.get("status")!;
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    return { ok: true, status: 200, json: async () => ({ id: "123456", account_id: o.acct ?? "999888", name: "Brows FU", status, effective_status: status }) };
  };
  return { fetcher, calls };
}

const inp = { campaignId: "123456", accountId: "999888", to: "PAUSED" as const, client: "Test Studio", who: "owner@x" };

describe("campaign on/off switch", () => {
  it("is OFF with no switch key: nothing is sent", async () => {
    const { svc } = fakeSvc(); const fb = fakeFb();
    const r = await switchCampaign(svc, inp, { token: "", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0);
  });

  it("turns off, sends ONLY status, reads back, logs who/from/to", async () => {
    const { svc, log, statusUpdates } = fakeSvc(); const fb = fakeFb();
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.deepEqual(r, { ok: true, from: "ACTIVE", to: "PAUSED", now: "PAUSED", effective: "PAUSED", logId: 1 });
    const posts = fb.calls.filter((c) => c.method === "POST");
    assert.equal(posts.length, 1);
    assert.deepEqual([...new URLSearchParams(posts[0].body).keys()].sort(), ["access_token", "status"]);
    assert.equal(fb.calls.at(-1)!.method, "GET"); // read-back after the change
    assert.equal(log[0].who, "owner@x"); assert.equal(log[0].from_status, "ACTIVE"); assert.equal(log[0].to_status, "PAUSED");
    assert.equal(log[0].result, "done"); assert.equal(log[0].read_back, "PAUSED");
    assert.deepEqual(statusUpdates, [{ campaign_status: "PAUSED" }]);
  });

  it("refuses a campaign our nightly read does not know", async () => {
    const { svc } = fakeSvc({ known: false }); const fb = fakeFb();
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0);
  });

  it("refuses when Facebook says the campaign is in another ad account", async () => {
    const { svc, log } = fakeSvc(); const fb = fakeFb({ acct: "111" });
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.filter((c) => c.method === "POST").length, 0); assert.equal(log.length, 0);
  });

  it("sends nothing when the log can't be written", async () => {
    const { svc } = fakeSvc({ logFails: true }); const fb = fakeFb();
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.filter((c) => c.method === "POST").length, 0);
  });

  it("no double send while one is in flight", async () => {
    const { svc } = fakeSvc({ busy: true }); const fb = fakeFb();
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0);
  });

  it("already off = nothing sent", async () => {
    const { svc, log } = fakeSvc(); const fb = fakeFb({ status: "PAUSED" });
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, true); assert.equal(fb.calls.filter((c) => c.method === "POST").length, 0); assert.equal(log.length, 0);
  });

  it("Facebook refuses (no right): clear error, logged as refused with the real status", async () => {
    const { svc, log } = fakeSvc(); const fb = fakeFb({ postError: { code: 200, message: "Permissions error" } });
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false);
    if (!r.ok) { assert.match(r.error, /Manage campaigns/); assert.equal(r.now, "ACTIVE"); }
    assert.equal(log[0].result, "refused");
  });

  it("Facebook says OK but nothing changed: not reported as done", async () => {
    const { svc, log } = fakeSvc(); const fb = fakeFb({ ignorePost: true });
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(log[0].result, "not_applied");
  });

  it("deleted / archived campaigns can't be switched", async () => {
    const { svc } = fakeSvc(); const fb = fakeFb({ status: "ARCHIVED" });
    const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.filter((c) => c.method === "POST").length, 0);
  });

  it("plain errors", () => {
    assert.match(plainError({ code: 190 }), /not valid/);
    assert.match(plainError({ code: 80004 }), /too many/);
  });

  /* Owner 12/23/2026 (#130): Facebook's REAL reason, its words + code kept. */
  describe("real reason (#130)", () => {
    const noRight = { code: 200, message: "(#200) Permissions error" };
    it("unpaid charge (ad account unsettled) → card problem, not 'no right'", () => {
      const t = plainError(noRight, 400, 3);
      assert.match(t, /^Card problem: Facebook blocks changes until the charge is paid/);
      assert.doesNotMatch(t, /Manage campaigns/);
      assert.match(t, /Facebook said: "\(#200\) Permissions error", code 200\./);
    });
    it("grace period and pending settlement are card problems too", () => {
      assert.match(plainError(noRight, 400, 9), /^Card problem/);
      assert.match(plainError(noRight, 400, 8), /^Card problem/);
    });
    it("Facebook's own words about payment → card problem even if our read is old", () => {
      assert.match(plainError({ code: 100, error_subcode: 1359188, message: "Ad account has an unpaid balance" }, 400, 1), /^Card problem.*code 100\/1359188/);
    });
    it("disabled or closed ad account", () => {
      for (const st of [2, 100, 101]) assert.match(plainError(noRight, 400, st), /disabled or closed/);
    });
    it("a real missing right (account fine) → the 'Manage campaigns' line + Facebook's words", () => {
      const t = plainError(noRight, 400, 1);
      assert.match(t, /Manage campaigns/); assert.match(t, /code 200/);
      assert.match(plainError({ code: 10, message: "no" }), /Manage campaigns/);
    });
    it("expired key and too many changes keep their lines, with the code", () => {
      assert.match(plainError({ code: 190, message: "Session expired" }, 400, 3), /not valid.*code 190/);
      assert.match(plainError({ code: 17, message: "User request limit reached" }, 400, 3), /too many.*code 17/);
    });
    it("unknown → Facebook's own words and code", () => {
      assert.equal(plainError({ code: 2446, error_subcode: 77, message: "Something new happened" }, 400, 1), "Facebook refused: Something new happened (code 2446/77)");
      assert.equal(plainError(undefined, 502), "Facebook did not answer properly (HTTP 502).");
    });
    it("a refused Off on a card-problem account: screen and change log both say card problem + Facebook's words", async () => {
      const { svc, log } = fakeSvc({ acctStatus: 3 }); const fb = fakeFb({ postError: noRight });
      const r = await switchCampaign(svc, inp, { token: "T", fetcher: fb.fetcher });
      assert.equal(r.ok, false);
      if (!r.ok) assert.match(r.error, /^Card problem.*Permissions error.*code 200/);
      assert.equal(log[0].result, "refused"); assert.match(String(log[0].error), /^Card problem.*code 200/);
    });
  });
});

/* ── single ad ── */
import { switchAd } from "./fb-campaign-switch";

function fakeAdSvc(o: { acctName?: string; known?: boolean; busy?: boolean } = {}) {
  const log: Record<string, unknown>[] = [];
  const statusUpdates: Record<string, unknown>[] = [];
  const answer = (table: string, single: boolean) => {
    if (table === "performance_overview") return { business_name: "Blossom Beauty", ad_account_name: "Blossom Beauty", acct_key: "blossom beauty" };
    if (table === "meta_ad_accounts") return { name: o.acctName ?? "Blossom Beauty." };
    if (table === "meta_ad_status") return o.known === false ? [] : [{ account_id: "999888", ad_name: "Brows video", campaign_id: "555", campaign_name: "Brows FU" }];
    return o.busy ? [{ id: 1 }] : single ? null : [];
  };
  const chain = (table: string) => {
    let single = false;
    const self: Record<string, unknown> = new Proxy({}, {
      get(_t, k: string) {
        if (k === "then") return (res: (v: unknown) => void) => res({ data: answer(table, single), error: null });
        if (k === "maybeSingle") return () => { single = true; return self; };
        if (k === "insert") return (row: Record<string, unknown>) => { log.push({ ...row, id: 1 }); return { select: () => ({ single: async () => ({ data: { id: 1 }, error: null }) }) }; };
        if (k === "update") return (patch: Record<string, unknown>) => ({ eq: async () => { if (table === "meta_ad_status") statusUpdates.push(patch); else Object.assign(log[0], patch); return { error: null }; } });
        return () => self;
      },
    });
    return self;
  };
  return { svc: { from: chain } as never, log, statusUpdates };
}

const adInp = { adId: "777666", sheetRow: 12, to: "PAUSED" as const, who: "owner@x" };

describe("single ad on/off switch", () => {
  it("is OFF with no key", async () => {
    const { svc } = fakeAdSvc(); const fb = fakeFb();
    assert.equal((await switchAd(svc, adInp, { token: "", fetcher: fb.fetcher })).ok, false); assert.equal(fb.calls.length, 0);
  });
  it("turns one ad off: only status sent, logged first with client + campaign + ad, read back", async () => {
    const { svc, log, statusUpdates } = fakeAdSvc(); const fb = fakeFb();
    const r = await switchAd(svc, adInp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, true);
    const posts = fb.calls.filter((c) => c.method === "POST");
    assert.equal(posts.length, 1); assert.match(posts[0].url, /\/777666$/);
    assert.deepEqual([...new URLSearchParams(posts[0].body).keys()].sort(), ["access_token", "status"]);
    assert.equal(log[0].kind, "ad"); assert.equal(log[0].client, "Blossom Beauty"); assert.equal(log[0].campaign_name, "Brows FU"); assert.equal(log[0].ad_id, "777666");
    assert.equal(log[0].result, "done");
    assert.deepEqual(statusUpdates, [{ status: "PAUSED" }]);
  });
  it("same name family counts as the client's account (\"X\" and \"X.\")", async () => {
    const { svc } = fakeAdSvc({ acctName: "blossom beauty." }); const fb = fakeFb();
    assert.equal((await switchAd(svc, adInp, { token: "T", fetcher: fb.fetcher })).ok, true);
  });
  it("refuses an ad from another client's ad account: nothing asked, nothing sent", async () => {
    const { svc, log } = fakeAdSvc({ acctName: "Other Studio" }); const fb = fakeFb();
    const r = await switchAd(svc, adInp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0); assert.equal(log.length, 0);
  });
  it("refuses when Facebook says another ad account", async () => {
    const { svc } = fakeAdSvc(); const fb = fakeFb({ acct: "111" });
    const r = await switchAd(svc, adInp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.filter((c) => c.method === "POST").length, 0);
  });
  it("unknown ad / in-flight → nothing sent", async () => {
    for (const o of [{ known: false }, { busy: true }]) {
      const { svc } = fakeAdSvc(o); const fb = fakeFb();
      assert.equal((await switchAd(svc, adInp, { token: "T", fetcher: fb.fetcher })).ok, false); assert.equal(fb.calls.length, 0);
    }
  });
  it("Facebook refuses → clear error, logged refused", async () => {
    const { svc, log } = fakeAdSvc(); const fb = fakeFb({ postError: { code: 200, message: "Permissions error" } });
    const r = await switchAd(svc, adInp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(log[0].result, "refused");
  });
});

describe("whole campaign from the opened row panel (sheetRow given)", () => {
  const panelInp = { campaignId: "123456", accountId: "999888", to: "PAUSED" as const, client: "from browser", who: "owner@x", sheetRow: 12 };
  it("refuses a campaign in another client's ad account before any Facebook call", async () => {
    const { svc, log } = fakeAdSvc({ acctName: "Some Other Studio" }); const fb = fakeFb();
    const r = await switchCampaign(svc, panelInp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.length, 0); assert.equal(log.length, 0);
  });
  it("this client's account (dot family) → switches; client name comes from our row, not the browser", async () => {
    const { svc, log } = fakeAdSvc({ acctName: "Blossom Beauty." }); const fb = fakeFb();
    const r = await switchCampaign(svc, panelInp, { token: "T", fetcher: fb.fetcher });
    assert.equal(r.ok, true); assert.equal(log[0].client, "Blossom Beauty");
    assert.equal(fb.calls.filter((c) => c.method === "POST").length, 1);
  });
});

describe("second helper key (12/15/2026, #92)", () => {
  const keyOf = (c: { url: string; body?: string }) => (c.body ? new URLSearchParams(c.body).get("access_token") : new URL(c.url).searchParams.get("access_token"));
  /* Facebook where only key K2 can see the campaign. */
  const onlyK2 = () => {
    const fb = fakeFb();
    const fetcher: Fetcher = async (url, init) => {
      const k = init?.body ? init.body.get("access_token") : new URL(url).searchParams.get("access_token");
      if (k !== "K2") { fb.calls.push({ method: init?.method ?? "GET", url, body: init?.body?.toString() }); return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: "Object does not exist or no permission" } }) }; }
      return fb.fetcher(url, init);
    };
    return { fetcher, calls: fb.calls };
  };
  const withEnv = async (env: Record<string, string | undefined>, fn: () => Promise<void>) => {
    const old = { m: process.env.META_ADS_MANAGE_TOKEN, t2: process.env.META_ADS_TOKEN_2 };
    process.env.META_ADS_MANAGE_TOKEN = env.m ?? ""; if (env.t2 == null) delete process.env.META_ADS_TOKEN_2; else process.env.META_ADS_TOKEN_2 = env.t2;
    try { await fn(); } finally { process.env.META_ADS_MANAGE_TOKEN = old.m ?? ""; if (old.t2 == null) delete process.env.META_ADS_TOKEN_2; else process.env.META_ADS_TOKEN_2 = old.t2; }
  };

  it("no second key saved: only the main key, exactly as before", () => withEnv({ m: "K1" }, async () => {
    assert.deepEqual(switchTokens(), ["K1"]);
  }));

  it("same key saved twice counts once", () => withEnv({ m: "K1", t2: "K1" }, async () => {
    assert.deepEqual(switchTokens(), ["K1"]);
  }));

  it("an ad account only the second key sees is switched with the second key", () => withEnv({ m: "K1", t2: "K2" }, async () => {
    const { svc } = fakeSvc(); const fb = onlyK2();
    const r = await switchCampaign(svc, inp, { fetcher: fb.fetcher });
    assert.equal(r.ok, true);
    const posts = fb.calls.filter((c) => c.method === "POST");
    assert.equal(posts.length, 1); assert.equal(keyOf(posts[0]), "K2");
    assert.equal(keyOf(fb.calls[0]), "K1"); // the main key is always tried first
  }));

  it("no key sees it: nothing is sent", () => withEnv({ m: "K1", t2: "K3" }, async () => {
    const { svc } = fakeSvc(); const fb = onlyK2();
    const r = await switchCampaign(svc, inp, { fetcher: fb.fetcher });
    assert.equal(r.ok, false); assert.equal(fb.calls.filter((c) => c.method === "POST").length, 0);
  }));
});
