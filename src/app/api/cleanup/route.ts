import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import {
  searchLocations, inspectLocation, cleanLocation, isProtectedLocation, syncPool, setPoolA2p,
  refreshPoolCleanliness,
} from "@/lib/ghl-cleanup";
import { clearSnapshotMark, queueSnapshotLoad } from "@/lib/pool-snapshot";
import { queueA2pCheck, queueA2pSweep } from "@/lib/pool-a2p";
import { finalizeLocation, matchClient, norm } from "@/lib/cleanup-finalize";
import { maybeQueueLeftovers } from "@/lib/pool-leftovers";

export const maxDuration = 300;

// Sub-account cleanup tab (admin only):
//   GET  ?q=name        → location candidates
//   GET  ?locationId=X  → inspect counts + matched Clients Master row
//   GET  ?history=1     → past cleanups
//   POST {action:"clean", locationId, confirmName}    → wipe via API
//   POST {action:"finalize", locationId}              → rename into pool +
//        flip the client's Clients Master status "Paused" → "Offboarded" +
//        mark the client's one-box funnel(s) on this account "offboarded" +
//        queue the Mac Mini to load the Demo snapshot back (the account is
//        offered for a setup only once that task is done)
//   POST {action:"snapshotLoad", locationId}          → queue that task again
//        for a pool account (failed load, or one pooled before 10/15/2026)


export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const sp = req.nextUrl.searchParams;
  try {
    if (sp.get("pool")) {
      return NextResponse.json(await syncPool());
    }
    if (sp.get("history")) {
      const svc = createServiceClient();
      const { data } = await svc.from("cleanup_log").select("*").order("cleaned_at", { ascending: false }).limit(50);
      return NextResponse.json({ history: data ?? [] });
    }
    const locationId = sp.get("locationId");
    if (locationId) {
      const inspect = await inspectLocation(locationId);
      const client = await matchClient(inspect.name);
      const svc = createServiceClient();
      const { data: logRow } = await svc.from("cleanup_log").select("*").eq("location_id", locationId).maybeSingle();
      return NextResponse.json({ inspect, client, log: logRow ?? null });
    }
    const q = sp.get("q") ?? "";
    return NextResponse.json({ candidates: await searchLocations(q) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { action?: string; locationId?: string; locationIds?: string[]; confirmName?: string; a2p?: string };

  // A2P marking — accepts one id or a batch, and never touches GHL itself.
  if (body.action === "a2p") {
    const ids = body.locationIds?.length ? body.locationIds : body.locationId ? [body.locationId] : [];
    if (!ids.length) return NextResponse.json({ error: "locationId(s) required" }, { status: 400 });
    for (const id of ids) await setPoolA2p(id, String(body.a2p ?? "pending"), auth.email);
    return NextResponse.json({ updated: ids.length, a2p: body.a2p });
  }

  // Verify A2P with the AI Agent: one account, or every available one (the
  // Cleanup tab's button; the weekly cron does the same on its own).
  if (body.action === "a2pCheck") {
    const svc = createServiceClient();
    const by = auth.email ?? "admin";
    if (body.locationId) {
      const { data: row } = await svc.from("pool_accounts").select("pool_name, status").eq("location_id", body.locationId).maybeSingle();
      const pool = row as { pool_name: string; status: string } | null;
      if (!pool || pool.status !== "available") return NextResponse.json({ error: "Only an unclaimed pool account can be verified." }, { status: 400 });
      const q = await queueA2pCheck(svc, { locationId: body.locationId, poolName: pool.pool_name, by });
      return NextResponse.json({ taskId: q.taskId, reused: q.reused, queued: q.reused ? 0 : 1 });
    }
    return NextResponse.json(await queueA2pSweep(svc, by));
  }

  // Re-check what's actually left in pool accounts. The tab sends them in
  // small batches and shows progress — one inspect is ~10 GHL calls, so the
  // whole pool in a single request would run past the serverless limit.
  if (body.action === "refreshPool") {
    const ids = body.locationIds ?? [];
    if (!ids.length) return NextResponse.json({ error: "locationIds required" }, { status: 400 });
    if (ids.length > 12) return NextResponse.json({ error: "send at most 12 accounts per batch" }, { status: 400 });
    return NextResponse.json({ rows: await refreshPoolCleanliness(ids) });
  }

  const locationId = String(body.locationId ?? "");
  if (!locationId) return NextResponse.json({ error: "locationId required" }, { status: 400 });
  if (isProtectedLocation(locationId)) return NextResponse.json({ error: "This location is protected and can never be cleaned." }, { status: 400 });

  const svc = createServiceClient();

  try {
    if (body.action === "clean") {
      const inspect = await inspectLocation(locationId);
      // Type-the-name confirmation — the wipe is irreversible.
      if (norm(String(body.confirmName ?? "")) !== norm(inspect.name)) {
        return NextResponse.json({ error: `Confirmation name doesn't match "${inspect.name}"` }, { status: 400 });
      }
      // Pool accounts are cleanable. Being in the pool was never proof of
      // being empty — the pre-provisioned ones (4-50) came from a snapshot and
      // still carry custom values, fields, a calendar, a pipeline and 18
      // automations each. An account still named "Clean New Account N" is by
      // definition unclaimed, so wiping it is safe; refusing just left dirty
      // accounts sitting in the pool with no way to fix them.
      const client = await matchClient(inspect.name);
      if (client && client.status.trim().toLowerCase() === "live") {
        return NextResponse.json({ error: `"${client.business}" is marked LIVE in Clients Master — refusing to clean a live client's account.` }, { status: 400 });
      }
      const steps = await cleanLocation(locationId);
      await svc.from("cleanup_log").upsert({
        location_id: locationId,
        old_name: inspect.name,
        owner_key: client?.owner?.trim().toLowerCase() ?? null,
        client_business: client?.business ?? null,
        steps,
        cleaned_at: new Date().toISOString(),
        cleaned_by: auth.email,
      });
      // The wipe just removed whatever snapshot the account had (a re-cleaned
      // pool account) — it must be loaded again before a setup may take it.
      if (inspect.isPool) await clearSnapshotMark(svc, locationId).catch(() => {});
      // Owner 12/20/2026: what the API cannot delete (pipelines, automations,
      // funnels) goes to the Mac Mini by itself once the data wipe is done;
      // it then puts the account into the pool (lib/pool-leftovers).
      let autoFinish: string | null = null;
      try {
        const q = await maybeQueueLeftovers(svc, locationId, { by: auth.email ?? "admin" });
        autoFinish = "taskId" in q ? (q.reused ? "already with the AI Agent" : "sent to the AI Agent") : q.skipped;
      } catch (e) { autoFinish = `not sent (${e instanceof Error ? e.message : "error"})`; }
      return NextResponse.json({ steps, workflowsLeft: inspect.counts.workflows, autoFinish });
    }

    // Queue (again) the Mac Mini task that loads the Demo snapshot onto a
    // pool account: after a failed load, or for accounts pooled before this
    // existed (Clean New Account 71–97 sat empty since 09/29–09/30).
    if (body.action === "snapshotLoad") {
      const { data: row } = await svc.from("pool_accounts").select("pool_name, status").eq("location_id", locationId).maybeSingle();
      const pool = row as { pool_name: string; status: string } | null;
      if (!pool || pool.status !== "available") return NextResponse.json({ error: "Only an unclaimed pool account can have the snapshot loaded." }, { status: 400 });
      const q = await queueSnapshotLoad(svc, { locationId, poolName: pool.pool_name, by: auth.email ?? "admin", reason: "has no Demo snapshot on it" });
      return NextResponse.json({ taskId: q.taskId, reused: q.reused, note: q.reused ? "already queued for the AI Agent" : "queued for the AI Agent" });
    }

    if (body.action === "finalize") {
      const r = await finalizeLocation(svc, locationId, auth.email ?? "admin");
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
      return NextResponse.json({ oldName: r.oldName, poolName: r.poolName, sheetChange: r.sheetChange, ready: r.ready, readyNote: r.readyNote, snapshotTaskId: r.snapshotTaskId });
    }

    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
