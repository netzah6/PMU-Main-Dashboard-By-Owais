/* Brow styles never become a lead's "area", and the page offer is the offer
   only (owner 12/01–12/02/2026). Real answers, services and offers from the
   12/02 database read of all 172 pages, all lead answers and Clients Master.
   Run: npx tsx --test src/lib/treated-area.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { areaOf, areasOf, surveyWithAreas, isBrowStyle, mentionsBrowStyle, areasFromServiceList } from "@/lib/treated-area";
import { areasFromServices } from "@/lib/ghl-claim";
import { serviceWords } from "@/lib/pick-email";
import { areaWords } from "@/lib/ai-back-on";
import { offerOnly, offerHasNote } from "@/lib/offer-text";

describe("brow styles → Eyebrows", () => {
  it("every spelling seen in real data", () => {
    for (const s of ["Microshading", "Microshading Only", "Microblading Only", "Microblading & Microshading", "Micro-blading", "Micro blading",
      "Microblaidng", "Microshaidng", "Microshadign", "Mircoblading", "Microbalding", "Microshade", "microbladding",
      "Powder Brows", "Powder Eyebrows", "Powder", "powder/ombre brows", "Ombre Brows", "Ombré Powder Brows", "OMBRE BROWS",
      "Nano Brows", "Nano Eyebrows", "Nano", "Nanoblading", "Nanobrows", "NanoBrows", "Nano hairstrokes", "Nano & Microshadign",
      "Combo Brows", "Combo Eyebrows", "Combobrows", "Combination Brows", "Combo", "and combo", "combo/fusion", "Fusion brows",
      "Hair Stroke Brows", "hairstrokes", "Shading Brows", "Brow Shading", "Shaded Brows", "Classic Microblading", "Nano Brows (Classic)",
      "Eyebrows microblading", "Hybrid Brows", "3D Brows", "6D Brows", "Microfeathering", "Machine Shading"]) {
      assert.equal(isBrowStyle(s), true, s);
      assert.equal(areaOf(s), "Eyebrows", s);
    }
  });
  it("areas, other services and mixed answers keep their words", () => {
    for (const s of ["Eyebrows", "eyebrows", "Eyebrow", "Brows", "Permanent Makeup Eyebrows", "Lips", "Lip", "Lip Blush", "Korean Lip Blushing",
      "Eyeliner", "Eyeliner.", "Tattoo Removal", "Laser Removal for Eyebrows", "Scar Camouflage", "Scalp Micropigmentation", "Areola Micropigmentation",
      "Fine Line Tatoos", "Microblading Training", "Brow Lamination", "Brow Lamination and Tint", "Eyebrow Threading", "Brow Tattoo Removal",
      "Brows & Lips Combo", "Brows + Lash Combo", "Eyes & Brows Combo", "Nano Brows & Beauty Marks", "Microblading & Lash Lift",
      "Ombre Brows and Eyelash Extensions", "Powder Brows, Freckles", "Microblading y labios", "Combo Package", "Shading tattoo",
      "Powder Springs, GA", "Nano Needling", "Nano Lip Blush", "Brow Touch Up", "Men's Brows", "Brow Correction", "Facials",
      "Body Contouring", "paramedical tattoing soon", "Lash Line Enhancement", "Under-Eye Concealment", "Madison",
      "Nano Facial", "Nano Infusion", "Ombre Nails", "Micro Shaping", "IV Infusion", ""]) {
      assert.equal(areaOf(s), s.trim(), s);
    }
  });
});

describe("red alert words", () => {
  it("a style inside a mixed answer is still flagged; courses and other services are not", () => {
    for (const s of ["Microblading & Lash Lift", "Nano Brows & Beauty Marks", "Ombre Brows and Eyelash Extensions", "Microshading"]) assert.equal(mentionsBrowStyle(s), true, s);
    for (const s of ["Microblading Training", "Brow Tattoo Removal", "Eyebrows", "Nano Facial", "Lips", "Combo Package"]) assert.equal(mentionsBrowStyle(s), false, s);
  });
});

describe("lists", () => {
  it("styles collapse into one Eyebrows; other answers stay", () => {
    assert.deepEqual(areasOf(["Nano Brows", "Ombre Brows", "Combo Brows"]), ["Eyebrows"]);
    assert.deepEqual(areasOf(["Lips", "Eyebrows", "Eyeliner", "Powder Brows"]), ["Lips", "Eyebrows", "Eyeliner"]);
    assert.deepEqual(areasOf(["Eyebrows", "Lips", "Nano", "and combo", "eyeliner"]), ["Eyebrows", "Lips", "eyeliner"]);
    assert.deepEqual(areasOf(["Eyebrow", "Nano Brows", "Lip"]), ["Eyebrow", "Lip"]);
    assert.deepEqual(areasOf(["Nano Brows", "Eyebrow"]), ["Eyebrows"]);
    assert.deepEqual(areasOf(["Eyebrows", "Brow Touch Up", "Lips"]), ["Eyebrows", "Brow Touch Up", "Lips"]);
    assert.deepEqual(areasOf(["Eyebrows", "Men's Brows", "Brow Correction", "Lips"]), ["Eyebrows", "Men's Brows", "Brow Correction", "Lips"]);
    assert.deepEqual(areasOf(["Permanent Makeup Eyebrows"]), ["Permanent Makeup Eyebrows"]);
  });
});

describe("setup: services → area answers (real Clients Master cells)", () => {
  it("campaign types and typos become Eyebrows; notes are dropped", () => {
    assert.deepEqual(areasFromServices("Microshading Only"), ["Eyebrows"]);
    assert.deepEqual(areasFromServices("Both"), ["Eyebrows"]);
    assert.deepEqual(areasFromServices("Form - Both"), ["Eyebrows"]);
    assert.deepEqual(areasFromServices("Messenger - Microshading Only"), ["Eyebrows"]);
    assert.deepEqual(areasFromServices("Form - Microshaidng Only"), ["Eyebrows"]);
    assert.deepEqual(areasFromServices("Both (Microblading & Shading)"), ["Eyebrows"]);
    assert.deepEqual(areasFromServices("Microblaidng, Microshading, Lips, Eyeliner."), ["Eyebrows", "Lips", "Eyeliner."]);
    assert.deepEqual(areasFromServices("Lip Blush, Microblading, Eyeliner"), ["Eyebrows", "Lips", "Eyeliner"]);
    assert.deepEqual(areasFromServices("Nano hairstrokes, powder/ombre brows, combo/fusion, Lip Blush, Eyeliner, Scalp Micropigmentation, Tattoo Removal"),
      ["Eyebrows", "Lips", "Eyeliner", "Scalp Micropigmentation", "Tattoo Removal"]);
    assert.deepEqual(areasFromServices("Brows - want to use her videos, reach out if you need more"), []);
    assert.deepEqual(areasFromServices("false"), []);
    assert.deepEqual(areasFromServices("microshaidng, nano, combo, eyeliner lips, - $525 + $175"), ["Eyebrows", "eyeliner lips"]);
    assert.deepEqual(areasFromServiceList("\"Powder Brows, Nano Brows, Lip Blush, Eyeliner, Tattoo Removal, Scar Camouflage\","),
      ["Eyebrows", "Lips", "Eyeliner", "Tattoo Removal", "Scar Camouflage"]);
  });
});

describe("page survey", () => {
  const rest = "Have You Ever Had Permanent Makeup Before? | Yes; No\nWhat Age Group Are You In? | 18-24; 24-30";
  const Q = "Which Area(s) Would You Like Treated? | ";
  it("style area line → Eyebrows, other lines exact", () => {
    assert.equal(surveyWithAreas(`${Q}Microshading\n${rest}`), `${Q}Eyebrows\n${rest}`);
    assert.equal(surveyWithAreas(`${Q}Microshading; Ombre Brows\n${rest}`), `${Q}Eyebrows\n${rest}`);
    assert.equal(surveyWithAreas(`${Q}Eyebrows; Lips; Microblaidng; Eyeliner.`), `${Q}Eyebrows; Lips; Eyeliner.`);
    assert.equal(surveyWithAreas(`${Q}Lips; Eyebrows; Eyeliner; Powder Brows`), `${Q}Lips; Eyebrows; Eyeliner`);
  });
  it("a page with no style word is left byte-for-byte", () => {
    for (const ok of ["Lips; Eyebrows; Eyeliner; Tattoo Removal; Scar Camouflage", "Lips; Eyebrows; Eyeliner; Fine Line Tatoos; Microblading Training",
      "Eyebrow; Lip", "Eyebrows; Eyeliner; Lip Blush", "Lips; Permanent Makeup Eyebrows; Scalp Micropigmentation", "Eyebrows; Brow Touch Up; Lips",
      "Eyebrows ;  Lips  "]) {
      assert.equal(surveyWithAreas(`${Q}${ok}\n${rest}`), `${Q}${ok}\n${rest}`, ok);
    }
    assert.equal(surveyWithAreas(""), "");
    assert.equal(surveyWithAreas("Which area would you like treated?"), "Which area would you like treated?");
  });
});

describe("words said to the lead", () => {
  it("emails and check-in texts say eyebrows for an old saved style", () => {
    assert.equal(serviceWords("Microshading"), "eyebrow permanent makeup");
    assert.equal(serviceWords("Nano Brows"), "eyebrow permanent makeup");
    assert.equal(serviceWords("Scalp Micropigmentation"), "scalp micropigmentation");
    assert.equal(serviceWords("Madison"), "");
    assert.equal(areaWords("Microshading"), "Eyebrows");
    assert.equal(areaWords(["Ombre Brows", "Lips"]), "Eyebrows and Lips");
    assert.equal(areaWords("Eyebrows, Lips"), "Eyebrows and Lips");
  });
});

describe("offer only (owner 12/02/2026)", () => {
  it("drops every real sign-up note", () => {
    const real: [string, string][] = [
      ["Free Consultation – Limited Time Only! (Best for services over $500)", "Free Consultation – Limited Time Only!"],
      ["[$200 OFF] for NEW clients! (Best Value for services under $500)", "[$200 OFF] for NEW clients!"],
      ["[$250 OFF] for NEW clients! (Best Value for services under $500)", "[$250 OFF] for NEW clients!"],
      ["[$150 OFF] for NEW clients! (Best Value for services under $500)", "[$150 OFF] for NEW clients!"],
      ["[ $100 OFF ] for NEW clients! (Recommend for services under $500)", "[ $100 OFF ] for NEW clients!"],
    ];
    for (const [a, b] of real) { assert.equal(offerOnly(a), b, a); assert.equal(offerHasNote(a), true, a); }
  });
  it("real offers and lead-facing conditions stay exactly", () => {
    for (const o of ["$150 OFF", "[ $200 OFF ] + Free Aftercare Kit! 🔴", "Free Consultation – Limited Time Only!", "Just $149 for Models",
      "$200 OFF (Limited Time)", "$100 OFF (for services over $500)", "Free Aftercare Kit (Over $100 Value!)", "$50 OFF (under $300 services excluded)", ""]) {
      assert.equal(offerOnly(o), o, o);
      assert.equal(offerHasNote(o), false, o);
    }
  });
});
