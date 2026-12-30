/* #391 (12/30/2026): paid on our page, never reached her GHL account → one self-closing Alerts box.
   Run: npx tsx --test src/lib/paid-ghl-alarm.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { leadsToCheck, hasPaidTag, apptAtPaidTime, isRealBooking, bookingHandled, studioLinkOk, alertText, alertKey, checkPaidReachedGhl, GRACE_MS, type Studio, type PaidLead } from "@/lib/paid-ghl-alarm";

const NOW = Date.parse("2026-12-30T16:00:00Z");
const LOC = "LOCaaaaaaaaaaaaaaaaa";
const goodHook = `https://services.leadconnectorhq.com/hooks/${LOC}/webhook-trigger/TRIGxxxxxxxxxxxxxxxx`;
const studio = (o: Partial<Studio> = {}): Studio => ({ slug: "s1", location_id: LOC, config: {}, extras: {}, ...o });
const lead = (o: Partial<PaidLead> = {}): PaidLead => ({ slug: "s1", full_name: "Ann Lee", ghl_contact_id: "C1", paid_at: new Date(NOW - 2 * 3600_000).toISOString(), slot_iso: "2026-12-31T09:00:00-05:00", ...o });

describe("which paid leads are checked", () => {
  const studios = new Map([["s1", studio()], ["b2b", studio({ slug: "b2b", extras: { b2b: { variant: "x" } } })]]);
  it("checks a lead paid 2 hours ago", () => assert.equal(leadsToCheck([lead()], studios, new Set(), NOW).length, 1));
  it("waits the grace time (normal flow + safety net first)", () => {
    assert.equal(leadsToCheck([lead({ paid_at: new Date(NOW - GRACE_MS + 60_000).toISOString() })], studios, new Set(), NOW).length, 0);
  });
  it("skips older than 7 days, test leads, B2B, no contact, already labelled", () => {
    const l = [
      lead({ paid_at: new Date(NOW - 8 * 86_400_000).toISOString() }),
      lead({ full_name: "Test Ignore" }),
      lead({ slug: "b2b" }),
      lead({ ghl_contact_id: null }),
      lead({ ghl_contact_id: "OK1" }),
      lead({ slug: "unknown" }),
    ];
    assert.equal(leadsToCheck(l, studios, new Set(["OK1"]), NOW).length, 0);
  });
});

describe("paid label and studio link", () => {
  it("either paid label counts, any case", () => {
    assert.equal(hasPaidTag(["Fanbasis buyer"]), true);
    assert.equal(hasPaidTag(["deposit collected"]), true);
    assert.equal(hasPaidTag(["booked", "ai off", "onebox-picked-time"]), false); // Dr. Jenn's labels on 12/30
  });
  it("the Envy gap: a link that is only the account number is wrong", () => {
    assert.equal(studioLinkOk(studio({ config: { fanbasisHookUrl: LOC } })), false);
    assert.equal(studioLinkOk(studio({ extras: { fanbasisHookUrl: goodHook } })), true);
    assert.equal(studioLinkOk(studio()), true, "empty = older studio routed by Make, not judged");
    assert.equal(studioLinkOk(studio({ extras: { fanbasisHookUrl: "https://services.leadconnectorhq.com/hooks/OTHERLOC/webhook-trigger/x" } })), false);
  });
  it("box text names her, the studio, the time, and says when it closes", () => {
    const t = alertText(lead(), "Envy Beauty PMU", false);
    assert.match(t.title, /Ann Lee paid Envy Beauty PMU's deposit/);
    assert.match(t.detail, /12\/31\/2026 9:00 AM/);
    assert.match(t.detail, /payment link in our settings is missing or wrong/);
    assert.match(t.detail, /closes by itself/);
  });
});

/* Fake database + fake GHL: the full run files one box, then closes it when the label appears. */
function fakeDb(tags: string[]) {
  const alerts: Record<string, unknown>[] = [];
  const settings: Record<string, unknown> = {};
  const tables: Record<string, unknown[]> = {
    onebox_leads: [lead()],
    onebox_clients: [{ ...studio({ config: { fanbasisHookUrl: LOC } }), client_name: "Envy Beauty PMU" }],
  };
  const q = (table: string) => {
    let rows = (table === "alerts" ? alerts : tables[table] ?? []) as Record<string, unknown>[];
    let patch: Record<string, unknown> | null = null;
    const b: Record<string, unknown> = {
      select: () => b, gte: () => b, not: () => b, order: () => b, limit: () => b, in: () => b,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v || (table === "app_settings")); return b; },
      maybeSingle: async () => ({ data: table === "app_settings" ? (settings.v ? { value: settings.v } : null) : rows[0] ?? null }),
      update: (p: Record<string, unknown>) => { patch = p; return b; },
      upsert: async (r: { value: unknown }) => { settings.v = r.value; return { error: null }; },
      insert: async (r: Record<string, unknown>) => { alerts.push({ status: "open", ...r }); return { error: null }; },
      then: (res: (v: unknown) => void) => {
        if (patch) { for (const r of rows) Object.assign(r, patch); res({ data: rows, error: null }); }
        else res({ data: rows, error: null });
      },
    };
    return b;
  };
  return { db: { from: q } as never, alerts, tags };
}

describe("her appointment", () => {
  it("finds the one at the paid time (studio wall clock)", () => {
    const a = apptAtPaidTime([{ startTime: "2027-01-05 10:00:00", appointmentStatus: "confirmed" }, { startTime: "2026-12-31 09:00:00", appointmentStatus: "invalid" }], "2026-12-31T09:00:00-05:00");
    assert.equal(a?.appointmentStatus, "invalid");
  });
  it("confirmed or showed = really booked; hold, new, cancelled are not", () => {
    assert.equal(isRealBooking("confirmed"), true);
    assert.equal(isRealBooking("showed"), true);
    for (const s of ["invalid", "new", "cancelled", undefined]) assert.equal(isRealBooking(s), false);
  });
});

describe("handled by a person", () => {
  it("studio cancel or no-show counts as handled (Blossom Beauty, 12/30)", () => {
    assert.equal(bookingHandled("cancelled", ["booked"]), true);
    assert.equal(bookingHandled("noshow", []), true);
  });
  it("a cancel by our own hold cleanup does not count", () => {
    assert.equal(bookingHandled("cancelled", ["ai-hold-removed"]), false);
  });
  it("the AI's unconfirmed hold or no appointment is not handled", () => {
    assert.equal(bookingHandled("invalid", []), false);
    assert.equal(bookingHandled(undefined, []), false);
  });
});

describe("full run (fake GHL, nothing real)", () => {
  it("files one box when her contact has no paid label, closes it when the label lands", async () => {
    const f = fakeDb([]);
    const realFetch = globalThis.fetch;
    let tags: string[] = ["booked", "ai off"];
    const apptStatus = "invalid"; // the AI's unconfirmed hold (Dr. Jenn, 12/30)
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes("/contacts/C1/appointments")) return new Response(JSON.stringify({ events: [{ startTime: "2026-12-31 09:00:00", appointmentStatus: apptStatus }] }), { status: 200 });
      if (String(url).includes("/contacts/C1")) return new Response(JSON.stringify({ contact: { tags } }), { status: 200 });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const token = async () => "t";
    try {
      const dry = await checkPaidReachedGhl(f.db, NOW, { dryRun: true, token });
      assert.equal(dry.wouldFile.length, 1);
      assert.equal(f.alerts.length, 0, "dry run writes nothing");

      const r1 = await checkPaidReachedGhl(f.db, NOW, { token });
      assert.deepEqual(r1.open, [alertKey("s1", "C1")]);
      assert.equal(f.alerts.length, 1);
      assert.equal(f.alerts[0].type, "paid_not_synced");
      assert.match(String(f.alerts[0].detail), /unconfirmed hold/);

      const r2 = await checkPaidReachedGhl(f.db, NOW + 600_000, { token });
      assert.equal(f.alerts.length, 1, "no second box while the first is open");
      assert.equal(r2.closed, 0);

      tags = ["booked", "fanbasis buyer"];
      const r3 = await checkPaidReachedGhl(f.db, NOW + 1_200_000, { token });
      assert.equal(r3.closed, 1);
      assert.equal(f.alerts[0].status, "resolved");

      const r4 = await checkPaidReachedGhl(f.db, NOW + 1_800_000, { token });
      assert.equal(r4.checked, 0, "a labelled woman is not read again");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
  it("no paid label but a confirmed appointment (Brows by Kali's flow) = no box", async () => {
    const f = fakeDb([]);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes("/appointments")) return new Response(JSON.stringify({ events: [{ startTime: "2026-12-31 09:00:00", appointmentStatus: "confirmed" }] }), { status: 200 });
      return new Response(JSON.stringify({ contact: { tags: ["onebox-survey", "(v3)"] } }), { status: 200 });
    }) as typeof fetch;
    try {
      const r = await checkPaidReachedGhl(f.db, NOW, { token: async () => "t" });
      assert.equal(r.open.length, 0);
      assert.equal(f.alerts.length, 0);
    } finally { globalThis.fetch = realFetch; }
  });
});
