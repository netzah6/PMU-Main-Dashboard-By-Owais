import test from "node:test";
import assert from "node:assert/strict";
import { cleanWatch, watchSummary, type WatchRow } from "./onebox-watch";

const r = (o: Partial<WatchRow>): WatchRow => ({ created_at: "2027-01-02T00:00:00Z", path: null, survey_at: null, video_at: null, play_at: null, max_sec: 0, booked_at: null, ...o });
const t = "2027-01-02T00:05:00Z";

test("each step counts once, and never more than the step before", () => {
  const s = watchSummary([
    r({}),
    r({ path: "discovery", survey_at: t, booked_at: t }),
    r({ path: "quick", survey_at: t, video_at: t }),
    r({ path: "quick", survey_at: t, video_at: t, play_at: t, max_sec: 130 }),
    r({ path: "quick", survey_at: t, video_at: t, play_at: t, max_sec: 545, booked_at: t }),
  ]);
  assert.equal(s.visitors, 5); assert.equal(s.survey, 4);
  assert.deepEqual(s.quick, { total: 3, video: 3, play: 2, p25: 1, p50: 1, open: 1, p75: 0, booked: 1 });
  assert.deepEqual(s.discovery, { total: 1, booked: 1 });
  assert.deepEqual(s.minutes, [2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0]);
});

test("nothing yet = zeros, not an error", () => {
  const s = watchSummary([]);
  assert.equal(s.visitors, 0); assert.equal(s.since, null); assert.equal(s.minutes.length, 14);
});

test("bad or personal input is dropped", () => {
  const ok = { slug: "pmu-bookings", visitorId: "aaaaaaaa-1", step: "sec", sec: 61.9, name: "x", phone: "y" };
  assert.deepEqual(cleanWatch(ok), { slug: "pmu-bookings", visitorId: "aaaaaaaa-1", step: "sec", path: null, sec: 61, skip: false });
  assert.equal(cleanWatch({ ...ok, step: "hack" }), null);
  assert.equal(cleanWatch({ ...ok, slug: "A B" }), null);
  assert.equal(cleanWatch({ ...ok, visitorId: "" }), null);
  assert.equal(cleanWatch(null), null);
  assert.equal(cleanWatch({ ...ok, sec: 99999 })?.sec, 0);
});
