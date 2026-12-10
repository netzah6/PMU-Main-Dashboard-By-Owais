/* The "pick-text-sent" label switch: which studios get the label when the
   "finish your booking" text goes out. Pure function only — nothing leaves
   this machine. Run: npx tsx --test src/lib/pick-sms-label.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PICK_TEXT_SENT_LABEL, wantsReplyLabel } from "@/lib/pick-sms";

describe("pick-text-sent label switch", () => {
  it("is off for everyone when the list is missing or empty", () => {
    assert.equal(wantsReplyLabel(null, "some-studio"), false);
    assert.equal(wantsReplyLabel({}, "some-studio"), false);
    assert.equal(wantsReplyLabel({ replyLabelSlugs: [] }, "some-studio"), false);
  });
  it("is on only for the studios named", () => {
    const s = { replyLabelSlugs: ["studio-a", "studio-b"] };
    assert.equal(wantsReplyLabel(s, "studio-a"), true);
    assert.equal(wantsReplyLabel(s, "studio-b"), true);
    assert.equal(wantsReplyLabel(s, "studio-c"), false);
  });
  it("ignores case and spaces, never matches an empty slug or part of a name", () => {
    const s = { replyLabelSlugs: [" Studio-A ", ""] };
    assert.equal(wantsReplyLabel(s, "studio-a"), true);
    assert.equal(wantsReplyLabel(s, ""), false);
    assert.equal(wantsReplyLabel(s, null), false);
    assert.equal(wantsReplyLabel(s, "studio"), false);
  });
  it("star = every studio, except the ones on the skip list", () => {
    const s = { replyLabelSlugs: ["*"], replyLabelSkipSlugs: ["Studio-Skip"] };
    assert.equal(wantsReplyLabel(s, "studio-a"), true);
    assert.equal(wantsReplyLabel(s, "anything-else"), true);
    assert.equal(wantsReplyLabel(s, "studio-skip"), false);
    assert.equal(wantsReplyLabel(s, "*"), false);
    assert.equal(wantsReplyLabel(s, ""), false);
  });
  it("the skip list also wins over a name on the list", () => {
    assert.equal(wantsReplyLabel({ replyLabelSlugs: ["studio-a"], replyLabelSkipSlugs: ["studio-a"] }, "studio-a"), false);
  });
  it("Alluring and Yeni are never labelled, even with star and an empty skip list", () => {
    for (const slug of ["alluring-pmu-aesthetics", "permanent-make-up-by-yeni"]) {
      assert.equal(wantsReplyLabel({ replyLabelSlugs: ["*"] }, slug), false);
      assert.equal(wantsReplyLabel({ replyLabelSlugs: [slug] }, slug), false);
    }
  });
  it("survives a broken setting", () => {
    assert.equal(wantsReplyLabel({ replyLabelSlugs: "studio-a" as unknown as string[] }, "studio-a"), false);
  });
  it("uses the label the studio automations wait for", () => {
    assert.equal(PICK_TEXT_SENT_LABEL, "pick-text-sent");
  });
});
