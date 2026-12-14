// Is a "Clean New Account N" actually safe to hand to a new client?
// Pure — shared by the server (pool route, setup run) and the Cleanup tab.
//
// Until 10/15/2026 "ready" meant EMPTY: no custom values, fields, calendars,
// automations. That was backwards. The wipe empties the account, but the
// New Client Setup fills EXISTING custom values and never creates them —
// so an empty account fails every fill step (Sally Nails And Spa, Clean New
// Account 78). Ready then meant "snapshot loaded".
//
// Owner 10/25/2026: a clean account is EMPTY — no contacts, calendars,
// automations, funnels, custom values or fields — and A2P verified. The
// snapshot keeps changing, so it is loaded only when a setup takes the
// account (setup step 0), never ahead of time. Ready now means:
//   • nothing on the account (`dirty` = every leftover, template included)
//   • A2P approved
//
// Owner 12/14/2026 ("Yes, add that"): "approved" is not enough — five empty
// accounts (28, 30, 31, 32, 34) had an approved campaign and NO phone number,
// and Quynh's account lost its texting when its approved number was swapped.
// Ready now also needs a number ON the approved campaign (the Phone Numbers
// list tags it "A2P Verified"), read by the AI Agent's A2P check and kept in
// the A2P note ("· number +1…" / "· no number on the campaign", written by
// lib/pool-a2p). An account checked before this rule has no number in its
// note and waits for the next Verify A2P.

export type PoolReadiness = "ready" | "snapshot" | "partial" | "dirty" | "unknown";

export type PoolReadinessInput = {
  dirty: number | null;              // everything left on the account (contacts, template, funnels…)
  a2p: string;                       // "approved" | "pending"
  a2p_note?: string | null;          // the AI Agent's A2P answer; holds the number on the campaign (12/14/2026)
  clean_checked_at: string | null;   // last Re-check
  snapshot_loaded_at: string | null; // snapshot confirmed on the account
  snapshot_task_id?: string | null;  // latest AI Agent task
  snapshot_note?: string | null;     // what the task / Re-check said
};

/* The number the A2P note records: "+1…", "none", or null (not checked
   under the number rule yet). Written by lib/pool-a2p onA2pProposalClosed. */
export function a2pNumberFromNote(note: string | null | undefined): string | null {
  const t = String(note ?? "");
  const m = t.match(/· number (\+?\d{10,15})/);
  if (m) return m[1];
  if (/· no number on the campaign/.test(t)) return "none";
  return null;
}

/* A real number (not "none", not empty) was seen on the approved campaign. */
export function hasTextingNumber(n: string | null | undefined): boolean {
  const v = String(n ?? "").trim();
  return !!v && !/^(none|no|0|-|n\/a)\b/i.test(v);
}

/* Texting works on this account: campaign approved AND a number on it. */
export function textingReady(r: Pick<PoolReadinessInput, "a2p" | "a2p_note">): boolean {
  return r.a2p === "approved" && hasTextingNumber(a2pNumberFromNote(r.a2p_note));
}

export function poolReadiness(r: PoolReadinessInput): PoolReadiness {
  if (r.clean_checked_at == null || r.dirty == null) return "unknown";
  if (r.dirty > 0) return "dirty";
  return textingReady(r) ? "ready" : "partial";
}

// Why this account isn't offered, in the words the team would use. null = ready.
export function poolBlocker(r: PoolReadinessInput & { clean_note?: string | null }): string | null {
  switch (poolReadiness(r)) {
    case "ready": return null;
    case "unknown": return "not checked yet";
    case "dirty": return `not empty — ${r.clean_note ?? ""}`.trim();
    case "snapshot":
      return r.snapshot_note?.startsWith("✗")
        ? `snapshot load failed — ${r.snapshot_note.slice(1).trim()}`
        : r.snapshot_task_id ? "waiting for snapshot (AI Agent)" : "no snapshot loaded — the AI Agent loads it when a setup takes the account (or press Load snapshot)";
    default:
      return r.a2p === "approved"
        ? (a2pNumberFromNote(r.a2p_note) === "none" ? "texting approved but NO phone number on the campaign — add a number, then Verify A2P" : "texting number not confirmed — press Verify A2P")
        : "A2P not confirmed";
  }
}

export const READINESS_LABEL: Record<PoolReadiness, string> = {
  ready: "Ready to use",
  snapshot: "Waiting for snapshot",
  partial: "Needs A2P + number",
  dirty: "Not clean",
  unknown: "Not checked",
};
