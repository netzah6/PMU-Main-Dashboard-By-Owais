import { test } from "node:test";
import assert from "node:assert/strict";
import {
  askLink, finishedVisits, firstName, inTextHours, isPreviewBot, nextMorning, reviewText1, reviewText2,
  reviewsGained, text2Decision, visitRef, writeReviewUrl, type DrillAppt,
} from "./review-ask-core";

const NOW = Date.parse("2026-12-18T18:00:00Z"); // 1 PM New York
const H = 3_600_000, D = 24 * H;
const iso = (ms: number) => new Date(ms).toISOString();
const appt = (o: Partial<DrillAppt>): DrillAppt => ({
  apptId: "a1", contactName: "Maria Lopez", email: "maria@x.com", appointmentDate: iso(NOW - 2 * D),
  chargeStatus: "served", charged: false, excluded: false, refunded: false, contactId: null, ...o,
});

test("texts are the owner's words, link and names filled in", () => {
  const t1 = reviewText1("Maria", "Archery Brow Bar", "https://book.pmu-care.com/abb/0123456789ab/review");
  assert.match(t1, /^Hi Maria Thank you so much for attending your appointment with our team at Archery Brow Bar!/);
  assert.match(t1, /\nhttps:\/\/book\.pmu-care\.com\/abb\/0123456789ab\/review\n/);
  assert.match(t1, /No pressure at all if you don't want to just yet, thank you anyway!$/);
  const t2 = reviewText2("Maria", "Archery Brow Bar", "L");
  assert.equal(t2, "Hi Maria did you get chance to leave us a review? If not, here's the link again in case you missed it :)\n\nL\n\n - The team at Archery Brow Bar");
});

test("links", () => {
  assert.equal(askLink("archery-brow-bar", "0123456789ab"), "https://book.pmu-care.com/archery-brow-bar/0123456789ab/review");
  assert.equal(writeReviewUrl("ChIJabc_-123"), "https://search.google.com/local/writereview?placeid=ChIJabc_-123");
});

test("first name: clean, capital first; junk → empty", () => {
  assert.equal(firstName("maria lopez"), "Maria");
  assert.equal(firstName("(no name)"), "");
  assert.equal(firstName(""), "");
});

test("finished visits: done + past + within 60 days + reachable", () => {
  const v = finishedVisits("o", [
    appt({ apptId: "ok" }),
    appt({ apptId: "future", email: "f@x.com", appointmentDate: iso(NOW + D) }),
    appt({ apptId: "old", email: "o@x.com", appointmentDate: iso(NOW - 61 * D) }),
    appt({ apptId: "upcoming", email: "u@x.com", chargeStatus: "upcoming" }),
    appt({ apptId: "noshow", email: "n@x.com", excluded: true }),
    appt({ apptId: "refund", email: "r@x.com", refunded: true }),
    appt({ apptId: "noreach", email: null, contactId: null }),
    appt({ apptId: "dup", email: "d@x.com", chargeStatus: "duplicate" }),
    appt({ apptId: "billed", email: "b@x.com", chargeStatus: "whatever", charged: true }),
    appt({ apptId: "cal", email: null, contactId: "abcdefghij12", chargeStatus: "calendar_booked" }),
  ], NOW);
  assert.deepEqual(v.map((x) => x.apptId).sort(), ["billed", "cal", "ok"]);
  assert.equal(v.find((x) => x.apptId === "ok")!.ref, visitRef("o", "ok"));
});

test("finished visits: one line per person, the latest visit", () => {
  const v = finishedVisits("o", [
    appt({ apptId: "early", appointmentDate: iso(NOW - 20 * D) }),
    appt({ apptId: "late", appointmentDate: iso(NOW - 3 * D), contactName: "MARIA L" }),
    appt({ apptId: "other", email: "z@x.com", appointmentDate: iso(NOW - 1 * D) }),
  ], NOW);
  assert.deepEqual(v.map((x) => x.apptId), ["other", "late"]);
});

test("texting hours 9 AM – 8 PM studio time; late tap held for 9 AM", () => {
  assert.equal(inTextHours(NOW, "America/New_York"), true);
  const late = Date.parse("2026-12-19T03:30:00Z"); // 10:30 PM New York
  assert.equal(inTextHours(late, "America/New_York"), false);
  assert.equal(iso(nextMorning(late, "America/New_York")), "2026-12-19T14:00:00.000Z");
  assert.equal(inTextHours(Date.parse("2026-12-18T16:30:00Z"), "America/Los_Angeles"), false); // 8:30 AM LA
});

test("text 2: 48 h, only if not opened, in hours, give up after 5 days", () => {
  const base = { text1_status: "sent", text2_status: null, opened_at: null, slug: "abb" };
  const tz = "America/New_York";
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 47 * H) }, NOW, tz), "wait");
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 49 * H) }, NOW, tz), "send");
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 49 * H), opened_at: iso(NOW - 40 * H) }, NOW, tz), "skipped_opened");
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 49 * H), slug: null }, NOW, tz), "skipped_no_count");
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 8 * D) }, NOW, tz), "skipped_late");
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 49 * H) }, Date.parse("2026-12-19T03:30:00Z"), tz), "wait"); // night
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 49 * H), text2_status: "sent" }, NOW, tz), "wait");
  assert.equal(text2Decision({ ...base, asked_at: iso(NOW - 49 * H), text1_status: "failed" }, NOW, tz), "wait");
});

test("link previews don't count as opens", () => {
  assert.equal(isPreviewBot("Mozilla/5.0 (Macintosh) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0"), true);
  assert.equal(isPreviewBot("WhatsApp/2.23"), true);
  assert.equal(isPreviewBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"), false);
});

test("new reviews never below zero", () => {
  assert.equal(reviewsGained(100, 104), 4);
  assert.equal(reviewsGained(100, 98), 0);
  assert.equal(reviewsGained(null, 5), null);
});
