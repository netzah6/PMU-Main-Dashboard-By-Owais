import { test } from "node:test";
import assert from "node:assert/strict";
import { attachWho, calState, diffAi, diffCalendars, diffFlows, flowState, hashOf, hoursText, pageMark, weekly, mondayOf, type Mark } from "./account-changes-core";

test("AI: on→off and flow swap are changes; same state is none", () => {
  assert.deepEqual(diffAi({ s: "on", a: ["X"] }, { s: "on", a: ["X"] }), []);
  const d = diffAi({ s: "on", a: ["X"] }, { s: "off", a: ["Y"] });
  assert.equal(d.length, 2);
  assert.equal(d[0].to, "AI off");
});

test("calendar: hours change reads in plain words; added/removed", () => {
  const hrs = (h: number) => [{ daysOfTheWeek: [1], hours: [{ openHour: h, openMinute: 0, closeHour: 17, closeMinute: 0 }] }];
  const a = calState([{ id: "c1", name: "Brows", openHours: hrs(9), slotDuration: 120 }]);
  const b = calState([{ id: "c1", name: "Brows", openHours: hrs(10), slotDuration: 120 }, { id: "c2", name: "Lips" }]);
  const d = diffCalendars(a, b);
  assert.equal(d.length, 2);
  assert.equal(d[0].from, "Mon 9:00–17:00");
  assert.equal(d[0].to, "Mon 10:00–17:00");
  assert.equal(d[1].label, "Calendar added");
  assert.equal(diffCalendars(b, a).at(-1)?.label, "Calendar removed");
  assert.equal(hashOf(a), hashOf(calState([{ id: "c1", name: "Brows", openHours: hrs(9), slotDuration: 120 }])));
  assert.equal(hoursText("[]"), "closed");
});

test("automations: status change, edit, delete; latest edit time", () => {
  const a = flowState([{ id: "w1", name: "Reminder", status: "published", version: 3, updatedAt: "2026-12-10T00:00:00Z" }, { id: "w2", name: "Old", status: "draft" }]);
  const b = flowState([{ id: "w1", name: "Reminder", status: "draft", version: 4, updatedAt: "2026-12-18T05:00:00Z" }]);
  const d = diffFlows(a, b);
  assert.deepEqual(d.items.map((i) => i.label), ["Automation Reminder", "Automation deleted"]);
  assert.equal(d.latest, "2026-12-18T05:00:00Z");
  assert.equal(diffFlows(a, a).items.length, 0);
});

test("page marks: first save is not a change; our updates hidden; new fields ignored", () => {
  assert.equal(pageMark({ id: 1, saved_at: "2026-11-05T00:20:00Z", changes: [{ key: "offer", label: "Offer", from: "a", to: "b" }] }, null), null);
  const site = pageMark({ id: 2, saved_at: "2026-11-06T00:20:00Z", changes: [{ key: "engine", label: "Engine", from: "1", to: "2" }] }, "2026-11-05T18:20:00Z");
  assert.equal(site?.hidden, true);
  assert.equal(site?.kind, "site");
  assert.equal(pageMark({ id: 3, saved_at: "2026-11-06T06:20:00Z", changes: [{ key: "logo", label: "Logo", to: "x" }] }, "2026-11-06T00:20:00Z"), null);
  const m = pageMark({ id: 4, saved_at: "2026-11-23T06:20:00Z", changes: [{ key: "engine", label: "E", from: "1", to: "2" }, { key: "label", label: "Program", from: "V2.3", to: "V3" }, { key: "browsPrice", label: "Brows price", from: "$400", to: "$350" }] }, "2026-11-23T00:20:00Z");
  assert.equal(m?.hidden, false);
  assert.equal(m?.title, "Program V2.3 → V3, prices");
  assert.equal(m?.items.length, 2);
});

test("who saved: one dashboard save gives exact time; two give the window", () => {
  const mk = (): Mark => ({ id: "p1", kind: "page", at: "2026-12-02T06:20:00Z", from: "2026-12-02T00:20:00Z", title: "t", items: [], who: null, hidden: false });
  const one = [mk()];
  attachWho(one, [{ at: "2026-12-02T03:00:00Z", who: "sam@x.com" }, { at: "2026-12-01T03:00:00Z", who: "old@x.com" }]);
  assert.equal(one[0].who, "sam@x.com (dashboard)");
  assert.equal(one[0].at, "2026-12-02T03:00:00Z");
  assert.equal(one[0].from, null);
  const two = [mk()];
  attachWho(two, [{ at: "2026-12-02T03:00:00Z", who: "a@x" }, { at: "2026-12-02T04:00:00Z", who: "b@x" }]);
  assert.equal(two[0].who, "b@x, a@x (dashboard)");
  assert.equal(two[0].from, "2026-12-02T00:20:00Z");
  const none = [mk()];
  attachWho(none, []);
  assert.equal(none[0].who, null);
});

test("weekly rate: Monday weeks, empty weeks kept", () => {
  assert.equal(mondayOf("2026-12-13"), "2026-12-07");
  const w = weekly({ "2026-12-08": { l: 10, d: 1 }, "2026-12-09": { l: 10, d: 1 } }, "2026-11-30", "2026-12-14");
  assert.deepEqual(w.map((x) => x.week), ["2026-11-30", "2026-12-07", "2026-12-14"]);
  assert.equal(w[1].rate, 10);
  assert.equal(w[0].rate, null);
});
