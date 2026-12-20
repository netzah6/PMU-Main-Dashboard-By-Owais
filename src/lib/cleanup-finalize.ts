import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/server";
import { inspectLocation, renameToPool, syncPool, setPoolA2p, refreshPoolCleanliness } from "@/lib/ghl-cleanup";
import { queueCnamCheck } from "@/lib/pool-cnam";
import { queueCloseBotOff } from "@/lib/pool-closebot";
import { readSheetValues, writeRowToSheet, rowsToObjects } from "@/lib/sheets";

/* Cleanup "finalize" (moved out of /api/cleanup 12/20/2026 so the Mac Mini
   leftovers task — lib/pool-leftovers — can finish an account by itself the
   same way a person clicking "Add to pool" does). Unchanged logic. */

type Svc = SupabaseClient;
export const norm = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export type SheetClient = {
  business: string;
  owner: string;
  status: string;
  rowNumber: number;
};

// Match a location to its Clients Master row by business name (exact
// normalized match) — owner name as fallback.
export async function matchClient(locationName: string): Promise<SheetClient | null> {
  const svc = createServiceClient();
  const { data } = await svc.from("clients_master").select("data");
  const rows = (data ?? []) as Array<{ data: Record<string, unknown> }>;
  const target = norm(locationName);
  if (!target) return null;
  const pick = (r: Record<string, unknown>): SheetClient => ({
    business: String(r["Business Name"] ?? ""),
    owner: String(r["Owner Full Name"] ?? ""),
    status: String(r["col_1"] ?? ""),
    rowNumber: Number(r["row_number"] ?? 0),
  });
  const byBiz = rows.find((r) => norm(String(r.data["Business Name"] ?? "")) === target);
  if (byBiz) return pick(byBiz.data);
  const byOwner = rows.find((r) => norm(String(r.data["Owner Full Name"] ?? "")) === target);
  if (byOwner) return pick(byOwner.data);
  return null;
}

export type FinalizeResult =
  | { ok: true; oldName: string; poolName: string; sheetChange: string; ready: boolean; readyNote: string; snapshotTaskId: string | null }
  | { ok: false; error: string };

export async function finalizeLocation(svc: Svc, locationId: string, by: string): Promise<FinalizeResult> {
  // Only rename an account that has been cleaned (or is verifiably empty).
  const inspect = await inspectLocation(locationId);
  // -1 = funnels unreadable (missing scope); unknown can't block pooling,
  // it just stays called out as a manual step in the tab.
  const funnelsBlocking = inspect.counts.funnels > 0 ? inspect.counts.funnels : 0;
  // Automations block pooling too. Nothing here can delete them — GHL
  // publishes no write endpoint (workflows.readonly is the entire API) and
  // their screen is a cross-origin iframe that ignores synthetic input — so
  // they're cleared by hand. Blocking here is what keeps "in the pool"
  // meaning genuinely clean rather than mostly clean.
  const dirty = inspect.counts.contacts + inspect.counts.customFields + inspect.counts.customValues + inspect.counts.calendars + inspect.counts.pipelines + inspect.counts.workflows + funnelsBlocking;
  if (dirty > 0) {
    const parts: Array<[number, string]> = [
      [inspect.counts.contacts, "contacts"], [inspect.counts.customFields, "custom fields"],
      [inspect.counts.customValues, "custom values"], [inspect.counts.calendars, "calendars"],
      [inspect.counts.pipelines, "pipelines"], [funnelsBlocking, "funnels"],
      [inspect.counts.workflows, "automations"],
    ];
    const listed = parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(", ");
    const hint = inspect.counts.workflows > 0
      ? ` Automations are deleted by hand in GHL: Automation → Workflows → select all folders → Delete → type "Delete", then select all remaining workflows → Delete again.`
      : "";
    return { ok: false, error: `Account still has ${listed} — clean it first.${hint}` };
  }
  const client = await matchClient(inspect.name);
  // What the clean step recorded for this location, read before this
  // finalize overwrites it: after a rename, a retry only sees the pool name.
  const { data: priorLog } = await svc.from("cleanup_log")
    .select("client_business").eq("location_id", locationId).maybeSingle();
  const priorClient = (priorLog as { client_business?: string | null } | null)?.client_business ?? null;
  const { oldName, poolName } = await renameToPool(locationId);
  await syncPool().catch(() => {}); // record the new pool account right away

  // A cleaned client account's A2P carries over. Every client we clean
  // was already A2P-verified in GHL (they registered it and the number
  // stays with the sub-account — a 25-account sweep on 2026-09-30 found
  // all "A2P Verified"), and the inspect above just proved it empty. So
  // mark A2P approved and record the clean check; otherwise it sat as
  // "A2P not confirmed / not checked yet" until someone ticked it by hand.
  // Only with evidence it WAS a client (Clients Master match now, or the
  // one the clean step logged): an original pool account (#4–50) or a
  // claimed-then-abandoned setup never went through A2P and keeps its own
  // flag. Runs before the sheet step so a Sheets error can't strand it.
  const notes: string[] = [];
  if (client || priorClient) {
    try {
      await setPoolA2p(locationId, "approved", by);
      await refreshPoolCleanliness([locationId]);
      notes.push("A2P approved, verified empty");
    } catch (e) {
      notes.push(`auto-A2P failed (${e instanceof Error ? e.message : "error"}) — tick A2P by hand`);
    }
  } else {
    notes.push("not a client account — A2P left as is");
  }

  // Owner 10/25/2026: a clean account stays EMPTY — the snapshot is loaded
  // by setup step 0 when a new client takes it, so it is always the latest.
  // (Until then this step queued a snapshot load right after the wipe.)
  const snapshotTaskId: string | null = null;
  // Owner 10/21/2026: the old client's caller names (CNAM) stay on the
  // Trust Center and block the next client's registration. The AI Agent
  // reads them and asks GHL support to remove any that aren't ours.
  try {
    const q = await queueCnamCheck(svc, { locationId, poolName, by: by });
    notes.push(q.reused ? "CNAM reset already queued" : "CNAM reset queued for the AI Agent (asks GHL support if old names are there)");
  } catch (e) {
    notes.push(`✗ CNAM task not queued (${e instanceof Error ? e.message : "error"})`);
  }
  // Owner 11/20/2026: cleaning includes CloseBot. The old source stays on
  // the agents with the AI on (16 accounts cleaned on 11/19 still had it);
  // the next client on this account would get the old setup. The AI
  // Agent removes it from every agent (matched by location id) + publishes.
  try {
    const q = await queueCloseBotOff(svc, { locationId, poolName, oldNames: [oldName, client?.business ?? "", priorClient ?? ""], by: by });
    notes.push("skipped" in q ? `✗ CloseBot off not queued (${q.skipped})` : q.reused ? "CloseBot off already queued" : "CloseBot AI off queued for the AI Agent");
  } catch (e) {
    notes.push(`✗ CloseBot-off task not queued (${e instanceof Error ? e.message : "error"})`);
  }
  // The old client's one-box funnel(s) still point at this account. Owner
  // 11/20/2026: Paused = the client still has a sub-account; Offboarded =
  // it was cleaned and is no longer theirs. "offboarded" stops the page
  // and its booking/submit routes (no lead lands in a pool account) and
  // drops it from every "live" check (no false "artist gets NO text"
  // alerts — 15 were filed the day after the 11/19 cleanup).
  {
    const { data: off, error: offErr } = await svc.from("onebox_clients")
      .update({ status: "offboarded", updated_at: new Date().toISOString() })
      .eq("location_id", locationId).neq("status", "offboarded").select("slug");
    if (offErr) notes.push(`✗ funnel not offboarded (${offErr.message})`);
    else if (off?.length) {
      notes.push(`funnel offboarded: ${off.map((r) => `/${r.slug}`).join(", ")}`);
      await svc.from("alerts")
        .update({ status: "resolved", resolved_by: "system (account cleaned; funnel offboarded)", resolved_at: new Date().toISOString() })
        .eq("type", "onebox_notify").eq("source_key", `onebox-notify:${locationId}`).eq("status", "open");
    }
  }
  const ready = false; // the pool row turns Ready on its own once A2P is approved
  const readyNote = notes.join(" · ");

  // Sheet status: Paused → Offboarded, written ONLY to the status cell and
  // only when the live sheet still says "Paused" (verified right now, not
  // from the sync cache).
  let sheetChange = "no matching Clients Master row";
  if (client?.rowNumber) {
    const rows = await readSheetValues(process.env.SHEET1_ID!, "Clients Master", 0);
    const objs = rowsToObjects(rows);
    const live = objs.find((o) => Number(o.row_number) === client.rowNumber);
    const current = String(live?.["col_1"] ?? "").trim();
    if (current.toLowerCase() === "paused") {
      await writeRowToSheet(process.env.SHEET1_ID!, "Clients Master", client.rowNumber, { col_1: "Offboarded" }, 0, ["col_1"]);
      sheetChange = `"${client.business}" row ${client.rowNumber}: Paused → Offboarded`;
    } else if (current.toLowerCase() === "offboarded") {
      sheetChange = `already Offboarded`;
    } else {
      sheetChange = `NOT changed — sheet says "${current || "(empty)"}", expected "Paused"`;
    }
  }

  await svc.from("cleanup_log").upsert({
    location_id: locationId,
    old_name: oldName,
    pool_name: poolName,
    owner_key: client?.owner?.trim().toLowerCase() ?? null,
    client_business: client?.business ?? priorClient, // a retry must not erase who it belonged to
    sheet_status_change: sheetChange,
    cleaned_by: by,
  }, { onConflict: "location_id" }); // steps column not in payload → prior clean results are kept

  return { ok: true, oldName, poolName, sheetChange, ready, readyNote, snapshotTaskId };
}
