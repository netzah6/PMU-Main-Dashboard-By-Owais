/* Older posts + reel covers in the in-house Instagram grid (owner, 12/20/2026).
   Run: npx tsx --test src/lib/ig-older.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { arrangeFeed, gridView, type FeedPost, type IgFeed } from "@/lib/ig-arrange";
import { isFrameOf, needsJudge } from "@/lib/ig-reels";
import { dropWokenPins } from "@/lib/ig-fetch";

const post = (n: number, extra: Partial<FeedPost> = {}): FeedPost => ({ img: `https://x/onebox-ig/s/${n}.jpg`, url: `https://www.instagram.com/p/P${n}/`, kind: "after_closeup", q: 4, ...extra });
const feed = (n: number): IgFeed => ({ imgs: [], posts: Array.from({ length: n }, (_, i) => post(i + 1)), profile: { username: "s", name: "S", pic: "", followers: 1, posts: 1 }, at: "2026-12-07" });
const old = (n: number): FeedPost => post(100 + n, { older: true, kind: "split_ba", q: 5 });

describe("older posts", () => {
  it("never reach the funnel by the automatic order, even when they rank higher", () => {
    const a = arrangeFeed(feed(8), null, [old(1), old(2)]);
    assert.equal(a.posts!.length, 8);
    assert.ok(a.posts!.every((p) => !p.older));
  });
  it("go first when the owner puts them first", () => {
    const o = [old(1), old(2)];
    const a = arrangeFeed(feed(8), { pinned: [o[1].url, o[0].url] }, o);
    assert.deepEqual(a.posts!.slice(0, 2).map((p) => p.url), [o[1].url, o[0].url]);
    assert.equal(a.posts!.length, 10);
  });
  it("a hidden older post stays off even if pinned before", () => {
    const o = [old(1)];
    const a = arrangeFeed(feed(8), { pinned: [o[0].url], hidden: [o[0].url] }, o);
    assert.ok(!a.posts!.some((p) => p.url === o[0].url));
  });
  it("an older post that is also in the feed counts once", () => {
    const f = feed(8);
    const dup = { ...f.posts![0], older: true };
    const a = arrangeFeed(f, { pinned: [dup.url] }, [dup]);
    assert.equal(a.posts!.filter((p) => p.url === dup.url).length, 1);
  });
  it("the picker lists unpicked older posts apart, and keeps picks on them", () => {
    const o = [old(1), old(2), old(3)];
    const g = gridView(feed(8), { pinned: [o[0].url], hidden: [o[1].url] }, { at: "2026-12-20T10:00:00Z", fetched: 100, posts: o });
    assert.equal(g.shown[0].url, o[0].url);
    assert.deepEqual(g.older.map((p) => p.url), [o[2].url]);
    assert.deepEqual(g.hidden.map((p) => p.url), [o[1].url]);
    assert.deepEqual(g.picks.pinned, [o[0].url]);
    assert.equal(g.olderAt, "2026-12-20T10:00:00Z");
  });
  it("without older posts the grid is unchanged", () => {
    const f = feed(8);
    assert.deepEqual(arrangeFeed(f, null, null).imgs, arrangeFeed(f, null).imgs);
    assert.deepEqual(gridView(f, null).older, []);
  });
});

describe("reel covers", () => {
  const base = "https://abc.supabase.co/storage/v1/object/public/onebox-ig";
  it("accepts only a frame of this reel in this studio", () => {
    assert.equal(isFrameOf(`${base}/preeddy/reels/DgcwPXSRlCw-f7.jpg`, "preeddy", "DgcwPXSRlCw"), 7);
    assert.equal(isFrameOf(`${base}/other/reels/DgcwPXSRlCw-f7.jpg`, "preeddy", "DgcwPXSRlCw"), 0);
    assert.equal(isFrameOf(`${base}/preeddy/reels/Xyz-f7.jpg`, "preeddy", "DgcwPXSRlCw"), 0);
    assert.equal(isFrameOf(`${base}/preeddy/older/DgcwPXSRlCw.jpg`, "preeddy", "DgcwPXSRlCw"), 0);
  });
  it("a cover the owner chose is never re-judged", () => {
    assert.equal(needsJudge({ img: "", url: "u", video: "v" }), true);
    assert.equal(needsJudge({ img: "", url: "u", video: "v", cover: true }), false);
  });
});

describe("old pins", () => {
  it("a pull never brings old pins back to life", () => {
    const picks = { hidden: ["h"], pinned: ["old1", "keep", "old2"] };
    assert.deepEqual(dropWokenPins(picks, ["old1", "old2", "new"]), { hidden: ["h"], pinned: ["keep"] });
  });
  it("no change when no pin matches", () => {
    assert.equal(dropWokenPins({ pinned: ["a"] }, ["b"]), null);
    assert.equal(dropWokenPins(null, ["b"]), null);
  });
});
