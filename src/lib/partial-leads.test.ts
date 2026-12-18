import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clickFrom, onlyUnfinished } from "./partial-leads";

describe("phone-step leads (Task 135)", () => {
  it("a finished form at the same page wins: only unfinished phones are kept", () => {
    const partials = [{ id: 1, phone: "(716) 555-7168" }, { id: 2, phone: "+1 352 663 0001" }, { id: 3, phone: "" }];
    const finished = [{ phone: "3526630001" }];
    assert.deepEqual(onlyUnfinished(partials, finished).map((p) => p.id), [1]);
  });
  it("keeps the ad numbers from the page link, like a finished form", () => {
    const c = clickFrom("https://book.pmu-care.com/solo-brows?utm_source=fb&utm_content=120255721670170400&utm_term=1202&fbclid=x&foo=bar", "fb.1.2.x", "fb.1.3", "x", "UA");
    assert.equal(c.utm_content, "120255721670170400");
    assert.equal(c.utm_source, "fb");
    assert.equal(c.page, "https://book.pmu-care.com/solo-brows");
    assert.equal(c.foo, undefined);
    assert.equal(c.fbclid, "x");
    assert.equal(c.ua, "UA");
  });
  it("a bad page link never throws", () => {
    assert.doesNotThrow(() => clickFrom("not a url", "", "", "", ""));
  });
});
