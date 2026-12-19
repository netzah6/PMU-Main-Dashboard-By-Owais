/* Touch-up check shaping (owner 12/19/2026). Pure — nothing leaves this machine.
   Run: npx tsx --test src/lib/ppa-touchup-core.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTouchupLists, cleanReason, earlierVisitIsSession } from "./ppa-touchup-core";

const names = new Map([["leila", "Leila"], ["lissette", "Lissette"], ["valeria", "Valeria"]]);
const base = {
  holds: [], auto: [], billing: [], charges: [], deposits: [], nameByOwner: names,
} as Parameters<typeof buildTouchupLists>[0];

test("Evelia: team mark + billing says touchup → in the check box with the reason", () => {
  const r = buildTouchupLists({
    ...base,
    holds: [{ appt_id: "d_ev", owner_key: "leila", proof: "Team: she said you did my brows before", source: "team", marked_by: "Paula", marked_at: null }],
    auto: [{ appt_id: "d_ev", owner_key: "leila", proof: null, title: "Retoque de cejas - Evelia", touchup_word: true }],
    billing: [{ appt_id: "d_ev", owner_key: "leila", charge_status: "touchup", start_time: "2026-12-17T21:00:00Z" }],
    deposits: [{ appt_id: "d_ev", contact_name: "Evelia Chavez", deposit_date: "15/12/2026" }],
  });
  assert.equal(r.held.length, 1);
  assert.equal(r.held[0].contactName, "Evelia Chavez");
  assert.equal(r.held[0].source, "team");
  assert.equal(r.wordOnly.length, 0, "a held visit is not also listed as word-only");
});

test("Jackie: called a touch-up, no earlier session → stays billable, shows only the note", () => {
  const r = buildTouchupLists({
    ...base,
    auto: [{ appt_id: "d_j", owner_key: "lissette", proof: null, title: "Powder Brow Touch-Up - Jackie", touchup_word: true }],
    billing: [{ appt_id: "d_j", owner_key: "lissette", charge_status: "past_due", start_time: "2026-12-06T16:00:00Z" }],
  });
  assert.equal(r.held.length, 0);
  assert.equal(r.wordOnly.length, 1);
  assert.equal(r.wordOnly[0].proof, null);
});

test("already charged or voided visits are never listed", () => {
  const r = buildTouchupLists({
    ...base,
    auto: [
      { appt_id: "d_s", owner_key: "valeria", proof: null, title: "Brows Refresher - Sonika", touchup_word: true },
      { appt_id: "d_x", owner_key: "valeria", proof: null, title: "Touch up", touchup_word: true },
    ],
    billing: [
      { appt_id: "d_s", owner_key: "valeria", charge_status: "past_due", start_time: null },
      { appt_id: "d_x", owner_key: "valeria", charge_status: "past_due", start_time: null },
    ],
    charges: [{ appt_id: "d_s", charged: true, excluded: false }, { appt_id: "d_x", charged: false, excluded: true }],
  });
  assert.equal(r.wordOnly.length, 0);
});

test("a hold whose billing status is not 'touchup' (duplicate, refunded, upcoming) is not in the box", () => {
  const r = buildTouchupLists({
    ...base,
    holds: [{ appt_id: "d_k", owner_key: "leila", proof: "Earlier deposit", source: "auto", marked_by: null, marked_at: null }],
    billing: [{ appt_id: "d_k", owner_key: "leila", charge_status: "refunded", start_time: null }],
  });
  assert.equal(r.held.length, 0);
});

test("clients not on the billing tab are left out; word-only needs a billable status", () => {
  const r = buildTouchupLists({
    ...base,
    auto: [
      { appt_id: "d_o", owner_key: "someone else", proof: null, title: "touch up", touchup_word: true },
      { appt_id: "d_u", owner_key: "leila", proof: null, title: "touch up", touchup_word: true },
    ],
    billing: [
      { appt_id: "d_o", owner_key: "someone else", charge_status: "past_due", start_time: null },
      { appt_id: "d_u", owner_key: "leila", charge_status: "upcoming", start_time: null },
    ],
  });
  assert.equal(r.wordOnly.length, 0);
});

test("reason must be real text", () => {
  assert.equal(cleanReason("  "), null);
  assert.equal(cleanReason("ok"), null);
  assert.equal(cleanReason("  She said  you did my brows "), "She said you did my brows");
});

test("paid twice, came only the second time = NOT held", () => {
  // First deposit: never billed (she did not come). The client's stage says
  // Session Done only because of the SECOND visit — that is not proof.
  assert.equal(earlierVisitIsSession({ charged: null, excluded: null, refunded: false, clientStageSessionDone: true }), false);
  assert.equal(earlierVisitIsSession({ charged: false, excluded: false, refunded: false, clientStageFiveStar: true }), false);
});

test("earlier visit that was billed counts; voided or refunded does not", () => {
  assert.equal(earlierVisitIsSession({ charged: true, excluded: false, refunded: false }), true);
  assert.equal(earlierVisitIsSession({ charged: true, excluded: true, refunded: false }), false);
  assert.equal(earlierVisitIsSession({ charged: true, excluded: false, refunded: true }), false);
});
