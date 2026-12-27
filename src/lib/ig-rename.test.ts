import { test } from "node:test";
import assert from "node:assert/strict";
import { decideRename, nameGone, renameDue, savedPostLinks } from "./ig-rename";
import { igLinkProblem } from "./ig-link-alert";

/* Real cases, read live on Instagram 12/22/2026. */
const tmtSaved = { name: "Sacramento’s Top Permanent Makeup", posts: 758, followers: 10541 };

test("same display name + 2 old posts agree → certain (TMT Beauty / Most Wanted)", () => {
  const d = decideRename("tmtbeautyusa", ["tmtbeautyinc", "tmtbeautyinc"], { username: "tmtbeautyinc", fullName: "Sacramento's Top Permanent Makeup", followersCount: 10500, postsCount: 767 }, tmtSaved, null);
  assert.equal(d.ok, true);
  assert.equal(d.ok && d.user, "tmtbeautyinc");
});

test("name changed but followers and posts match → certain (Mood Studios)", () => {
  const d = decideRename("moodstudiosmurfreesboro", ["moodstuduiosmurfreesboro", "moodstuduiosmurfreesboro", "moodstuduiosmurfreesboro"],
    { username: "moodstuduiosmurfreesboro", fullName: "Mood Studios Salon & Suites", followersCount: 719, postsCount: 1150 },
    { name: "Mood Studios and Permanent Makeup", posts: 1146, followers: 711 }, null);
  assert.equal(d.ok, true);
});

test("only 1 old post left → not sure (Miss NJ Brows)", () => {
  const d = decideRename("missmassyceo", ["massi.elllll"], { username: "massi.elllll", fullName: "", followersCount: 98, postsCount: 0 }, { name: "Miss NJ Brows", posts: 5, followers: 89 }, null);
  assert.equal(d.ok, false);
  assert.match(!d.ok ? d.why : "", /only 1/);
});

test("posts point to two different accounts (collab) → not sure", () => {
  const d = decideRename("old", ["a", "b", "a"], null, tmtSaved, null);
  assert.equal(d.ok, false);
  assert.match(!d.ok ? d.why : "", /different accounts/);
});

test("old name still owns a post → not renamed", () => {
  assert.equal(decideRename("old", ["old", "new"], null, tmtSaved, null).ok, false);
});

test("candidate does not look like her → not sure", () => {
  const d = decideRename("old", ["new", "new"], { username: "new", fullName: "Someone Else", followersCount: 200, postsCount: 12 }, tmtSaved, null);
  assert.equal(d.ok, false);
});

test("candidate private, empty, or used by another studio → not sure", () => {
  const base = { username: "new", fullName: tmtSaved.name, followersCount: 10500, postsCount: 760 };
  assert.equal(decideRename("old", ["new", "new"], { ...base, private: true }, tmtSaved, null).ok, false);
  assert.equal(decideRename("old", ["new", "new"], { ...base, postsCount: 0 }, tmtSaved, null).ok, false);
  assert.equal(decideRename("old", ["new", "new"], base, tmtSaved, "Other Studio").ok, false);
});

test("nameGone: reader mark for the saved name, or grid switched off because the account was gone", () => {
  assert.equal(nameGone({ igFetch: { at: "x", ok: false, why: "scraper: Profile does not exist", user: "mostwanted_brows" } }, "mostwanted_brows"), true);
  assert.equal(nameGone({ igFetch: { at: "x", ok: false, why: "scraper: Profile does not exist", user: "oldname" } }, "newname"), false);
  assert.equal(nameGone({ igFetch: { at: "x", ok: false, why: "scraper: Restricted profile" } }, "browsbykali_"), false);
  const tmtBefore = { igWidgetOff: true, igOffWhy: "Instagram account gone (11/03/2026) — need the new handle", igFeed: { imgs: [], at: "x", profile: { username: "tmtbeautyusa" } } } as never;
  assert.equal(nameGone(tmtBefore, "tmtbeautyusa"), true);
  assert.equal(nameGone(tmtBefore, "tmtbeautyinc"), false);
});

const row = (o: Record<string, unknown>) => ({ slug: "s", client_name: "Studio", location_id: "L", status: "live", frozen_engine: null, config: { igLink: "https://www.instagram.com/oldname/" }, extras: {}, ...o }) as never;
const gone = { igFetch: { at: "2026-12-19T00:00:00Z", ok: false, why: "scraper: Profile does not exist", user: "oldname" } };

test("renameDue skips protected, frozen, not live, and tried this week", () => {
  const now = Date.parse("2026-12-22T00:00:00Z");
  assert.equal(renameDue([row({ extras: gone })], now).length, 1);
  assert.equal(renameDue([row({ slug: "alluring-pmu-aesthetics", extras: gone })], now).length, 0);
  assert.equal(renameDue([row({ client_name: "Permanent Make Up By Yeni", extras: gone })], now).length, 0);
  assert.equal(renameDue([row({ frozen_engine: "v1", extras: gone })], now).length, 0);
  assert.equal(renameDue([row({ status: "paused", extras: gone })], now).length, 0);
  assert.equal(renameDue([row({ extras: { ...gone, igRename: { at: "2026-12-20T00:00:00Z", from: "oldname", ok: false, why: "x" } } })], now).length, 0);
  assert.equal(renameDue([row({ extras: { ...gone, igRename: { at: "2026-12-10T00:00:00Z", from: "oldname", ok: false, why: "x" } } })], now).length, 1);
});

test("savedPostLinks keeps post and reel links only", () => {
  const l = savedPostLinks({ igFeed: { imgs: [], at: "x", profile: {} as never, posts: [{ img: "a", url: "https://www.instagram.com/p/AAA/" }, { img: "b", url: "https://www.instagram.com/oldname/" }, { img: "c", url: "https://www.instagram.com/reel/BBB/" }] as never } });
  assert.deepEqual(l, ["https://www.instagram.com/p/AAA/", "https://www.instagram.com/reel/BBB/"]);
});

const feed = (n: number) => ({ at: "x", imgs: Array.from({ length: n }, (_, i) => `i${i}`), profile: { username: "oldname" } });

test("alert: name gone → high box even while old pictures show", () => {
  const p = igLinkProblem(row({ extras: { ...gone, igFeed: feed(12) } }));
  assert.equal(p?.kind, "gone");
  assert.match(p?.detail ?? "", /OLD pictures/);
});

test("alert: switched off on purpose → no box; off because account gone → box", () => {
  assert.equal(igLinkProblem(row({ extras: { igWidgetOff: true, igOffWhy: "11/03/2026: fewer than 3 permanent-makeup pictures" } })), null);
  assert.equal(igLinkProblem(row({ extras: { igWidgetOff: true } })), null);
  assert.equal(igLinkProblem(row({ extras: { igWidgetOff: true, igOffWhy: "Instagram account gone — need the new handle", igFeed: feed(6) } }))?.kind, "gone");
});

test("alert: no photos for a restricted account / no link; 3+ photos → no box; frozen, b2b, not live → no box", () => {
  assert.equal(igLinkProblem(row({ extras: { igFetch: { at: "x", ok: false, why: "scraper: Restricted profile" } } }))?.kind, "no_photos");
  /* No link saved → "No Instagram for her" by default (owner 12/27/2026): no box,
     unless the team clicked Yes. */
  assert.equal(igLinkProblem(row({ config: { igLink: "" } })), null);
  assert.equal(igLinkProblem(row({ config: { igLink: "" }, extras: { igChoice: "yes" } }))?.kind, "no_photos");
  assert.equal(igLinkProblem(row({ extras: { igFetch: { at: "x", ok: true }, igFeed: feed(6) } })), null);
  assert.equal(igLinkProblem(row({ frozen_engine: "v1" })), null);
  assert.equal(igLinkProblem(row({ extras: { template: "b2b" } })), null);
  assert.equal(igLinkProblem(row({ status: "paused" })), null);
  assert.equal(igLinkProblem(row({ slug: "demo-v3" })), null);
});

test("Instagram on her page? No → never a box, even for a gone name or no pictures", () => {
  assert.equal(igLinkProblem(row({ extras: { igChoice: "no", igFetch: { at: "x", ok: false, why: "scraper: Restricted profile" } } })), null);
  assert.equal(igLinkProblem(row({ extras: { ...gone, igChoice: "no", igFeed: feed(12) } })), null);
});
