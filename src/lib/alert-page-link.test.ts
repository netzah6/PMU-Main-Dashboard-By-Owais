import { test } from "node:test";
import assert from "node:assert/strict";
import { alertPageLink } from "./alert-page-link";

test("page boxes get the booking preview link", () => {
  assert.deepEqual(alertPageLink({ type: "funnel_widgets", title: "Malaroy PMU: Instagram grid not working", meta: { slug: "malaroy-pmu" } }),
    { url: "https://book.pmu-care.com/f/malaroy-pmu?preview=booking", label: "See booking page" });
  for (const type of ["ig_link", "ig_drop", "low_open_times"]) assert.equal(alertPageLink({ type, meta: { slug: "x" } })?.url, "https://book.pmu-care.com/f/x?preview=booking");
  // funnel_words carries only a link
  assert.equal(alertPageLink({ type: "funnel_words", meta: { link: "https://book.pmu-care.com/f/kali?preview=booking" } })?.url, "https://book.pmu-care.com/f/kali?preview=booking");
});

test("a box about the thank-you page opens the thank-you page", () => {
  assert.equal(alertPageLink({ type: "funnel_widgets", title: "Kali: video missing on the thank-you page", meta: { slug: "kali" } })?.label, "See thank-you page");
});

test("no button: not a page problem, no studio, Alluring / Yeni", () => {
  assert.equal(alertPageLink({ type: "ad_problem", meta: { slug: "x" } }), null);
  assert.equal(alertPageLink({ type: "fb_no_access", meta: { slug: "x" } }), null);
  assert.equal(alertPageLink({ type: "funnel_widgets", meta: {} }), null);
  assert.equal(alertPageLink({ type: "low_open_times", meta: { slug: "alluring-pmu-aesthetics" } }), null);
  assert.equal(alertPageLink({ type: "ig_link", meta: { slug: "permanent-make-up-by-yeni" } }), null);
});
