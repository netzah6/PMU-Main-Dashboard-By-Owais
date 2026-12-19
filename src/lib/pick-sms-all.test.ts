/* "Text for everyone" (owner, 12/11/2026): picks from allAt on are all on the
   text side, except Alluring and Yeni (old coin). Pure functions only.
   Run: npx tsx --test src/lib/pick-sms-all.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inPickTest, pickSmsArm, pickSmsArmAt } from "@/lib/pick-sms";

const ALL = "2026-12-11T18:00:00Z";
const phones = Array.from({ length: 200 }, (_, i) => String(5550000000 + i * 7919));

describe("pick text for everyone", () => {
  it("no allAt = the old 50/50 coin", () => {
    for (const p of phones) assert.equal(pickSmsArmAt(p, "framed-brow-studio", "2026-12-12T10:00:00Z", null), pickSmsArm(p));
  });
  it("picks before allAt keep the coin", () => {
    for (const p of phones) assert.equal(pickSmsArmAt(p, "framed-brow-studio", "2026-12-11T17:59:59Z", ALL), pickSmsArm(p));
  });
  it("picks from allAt on all get the text", () => {
    for (const p of phones) assert.equal(pickSmsArmAt(p, "framed-brow-studio", ALL, ALL), "sms");
  });
  it("Alluring and Yeni keep the coin, whatever the date", () => {
    for (const slug of ["alluring-pmu-aesthetics", "permanent-make-up-by-yeni", " Permanent-Make-Up-By-Yeni "])
      for (const p of phones) assert.equal(pickSmsArmAt(p, slug, "2026-12-20T10:00:00Z", ALL), pickSmsArm(p));
  });
  it("the test readout stops at allAt", () => {
    assert.equal(inPickTest("2026-12-10T00:00:00Z", ALL), true);
    assert.equal(inPickTest(ALL, ALL), false);
    assert.equal(inPickTest("2026-12-12T00:00:00Z", null), true);
  });
});
