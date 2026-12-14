/* Texting guard (owner 12/14/2026): the daily "texts not going out" check,
   the clean-account rule "approved + a number on the campaign", and the
   setup's texting check that can not be approved by hand.
   Pure functions only — nothing leaves this machine.
   Run: npx tsx --test src/lib/texting-check.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { judgeTexting, type SmsMsg } from "@/lib/texting-check";
import { a2pVerdict, parseA2pNumber } from "@/lib/pool-a2p";
import { a2pNumberFromNote, poolReadiness, textingReady } from "@/lib/pool-readiness";
import { MINI_STEP_NEEDS, RUNBOOK, textingGateVerdict } from "@/lib/setup-runbook";

const NOW = Date.parse("2026-12-14T21:00:00Z");
const at = (hAgo: number) => new Date(NOW - hAgo * 3_600_000).toISOString();
const A2P_ERR = "Error 30034 - Number not A2P compliant. Please register for A2P.";
const out = (hAgo: number, status: string, error?: string): SmsMsg => ({ direction: "outbound", messageType: "TYPE_SMS", status, error: error ?? null, dateAdded: at(hAgo), from: "+18323766800" });

describe("daily texting check", () => {
  it("flags Quynh's pattern: every text refused as not registered", () => {
    const msgs = Array.from({ length: 65 }, (_, i) => out(i * 0.5, "failed", A2P_ERR));
    const v = judgeTexting(msgs, NOW);
    assert.equal(v.flagged, true);
    assert.equal(v.refused, 65);
    assert.equal(v.from, "+18323766800");
  });
  it("does not flag wrong / landline lead numbers (other carrier codes)", () => {
    const msgs = [out(1, "failed", "Error 30006 - Landline or unreachable carrier"), out(2, "failed", "Error 30003 - Unreachable destination handset"), out(3, "failed", "Error 21211 - Invalid 'To' Phone Number"), out(4, "delivered")];
    assert.equal(judgeTexting(msgs, NOW).flagged, false);
  });
  it("does not flag GHL's own 'Unable to send' hiccups", () => {
    const msgs = [out(1, "failed", "Unable to send message"), out(2, "failed", "Unable to send message"), out(3, "failed", "Unable to send message")];
    assert.equal(judgeTexting(msgs, NOW).flagged, false);
  });
  it("closes once the number is fixed: the newest text went out", () => {
    const msgs = [out(0.2, "delivered"), out(1, "failed", A2P_ERR), out(2, "failed", A2P_ERR), out(3, "failed", A2P_ERR)];
    assert.equal(judgeTexting(msgs, NOW).flagged, false);
  });
  it("needs 3 refused texts — 2 are not enough", () => {
    assert.equal(judgeTexting([out(1, "failed", A2P_ERR), out(2, "failed", A2P_ERR)], NOW).flagged, false);
  });
  it("ignores texts older than 2 days and incoming texts", () => {
    const msgs = [out(50, "failed", A2P_ERR), out(60, "failed", A2P_ERR), out(70, "failed", A2P_ERR), { ...out(1, "failed", A2P_ERR), direction: "inbound" }];
    assert.equal(judgeTexting(msgs, NOW).flagged, false);
  });
  it("a quiet studio (no texts) is never flagged", () => {
    assert.equal(judgeTexting([], NOW).flagged, false);
  });
});

describe("clean-account pool: approved AND a number on the campaign", () => {
  const base = { dirty: 0, clean_checked_at: "2026-12-14T10:00:00Z", snapshot_loaded_at: null };
  it("Clean New Account 28/30/31/32/34: campaign approved but no number → not ready", () => {
    const said = a2pVerdict("Brand Approved, Campaign Approved. Phone numbers: none.\nNUMBER: none\nA2P: APPROVED")!;
    assert.equal(said.approved, false);
    assert.equal(said.number, "none");
    const note = "✗ not approved · no number on the campaign — campaign approved but no number on it (AI Agent 12/14/2026)";
    assert.equal(a2pNumberFromNote(note), "none");
    assert.equal(poolReadiness({ ...base, a2p: "pending", a2p_note: note }), "partial");
  });
  it("an account with an A2P Verified number → ready", () => {
    const text = "Campaign Approved; +1 786-788-8537 tagged A2P Verified\nNUMBER: +1 786-788-8537\nA2P: APPROVED";
    assert.equal(parseA2pNumber(text), "+17867888537");
    const said = a2pVerdict(text)!;
    assert.equal(said.approved, true);
    const note = `✓ approved · number ${said.number} (AI Agent 12/14/2026)`;
    assert.equal(textingReady({ a2p: "approved", a2p_note: note }), true);
    assert.equal(poolReadiness({ ...base, a2p: "approved", a2p_note: note }), "ready");
  });
  it("an account checked before the number rule waits for Verify A2P (was counted in the old 24)", () => {
    assert.equal(textingReady({ a2p: "approved", a2p_note: "✓ approved (AI Agent 12/14/2026)" }), false);
    assert.equal(poolReadiness({ ...base, a2p: "approved", a2p_note: "✓ approved (AI Agent 12/14/2026)" }), "partial");
  });
  it("approved by hand with no number seen → not ready", () => {
    assert.equal(textingReady({ a2p: "approved", a2p_note: null }), false);
  });
});

describe("setup: texting check before First Cycle", () => {
  const step = RUNBOOK.find((s) => s.key === "texting_check")!;
  it("exists, is read by the AI Agent and can not be approved by hand", () => {
    assert.ok(step);
    assert.equal(step.who, "mini");
    assert.equal(step.noSkip, true);
    assert.deepEqual(MINI_STEP_NEEDS.texting_check, ["phone_buy", "phone_a2p", "user_settings", "last_profile"]);
  });
  it("Quynh's account would have failed it", () => {
    const report = "Brand Approved. Campaign: No Campaigns Yet. Numbers: +1 832-376-6800 (Default) — no A2P Verified tag.\nTEXTING: NOT OK — no campaign; default number +1 832-376-6800 not A2P Verified";
    assert.equal(textingGateVerdict(report).ok, false);
  });
  it("passes only on its own OK line; a report without it fails", () => {
    assert.equal(textingGateVerdict("all good\nTEXTING: OK +1 817-555-0100").ok, true);
    assert.equal(textingGateVerdict("looked fine").ok, false);
    assert.equal(textingGateVerdict("TEXTING: OK first\nTEXTING: NOT OK — number removed").ok, false);
  });
});
