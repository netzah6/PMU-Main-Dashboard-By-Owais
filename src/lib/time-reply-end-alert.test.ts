import { test } from "node:test";
import assert from "node:assert/strict";
import { treFires } from "./time-reply-end-alert";

test("no box when everything is clean", () => {
  assert.equal(treFires({ on: false, coinsAfter: 0, openLate: 0, textAfter: 0 }), false);
});
test("box for a side given after the end, a window left open, or a late new text", () => {
  assert.equal(treFires({ on: false, coinsAfter: 1, openLate: 0, textAfter: 0 }), true);
  assert.equal(treFires({ on: false, coinsAfter: 0, openLate: 2, textAfter: 0 }), true);
  assert.equal(treFires({ on: false, coinsAfter: 0, openLate: 0, textAfter: 1 }), true);
});
test("no box when a person turned the test back on", () => {
  assert.equal(treFires({ on: true, coinsAfter: 5, openLate: 1, textAfter: 1 }), false);
});
