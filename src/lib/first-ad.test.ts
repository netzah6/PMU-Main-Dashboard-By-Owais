import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { adClick } from "./ad-breakdown";
import { firstAdFrom } from "./partial-leads";
import { websitePurchases } from "./ad-stats";

/* Task 135b (owner yes 12/19/2026): first ad click + Facebook's own purchase count. */
describe("first ad click", () => {
  it("her own ad click wins", () => {
    const own = { utm_content: "120255721670170400" };
    assert.equal(adClick(own, { utm_content: "999999999" }), own);
  });
  it("came back through her page: an earlier row with her phone credits the ad", () => {
    assert.equal(adClick({ fbclid: "x" }, { utm_content: "120255721670170400" }).utm_content, "120255721670170400");
  });
  it("came back in the same browser: the remembered first ad click credits the ad", () => {
    const c = adClick({ fbclid: "x", first_utm_content: "120255149904510", first_utm_campaign: "120255149904500" });
    assert.equal(c.utm_content, "120255149904510");
    assert.equal(c.utm_campaign, "120255149904500");
  });
  it("no ad anywhere: stays 'not from an ad'", () => {
    assert.equal(adClick({ fbclid: "x" }).utm_content, undefined);
  });
  it("first ad link: keeps only real ad numbers", () => {
    assert.deepEqual(firstAdFrom("https://book.pmu-care.com/solo-brows?utm_source=fb&utm_content=120255721670170400&utm_term=120255149904510400&utm_campaign=120255149904500400", 0),
      { first_utm_content: "120255721670170400", first_utm_term: "120255149904510400", first_utm_campaign: "120255149904500400", first_utm_source: "fb" });
    assert.deepEqual(firstAdFrom("https://book.pmu-care.com/x?utm_content={{ad_id}}"), {});
    assert.deepEqual(firstAdFrom("not a url"), {});
  });
  it("Facebook's purchases are read from its website-purchase action only", () => {
    assert.equal(websitePurchases({ actions: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "2" }, { action_type: "omni_purchase", value: "2" }, { action_type: "offsite_conversion.fb_pixel_lead", value: "5" }] }), 2);
  });
});
