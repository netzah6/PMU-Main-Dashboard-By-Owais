import type { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { recentThread, AUTOMATED_SOURCES } from "@/lib/pick-sms";

type Svc = ReturnType<typeof createServiceClient>;

/* "She replied while the AI was switching back on" (owner, 12/04/2026).
   Our check-in / new-time text turns the AI back on; if she answers within
   those ~80 s, the check runs before the AI's reply lands, so the alert was
   a false alarm almost every time (Jamie 11/27, Christina 12/02: the AI
   answered within a minute). Now the alert is filed as "waiting" (hidden),
   and this check, every 5 minutes, looks at her chat again:
     • someone answered after her last message (the AI or the artist — not an
       automation) → closed, never shown;
     • nobody answered 5+ minutes later → shown on the Alerts tab.
   Open ones of the same kind also close themselves once she is answered. */
const TYPES = ["ai_back_on", "rebook_sms", "still_sms"];
const WAIT_MS = 5 * 60_000;
const GIVE_UP_MS = 30 * 60_000; // can't read her chat for 30 min → show it

export async function scanWaitingReplies(svc: Svc): Promise<{ checked: number; closed: number; shown: number; errors: string[] }> {
  const res = { checked: 0, closed: 0, shown: 0, errors: [] as string[] };
  const { data } = await svc.from("alerts").select("id, status, created_at, meta")
    .in("type", TYPES).in("status", ["waiting", "open"]).order("created_at", { ascending: true }).limit(40);
  const rows = (data ?? []) as Array<{ id: string; status: string; created_at: string; meta: { location_id?: string; contact_id?: string; result?: string } | null }>;
  const tokens = new Map<string, string | null>();
  for (const a of rows) {
    if (a.meta?.result !== "replied_during_restore") continue;
    const age = Date.now() - Date.parse(a.created_at);
    if (a.status === "waiting" && age < WAIT_MS) continue;
    const loc = a.meta.location_id, cid = a.meta.contact_id;
    if (!loc || !cid) { if (a.status === "waiting") await show(svc, a.id); continue; }
    res.checked++;
    if (!tokens.has(loc)) tokens.set(loc, (await getAppLocationToken(loc).catch(() => ({ token: undefined }))).token ?? null);
    const tok = tokens.get(loc);
    const th = tok ? await recentThread(tok, loc, cid) : null;
    if (!th) {
      if (a.status === "waiting" && age >= GIVE_UP_MS) { await show(svc, a.id); res.shown++; }
      res.errors.push(`${cid}: could not read her chat`);
      continue;
    }
    const lastIn = th.find((m) => m.direction === "inbound" && Number.isFinite(m.at));
    const answered = !lastIn || th.some((m) => m.direction === "outbound" && m.at > lastIn.at
      && !AUTOMATED_SOURCES.includes(m.source) && !/EMAIL/i.test(m.type));
    if (answered) {
      await svc.from("alerts").update({ status: "resolved", resolved_at: new Date().toISOString(), resolved_by: "system (the AI or the artist answered her)" }).eq("id", a.id);
      res.closed++;
    } else if (a.status === "waiting") {
      await show(svc, a.id);
      res.shown++;
    }
  }
  return res;
}

async function show(svc: Svc, id: string) {
  // Shown as new: the time on the card is when it became a real problem.
  await svc.from("alerts").update({ status: "open", created_at: new Date().toISOString() }).eq("id", id);
}
