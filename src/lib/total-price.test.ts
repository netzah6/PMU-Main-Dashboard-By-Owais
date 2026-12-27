import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { totalArm, totalTestOn } from "./total-price";
import { trustArm } from "./trust-box";

test("page and server pick the same side; independent of the trust box split", () => {
  const src = readFileSync("public/onebox.js", "utf8");
  const body = src.slice(src.indexOf("function totalArm(phone)"), src.indexOf("var TOTAL_PAY_V"));
  const pageArm = new Function(body + "; return totalArm;")() as (p: string) => string;
  let t = 0, both = 0;
  for (let i = 0; i < 2000; i++) {
    const p = "+1" + String(2000000000 + i * 7919);
    assert.equal(pageArm(p), totalArm(p));
    if (totalArm(p) === "t") { t++; if (trustArm(p) === "b") both++; }
  }
  assert.ok(t > 850 && t < 1150, "about half on side t: " + t);
  assert.ok(both > t * 0.4 && both < t * 0.6, "trust box split is independent: " + both + "/" + t);
  assert.equal(totalArm("12"), "");
});

test("ships off; Demo has its own switch", () => {
  assert.equal(totalTestOn({ on: false }, "browology"), false);
  assert.equal(totalTestOn({ on: true }, "demo-v3"), false);
  assert.equal(totalTestOn({ on: false, demoOn: true }, "demo-v3"), true);
});
