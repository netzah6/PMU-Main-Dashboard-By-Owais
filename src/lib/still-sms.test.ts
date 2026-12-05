/* The next-day "Still want …?" text: its window, its words, its coin.
   Pure functions only — nothing leaves this machine.
   Run: npx tsx --test src/lib/still-sms.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { STILL_SMS_TEXT, nextStillAt, stillSmsArm, stillSmsText } from "@/lib/still-sms";
import { OUR_AUTO_TEXT, byOurAppPerson } from "@/lib/rebook-sms";
import { smsSegments } from "@/lib/pick-sms";

const H = 3600_000;
const NY = "America/New_York";

describe("window", () => {
  // Wed 12/02/2026 15:00 New York (20:00 UTC).
  const pick = Date.parse("2026-12-02T20:00:00Z");
  it("opens exactly 44 h after the pick when that is daytime Mon–Sat", () => {
    // +44 h = Fri 12/04 11:00 New York.
    assert.equal(nextStillAt(pick, pick, NY), pick + 44 * H);
  });
  it("never before 44 h, never after 72 h", () => {
    assert.equal(nextStillAt(pick + 10 * H, pick, NY), pick + 44 * H);
    assert.equal(nextStillAt(pick + 72 * H + 1, pick, NY), null);
  });
  it("waits for 10 AM her time and skips Sunday", () => {
    // Fri 12/04 20:00 New York pick → +44 h = Sun 12/06 16:00 (Sunday) → Mon 12/07 10:00 is +62 h.
    const fri = Date.parse("2026-12-05T01:00:00Z");
    assert.equal(nextStillAt(fri, fri, NY), Date.parse("2026-12-07T15:00:00Z"));
  });
  it("closes when only night and Sunday are left", () => {
    // Sat 12/05 18:00 New York pick → 44–72 h = Mon 12/07 14:00 … Tue 12/08 18:00 → opens Mon 14:00.
    const sat = Date.parse("2026-12-05T23:00:00Z");
    assert.equal(nextStillAt(sat, sat, NY), sat + 44 * H);
    // Tue 12/22 15:00 pick → window Thu 12/24 11:00 … Fri 12/25 15:00: both are no-text days → none.
    const tue = Date.parse("2026-12-22T20:00:00Z");
    assert.equal(nextStillAt(tue, tue, NY), null);
  });
  it("uses her own clock", () => {
    // Same pick, Los Angeles: +44 h = Fri 08:00 LA → waits to 10:00 LA (+46 h).
    assert.equal(nextStillAt(pick, pick, "America/Los_Angeles"), pick + 46 * H);
  });
});

describe("words", () => {
  const link = "https://book.pmu-care.com/some-studio/AbCdEfGhIjKlMnOpQrSt/confirm?via=still";
  it("fills every blank, studio clock as given", () => {
    const t = stillSmsText({ first: "Maria", slotIso: "2026-12-12T10:30:00-05:00", service: "eyebrow permanent makeup", link });
    assert.equal(t, `Hi Maria! Still want Sat, Dec 12 at 10:30 AM for your eyebrow permanent makeup? It isn't booked yet. You can finish here: ${link}`);
    assert.ok(!/[{}]/.test(t!));
    assert.equal(smsSegments(t!).segments <= 2, true);
  });
  it("falls back to 'there' and 'appointment'", () => {
    const t = stillSmsText({ first: "", slotIso: "2026-12-12T15:00:00-08:00", service: "", link });
    assert.ok(t!.startsWith("Hi there! Still want Sat, Dec 12 at 3:00 PM for your appointment?"));
  });
  it("no time → no text", () => {
    assert.equal(stillSmsText({ first: "Maria", slotIso: null, service: "lips", link }), null);
  });
  it("is our own automatic text, never a person's", () => {
    const t = stillSmsText({ first: "Maria", slotIso: "2026-12-12T10:30:00-05:00", service: "lip blush", link })!;
    assert.ok(OUR_AUTO_TEXT.test(t));
    assert.equal(byOurAppPerson({ dir: "outbound", type: "TYPE_SMS", app: "New PMU Dashboard Connector", body: t, source: "", at: 0 } as never), false);
    assert.ok(STILL_SMS_TEXT.includes("{link}"));
  });
});

describe("coin", () => {
  it("same side for every format of one phone", () => {
    assert.equal(stillSmsArm("+1 (555) 201-3344"), stillSmsArm("5552013344"));
  });
  it("independent of the pick text's coin", () => {
    const pickArm = (p: string) => createHash("sha256").update(`pick-sms-v1:${p}`).digest()[0] & 1;
    let same = 0;
    const n = 2000;
    for (let i = 0; i < n; i++) {
      const p = String(5550000000 + i * 7919);
      if ((stillSmsArm(p) === "sms" ? 1 : 0) === pickArm(p)) same++;
    }
    // Independent coins agree about half the time.
    assert.ok(same > n * 0.45 && same < n * 0.55, `agree ${same}/${n}`);
    let sms = 0;
    for (let i = 0; i < n; i++) if (stillSmsArm(String(5550000000 + i * 7919)) === "sms") sms++;
    assert.ok(sms > n * 0.45 && sms < n * 0.55, `sms side ${sms}/${n}`);
  });
});
