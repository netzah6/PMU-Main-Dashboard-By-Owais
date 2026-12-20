import { test } from "node:test";
import assert from "node:assert/strict";
import { adsCheck, killTextCheck, payLinkCheck, runProblem, silentLeadsCheck, textingCheck, type AlertRow, type StatusDoc } from "./low-deposit-checks";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const who = { slug: "kim-o-kelly-brows", name: "Kim O Kelly Brows" };
const box = (p: Partial<AlertRow>): AlertRow => ({ type: "silent_leads", status: "open", muted: false, source_key: `silent-leads:${who.slug}`, title: "Kim: 2 leads got no text", created_at: ago(5), resolved_at: null, ...p });
const okDoc: StatusDoc = { at: ago(3), bad: [], not_checked: [], empty_no_ai: [], quiet: [] };

test("point 1: pay link — studio in not_checked (saved as {name, why}) is grey, not Works", () => {
  const c = payLinkCheck(who, { ...okDoc, not_checked: [{ name: "Kim O Kelly Brows", why: "GHL 401" }] }, undefined, true, NOW);
  assert.equal(c.color, "grey");
  assert.match(c.how, /GHL 401/);
  assert.equal(payLinkCheck(who, okDoc, undefined, true, NOW).color, "green");
});

test("point 2: a run that errored ({at, error}) is grey on pay link and texts", () => {
  const errored: StatusDoc = { at: ago(1), error: "GHL down" };
  assert.ok(runProblem(errored, NOW));
  assert.equal(payLinkCheck(who, errored, undefined, true, NOW).color, "grey");
  assert.equal(textingCheck(who, "loc", errored, undefined, true, NOW).color, "grey");
  assert.equal(payLinkCheck(who, { ...okDoc, at: ago(40) }, undefined, true, NOW).color, "grey");
});

test("point 3: texts — not checked, sent nothing, or old run without the 'sent nothing' list = grey", () => {
  assert.equal(textingCheck(who, "loc", { ...okDoc, not_checked: [{ name: who.name, why: "no answer" }] }, undefined, true, NOW).color, "grey");
  assert.equal(textingCheck(who, "loc", { ...okDoc, quiet: [{ name: who.name, slug: who.slug }] }, undefined, true, NOW).color, "grey");
  const { quiet: _q, ...oldRun } = okDoc; void _q;
  assert.equal(textingCheck(who, "loc", oldRun, undefined, true, NOW).color, "grey");
  assert.equal(textingCheck(who, "loc", okDoc, undefined, true, NOW).color, "green");
});

test("point 4: leads get a text — old sweep, unread leads, could-not-check, waiting, muted = grey", () => {
  assert.equal(silentLeadsCheck(who, ago(0.5), 0, [], true, NOW).color, "green");
  assert.equal(silentLeadsCheck(who, ago(5), 0, [], true, NOW).color, "grey");
  assert.equal(silentLeadsCheck(who, null, 0, [], true, NOW).color, "grey");
  assert.equal(silentLeadsCheck(who, ago(0.5), 2, [], true, NOW).color, "grey");
  assert.equal(silentLeadsCheck(who, ago(0.5), 0, [box({ source_key: `silent-leads-unchecked:${who.slug}` })], true, NOW).color, "grey");
  assert.equal(silentLeadsCheck(who, ago(0.5), 0, [box({ status: "waiting" })], true, NOW).color, "grey");
  assert.equal(silentLeadsCheck(who, ago(0.5), 0, [box({ muted: true })], true, NOW).color, "grey");
  assert.equal(silentLeadsCheck(who, ago(0.5), 0, [box({})], true, NOW).color, "red");
});

test("point 4: ads — muted or waiting problem box = grey", () => {
  const acct = [{ account_id: 77, checked_at: ago(2) }];
  const ad = (p: Partial<AlertRow>) => box({ type: "ad_problem", source_key: "adprob:77", ...p });
  assert.equal(adsCheck(acct, [], true, NOW).color, "green");
  assert.equal(adsCheck(acct, [ad({ muted: true })], true, NOW).color, "grey");
  assert.equal(adsCheck(acct, [ad({ status: "waiting" })], true, NOW).color, "grey");
  assert.equal(adsCheck(acct, [ad({})], true, NOW).color, "red");
});

test("ads: a flagged ad that never spent, while other ads spend, is not a problem (Luscious 12/20)", () => {
  const acct = [{ account_id: 77, checked_at: ago(2) }];
  const open = [box({ type: "ad_problem", source_key: "adprob:77" })];
  const f = ["Ad 2: Image Not Found"];
  assert.equal(adsCheck(acct, open, true, NOW, { acctSpent3: 40, flaggedSpent30: 0, flagged: f }).color, "green");
  assert.equal(adsCheck(acct, open, true, NOW, { acctSpent3: 40, flaggedSpent30: 12, flagged: f }).color, "red");
  assert.equal(adsCheck(acct, open, true, NOW, { acctSpent3: 0, flaggedSpent30: 0, flagged: f }).color, "red");
  assert.equal(adsCheck(acct, open, true, NOW, null).color, "red");
});

test("point 5: a failed read is grey everywhere", () => {
  assert.equal(payLinkCheck(who, okDoc, undefined, false, NOW).color, "grey");
  assert.equal(textingCheck(who, "loc", okDoc, undefined, false, NOW).color, "grey");
  assert.equal(silentLeadsCheck(who, ago(0.5), 0, [], false, NOW).color, "grey");
  assert.equal(adsCheck([{ account_id: 1, checked_at: ago(1) }], [], false, NOW).color, "grey");
  assert.equal(killTextCheck({ qualified: 40, texted: 3, dead: 1, computed_at: ago(3) }, { n: 40, known: 40 }, false, NOW).color, "grey");
  assert.equal(killTextCheck({ qualified: 40, texted: 3, dead: 1, computed_at: ago(3) }, null, true, NOW).color, "grey");
});

test("point 6: an old Kill Text count gets no colour", () => {
  const k = { qualified: 40, texted: 3, dead: 1, computed_at: ago(3) };
  assert.equal(killTextCheck(k, { n: 40, known: 40 }, true, NOW).color, "green");
  assert.equal(killTextCheck({ ...k, computed_at: ago(60) }, { n: 40, known: 40 }, true, NOW).color, "grey");
});

test("D: twin pages on one account — the second page is matched by account", () => {
  const twin = { slug: "studio-b", name: "Studio B Lips", loc: "LOC1", locOf: (n: { slug?: string; name?: string } | string) => {
    const k = typeof n === "string" ? n : n.slug ?? n.name;
    return k === "studio-a" || k === "Studio A Brows" ? "LOC1" : null;
  } };
  assert.equal(payLinkCheck(twin, { ...okDoc, not_checked: [{ name: "Studio A Brows", why: "no answer" }] }, undefined, true, NOW).color, "grey");
  assert.equal(payLinkCheck(twin, { ...okDoc, bad: [{ slug: "studio-a", name: "Studio A Brows", problem: "empty" }] }, undefined, true, NOW).color, "red");
  assert.equal(textingCheck(twin, "LOC1", { ...okDoc, quiet: [{ name: "Studio A Brows", slug: "studio-a" }] }, undefined, true, NOW).color, "grey");
  assert.equal(textingCheck(twin, "LOC1", { ...okDoc, bad: [{ slug: "studio-a", refused: 5, sent: 9 }] }, undefined, true, NOW).color, "red");
  assert.equal(textingCheck(twin, "LOC1", okDoc, undefined, true, NOW).color, "green");
});
