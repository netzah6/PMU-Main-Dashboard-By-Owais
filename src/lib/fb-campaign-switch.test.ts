import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { switchCampaign, plainError, type Fetcher } from "./fb-campaign-switch";

/* Fake Supabase: just the calls switchCampaign makes. */
function fakeSvc(opts: { known?: boolean; busy?: boolean; logFails?: boolean } = {}) {
  const log: Record<string, unknown>[] = [];
  const statusUpdates: Record<string, unknown>[] = [];
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    const self = new Proxy(q, {
      get(_t, k: string) {
        if (k === "then") {
          const rows = table === "meta_ad_status" ? (opts.known === false ? [] : [{ campaign_name: "Brows FU" }]) : opts.busy ? [{ id: 1 }] : [];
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
});
