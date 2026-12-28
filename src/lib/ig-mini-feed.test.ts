import { test } from "node:test";
import assert from "node:assert/strict";
import { headerCounts, igCount, miniDue, toPosts } from "./ig-mini-feed";

const row = (o: Record<string, unknown> = {}) => ({
  slug: "malaroy-pmu", status: "live", frozen_engine: null,
  config: { igLink: "https://www.instagram.com/malaroy_pmu" },
  extras: { igFetch: { ok: false, why: "scraper: Restricted profile" } },
  ...o,
}) as Parameters<typeof miniDue>[0][number];

test("due: refused by the reader (restricted / no posts / private), Instagram on", () => {
  assert.equal(miniDue([row()]).length, 1);
  assert.equal(miniDue([row({ extras: { igFetch: { ok: false, why: "no posts returned (private, renamed, or blocked)" } } })]).length, 1);
});

test("not due: reader works, too few posts, Instagram off, not live, frozen, tried lately", () => {
  assert.equal(miniDue([row({ extras: { igFetch: { ok: true } } })]).length, 0);
  assert.equal(miniDue([row({ extras: { igFetch: { ok: false, why: "only 2 posts returned" } } })]).length, 0);
  assert.equal(miniDue([row({ extras: { igChoice: "no", igFetch: { ok: false, why: "scraper: Restricted profile" } } })]).length, 0);
  assert.equal(miniDue([row({ status: "paused" })]).length, 0);
  assert.equal(miniDue([row({ frozen_engine: 3 })]).length, 0);
  const now = Date.parse("2026-12-27T12:00:00Z");
  const lately = { igFetch: { ok: false, why: "scraper: Restricted profile" }, igMini: { at: "2026-12-20T12:00:00Z", ok: true, user: "malaroy_pmu" } };
  assert.equal(miniDue([row({ extras: lately })], now).length, 0);
  assert.equal(miniDue([row({ extras: { ...lately, igMini: { ...lately.igMini, at: "2026-12-01T12:00:00Z" } } })], now).length, 1);
  assert.equal(miniDue([row({ extras: { ...lately, igMini: { ...lately.igMini, user: "oldname" } } })], now).length, 1);
});

test("report posts → builder posts: only Instagram pictures, real post links, no repeats", () => {
  const img = "https://instagram.fnic1-2.fna.fbcdn.net/v/t51/1.jpg?x=1";
  const out = toPosts("malaroy_pmu", [
    { url: "/malaroy_pmu/reel/DabMgDWsS2y/", img, alt: "brows" },
    { url: "/malaroy_pmu/reel/DabMgDWsS2y/", img, alt: "again" },
    { url: "/malaroy_pmu/p/DaQzrd3MieB/", img: "https://evil.example.com/x.jpg" },
    { url: "/explore/", img },
    { url: "/malaroy_pmu/p/DaOlxoRMpQ4/", img: "https://scontent.cdninstagram.com/v/2.jpg" },
  ]);
  assert.deepEqual(out.map((p) => p.url), ["https://www.instagram.com/reel/DabMgDWsS2y/", "https://www.instagram.com/p/DaOlxoRMpQ4/"]);
  assert.equal(out[0].type, "Video");
  assert.equal(out[1].ownerUsername, "malaroy_pmu");
});

test("igCount reads Instagram's number styles", () => {
  assert.equal(igCount("1,234"), 1234);
  assert.equal(igCount("12.5K"), 12500);
  assert.equal(igCount("1.2M"), 1200000);
  assert.equal(igCount("29"), 29);
  assert.equal(igCount(""), null);
  assert.equal(igCount(null), null);
});

test("headerCounts reads posts / followers / following from the header", () => {
  const h = "malaroy_pmu\nFollow\nMessage\n29\nposts\n1,234\nfollowers\n567\nfollowing\nMalaroy PMU\nFollowed by someone";
  assert.deepEqual(headerCounts({ header_text: h }), { postsCount: 29, followersCount: 1234, followsCount: 567 });
  // the exact number in the link title wins over "12.5K"
  assert.deepEqual(headerCounts({ header_text: "2,061 posts 12.5K followers 800 following", followers_title: "12,534" }), { postsCount: 2061, followersCount: 12534, followsCount: 800 });
  assert.deepEqual(headerCounts({ header_text: null }), {});
});

test("headerCounts on the real Instagram header text (malaroy_pmu, 12/28)", () => {
  const h = "malaroy_pmu\nNirmala Ramnarain\n29 posts\n69 followers\n18 following\nMakeup Artist\nLicensed Permanent Makeup Artist\nFollowed by pmubookings.ondemand\nFollow\nMessage";
  assert.deepEqual(headerCounts({ username: "malaroy_pmu", header_text: h }), { fullName: "Nirmala Ramnarain", postsCount: 29, followersCount: 69, followsCount: 18 });
  // no display name set: the next line is the counts
  assert.equal(headerCounts({ username: "x", header_text: "x\n5 posts\n1 followers\n2 following" }).fullName, undefined);
});
