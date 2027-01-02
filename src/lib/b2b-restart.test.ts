import test from "node:test";
import assert from "node:assert/strict";
import { restartStop, type RestartFacts } from "./b2b-restart";
import { readQuickToken, signQuickToken } from "./quick-link";

const now = Date.parse("2027-01-02T18:00:00Z");
const f = (o: Partial<RestartFacts>): RestartFacts => ({ tags: [], dnd: false, appts: [], deals: [], newestIn: 0, ...o });

test("a returning artist gets the messages again", () => {
  assert.equal(restartStop(f({ tags: ["b2b-onebox-survey"], deals: [{ status: "open", stage: "👎 Discovery - No show " }], appts: [{ startTime: "2026-12-09 09:00:00", appointmentStatus: null }], newestIn: now - 25 * 3600_000 }), now), null);
  assert.equal(restartStop(f({ appts: [{ startTime: "2027-01-05 09:00:00", appointmentStatus: "cancelled" }] }), now), null);
  assert.equal(restartStop(f({ deals: [{ status: "open", stage: "😭 Showed - Didn't Close" }, { status: "lost", stage: "🎉 Closed Paying Client" }] }), now), null);
});

test("clients, booked calls, stops and live chats are left alone", () => {
  assert.equal(restartStop(f({ tags: ["Client Match"] }), now), "label client match");
  assert.equal(restartStop(f({ tags: ["ppa opt out"] }), now), "label ppa opt out");
  assert.equal(restartStop(f({ dnd: true }), now), "texts off");
  for (const stage of ["💰 Paid Deposit", "🎉 Closed Paying Client", "🤝 Closed - Custom Price", "🧾 Pay Per Appointment Closed", "🛑 DISQUALIFIED", "🔕 Strategy Booked (No Messages) "]) {
    assert.equal(restartStop(f({ deals: [{ status: "open", stage }] }), now), "client deal");
  }
  assert.equal(restartStop(f({ deals: [{ status: "won", stage: "x" }] }), now), "client deal");
  assert.equal(restartStop(f({ appts: [{ startTime: "2027-01-05 09:00:00", appointmentStatus: "confirmed" }] }), now), "booked call");
  assert.equal(restartStop(f({ appts: [{ startTime: "2027-01-02 13:30:00", appointmentStatus: null }] }), now), "booked call");
  assert.equal(restartStop(f({ appts: [{ appointmentStatus: "confirmed" }] }), now), "booked call");
  assert.equal(restartStop(f({ newestIn: now - 3600_000 }), now), "in a chat");
});

test("her own link: only a token we signed is read", () => {
  const was = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-key";
  const t = signQuickToken("59R3HROoZO2gs5nFhNzb")!;
  assert.equal(readQuickToken(t), "59R3HROoZO2gs5nFhNzb");
  assert.equal(readQuickToken("9kvUNEfECHdQXuy6Sajx" + t.slice(20)), null);
  assert.equal(readQuickToken(t.slice(0, -1)), null);
  assert.equal(readQuickToken(""), null);
  process.env.CRON_SECRET = "other-key";
  assert.equal(readQuickToken(t), null);
  process.env.CRON_SECRET = was;
});
