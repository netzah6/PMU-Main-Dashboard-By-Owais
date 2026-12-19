import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trustArm, trustFacts, ownListing, trustTestOn } from "./trust-box";

test("page and server pick the same side for every phone", () => {
  const src = readFileSync("public/onebox.js", "utf8");
  const body = src.slice(src.indexOf("function trustArm(phone)"), src.indexOf("/* A pay link shows the side saved"));
  const pageArm = new Function(body + "; return trustArm;")() as (p: string) => string;
  let b = 0;
  for (let i = 0; i < 2000; i++) {
    const p = "+1" + String(2000000000 + i * 7919);
    assert.equal(pageArm(p), trustArm(p));
    if (trustArm(p) === "b") b++;
  }
  assert.ok(b > 850 && b < 1150, "about half on side b: " + b);
  assert.equal(trustArm("(555) 123-4567"), trustArm("+15551234567"));
  assert.equal(trustArm("123"), "");
});

test("no refund line unless the studio's own rule is written", () => {
  const f = trustFacts({ client_name: "Browology", config: { biz: "Browology" }, extras: { address: "1 Main St" } });
  assert.equal(f.refund, "");
  assert.equal(trustFacts({ config: {}, extras: { refundRule: "Refund up to 48 hours before" } }).refund, "Refund up to 48 hours before");
});

test("Google rating only from the studio's own listing, 4.5+ and 20+", () => {
  const g = { placeId: "x", name: "Virginia Department of Small Business", rating: 5, count: 50, reviews: [], at: "" };
  assert.equal(ownListing(g, ["PMU Demo"]), false);
  assert.equal(trustFacts({ client_name: "Demo", config: { biz: "Demo" }, extras: { gReviews: g } }).rating, null);
  assert.equal(ownListing(g, ["🧳 Business Name."]), false);
  const few = { ...g, name: "Browology", rating: 5, count: 5 };
  assert.equal(trustFacts({ client_name: "Browology", config: { biz: "Browology" }, extras: { gReviews: few } }).rating, null);
  const own = { ...g, name: "Browology", rating: 4.9, count: 111 };
  const f = trustFacts({ client_name: "Browology", config: { biz: "Browology" }, extras: { gReviews: own } });
  assert.equal(f.rating, 4.9); assert.equal(f.count, 111);
  assert.equal(trustFacts({ client_name: "Browology", config: { biz: "Browology" }, extras: { gReviews: own, gWrongPlace: true } }).rating, null);
  assert.equal(trustFacts({ client_name: "Browology", config: { biz: "Browology" }, extras: { gReviews: { ...own, rating: 4.3 } } }).rating, null);
});

test("ships off; Demo has its own switch", () => {
  assert.equal(trustTestOn({ on: false }, "browology"), false);
  assert.equal(trustTestOn({ on: true }, "demo-v3"), false);
  assert.equal(trustTestOn({ on: false, demoOn: true }, "demo-v3"), true);
  assert.equal(trustTestOn({ on: false, demoOn: true }, "browology"), false);
});
