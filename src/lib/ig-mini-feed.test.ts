import { test } from "node:test";
import assert from "node:assert/strict";
import { miniDue, toPosts } from "./ig-mini-feed";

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
